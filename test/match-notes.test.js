// Match notes are shown to other users as HTML, so nothing that can run code
// may be saved. No database: the model's save and lookup are faked.
const test = require('node:test');
const assert = require('node:assert');
const { cleanNoteHtml } = require('../utils/clean-note-html');
const MatchNote = require('../models/match-notes');
const notes = require('../controller/match-notes');

const ID = '000000000000000000000001';
const ATTACKS = [
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '<svg onload=alert(1)><circle/></svg>',
    '<svg><animate attributeName=href values="javascript:alert(1)"/></svg>',
    '<iframe src="javascript:alert(1)"></iframe>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="java&#10;script:alert(1)">x</a>',
    '<a href=" &#1;javascript:alert(1)">x</a>',
    '<a href="data:text/html,<script>alert(1)</script>">x</a>',
    '<p onclick="alert(1)" style="position:fixed;inset:0">x</p>',
    '<math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
    '<textarea></textarea/><img src=x onerror=alert(1)>',
    '<form action="javascript:alert(1)"><button>x</button></form>',
    '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
    '<p class="v-overlay">x</p>',
];
const HARMLESS = /^(?:[^<>]|<\/?(?:p|br|strong|b|em|i|u|s|span|ul|ol|li|h[1-6]|blockquote|pre|code)(?: \/)?>|<li class="ql-indent-\d">|<a(?: href="(?:https?:|mailto:)[^"<>]*")? target="_blank" rel="noopener noreferrer nofollow">|<\/a>)*$/;

const reply = () => {
    const res = { code: 200 };
    res.status = (code) => { res.code = code; return res; };
    res.send = (body) => { res.body = body; return res; };
    return res;
};

test('attacks are stripped', () => {
    ATTACKS.forEach((html) => assert.match(cleanNoteHtml(html), HARMLESS, html));
    [undefined, null, 5, {}, ['<script>']].forEach((v) => assert.equal(cleanNoteHtml(v), ''));
});

test('everything the editor produces is kept', () => {
    const html = '<p><strong>a</strong> <em>b</em> <u>c</u><br /></p>'
        + '<ol><li>1</li><li class="ql-indent-1">2</li></ol><ul><li>x &amp; y &lt; z</li></ul>';
    assert.equal(cleanNoteHtml(html), html);
    assert.equal(cleanNoteHtml('<a href="https://x.test/?a=1&amp;b=2">x</a>'),
        '<a href="https://x.test/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow">x</a>');
});

test('notes are cleaned when added and edited', async () => {
    const settled = () => new Promise(setImmediate);
    let saved = null;
    MatchNote.prototype.save = async function () { saved = this; return this; };
    const Content = '<p>ok</p><img src=x onerror=alert(1)>';
    notes.addMatchNote({ body: { MatchId: ID, AuthorId: ID, Content } }, reply());
    assert.equal(saved.Content, '<p>ok</p>');

    const existing = new MatchNote({ MatchId: ID, AuthorId: ID, Content: 'old' });
    MatchNote.findById = async () => existing;
    notes.updateMatchNote({ params: { id: ID }, body: { Content } }, reply());
    await settled();
    assert.equal(existing.Content, '<p>ok</p>');
    notes.updateMatchNote({ params: { id: ID }, body: { IsPinned: true } }, reply());
    await settled();
    assert.equal(existing.IsPinned, true);
    assert.equal(existing.Content, '<p>ok</p>');

    saved = null;
    for (const [fn, req] of [
        [notes.addMatchNote, { body: { MatchId: ID, AuthorId: ID, Content: '<script>x</script>' } }],
        [notes.updateMatchNote, { params: { id: ID }, body: { Content: '<img src=x>' } }],
    ]) {
        const res = reply();
        fn(req, res);
        await settled();
        assert.equal(res.code, 400);
    }
    assert.equal(saved, null);
});
