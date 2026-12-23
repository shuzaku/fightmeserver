// Roboto for the share preview images, kept in the repo so they do not depend
// on a font URL that can disappear. Source: github.com/googlefonts/roboto-2
// (Apache 2.0, see assets/fonts/LICENSE). satori reads ttf and woff, not woff2.
const fs = require('fs');
const path = require('path');

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const read = (file) => fs.readFileSync(path.join(FONT_DIR, file));

let fonts = null;

function loadFonts() {
    if (!fonts) {
        fonts = [
            { name: 'Roboto', data: read('Roboto-Bold.ttf'),    weight: 700, style: 'normal' },
            { name: 'Roboto', data: read('Roboto-Regular.ttf'), weight: 400, style: 'normal' },
        ];
    }
    return fonts;
}

module.exports = loadFonts;
