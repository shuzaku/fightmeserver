var PlayerRating = require("../models/player-ratings");
var ObjectId = require('mongoose').Types.ObjectId;

function safeObjectId(value) {
    if (!value || value === 'null' || value === 'undefined' || value === '') {
        return null;
    }
    try {
        if (typeof value === 'string' && /^[0-9a-fA-F]{24}$/.test(value)) {
            return new ObjectId(value);
        }
        return null;
    } catch (e) {
        return null;
    }
}

// Minimum rated sets before a player appears on the leaderboard. The
// conservative rating (Rating - k*RD) alone doesn't fix the 1-set problem:
// Glicko-2 can hand a player a 2200+ rating off a single upset, and no
// realistic k claws that back — a k big enough to bury them also flattens
// everyone else. A hard participation floor is the standard fix, and the
// season power ranking already does the same thing via
// SEASON_MIN_QUALIFYING_TOURNAMENTS. Ratings are still computed and stored
// for everyone; this only gates the ranked list. Individual player pages
// (getPlayerRating) are deliberately NOT filtered.
var DEFAULT_MIN_RATED_SETS = 10;

function minRatedSets() {
    var raw = process.env.LEADERBOARD_MIN_RATED_SETS;
    if (raw == null || raw === '') return DEFAULT_MIN_RATED_SETS;
    var parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MIN_RATED_SETS;
}

// Leaderboard for one game — Glicko-2 ratings computed by
// MicroServices/ranking-service. Sorted by ConservativeRating (Rating minus
// a multiple of RD — see that service's src/config/conservative-rating.js),
// not raw Rating, so a barely-proven player with one big win and a huge RD
// doesn't briefly outrank a well-established one. Raw Rating is still
// returned per row for display.
function getLeaderboard(gameId, options) {
    return new Promise((resolve, reject) => {
        var gameIdObj = safeObjectId(gameId);
        if (!gameIdObj) {
            resolve({ ratings: [], total: 0, minRatedSets: minRatedSets() });
            return;
        }

        var limit = Math.min(parseInt((options && options.limit) || 50, 10) || 50, 100);
        var page = Math.max(parseInt((options && options.page) || 1, 10) || 1, 1);
        var skip = (page - 1) * limit;

        var min = minRatedSets();
        var query = { GameId: gameIdObj };
        if (min > 0) {
            query.MatchesRated = { $gte: min };
        }

        Promise.all([
            PlayerRating.find(query)
                .sort({ ConservativeRating: -1 })
                .skip(skip)
                .limit(limit)
                .populate('PlayerId', 'Name ImageUrl Slug')
                .lean(),
            PlayerRating.countDocuments(query),
        ])
            .then(([ratings, total]) => {
                resolve({ ratings: ratings, total: total, minRatedSets: min });
            })
            .catch(reject);
    });
}

// A single player's rating for one game (used by player pages).
function getPlayerRating(playerId, gameId) {
    return new Promise((resolve, reject) => {
        var playerIdObj = safeObjectId(playerId);
        var gameIdObj = safeObjectId(gameId);
        if (!playerIdObj || !gameIdObj) {
            resolve(null);
            return;
        }

        PlayerRating.findOne({ PlayerId: playerIdObj, GameId: gameIdObj })
            .lean()
            .then(resolve)
            .catch(reject);
    });
}

module.exports = { getLeaderboard, getPlayerRating };
