// Makes user text safe inside a RegExp: it matches literally, so it can't be
// used to run a slow pattern over the whole collection.
module.exports = function escapeRegex(value) {
    return String(value).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};
