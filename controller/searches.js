const Player = require('../models/players');
const Character = require('../models/characters');
const Game = require('../models/games');
const Creator = require('../models/creators');
const escapeRegex = require('../utils/escape-regex');

const PER_TYPE = 50;

// The best `PER_TYPE` matches by name, with exact ones always included.
async function findByName(Model, field, text, fields, sort) {
    const find = (pattern) => Model.find({ [field]: new RegExp(pattern, 'i') })
        .select(fields).sort(sort).limit(PER_TYPE).lean();
    const [exact, containing] = await Promise.all([text ? find(`^${text}$`) : [], find(text)]);
    const seen = new Set(exact.map((doc) => String(doc._id)));
    return [...exact, ...containing.filter((doc) => !seen.has(String(doc._id)))].slice(0, PER_TYPE);
}

// The search box tells results apart by their fields: Title is a game, Game a
// character, YoutubeUrl a creator, and anything else a player.
async function find(value) {
    const text = escapeRegex(typeof value === 'string' ? value.trim() : '');
    const [players, characters, games, creators] = await Promise.all([
        findByName(Player, 'Name', text, 'Name Slug', { MatchupAppearance: -1, _id: -1 }),
        findByName(Character, 'Name', text, 'Name Slug GameId', { Name: 1, _id: -1 }),
        findByName(Game, 'Title', text, 'Title Abbreviation', { Title: 1 }),
        findByName(Creator, 'Name', text, 'Name YoutubeUrl', { Name: 1 }),
    ]);
    const parents = await Game.find({ _id: { $in: characters.map((c) => c.GameId) } })
        .select('Title Abbreviation').lean();
    const gameById = new Map(parents.map((game) => [String(game._id), game]));
    characters.forEach((c) => { c.Game = [gameById.get(String(c.GameId))].filter(Boolean); });
    return [...games, ...characters, ...players, ...creators];
}

const search = async (req, res) => {
    try {
        res.send({ searchValues: await find(req.query.value) });
    } catch (err) {
        console.error('[search]', err.message);
        res.status(500).send({ success: false, message: 'Search failed. Please try again.' });
    }
};

module.exports = { getSearchValues: search, defaultSearch: search };
