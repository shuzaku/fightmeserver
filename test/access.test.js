// Checks the access rules against the real route table. No database, network or
// Firebase: tokens and documents are faked, and every controller is swapped for
// one that echoes the body it was given.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const express = require('express');

const id = (n) => String(n).padStart(24, '0');
const USER = { _id: id(1), Uid: 'uid-user', AccountType: 'Standard User' };
const OTHER = { _id: id(2), Uid: 'uid-other', AccountType: 'Standard User' };
const ADMIN = { _id: id(3), Uid: 'uid-admin', AccountType: 'admin' };
const DOC = id(9);
const MISSING = id(8);
const SHARED = id(7);

const TOKENS = {
    user: { uid: USER.Uid, email: 'u@example.test', email_verified: true },
    other: { uid: OTHER.Uid, email: 'o@example.test', email_verified: true },
    admin: { uid: ADMIN.Uid, email: 'a@example.test', email_verified: true },
    unverified: { uid: USER.Uid, email: 'u@example.test', email_verified: false },
    newcomer: { uid: 'uid-new', email: 'new@example.test', email_verified: false },
    stranger: { uid: 'uid-none', email: 'n@example.test', email_verified: true },
};

function fake(file, exports) {
    const filename = require.resolve(path.join('..', file));
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
fake('utils/firebase-admin', {
    isInitialised: () => true,
    verifyIdToken: async (token) => {
        if (!TOKENS[token]) throw new Error('bad token');
        return TOKENS[token];
    },
});

const query = (value) => ({ select: () => ({ lean: async () => value }) });
const Accounts = require('../models/accounts');
// Looks up by Uid, or by device token (which none of these accounts have).
Accounts.findOne = ({ Uid }) =>
    Uid ? query([USER, OTHER, ADMIN].find((a) => a.Uid === Uid) || null) : Promise.resolve(null);
for (const [file, field] of [
    ['collections', 'OwnerId'], ['gameplans', 'OwnerId'],
    ['match-logs', 'AuthorId'], ['match-notes', 'AuthorId'], ['notes', 'AuthorId'],
    ['players', 'AccountId'],
]) {
    require(`../models/${file}`).findById = (docId) =>
        query(docId === DOC ? { _id: DOC, [field]: USER._id }
            : docId === SHARED ? { _id: SHARED, [field]: USER._id, IsPublic: true } : null);
}

const routes = require('../routes');
const table = [];
let listGameplans = null;
routes.stack.forEach((mount, i) => {
    if (i === 0 || !mount.handle.stack) return; // 0 is the access router itself
    mount.handle.stack.filter((l) => l.route).forEach(({ route }) => {
        const last = route.stack[route.stack.length - 1];
        if (route.path === '/gameplans' && route.methods.get) listGameplans = last.handle;
        last.handle = (req, res) => res.json({ reached: true, body: req.body, query: req.query });
        Object.keys(route.methods).forEach((m) =>
            table.push({ method: m.toUpperCase(), path: route.path }));
    });
});

const app = express();
app.use(express.json());
app.use('/api', routes);
const server = http.createServer(app);
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', r)));
test.after(() => server.close());

async function call(method, url, token, body) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
}
const fill = (p) => p.replace(/:[A-Za-z0-9]+/g, DOC);
const writes = table.filter((r) => r.method !== 'GET');
const ownAuth = (r) => /^\/(auth|autostream)\//.test(r.path);

const USER_WRITES = [
    'POST /video-validate', 'POST /comboClip', 'POST /montages', 'POST /matches',
    'POST /matchLogMatch', 'POST /player', 'POST /tags', 'POST /creator',
    'POST /notes', 'POST /match-notes', 'POST /match-notes/:id/like',
    'POST /match-notes/:id/report', 'POST /matchLogs', 'POST /collections',
    'POST /gameplans', 'POST /tier-lists', 'POST /tier-lists/:id/like',
    'POST /player-link-requests',
];
const OWNER_WRITES = [
    'PUT /notes/:id', 'DELETE /notes/:id', 'PUT /match-notes/:id', 'DELETE /match-notes/:id',
    'PUT /matchLogs/:id', 'DELETE /matchLogs/:id', 'PUT /collections/:id',
    'PUT /gameplans/:id', 'DELETE /gameplans/:id', 'DELETE /players/:id/account',
];
const SPECIAL = ['DELETE /player-link-requests/:id', 'POST /accounts', 'PUT /accounts/:id', 'POST /tier-lists/:id/view'];
const key = (r) => `${r.method} ${r.path}`;

test('every rule names a real route', () => {
    const real = new Set(table.map(key));
    [...USER_WRITES, ...OWNER_WRITES, ...SPECIAL].forEach((k) => assert.ok(real.has(k), k));
    assert.ok(writes.length > 60, `only found ${writes.length} write routes`);
});

test('no write is reachable without a valid login', async () => {
    for (const r of writes) {
        if (key(r) === 'POST /tier-lists/:id/view') continue;
        for (const token of [undefined, 'forged']) {
            assert.equal((await call(r.method, fill(r.path), token)).status, 401, key(r));
        }
    }
});

test('unlisted writes are admin-only', async () => {
    const listed = new Set([...USER_WRITES, ...OWNER_WRITES, ...SPECIAL]);
    const rest = writes.filter((r) => !ownAuth(r) && !listed.has(key(r)));
    for (const r of rest) {
        assert.equal((await call(r.method, fill(r.path), 'user')).status, 403, key(r));
        assert.equal((await call(r.method, fill(r.path), 'admin')).data.reached, true, key(r));
    }
    ['PUT /players/:id', 'POST /tournaments', 'DELETE /games/:id', 'POST /mergePlayers/:player1Id/:player2Id']
        .forEach((k) => assert.ok(rest.some((r) => key(r) === k), k));
});

test('signed-in users can submit, unverified and unknown logins cannot', async () => {
    for (const k of USER_WRITES) {
        const [method, p] = k.split(' ');
        assert.equal((await call(method, fill(p), 'user')).data.reached, true, k);
        assert.equal((await call(method, fill(p), 'unverified')).data.code, 'email_unverified', k);
        assert.equal((await call(method, fill(p), 'stranger')).data.code, 'no_account', k);
    }
});

test('only the owner or an admin can change personal content', async () => {
    for (const k of OWNER_WRITES) {
        const [method, p] = k.split(' ');
        const claim = { OwnerId: OTHER._id, AuthorId: OTHER._id };
        assert.equal((await call(method, fill(p), 'user')).data.reached, true, k);
        assert.equal((await call(method, fill(p), 'admin')).data.reached, true, k);
        assert.equal((await call(method, fill(p), 'other', claim)).status, 403, k);
        assert.equal((await call(method, p.replace(':id', MISSING), 'user')).status, 404, k);
        assert.equal((await call(method, p.replace(':id', 'nope'), 'user')).status, 400, k);
    }
    const kept = await call('PUT', `/notes/${DOC}`, 'admin', { AuthorId: ADMIN._id });
    assert.equal(kept.data.body.AuthorId, USER._id);
});

test('identity fields in the body are ignored', async () => {
    const forged = {
        SubmittedBy: OTHER._id, AuthorId: OTHER._id, OwnerId: OTHER._id,
        UserId: OTHER._id, userId: OTHER._id,
    };
    for (const [url, field] of [
        ['/comboClip', 'SubmittedBy'], ['/video-validate', 'SubmittedBy'], ['/notes', 'AuthorId'],
        ['/matchLogs', 'AuthorId'], ['/collections', 'OwnerId'], ['/tier-lists', 'OwnerId'],
        [`/match-notes/${DOC}/like`, 'UserId'], [`/tier-lists/${DOC}/like`, 'userId'],
    ]) {
        assert.equal((await call('POST', url, 'user', forged)).data.body[field], USER._id, url);
    }
    const tierList = await call('POST', '/tier-lists', 'user', { Views: 999, Likes: [1] });
    assert.deepEqual([tierList.data.body.Views, tierList.data.body.Likes], [undefined, undefined]);
    const player = await call('POST', '/player', 'user', { Name: 'x', AccountId: USER._id });
    assert.equal(player.data.body.AccountId, undefined);
});

test('bulk creates are admin-only', async () => {
    for (const url of ['/matches?bulk=true', '/player?bulk=true']) {
        assert.equal((await call('POST', url, 'user')).status, 403, url);
        assert.equal((await call('POST', url, 'admin')).data.reached, true, url);
    }
});

test('accounts and match logs are private', async () => {
    const ownAccount = `/accounts/${USER.Uid}`;
    const ownLogs = `/matchLogQuery?queryName=AuthorId&queryValue=${USER._id}`;
    for (const url of [ownAccount, ownLogs, `/matchLogs/${DOC}`]) {
        assert.equal((await call('GET', url)).status, 401, url);
        assert.equal((await call('GET', url, 'other')).status, 403, url);
        assert.equal((await call('GET', url, 'user')).data.reached, true, url);
        assert.equal((await call('GET', url, 'admin')).data.reached, true, url);
    }
    for (const q of ['', '?queryName=Game&queryValue=x', `${ownLogs.slice(14)}&queryName=Game`,
        `?queryName=AuthorId,AuthorId&queryValue=${USER._id},${OTHER._id}`]) {
        assert.equal((await call('GET', `/matchLogQuery${q}`, 'user')).status, 403, q);
    }
    assert.equal((await call('GET', '/matchLogs', 'user')).status, 403);
    assert.equal((await call('GET', '/video-validate', 'user')).status, 403);
    assert.equal((await call('PUT', `/accounts/${USER._id}`, 'user')).data.reached, true);
    assert.equal((await call('PUT', `/accounts/${USER._id}`, 'other')).status, 403);
});

test('notes are private', async () => {
    assert.equal((await call('GET', '/notes', 'user')).status, 403);
    assert.equal((await call('GET', '/notes', 'admin')).data.reached, true);
    for (const url of ['/notes', '/noteQuery', `/notes/${DOC}`]) {
        assert.equal((await call('GET', url)).status, 401, url);
    }
    assert.equal((await call('GET', `/notes/${DOC}`, 'other')).status, 403);
    assert.equal((await call('GET', `/notes/${DOC}`, 'user')).data.reached, true);

    // Whatever is asked for, the caller's own id is the first condition.
    for (const [q, names, values] of [
        ['', 'AuthorId', OTHER._id],
        [`?queryName=Id&queryValue=${DOC}`, 'AuthorId,Id', `${OTHER._id},${DOC}`],
        [`?queryName=AuthorId&queryValue=${USER._id}`, 'AuthorId,AuthorId', `${OTHER._id},${USER._id}`],
        ['?queryName=Type,Heading&queryValue=Game', 'AuthorId,Type,Heading', `${OTHER._id},Game`],
        ['?queryName=Type&queryName=Id&queryValue=x', 'AuthorId', OTHER._id],
    ]) {
        const { query: got } = (await call('GET', `/noteQuery${q}`, 'other')).data;
        assert.deepEqual([got.queryName, got.queryValue], [names, values], q);
    }
});

test('gameplans are visible to their owner unless public', async () => {
    const own = `/gameplans/${DOC}`;
    assert.equal((await call('GET', own)).status, 401);
    assert.equal((await call('GET', own, 'other')).status, 403);
    assert.equal((await call('GET', own, 'user')).data.reached, true);
    assert.equal((await call('GET', own, 'admin')).data.reached, true);
    assert.equal((await call('GET', `/gameplans/${SHARED}`)).data.reached, true);
    assert.equal((await call('GET', `/gameplans/${SHARED}`, 'other')).data.reached, true);
    assert.equal((await call('GET', '/gameplans/nope')).status, 400);
    assert.equal((await call('GET', '/gameplans')).data.reached, true);
    assert.equal((await call('GET', '/gameplans', 'forged')).status, 401);

    let filter;
    require('../models/gameplans').find = (f) => {
        filter = f;
        return { sort: () => ({ select: () => ({ lean: async () => [] }) }) };
    };
    const res = { json() {} };
    await listGameplans({ query: { ownerId: USER._id } }, res);
    assert.deepEqual(filter.$or, [{ IsPublic: true }]);
    await listGameplans({ query: { ownerId: 'junk' }, account: OTHER }, res);
    assert.deepEqual(filter.$or, [{ IsPublic: true }, { OwnerId: OTHER._id }]);
});

test('link requests are always for the caller, and only admins decide', async () => {
    const claim = { AccountId: OTHER._id, PlayerId: DOC };
    assert.equal((await call('POST', '/player-link-requests', 'user', claim)).data.body.AccountId, USER._id);
    const asOther = `accountId=${OTHER._id}&playerId=${DOC}`;
    const got = await call('GET', `/player-link-requests?${asOther}`, 'user');
    assert.equal(got.data.query.accountId, USER._id);
    const cancel = await call('DELETE', `/player-link-requests/${DOC}?${asOther}`, 'user');
    assert.equal(cancel.data.query.accountId, USER._id);
    assert.equal((await call('GET', `/player-link-requests?${asOther}`)).status, 401);

    for (const q of ['status=pending', 'status[]=pending']) {
        assert.equal((await call('GET', `/player-link-requests?${q}`, 'user')).status, 403);
        assert.equal((await call('GET', `/player-link-requests?${q}`, 'admin')).data.reached, true);
    }
    for (const p of [`/player-link-requests/${DOC}/approve`, `/player-link-requests/${DOC}/reject`, `/players/${DOC}/account`]) {
        assert.equal((await call('PUT', p, 'user', claim)).status, 403, p);
        assert.equal((await call('PUT', p, 'admin', claim)).data.reached, true, p);
    }
});

test('authorizing a device needs a verified email, and self-linking is gone', async () => {
    const res = await call('POST', '/auth/device/authorize', 'unverified');
    assert.deepEqual([res.status, res.data.code], [403, 'email_unverified']);
    assert.equal((await call('POST', '/auth/device/authorize', 'user')).data.reached, true);
    assert.ok(!table.some((r) => r.path === '/auth/linkedPlayer'));
    assert.equal((await call('PUT', '/auth/linkedPlayer', 'user', { playerId: DOC })).status, 404);
});

test('other reads and tier list views stay public', async () => {
    const guarded = ['/accounts/:id', '/matchLogs', '/matchLogQuery', '/matchLogs/:id', '/video-validate',
        '/notes', '/noteQuery', '/notes/:id', '/gameplans/:id', '/player-link-requests'];
    const reads = table.filter((r) => r.method === 'GET' && !ownAuth(r) && !guarded.includes(r.path));
    assert.ok(reads.length > 60);
    for (const r of reads) {
        assert.equal((await call('GET', fill(r.path))).data.reached, true, r.path);
    }
    assert.equal((await call('POST', `/tier-lists/${DOC}/view`)).data.reached, true);
    assert.equal((await call('GET', `/mergePlayers/${DOC}/${MISSING}`)).status, 404);
});

test('sign-up takes identity from the login and never grants admin', async () => {
    const mailer = require('nodemailer');
    const createTransport = mailer.createTransport;
    let sent = [];
    let mailFault = null;
    // Builds the real message without connecting to a mail server.
    mailer.createTransport = () => ({
        sendMail: async (mail) => {
            if (mailFault) throw mailFault;
            const info = await createTransport({ streamTransport: true, buffer: true }).sendMail(mail);
            sent.push({ envelope: info.envelope, raw: info.message.toString() });
        },
    });
    process.env.SMTP_USERNAME = 'sender@example.test';
    const settled = () => new Promise((resolve) => setTimeout(resolve, 100));
    let saved = null;
    Accounts.prototype.save = async function () { saved = this; return this; };
    const { addAccount } = require('../service/accounts-service');
    const claim = { DisplayName: 'New', Email: 'fake@example.test', Uid: ADMIN.Uid, AccountType: 'admin' };

    assert.equal((await call('POST', '/accounts', 'newcomer', claim)).data.reached, true);
    await addAccount(claim, TOKENS.newcomer);
    assert.deepEqual([saved.Uid, saved.Email, saved.AccountType],
        ['uid-new', 'new@example.test', 'Standard User']);
    await settled();
    assert.equal(sent.length, 1, 'the admin is told about a new account');
    assert.equal(sent[0].envelope.from, 'sender@example.test');
    assert.match(sent[0].raw, /New signed up with email new@example\.test/);
    assert.doesNotMatch(sent[0].raw, /text\/html/);

    mailFault = new Error('mail server down');
    assert.equal((await addAccount(claim, TOKENS.newcomer)).success, true, 'an email fault must not fail the sign-up');
    await settled();
    mailFault = null;
    sent = [];

    saved = null;
    await addAccount(claim, TOKENS.user);
    assert.equal(saved, null, 'an existing login must not get a second account');
    await settled();
    assert.equal(sent.length, 0);
});
