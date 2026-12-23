// Request limits, query checks and the short cache, on a small app with no
// database behind it.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const http = require('node:http');

const clientIp = require('../utils/client-ip');
const escapeRegex = require('../utils/escape-regex');
const limits = require('../middleware/limits');
const safeQuery = require('../middleware/safe-query');
const { shortCache, clear, cachedChars } = require('../middleware/short-cache');

let answers = 0;
let reply = () => ({ n: answers });
const app = express();
app.use('/api', limits.general, limits.heavy, safeQuery, shortCache, (req, res) => {
    answers += 1;
    if (req.query.fail) return res.status(500).send({ fail: true });
    res.send(reply());
});
const server = http.createServer(app);
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', r)));
test.after(() => server.close());

const get = (path, ip, method = 'GET') => fetch(`http://127.0.0.1:${server.address().port}/api${path}`,
    { method, headers: { 'Fly-Client-IP': ip } });
const until429 = async (path, ip, max) => {
    for (let i = 0; i < max; i += 1) {
        const res = await get(path, ip);
        await res.arrayBuffer();
        if (res.status === 429) return i;
    }
    return max;
};

test('the real visitor is used, and only Cloudflare is believed about it', () => {
    const from = (headers) => clientIp({ headers, socket: { remoteAddress: 'socket' } });
    assert.equal(from({ 'fly-client-ip': '104.16.0.9', 'cf-connecting-ip': '198.51.100.7' }), '198.51.100.7');
    assert.equal(from({ 'fly-client-ip': '2606:4700::1', 'cf-connecting-ip': '198.51.100.7' }), '198.51.100.7');
    assert.equal(from({ 'fly-client-ip': '203.0.113.5', 'cf-connecting-ip': '198.51.100.7' }), '203.0.113.5');
    assert.equal(from({ 'fly-client-ip': '104.16.0.9', 'cf-connecting-ip': 'junk' }), '104.16.0.9');
    assert.equal(from({ 'cf-connecting-ip': '198.51.100.7' }), 'socket');
});

test('heavy and overall limits apply per visitor', async () => {
    assert.equal(await until429('/search?value=a', '203.0.113.1', 300), 200);
    assert.equal((await get('/match/1', '203.0.113.1')).status, 200, 'light reads still work');
    assert.equal((await get('/search?value=a', '203.0.113.2')).status, 200, 'others are unaffected');
    assert.equal(await until429('/match/1', '203.0.113.3', 1100), 1000);
    const res = await get('/match/1', '203.0.113.3');
    assert.equal((await res.json()).code, 'rate_limited');
    assert.ok(res.headers.get('retry-after'));
});

test('operators cannot get in through the query string', async () => {
    const ip = '203.0.113.10';
    for (const q of ['queryName=$where&queryValue=1', 'queryName=Name,$where&queryValue=a,b', 'queryValue[$gt]=',
        'queryName[]=Name', 'sort=$where', 'game[$ne]=1', 'queryName=%24where', 'value=a&value=b']) {
        assert.equal((await get(`/playerQuery?${q}`, ip)).status, 400, q);
    }
    for (const q of ['queryName=Name&queryValue=$money', 'queryName=GameId,PlayerSlug&queryValue=1,a-b',
        'sort=EventDate%20desc', 'value=C.%20Viper%20(SF6)', '']) {
        assert.equal((await get(`/playerQuery?${q}`, ip)).status, 200, q);
    }
});

test('search text is matched literally', () => {
    assert.ok(new RegExp(escapeRegex('(a+)+$')).test('x(a+)+$'));
    assert.ok(!new RegExp(escapeRegex('.*')).test('abc'));
    assert.equal(escapeRegex('a'.repeat(5000)).length, 100);
});

test('big lists are cached until something is saved', async () => {
    const ip = '203.0.113.20';
    const n = async (path) => (await (await get(path, ip)).json()).n;
    clear();
    const first = await n('/players');
    assert.equal(await n('/players'), first);
    assert.notEqual(await n('/players?limit=5'), first);
    assert.notEqual(await n('/players/1'), await n('/players/1'));
    await get('/players?fail=1', ip, 'POST');
    assert.equal(await n('/players'), first, 'a failed save changes nothing');
    await get('/player', ip, 'POST');
    assert.notEqual(await n('/players'), first);
    assert.equal((await get('/tournaments?fail=1', ip)).status, 500);
    assert.equal((await get('/tournaments?fail=1', ip)).headers.get('x-cache'), null);
});

test('the cache cannot be filled without limit', async () => {
    clear();
    reply = () => ({ big: 'x'.repeat(3 * 1000 * 1000) });
    for (let i = 0; i < 12; i += 1) await (await get(`/players?x=${i}`, '203.0.113.30')).arrayBuffer();
    assert.ok(cachedChars() <= 20 * 1000 * 1000 && cachedChars() > 0);
    clear();
});
