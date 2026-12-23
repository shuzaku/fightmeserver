// Keeps one caller from slowing the site down for everyone. Counts are kept in
// memory per machine, which is enough here: normally one machine is running.
//
// For scale: a page makes about 10 requests, fast scrolling about 100 in ten
// seconds, and AutoStream up to about 150 at once when it builds a playlist.

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const clientIp = require('../utils/client-ip');

const MINUTE = 60 * 1000;

function limiter({ perWindow, windowMs = MINUTE, key, skip }) {
    return rateLimit({
        windowMs,
        limit: perWindow,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        // Neighbouring IPv6 addresses belong to one connection, so they count as one.
        keyGenerator: key || ((req) => ipKeyGenerator(clientIp(req), 56)),
        skip,
        handler: (_req, res) => res.status(429).json({
            success: false,
            code: 'rate_limited',
            message: 'Too many requests. Please wait a moment and try again.',
        }),
    });
}

const HEAVY = new Set([
    'search', 'initialsearch', 'players', 'tournaments', 'tier-lists', 'matches',
    'matchquery', 'matchescharacter', 'charactermatchup', 'characterslugmatchup', 'counts',
]);
const only = (test) => (req) => !test(req);
// Whole-collection reads: /players counts, /players/:id doesn't.
const isHeavy = (req) => req.method === 'GET'
    && HEAVY.has(req.path.replace(/^\/+|\/+$/g, '').toLowerCase());

const general = limiter({ perWindow: 1000 });
const heavy = limiter({ perWindow: 200, skip: only(isHeavy) });

// Used on single routes, in middleware/access.js.
const signUps = limiter({ perWindow: 10, windowMs: 60 * MINUTE });
const anonymousWrites = limiter({ perWindow: 30 });
const submissions = limiter({
    perWindow: 40,
    key: (req) => String(req.account._id),
    skip: (req) => req.account.AccountType === 'admin', // imports save in bulk
});

module.exports = { general, heavy, signUps, anonymousWrites, submissions };
