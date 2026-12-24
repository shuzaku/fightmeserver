// The share image fonts come from the repo and can draw our players' names.
const test = require('node:test');
const assert = require('node:assert');

const loadFonts = require('../utils/og-fonts');

const { drawable } = loadFonts;

// satori's WebAssembly is still being optimised in the background, and Node on
// Windows crashes if --test-force-exit lands in the middle of that.
test.after(() => new Promise((done) => setTimeout(done, 1000)));

test('both Roboto weights load from disk as TrueType', () => {
    const fonts = loadFonts().filter((f) => f.name === 'Roboto');
    assert.deepStrictEqual(fonts.map((f) => f.weight), [700, 400]);
    for (const font of fonts) {
        assert.strictEqual(font.data.readUInt32BE(0), 0x00010000, `weight ${font.weight} is not a TrueType file`);
    }
    assert.ok(!fonts[0].data.equals(fonts[1].data), 'bold and regular are the same file');
    assert.strictEqual(loadFonts()[0].name, 'Roboto');
});

test('names in other scripts are drawn, not left as boxes', async () => {
    const satori = (await import('satori')).default;
    // satori asks for help with any character none of the fonts can draw.
    const missing = async (name) => {
        const asked = [];
        await satori(
            { type: 'div', props: { style: { display: 'flex', fontFamily: 'Roboto', fontWeight: 700 }, children: name } },
            { width: 1200, height: 630, fonts: loadFonts(), loadAdditionalAsset: async (_, text) => { asked.push(text); return []; } }
        );
        return asked.join('');
    };
    for (const name of ['Tokido', 'ウメハラ', 'かずのこ', '二代目幻影人', '一只黑猫', '한국', 'DarkNесro', 'J☆K', '▼▲ ▰']) {
        assert.strictEqual(await missing(name), '', name);
    }
    assert.notStrictEqual(await missing('😱'), '', 'the check itself notices a missing character');
});

test('emoji are taken out of names', () => {
    assert.strictEqual(drawable('don demarco 🇺🇸'), 'don demarco');
    assert.strictEqual(drawable('russels 2026 🔥 tetsu'), 'russels 2026 tetsu');
    assert.strictEqual(drawable('J☆K #1'), 'J☆K #1');
    assert.strictEqual(drawable('😱'), '😱');
});
