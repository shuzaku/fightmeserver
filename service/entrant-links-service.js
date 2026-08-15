// Linking an unresolved start.gg identity to a Fighters-Edge player.
//
// The ranking services key a competitor by identity (see
// MicroServices/ranking-service/src/matching/entrant-identity.js):
//   PlayerId set          -> "player:<id>"    — a real profile
//   else StartggPlayerId  -> "startgg:<id>"   — tracked, but anonymous
//   else                  -> "entrant:<id>"   — one tournament only
//
// So a ranking row shows an unnamed "~5091007" when its entrants carry a
// StartggPlayerId but no PlayerId. The durable fix is on tournament-entrants,
// not on the ranking row: set PlayerId on every entrant for that start.gg
// account and the next ranking run resolves them to the profile on its own.
// Writing to the ranking row instead would be undone by the next run.
var TournamentEntrant = require('../models/tournament-entrants');
var Player = require('../models/players');
var Tournament = require('../models/tournaments');
var ObjectId = require('mongodb').ObjectId;

function safeObjectId(value) {
    if (!value) return null;
    try {
        return /^[0-9a-fA-F]{24}$/.test(String(value)) ? ObjectId(String(value)) : null;
    } catch (e) {
        return null;
    }
}

/**
 * Unlinked start.gg identities, most-entered first — the ones worth resolving.
 * Scoped to a game when given, since that's how the rankings are viewed.
 */
function getUnlinkedIdentities(options) {
    options = options || {};
    var limit = Math.min(parseInt(options.limit, 10) || 50, 200);

    var match = { PlayerId: null, StartggPlayerId: { $ne: null } };
    var gameId = safeObjectId(options.gameId);

    return new Promise(function (resolve, reject) {
        // Narrow to the game's tournaments FIRST and match entrants by id.
        // A $lookup per entrant would join across all ~347k of them before
        // filtering, which is both slow and pointless when the tournament list
        // is a cheap separate query.
        var scope = Promise.resolve(null);
        if (gameId) {
            scope = Tournament.find({ $or: [{ GameId: gameId }, { Games: gameId }] }, '_id')
                .lean()
                .then(function (ts) { return ts.map(function (t) { return t._id; }); });
        }

        var stage;

        scope
            .then(function (tournamentIds) {
                stage = Object.assign({}, match);
                if (tournamentIds) stage.TournamentId = { $in: tournamentIds };

                // Count only. Accumulating names/tournament ids with $addToSet
                // across ~250k unlinked entrants blows $group's 100MB budget
                // (and Atlas rejects allowDiskUse on shared tiers), so the
                // display detail is fetched for the top N below instead.
                return TournamentEntrant.aggregate([
                    { $match: stage },
                    { $group: { _id: '$StartggPlayerId', entrantCount: { $sum: 1 } } },
                    { $sort: { entrantCount: -1 } },
                    { $limit: limit },
                ]);
            })
            .then(function (rows) {
                var ids = rows.map(function (r) { return r._id; });
                if (ids.length === 0) return { rows: rows, detail: [] };

                var detailMatch = Object.assign({}, stage, { StartggPlayerId: { $in: ids } });
                return TournamentEntrant.aggregate([
                    { $match: detailMatch },
                    {
                        $group: {
                            _id: '$StartggPlayerId',
                            names: { $addToSet: '$RawName' },
                            tournamentIds: { $addToSet: '$TournamentId' },
                        },
                    },
                ]).then(function (detail) { return { rows: rows, detail: detail }; });
            })
            .then(function (out) {
                var detailById = new Map(
                    (out.detail || []).map(function (d) { return [d._id, d]; })
                );
                resolve({
                    identities: out.rows.map(function (r) {
                        var d = detailById.get(r._id) || {};
                        return {
                            startggPlayerId: r._id,
                            entrantCount: r.entrantCount,
                            tournamentCount: (d.tournamentIds || []).length,
                            // Spellings vary across events; the UI shows them all
                            // so a human can recognise who this is.
                            names: d.names || [],
                        };
                    }),
                });
            })
            .catch(reject);
    });
}

/**
 * Points every entrant for `startggPlayerId` at `playerId`.
 *
 * Deliberately global rather than per-game or per-season: a start.gg account
 * belongs to one person across everything they ever entered, so a partial link
 * would leave the same human split between a named profile and an anonymous id.
 */
function linkIdentityToPlayer(startggPlayerId, playerId) {
    return new Promise(function (resolve, reject) {
        var sgId = parseInt(startggPlayerId, 10);
        if (!Number.isFinite(sgId)) {
            reject(new Error('startggPlayerId must be a number'));
            return;
        }
        var playerObjectId = safeObjectId(playerId);
        if (!playerObjectId) {
            reject(new Error('playerId is not a valid id'));
            return;
        }

        Player.findById(playerObjectId, 'Name Slug')
            .lean()
            .then(function (player) {
                if (!player) throw new Error('No player found for ' + playerId);

                return TournamentEntrant.updateMany(
                    { StartggPlayerId: sgId },
                    {
                        $set: {
                            PlayerId: playerObjectId,
                            MatchMethod: 'manual',
                            MatchConfidence: 1,
                        },
                    }
                ).then(function (result) {
                    // Mongoose 5 reports nModified; modifiedCount is 6+.
                    var modified =
                        typeof result.nModified === 'number'
                            ? result.nModified
                            : result.modifiedCount || 0;

                    resolve({
                        success: true,
                        startggPlayerId: sgId,
                        player: { id: String(player._id), name: player.Name, slug: player.Slug },
                        entrantsLinked: modified,
                        // The rankings themselves only change on the next run of
                        // MicroServices/ranking-service — say so rather than
                        // implying the leaderboard updates immediately.
                        message:
                            'Linked ' + modified + ' entrant record(s). Rankings show the name after the next ranking run.',
                    });
                });
            })
            .catch(reject);
    });
}

module.exports = { getUnlinkedIdentities, linkIdentityToPlayer };
