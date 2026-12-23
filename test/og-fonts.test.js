// The share image fonts come from the repo and are a format satori can read.
const test = require('node:test');
const assert = require('node:assert');

const loadFonts = require('../utils/og-fonts');

test('both Roboto weights load from disk as TrueType', () => {
    const fonts = loadFonts();
    assert.deepStrictEqual(fonts.map((f) => [f.name, f.weight]), [['Roboto', 700], ['Roboto', 400]]);
    for (const font of fonts) {
        assert.strictEqual(font.data.readUInt32BE(0), 0x00010000, `weight ${font.weight} is not a TrueType file`);
    }
    assert.ok(!fonts[0].data.equals(fonts[1].data), 'bold and regular are the same file');
});
