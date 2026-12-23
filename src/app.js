// Import routes
const routes = require('../routes');
const limits = require('../middleware/limits');
const safeQuery = require('../middleware/safe-query');
const { shortCache } = require('../middleware/short-cache');
const prerenderMiddleware = require('../middleware/prerender');

const schedule = require('node-schedule');
const path = require('path');
const fs = require('fs');

const express = require('express')
const mongoose = require('mongoose')
const bodyParser = require('body-parser')
const morgan = require('morgan')
const cors = require('cors')

let dotenv = require('dotenv');
dotenv.config();

// Strips the password out of any MongoDB URI before it reaches a log. The
// driver hands the fully resolved connection string to Node's URL parser,
// which echoes it back in the DEP0170 deprecation warning, and some driver
// errors quote it too - so this has to cover warnings and errors alike.
function redactUris(value) {
  const text = value && value.stack ? value.stack : String(value);
  return text.replace(/\b(mongodb(?:\+srv)?:\/\/)[^@\s]*@/gi, '$1<redacted>@');
}

// Node prints warnings through a listener it installs itself. Replace that
// listener rather than silencing DEP0170, so every other warning still shows
// up - just without credentials in it.
process.removeAllListeners('warning');
process.on('warning', (warning) => {
  console.warn(redactUris(warning));
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', redactUris(err));
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', redactUris(reason));
});

const app = express()
app.use(morgan('combined'))
app.use(bodyParser.json())

// Explicit CORS config — required when requests carry Authorization headers (Firebase tokens).
// "Access-Control-Allow-Origin: *" cannot be used alongside credentialed requests.
const ALLOWED_ORIGINS = [
  'https://fighters-edge.com',
  'https://www.fighters-edge.com',
  'http://localhost:8080',
  'http://localhost:8081',
  'http://localhost:3000',
];

app.use(cors({
  origin(origin, callback) {
    // Allow requests with no origin (curl, Postman, same-origin server calls)
    const isLocalDev =
      origin &&
      /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
    if (!origin || ALLOWED_ORIGINS.includes(origin) || isLocalDev) {
      callback(null, true);
    } else {
      callback(new Error(`CORS: origin ${origin} not allowed`));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  credentials: true,
  maxAge: 86400, // preflight cache: 24 h
}));

// ── Content Security Policy ───────────────────────────────────────────────
// Allows every external resource the SPA intentionally loads.
// Kept as a single middleware so it is easy to audit and extend.
//
// `http://localhost` and `http://localhost:*` are included on every
// directive that pulls a resource from this server so dev — where the
// Vue CLI dev server runs on :8080 and the Node API on :80 — works
// without HTTPS. They have no effect in production since fighters-edge.com
// can't reach a visitor's localhost.
const LOCAL_DEV = ["http://localhost", "http://localhost:*"];

const CSP_DIRECTIVES = [
  // Scripts: app bundle + all third-party embeds / SDKs
  [
    "script-src",
    "'self'",
    "'unsafe-inline'",  // Vue runtime inline handlers & webpack chunks
    ...LOCAL_DEV,
    "https://www.youtube.com",
    "https://s.ytimg.com",
    "https://pagead2.googlesyndication.com",
    "https://tpc.googlesyndication.com",
    "https://platform.twitter.com",
    "https://player.twitch.tv",
    "https://cdn.jsdelivr.net",
    "https://cdnjs.cloudflare.com",
    "https://www.googletagmanager.com",      // GTM / vue-gtag
    "https://www.google-analytics.com",
    "https://static.cloudflareinsights.com", // Cloudflare RUM beacon
  ],
  // Styles: inline Vue scoped styles + CDN fonts/icons
  [
    "style-src",
    "'self'",
    "'unsafe-inline'",
    ...LOCAL_DEV,
    "https://fonts.googleapis.com",
    "https://cdn.jsdelivr.net",
    "https://cdnjs.cloudflare.com",
  ],
  // Fonts
  [
    "font-src",
    "'self'",
    "data:",
    ...LOCAL_DEV,
    "https://fonts.gstatic.com",
    "https://cdn.jsdelivr.net",
    "https://cdnjs.cloudflare.com",
  ],
  // Images: user avatars, game logos, og-images, data URIs, blobs
  ["img-src", "'self'", "data:", "blob:", "http:", "https:"],
  // Iframes: YouTube player, Twitch embed, Twitter embeds
  [
    "frame-src",
    ...LOCAL_DEV,
    "https://www.youtube.com",
    "https://www.twitch.tv",
    "https://player.twitch.tv",
    "https://platform.twitter.com",          // tweet embed widget
    "https://syndication.twitter.com",
    "https://tpc.googlesyndication.com",
  ],
  // Fetch / XHR: API calls back to own server + analytics + CDN sourcemaps
  [
    "connect-src",
    "'self'",
    ...LOCAL_DEV,
    "https://fighters-edge.com",
    "https://www.fighters-edge.com",
    "https://www.googleapis.com",
    "https://securetoken.googleapis.com",     // Firebase Auth token refresh
    "https://www.google-analytics.com",
    "https://analytics.google.com",
    "https://stats.g.doubleclick.net",
    "https://cdn.jsdelivr.net",               // .map source maps fetched at runtime
    "https://cdnjs.cloudflare.com",
    "https://cloudflareinsights.com",
    "https://static.cloudflareinsights.com",
  ],
  // Audio / video: uploaded clips served from own origin
  // (e.g. /api/twitter-video-stream proxies tweet video bytes through Node)
  ["media-src", "'self'", "blob:", "https:", ...LOCAL_DEV],
  // Workers / blobs used by some video libraries
  ["worker-src", "'self'", "blob:"],
  // Everything else defaults to self
  ["default-src", "'self'"],
];

const cspValue = CSP_DIRECTIVES.map((parts) => parts.join(' ')).join('; ');

// Permissions-Policy: allow autoplay/fullscreen/PiP for any origin so the
// embedded Twitch and YouTube players can autoplay muted media without
// being blocked by the browser's default `self`-only policy.
//
// We use `*` (all origins) instead of an explicit origin allowlist because
// Chrome's structured-header parser is picky about quoted origins and a
// malformed value silently downgrades to `self`, breaking iframe autoplay.
const permissionsPolicy = [
  'autoplay=*',
  'fullscreen=*',
  'picture-in-picture=*',
].join(', ');

app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', cspValue);
  res.setHeader('Permissions-Policy', permissionsPolicy);
  next();
});


// Intercepts social media bot requests and serves OG-enriched HTML.
app.use(prerenderMiddleware);

// Reports the database separately from the process. A wedged connection used
// to be invisible from outside - the server kept answering, every route just
// returned 500 - so this makes that state checkable directly.
app.get('/api/health', (_req, res) => {
  const readyState = mongoose.connection ? mongoose.connection.readyState : 0;
  const healthy = readyState === 1 && dbLastPingOk;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    db: {
      readyState: readyState,
      lastPingOk: dbLastPingOk,
      consecutiveFailures: dbConsecutiveFailures,
    },
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// Use API routes — prefixed with /api/ to avoid colliding with Vue Router paths
// e.g. GET /api/match/:id returns JSON; GET /match/:id falls through to the SPA
app.use('/api', limits.general, limits.heavy, safeQuery, shortCache, routes);

// ── Serve Vue SPA static files (if dist/ exists) ──────────────────────────
// Build the Vue app (`npm run build`) and copy the dist/ folder here so the
// Node server can serve both the API and the frontend from the same origin.
// When fighters-edge.com points to this server, bots get OG tags and humans
// get the SPA as normal.
const distPath = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  // Fallback: send index.html for any unmatched route (Vue Router handles it)
  app.get('*', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
  console.log('[static] Serving Vue SPA from dist/');
} else {
  console.log('[static] No dist/ folder found — API-only mode');
}

// Connect to MongoDB
const dbUsername = process.env.DB_USERNAME;
const dbPassword = process.env.DB_PASSWORD;

// Read by /api/health. Declared out here so the endpoint can report on the
// connection even when credentials are missing and we never dial at all.
let dbLastPingOk = false;
let dbConsecutiveFailures = 0;

if (!dbUsername || !dbPassword) {
  console.error('ERROR: DB_USERNAME and DB_PASSWORD environment variables are required!');
} else {
  // Percent-encoded so a password containing @ : / or % cannot corrupt the URI
  // the next time these credentials are rotated.
  const connectionString = `mongodb+srv://${encodeURIComponent(dbUsername)}:${encodeURIComponent(dbPassword)}`
    + '@cluster0.vdh52.mongodb.net/Fighters-Edge?retryWrites=true';

  const PING_INTERVAL_MS = 30000;
  const PING_TIMEOUT_MS = 5000;
  const FAILURES_BEFORE_REBUILD = 3;
  const REBUILD_COOLDOWN_MS = 60000;

  let rebuilding = false;
  let lastRebuildAt = 0;

  function connectMongo() {
    return mongoose.connect(connectionString, {
      serverSelectionTimeoutMS: 5000,
      useNewUrlParser: true,
      useUnifiedTopology: true,
      useCreateIndex: true,
      writeConcern: { w: 'majority' }
    });
  }

  function pingDb() {
    const conn = mongoose.connection;
    if (!conn || conn.readyState !== 1 || !conn.db) {
      return Promise.reject(new Error('connection not open (readyState ' + (conn ? conn.readyState : 'none') + ')'));
    }
    // The ping would eventually reject on its own, but only after server
    // selection gives up; race it so a wedged topology is spotted promptly.
    return Promise.race([
      conn.db.admin().ping(),
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(new Error('ping timed out')), PING_TIMEOUT_MS).unref();
      }),
    ]);
  }

  // When Atlas replaces a cluster's nodes - a version upgrade, a tier change,
  // routine maintenance - the driver can be left holding a topology that
  // points at servers which no longer exist. Mongoose 5 does not reliably
  // rebuild it, so every query fails with "Server selection timed out" while
  // the process still looks healthy from the outside. Dial again when that
  // happens.
  //
  // Rebuilt in place rather than by exiting: this process also serves the Vue
  // SPA, so taking it down over a database fault would take the whole site
  // with it.
  async function rebuildConnection() {
    const now = Date.now();
    if (rebuilding || now - lastRebuildAt < REBUILD_COOLDOWN_MS) return;
    rebuilding = true;
    lastRebuildAt = now;
    console.warn('[db] rebuilding connection after ' + dbConsecutiveFailures + ' consecutive failed pings');
    try {
      await mongoose.disconnect();
    } catch (err) {
      console.error('[db] disconnect failed:', redactUris(err));
    }
    try {
      await connectMongo();
      console.log('[db] reconnected');
    } catch (err) {
      console.error('[db] reconnect failed:', redactUris(err));
    } finally {
      rebuilding = false;
    }
  }

  async function checkDb() {
    try {
      await pingDb();
      if (dbConsecutiveFailures > 0) {
        console.log('[db] recovered after ' + dbConsecutiveFailures + ' failed ping(s)');
      }
      dbConsecutiveFailures = 0;
      dbLastPingOk = true;
    } catch (err) {
      dbConsecutiveFailures += 1;
      dbLastPingOk = false;
      console.error('[db] ping failed (' + dbConsecutiveFailures + '):', redactUris(err.message));
      if (dbConsecutiveFailures >= FAILURES_BEFORE_REBUILD) {
        await rebuildConnection();
      }
    }
  }

  connectMongo().catch(err => {
    console.error('MongoDB connection error:', redactUris(err));
  });

  const db = mongoose.connection;
  db.on('error', err => console.error('MongoDB connection error:', redactUris(err)));
  db.on('open', function () {
    dbLastPingOk = true;
    dbConsecutiveFailures = 0;
    console.log('MongoDB connection succeeded');
  });

  // unref'd so the watchdog never holds the process open on its own.
  setInterval(checkDb, PING_INTERVAL_MS).unref();
}

// Start server
const port = process.env.PORT || 80;
app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
}).on('error', (err) => {
  console.error('Server failed to start:', err);
});

const rule = new schedule.RecurrenceRule();

// const job = schedule.scheduleJob({hour: 00, minute: 00}, function(){
//   console.log('job running now....');
//   ratingUpdateScrapperController.scrapeContent();
// });
