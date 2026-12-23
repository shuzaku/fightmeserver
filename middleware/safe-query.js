// Several routes build a database filter from ?queryName=, ?queryValue= and
// ?sort=. Names starting with $ are database operators ($where even runs
// code), and ?a[$gt]= style parameters turn into operator objects, so only plain
// text values and plain field names get through.
const FIELDS = /^[A-Za-z0-9_., ]*$/;

module.exports = function safeQuery(req, res, next) {
    const { queryName, sort } = req.query;
    const ok = Object.values(req.query).every((v) => typeof v === 'string')
        && FIELDS.test(queryName || '') && FIELDS.test(sort || '');
    if (ok) return next();
    res.status(400).json({ success: false, code: 'bad_query', message: 'Invalid query.' });
};
