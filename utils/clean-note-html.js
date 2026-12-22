const sanitizeHtml = require('sanitize-html');

// Match notes are HTML from a rich-text editor and are shown to other users.
// Only basic formatting survives; everything else, including any attribute
// that could run code or load something, is dropped. The site cleans them again
// before display (src/utils/clean-note-html.js there); keep the lists in step.
const OPTIONS = {
    allowedTags: [
        'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'span', 'ul', 'ol', 'li',
        'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code',
    ],
    allowedAttributes: { a: ['href', 'target', 'rel'] },
    // The editor marks nested list items with these.
    allowedClasses: { li: ['ql-indent-*'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
        a: sanitizeHtml.simpleTransform('a', {
            target: '_blank',
            rel: 'noopener noreferrer nofollow',
        }),
    },
};

function cleanNoteHtml(html) {
    return typeof html === 'string' ? sanitizeHtml(html, OPTIONS).trim() : '';
}

module.exports = { cleanNoteHtml };
