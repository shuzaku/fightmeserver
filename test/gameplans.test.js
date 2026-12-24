// Saving a gameplan keeps everything the editor sends, on the real model and
// routes with the database stubbed out.
const test = require('node:test');
const assert = require('node:assert');
const { ObjectId } = require('mongoose').Types;

const Gameplans = require('../models/gameplans');
const router = require('../routes/gameplans');

const docs = [];
Gameplans.prototype.save = async function () {
    const err = this.validateSync();
    if (err) throw err;
    if (!docs.includes(this)) docs.push(this);
    return this;
};
Gameplans.findById = async (id) => docs.find((d) => String(d._id) === String(id)) || null;

const route = (method, path) => router.stack
    .find(({ route: r }) => r.path === path && r.methods[method]).route.stack.pop().handle;
const [create, update] = [route('post', '/gameplans'), route('put', '/gameplans/:id')];
async function call(fn, body, id) {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = JSON.parse(JSON.stringify(b)); } };
    await fn({ body, params: { id } }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    return res.body;
}
const id = () => String(new ObjectId());

test('the opponent, sides and inputs are saved', async () => {
    const plan = {
        Name: 'Plan', CharacterId: id(), Character2Id: id(), GameId: id(), OwnerId: id(),
        Nodes: [
            { id: 'a', moveId: id(), moveName: '5P', player: 2, x: 1, y: 2 },
            { id: 'b', type: 'input', notation: '236', label: 'QCF', x: 3, y: 4 },
        ],
    };
    const saved = await call(create, plan);
    assert.equal(saved.Character2Id, plan.Character2Id);
    assert.equal(saved.Nodes[0].player, 2);
    assert.deepEqual([saved.Nodes[1].notation, saved.Nodes[1].label], ['236', 'QCF']);

    const change = { GameId: id(), CharacterId: id(), Character2Id: id() };
    const changed = await call(update, change, saved._id);
    for (const key of Object.keys(change)) assert.equal(changed[key], change[key], key);
    assert.equal((await call(update, { Name: 'New' }, saved._id)).Character2Id, change.Character2Id);
    assert.equal((await call(update, { Character2Id: null }, saved._id)).Character2Id, null);
    assert.equal((await call(create, { ...plan, Character2Id: null })).Character2Id, undefined);
});
