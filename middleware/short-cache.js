// Remembers the answers to a few big public reads for a short while, so a burst
// of visitors costs the database one query. Only list routes whose answer is the
// same for everyone. Any successful write clears it, so an edit made on the site
// shows up straight away; imports that write to the database directly can take
// TTL to appear.

const TTL = 30 * 1000;
const MAX_CHARS = 20 * 1000 * 1000; // all entries together
const PATHS = new Set([
    '/players', '/tournaments', '/completed-tournaments', '/tier-lists',
    '/characters', '/counts', '/initialsearch', '/search',
]);

const entries = new Map();
let version = 0;
let size = 0;

function clear() {
    version += 1;
    entries.clear();
    size = 0;
}

function drop(key) {
    const entry = entries.get(key);
    if (entry) size -= entry.body.length;
    entries.delete(key);
}

function store(key, body) {
    drop(key);
    if (body.length > MAX_CHARS) return;
    entries.set(key, { body, expires: Date.now() + TTL });
    size += body.length;
    while (size > MAX_CHARS) drop(entries.keys().next().value); // oldest first
}

function shortCache(req, res, next) {
    if (req.method !== 'GET') {
        if (req.method !== 'HEAD' && req.method !== 'OPTIONS') {
            res.on('finish', () => { if (res.statusCode < 400) clear(); });
        }
        return next();
    }
    if (!PATHS.has(req.path.replace(/\/+$/, '').toLowerCase())) return next();

    const key = req.url;
    const hit = entries.get(key);
    if (hit && hit.expires > Date.now()) {
        res.type('json').set('X-Cache', 'hit');
        return res.send(hit.body);
    }

    const startedAt = version;
    const send = res.send;
    res.send = function (body) {
        // res.send(object) comes back through here as a string.
        if (typeof body === 'string' && res.statusCode === 200 && startedAt === version) {
            store(key, body);
        }
        return send.call(this, body);
    };
    next();
}

module.exports = { shortCache, clear, cachedChars: () => size };
