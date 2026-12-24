// The page crawlers get for /p/<slug>, with the database stubbed out.
const test = require('node:test');
const assert = require('node:assert');

const Player = require('../models/players');
const Match = require('../models/matches');
const prerender = require('../middleware/prerender');

const PLAYERS = ['tokido-3914', 'Itazan-2026', 'buffalo soldier-3766', 'kit/kitto-6449', 'kei.b-9056']
    .map((Slug, i) => ({ _id: `64814f204f289a00000000${10 + i}`, Name: `Name of ${Slug}`, Slug }));

Player.findOne = async ({ Slug }) =>
    PLAYERS.find((p) => (Slug instanceof RegExp ? Slug.test(p.Slug) : Slug === p.Slug)) || null;
Player.findById = async (id) => PLAYERS.find((p) => p._id === String(id)) || null;
Match.countDocuments = async () => 3;

const crawl = (path) => new Promise((resolve, reject) => {
    const res = { setHeader() {}, set() { return res; }, status() { return res; }, type() { return res; }, send: resolve, end: resolve };
    prerender({ method: 'GET', path, headers: { 'user-agent': 'Googlebot/2.1' } }, res, () => reject(new Error('skipped')));
});

test('sitemap links reach their player, whatever the slug contains', async () => {
    for (const { Slug, Name } of PLAYERS) {
        const path = `/p/${encodeURIComponent(Slug.toLowerCase())}`;
        const html = await crawl(path);
        assert.ok(html.includes(Name), `${path} should show ${Name}`);
        assert.ok(html.includes(`https://fighters-edge.com${path}`), `${path} should be its own address`);
    }
});

test('unknown, malformed and pattern-like slugs get the generic page', async () => {
    for (const path of ['/p/nobody-0000', '/p/%E0%A4%A', '/p/.*', '/p/keixb-9056']) {
        assert.doesNotMatch(await crawl(path), /Name of/, path);
    }
});
