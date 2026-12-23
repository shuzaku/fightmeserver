// Who may call what.
//
// Mounted ahead of every API route in routes/index.js. Reads are public unless
// a rule below says otherwise. Writes are the reverse: any non-GET route
// without a rule here is admin-only, so a new endpoint can't be left open by
// forgetting to protect it.
//
// Callers are identified by the Firebase ID token in `Authorization: Bearer`.
// Role and identity always come from the Account that token belongs to, never
// from the request, and the *Id fields that record who did something are
// overwritten with the real caller before the controller sees them.

const express = require('express');
const mongoose = require('mongoose');
const Accounts = require('../models/accounts');
const { requireFirebaseAuth, requireVerifiedEmail } = require('../utils/auth-middleware');
const { signUps, anonymousWrites, submissions } = require('./limits');

const Collections = require('../models/collections');
const Gameplans = require('../models/gameplans');
const MatchLogs = require('../models/match-logs');
const MatchNotes = require('../models/match-notes');
const Notes = require('../models/notes');
const Players = require('../models/players');

const ADMIN = 'admin';

function deny(res, status, code, message) {
    return res.status(status).json({ success: false, code, message });
}

const isAdmin = (req) => req.account.AccountType === ADMIN;
const callerId = (req) => String(req.account._id);

// Turns rejected promises into a 500; Express 4 would leave the request hanging.
const safely = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((err) => {
        console.error('[access] check failed:', err.message);
        deny(res, 500, 'access_check_failed', 'Could not check your access. Please try again.');
    });

// Runs a list of middleware in order from inside another one.
function runChecks(checks, req, res, next) {
    const [check, ...rest] = checks;
    if (!check) return next();
    check(req, res, (err) => (err ? next(err) : runChecks(rest, req, res, next)));
}

// --- Building blocks -------------------------------------------------------

const anyone = [];

const loadAccount = safely(async (req, res, next) => {
    req.account = await Accounts.findOne({ Uid: req.firebaseUser.uid })
        .select('_id Uid AccountType DisplayName')
        .lean();
    if (!req.account) {
        return deny(res, 403, 'no_account', 'No Fighters Edge account is linked to this login.');
    }
    next();
});

const signedIn = [requireFirebaseAuth, requireVerifiedEmail, loadAccount];

// For anything a user can add: capped per account, except for admins.
const submitting = [...signedIn, submissions];

const admin = [
    ...signedIn,
    (req, res, next) =>
        isAdmin(req) ? next() : deny(res, 403, 'admin_only', 'Only admins can do that.'),
];

// Records the caller in the given body fields, whatever the request claimed.
const stamp = (...fields) => (req, _res, next) => {
    req.body = req.body || {};
    fields.forEach((field) => { req.body[field] = callerId(req); });
    next();
};

// Drops body fields callers may not set themselves.
const strip = (...fields) => (req, _res, next) => {
    fields.forEach((field) => { if (req.body) delete req.body[field]; });
    next();
};

// Caller must own the :id document, or be an admin. The body's owner field is
// pinned to the current owner, so an edit can never hand it to someone else.
const ownerOrAdmin = (Model, field) => [
    ...signedIn,
    safely(async (req, res, next) => {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return deny(res, 400, 'bad_id', 'Invalid id.');
        }
        const doc = await Model.findById(req.params.id).select(field).lean();
        if (!doc) return deny(res, 404, 'not_found', 'Not found.');

        const owner = doc[field] ? String(doc[field]) : null;
        if (owner !== callerId(req) && !isAdmin(req)) {
            return deny(res, 403, 'not_owner', 'You can only do that to your own content.');
        }
        req.body = req.body || {};
        if (owner) req.body[field] = owner;
        else delete req.body[field];
        next();
    }),
];

// Bulk variants of the create endpoints are import tools.
const signedInBulkAdmin = [
    ...submitting,
    (req, res, next) =>
        req.query.bulk && !isAdmin(req)
            ? deny(res, 403, 'admin_only', 'Only admins can import in bulk.')
            : next(),
];

const selfByUid = [
    ...signedIn,
    (req, res, next) =>
        req.params.id === req.account.Uid || isAdmin(req)
            ? next()
            : deny(res, 403, 'not_owner', 'You can only view your own account.'),
];

const selfByAccountId = [
    ...signedIn,
    (req, res, next) =>
        req.params.id === callerId(req) || isAdmin(req)
            ? next()
            : deny(res, 403, 'not_owner', 'You can only change your own account.'),
];

// Match logs are private, so a query has to be limited to the caller's own.
const ownMatchLogQuery = [
    ...signedIn,
    (req, res, next) => {
        if (isAdmin(req)) return next();
        const { queryName, queryValue } = req.query;
        const names = typeof queryName === 'string' ? queryName.split(',') : [];
        const values = typeof queryValue === 'string' ? queryValue.split(',') : [];
        const authors = values.filter((_value, i) => names[i] === 'AuthorId');
        return authors.length > 0 && authors.every((id) => id === callerId(req))
            ? next()
            : deny(res, 403, 'not_owner', 'You can only view your own match logs.');
    },
];

// Notes are private. The caller's id goes in front of whatever was asked for,
// and the controller ANDs every condition, so only their own can match.
const ownNotesOnly = [
    ...signedIn,
    (req, _res, next) => {
        const { queryName, queryValue } = req.query;
        const asked = typeof queryName === 'string' && typeof queryValue === 'string' && queryName;
        req.query.queryName = asked ? `AuthorId,${queryName}` : 'AuthorId';
        req.query.queryValue = asked ? `${callerId(req)},${queryValue}` : callerId(req);
        next();
    },
];

// Link requests are looked up and cancelled by account, so that account is
// always the caller. The review queue includes email addresses: admins only.
const ownLinkRequests = [
    ...signedIn,
    (req, res, next) => {
        if (req.method === 'GET' && req.query.status) {
            return isAdmin(req) ? next() : deny(res, 403, 'admin_only', 'Only admins can do that.');
        }
        req.query.accountId = callerId(req);
        next();
    },
];

// Identifies the caller if they sent a login, and lets them through if not.
const maybeSignedIn = safely((req, res, next) =>
    req.headers.authorization ? runChecks(signedIn, req, res, next) : next());

// Public gameplans are open to anyone; the rest only to their owner or an admin.
const publicOrOwnGameplan = safely(async (req, res, next) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return deny(res, 400, 'bad_id', 'Invalid id.');
    }
    const shared = await Gameplans.findById(req.params.id).select('IsPublic').lean();
    if (shared && shared.IsPublic === true) return next();
    runChecks(ownerOrAdmin(Gameplans, 'OwnerId'), req, res, next);
});

// --- Rules -----------------------------------------------------------------

const access = express.Router();

function rule(method, path, ...checks) {
    access[method](path, ...checks.flat(), (req, _res, next) => {
        req.accessChecked = true;
        next();
    });
}

// These routes check their own tokens (Firebase or AutoStream device tokens).
rule('all', '/auth/*', anyone);
rule('all', '/autostream/*', anyone);

// Accounts. Sign-up happens before the email is verified, so it needs a valid
// login but not a verified one; the service takes identity from the token.
rule('post', '/accounts', signUps, requireFirebaseAuth);
rule('get', '/accounts/:id', selfByUid);
rule('put', '/accounts/:id', selfByAccountId);

// Submissions, plus the lookups users can add to while filling one in.
rule('post', '/video-validate', submitting, stamp('SubmittedBy', 'UpdatedBy'));
rule('post', '/comboClip', submitting, stamp('SubmittedBy', 'UpdatedBy'));
rule('post', '/montages', submitting, stamp('SubmittedBy', 'UpdatedBy'));
rule('post', '/matches', signedInBulkAdmin, stamp('SubmittedBy', 'UpdatedBy'));
rule('post', '/matchLogMatch', submitting, stamp('SubmittedBy'));
rule('post', '/player', signedInBulkAdmin, strip('AccountId'));
rule('post', '/tags', submitting);
rule('post', '/creator', submitting);

// The review queue includes submitters' email addresses.
rule('get', '/video-validate', admin);

// Personal content. Match notes are the public comments on a match page.
rule('get', '/notes', admin);
rule('get', '/noteQuery', ownNotesOnly);
rule('get', '/notes/:id', ownerOrAdmin(Notes, 'AuthorId'));
rule('post', '/notes', submitting, stamp('AuthorId'));
rule('put', '/notes/:id', ownerOrAdmin(Notes, 'AuthorId'));
rule('delete', '/notes/:id', ownerOrAdmin(Notes, 'AuthorId'));

rule('post', '/match-notes', submitting, stamp('AuthorId'));
rule('put', '/match-notes/:id', ownerOrAdmin(MatchNotes, 'AuthorId'));
rule('delete', '/match-notes/:id', ownerOrAdmin(MatchNotes, 'AuthorId'));
rule('post', '/match-notes/:id/like', submitting, stamp('UserId'));
rule('post', '/match-notes/:id/report', submitting, stamp('UserId'));

rule('get', '/matchLogs', admin);
rule('get', '/matchLogQuery', ownMatchLogQuery);
rule('get', '/matchLogs/:id', ownerOrAdmin(MatchLogs, 'AuthorId'));
rule('post', '/matchLogs', submitting, stamp('AuthorId'));
rule('put', '/matchLogs/:id', ownerOrAdmin(MatchLogs, 'AuthorId'));
rule('delete', '/matchLogs/:id', ownerOrAdmin(MatchLogs, 'AuthorId'));

rule('post', '/collections', submitting, stamp('OwnerId'));
rule('put', '/collections/:id', ownerOrAdmin(Collections, 'OwnerId'));

// The list route itself leaves out private gameplans that aren't the caller's.
rule('get', '/gameplans', maybeSignedIn);
rule('get', '/gameplans/:id', publicOrOwnGameplan);
rule('post', '/gameplans', submitting, stamp('OwnerId'));
rule('put', '/gameplans/:id', ownerOrAdmin(Gameplans, 'OwnerId'));
rule('delete', '/gameplans/:id', ownerOrAdmin(Gameplans, 'OwnerId'));

rule('post', '/tier-lists', submitting, stamp('OwnerId'), strip('_id', 'Views', 'Likes'));
rule('post', '/tier-lists/:id/like', submitting, stamp('userId'));
rule('post', '/tier-lists/:id/view', anonymousWrites);

// Player profile links. Approving, rejecting and linking directly are left to
// the admin-only default below.
rule('get', '/player-link-requests', ownLinkRequests);
rule('post', '/player-link-requests', submitting, stamp('AccountId'));
rule('delete', '/player-link-requests/:id', ownLinkRequests);
rule('delete', '/players/:id/account', ownerOrAdmin(Players, 'AccountId'));

// Everything else that writes is admin-only.
const READS = ['GET', 'HEAD', 'OPTIONS'];
access.use((req, res, next) => {
    if (req.accessChecked || READS.includes(req.method)) return next();
    runChecks(admin, req, res, next);
});

module.exports = access;
