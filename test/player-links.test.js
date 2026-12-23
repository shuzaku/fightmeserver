// The whole request -> review -> link -> unlink flow, on real models with the
// database swapped for in-memory lists.
const test = require('node:test');
const assert = require('node:assert');

const Account = require('../models/accounts');
const Player = require('../models/players');
const Request = require('../models/player-link-requests');
const links = require('../controller/player-link-requests');
const { getSession } = require('../service/device-auth-service');

const stores = new Map([[Account, []], [Player, []], [Request, []]]);
const same = (value, want) => (Array.isArray(value)
    ? value.some((v) => String(v) === String(want))
    : String(value) === String(want));
const matches = (doc, filter) => Object.entries(filter).every(([k, v]) =>
    (k === '$or' ? v.some((f) => matches(doc, f)) : same(doc.get(k), v)));

for (const [Model, docs] of stores) {
    const find = (filter) => docs.find((d) => matches(d, filter)) || null;
    // Works as a promise, a callback, or a select().lean() chain.
    const result = (value, done) => {
        if (done) return done(null, value);
        const p = Promise.resolve(value);
        p.select = () => p; p.lean = () => p; p.populate = () => p;
        return p;
    };
    Model.findOne = (f, done) => result(find(f), done);
    Model.findById = (id, done) => result(find({ _id: id }), done);
    Model.exists = async (f) => Boolean(find(f));
    Model.countDocuments = async (f) => docs.filter((d) => matches(d, f)).length;
    Model.deleteOne = async (f) => { docs.splice(docs.indexOf(find(f)), 1); };
    Model.updateOne = async (f, u) => { const d = find(f); if (d) d.set(u.$set); };
    Model.updateMany = async (f, u) => docs.filter((d) => matches(d, f)).forEach((d) => {
        if (u.$set) d.set(u.$set);
        if (u.$pull) Object.entries(u.$pull).forEach(([k, v]) => d[k].pull(v));
    });
    Model.prototype.save = async function (done) {
        const err = this.validateSync();
        if (err) throw err;
        if (!docs.includes(this)) docs.push(this);
        if (done) return done(null, this);
        return this;
    };
}

const account = (name) => new Account({ DisplayName: name, Email: `${name}@example.test`, AccountType: 'Standard User' }).save();
const player = (name) => new Player({ Name: name }).save();
async function run(fn, req) {
    const res = { code: 200, status(c) { this.code = c; return this; }, send(b) { this.body = b; return this; } };
    await fn({ params: {}, query: {}, body: {}, ...req }, res);
    return res;
}
const ask = (a, p) => run(links.createRequest, { body: { AccountId: String(a._id), PlayerId: String(p._id) } });
const decide = (fn, r, body) => run(fn, { params: { id: String(r._id) }, body });
const unlink = (p) => run(links.unlink, { params: { id: String(p._id) } });
const held = (a) => a.LinkedPlayerIds.map(String);

test.beforeEach(() => stores.forEach((docs) => { docs.length = 0; }));

test('asking links nothing until an admin approves', async () => {
    const a = await account('a'); const p = await player('P');
    const asked = await ask(a, p);
    assert.equal(asked.body.request.Status, 'pending');
    assert.equal(p.AccountId, null);
    assert.deepEqual(held(a), []);
    assert.equal(String((await ask(a, p)).body.request._id), String(asked.body.request._id));

    assert.equal((await decide(links.approveRequest, asked.body.request)).body.success, true);
    assert.equal(String(p.AccountId), String(a._id));
    assert.deepEqual(held(a), [String(p._id)]);
    assert.equal((await decide(links.approveRequest, asked.body.request)).code, 400);
});

test('a player can only be linked to one account', async () => {
    const a = await account('a'); const b = await account('b'); const p = await player('P');
    const [ra, rb] = [(await ask(a, p)).body.request, (await ask(b, p)).body.request];
    await decide(links.approveRequest, ra);
    assert.equal((await decide(links.approveRequest, rb)).code, 400);
    assert.equal(rb.Status, 'rejected');
    assert.equal(String(p.AccountId), String(a._id));
    assert.equal((await ask(b, p)).code, 400);
    const direct = await run(links.linkDirectly, { params: { id: String(p._id) }, body: { AccountId: String(b._id) } });
    assert.equal(direct.code, 409);
});

test('older links stored only on the account still count', async () => {
    const a = await account('a'); const b = await account('b'); const p = await player('P');
    a.LinkedPlayerIds.push(p._id);
    assert.equal((await ask(b, p)).code, 400);
    assert.deepEqual(held(a), [String(p._id)]);
});

test('rejected and unlinked players can be asked for again', async () => {
    const a = await account('a'); const p = await player('P');
    const r = (await ask(a, p)).body.request;
    await decide(links.rejectRequest, r, { RejectionNote: 'Need proof' });
    assert.deepEqual([r.Status, r.RejectionNote, p.AccountId], ['rejected', 'Need proof', null]);
    assert.equal((await ask(a, p)).body.request.Status, 'pending');
    await decide(links.approveRequest, r);
    await unlink(p);
    assert.equal(p.AccountId, null);
    assert.deepEqual(held(a), []);
    assert.equal((await ask(a, p)).body.request.Status, 'pending');
});

test('requests are capped, checked and only cancelled by their owner', async () => {
    const a = await account('a'); const b = await account('b');
    let last;
    for (let i = 0; i < 5; i++) last = (await ask(a, await player(`P${i}`))).body.request;
    const extra = await player('extra');
    assert.equal((await ask(a, extra)).code, 429);
    const cancel = (who) => run(links.cancelRequest, { params: { id: String(last._id) }, query: { accountId: String(who._id) } });
    assert.equal((await cancel(b)).code, 403);
    assert.equal((await cancel(a)).body.success, true);
    assert.equal((await ask(a, extra)).body.request.Status, 'pending');
    for (const PlayerId of [undefined, 'x', { $ne: null }]) {
        assert.equal((await run(links.createRequest, { body: { AccountId: String(a._id), PlayerId } })).code, 400);
    }
    assert.equal((await ask(a, { _id: 'f'.repeat(24) })).code, 404);
});

test('AutoStream sees an approved link on a standard account', async () => {
    const a = await account('a'); const p = await player('P');
    await decide(links.approveRequest, (await ask(a, p)).body.request);
    Account.findById = () => ({ populate() { return this; }, then: (ok) => ok({ LinkedPlayerId: null, LinkedPlayerIds: [p] }) });
    const session = await getSession(a);
    assert.equal(session.linkedPlayer.id, String(p._id));
    assert.equal(session.linkedPlayers.length, 1);
});
