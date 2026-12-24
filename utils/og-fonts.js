// Fonts for the share preview images, kept in the repo so they do not depend
// on a font URL that can disappear. satori reads ttf and woff, not woff2.
//
// Roboto: github.com/googlefonts/roboto-2 (Apache 2.0, assets/fonts/LICENSE).
// Noto: the @fontsource npm packages (OFL 1.1, assets/fonts/LICENSE-Noto).
// satori falls back to these, in order, for characters Roboto doesn't have.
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
            { name: 'Noto Sans JP', data: read('NotoSansJP-Bold.woff'), weight: 700, style: 'normal' },
            { name: 'Noto Sans SC', data: read('NotoSansSC-Bold.woff'), weight: 700, style: 'normal' },
            { name: 'Noto Sans KR', data: read('NotoSansKR-Bold.woff'), weight: 700, style: 'normal' },
            { name: 'Noto Sans Symbols 2', data: read('NotoSansSymbols2-Regular.woff'), weight: 400, style: 'normal' },
        ];
    }
    return fonts;
}

// Emoji have no outline font, so they would be drawn as empty boxes.
const EMOJI = /[\p{Emoji_Presentation}\p{Regional_Indicator}\u200d\ufe0f]/gu;

/** A name with the emoji taken out, unless there is nothing else in it. */
function drawable(name) {
    return name.replace(EMOJI, '').replace(/\s+/g, ' ').trim() || name;
}

module.exports = loadFonts;
module.exports.drawable = drawable;
