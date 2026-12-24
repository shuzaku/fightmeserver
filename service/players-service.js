var Player = require("../models/players");
var Game = require("../models/games");
var Character = require("../models/characters");
var ObjectId = require('mongoose').Types.ObjectId;
var MatchService = require("./matches-service");
var Match = require("../models/matches");
var TournamentMatch = require("../models/tournament-matches");
var TournamentEntrant = require("../models/tournament-entrants");
var TournamentStanding = require("../models/tournament-standings");
var PlayerRating = require("../models/player-ratings");
var linkService = require("./player-account-link-service");
var { parseLimit, parseSkip, parseSort, parseSortWithDirection } = require("../utils/query-utils");
var withCallback = require('../utils/with-callback');

// Add new player
function addPlayer(playerData, isBulk = false) {
    return new Promise((resolve, reject) => {
        if (!isBulk) {
            var name = playerData.Name;
            var imageUrl = playerData.ImageUrl;
            var randomNumber = Math.floor(1000 + Math.random() * 9000);
            var formattedName = name.replace(/ /g, '').replace('-', '').replace('_', '');
            var slug = `${formattedName.toLowerCase()}-${randomNumber}`;

            var new_player = new Player({
                Name: name,
                ImageUrl: imageUrl,
                Slug: slug
            });

            withCallback(new_player.save(), function (error, player) {
                if (error) {
                    reject(error);
                } else {
                    resolve({
                        success: true,
                        message: 'Post saved successfully!',
                        playerId: player.id
                    });
                }
            });
        } else {
            withCallback(Player.insertMany(playerData), function(error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({
                        success: true,
                        message: 'Players saved successfully!'
                    });
                }
            });
        }
    });
}

// Fetch all players
function getPlayers(queryParams = {}) {
    return new Promise((resolve, reject) => {
        // Create a mock req object for the query utils
        const mockReq = { query: queryParams };
        var limit = parseLimit(mockReq, undefined, 100);
        var skip = parseSkip(mockReq);
        var sortObj = parseSortWithDirection(mockReq, 'MatchupAppearance', -1);

        var query = Player.find({}, 'Name PlayerImg Slug MatchupAppearance Twitter Stream Youtube').sort(sortObj).skip(skip);
        if (limit !== undefined) {
            query = query.limit(limit);
        }
        withCallback(query.exec(), function (error, players) {
            if (error) {
                reject(error);
            } else {
                resolve({players: players});
            }
        });
    });
}

/** Derives games and characters played by a player from their match history.
 *  Returns [{ game: { _id, Title, LogoUrl, Abbreviation }, characters: [{ _id, Name, AvatarUrl, ImageUrl, Slug }] }]
 */
async function deriveGamesPlayedFromMatches(playerObjectId) {

    // Aggregate: find all matches for this player, group by game, collect unique character IDs
    var pipeline = [
        {
            $match: {
                $or: [
                    { 'Team1Players': { $elemMatch: { Id: playerObjectId } } },
                    { 'Team2Players': { $elemMatch: { Id: playerObjectId } } }
                ]
            }
        },
        { $sort: { _id: -1 } },
        { $limit: 300 },
        // Determine which team the player is on and get their character IDs
        {
            $project: {
                GameId: 1,
                playerCharIds: {
                    $let: {
                        vars: {
                            team1entry: {
                                $arrayElemAt: [
                                    { $filter: { input: '$Team1Players', as: 'p', cond: { $eq: ['$$p.Id', playerObjectId] } } },
                                    0
                                ]
                            },
                            team2entry: {
                                $arrayElemAt: [
                                    { $filter: { input: '$Team2Players', as: 'p', cond: { $eq: ['$$p.Id', playerObjectId] } } },
                                    0
                                ]
                            }
                        },
                        in: {
                            $ifNull: [
                                '$$team1entry.CharacterIds',
                                { $ifNull: ['$$team2entry.CharacterIds', []] }
                            ]
                        }
                    }
                }
            }
        },
        { $unwind: { path: '$playerCharIds', preserveNullAndEmptyArrays: true } },
        // Group by game, collecting unique character IDs
        {
            $group: {
                _id: '$GameId',
                charIds: { $addToSet: '$playerCharIds' }
            }
        },
        // Remove any null entries from charIds (from matches with no characters)
        {
            $project: {
                charIds: {
                    $filter: { input: '$charIds', as: 'c', cond: { $ne: ['$$c', null] } }
                }
            }
        },
        // Populate game documents
        {
            $lookup: {
                from: 'games',
                localField: '_id',
                foreignField: '_id',
                as: 'gameDoc'
            }
        },
        { $unwind: { path: '$gameDoc', preserveNullAndEmptyArrays: true } },
        // Populate character documents
        {
            $lookup: {
                from: 'characters',
                localField: 'charIds',
                foreignField: '_id',
                as: 'characterDocs'
            }
        }
    ];

    var results = await Match.aggregate(pipeline);

    return results
        .filter(function(r) { return r.gameDoc; })
        .map(function(r) {
            return {
                game: r.gameDoc,
                characters: r.characterDocs || []
            };
        });
}

/** Mutates a plain player object to replace GamesPlayed ObjectId refs with full documents. */
async function populateGamesPlayed(player) {
    if (!player || !player.GamesPlayed || player.GamesPlayed.length === 0) return;
    var gameIds = player.GamesPlayed.map(gp => gp.Game).filter(Boolean);
    var charIds = player.GamesPlayed.reduce((acc, gp) => acc.concat(gp.Characters || []), []).filter(Boolean);

    var [games, characters] = await Promise.all([
        Game.find({ _id: { $in: gameIds } }, 'Title LogoUrl Abbreviation').lean(),
        Character.find({ _id: { $in: charIds } }, 'Name AvatarUrl ImageUrl Slug').lean(),
    ]);

    var gamesMap = {};
    games.forEach(function(g) { gamesMap[String(g._id)] = g; });
    var charsMap = {};
    characters.forEach(function(c) { charsMap[String(c._id)] = c; });

    player.GamesPlayed = player.GamesPlayed
        .map(function(gp) {
            var game = gamesMap[String(gp.Game)] || null;
            if (!game) return null;
            return {
                Game: game,
                Characters: (gp.Characters || []).map(function(cid) { return charsMap[String(cid)] || null; }).filter(Boolean),
            };
        })
        .filter(Boolean);
}

// Fetch single player (with GamesPlayed derived from match history)
async function getPlayer(playerId) {
    const player = await Player.findById(
        playerId,
        'Name ImageUrl Slug MatchupAppearance Twitter Stream Youtube AccountId GamesPlayed'
    ).lean();
    if (!player) return null;

    // If the player has manually-curated GamesPlayed, populate and use those
    if (player.GamesPlayed && player.GamesPlayed.length > 0) {
        await populateGamesPlayed(player);
    } else {
        // Otherwise derive from match history
        try {
            player.GamesPlayed = await deriveGamesPlayedFromMatches(player._id);
        } catch (e) {
            console.error('deriveGamesPlayedFromMatches error:', e);
            player.GamesPlayed = [];
        }
    }
    return player;
}

// Update a player
function updatePlayer(playerId, playerData) {
    return new Promise((resolve, reject) => {
        withCallback(Player.findById(playerId, 'Name PlayerImg'), function (error, player) {
            if (error) {
                reject(error);
                return;
            }

            player.Name = playerData.Name;
            player.PlayerImg = playerData.PlayerImg;

            withCallback(player.save(), function (error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({success: true});
                }
            });
        });
    });
}

// Delete a player
function deletePlayer(playerId) {
    return new Promise((resolve, reject) => {
        withCallback(Player.deleteOne({
            _id: playerId
        }), function (err, player) {
            if (err) {
                reject(err);
            } else {
                resolve({success: true});
            }
        });
    });
}

// Query Player
function queryPlayer(queryParams) {
    return new Promise((resolve, reject) => {
        var names = queryParams.queryName.split(",");
        var values = queryParams.queryValue.split(",");
        var queries = [];
        var limit = parseLimit(queryParams, undefined, 50);
        var skip = parseSkip(queryParams);
        var sortObj = parseSortWithDirection(queryParams, 'MatchupAppearance', -1);

        for (var i = 0; i < names.length; i++) {
            var query = {};
            if (names[i] === ('Id')) {
                var query = {'_id': new ObjectId(values[i])};
                queries.push(query);
            } else {
                query[names[i]] = values[i];
                queries.push(query);
            }
        }

        if (queries.length > 1) {
            var query = Player.find({$or: queries}, 'Name PlayerImg ').sort(sortObj).skip(skip);
            if (limit !== undefined) {
                query = query.limit(limit);
            }
            withCallback(query.exec(), function (error, players) {
                if (error) {
                    reject(error);
                } else {
                    resolve({players: players});
                }
            });
        } else {
            var query = Player.find(queries[0], 'Name PlayerImg ').sort(sortObj).skip(skip);
            if (limit !== undefined) {
                query = query.limit(limit);
            }
            withCallback(query.exec(), function (error, players) {
                if (error) {
                    reject(error);
                } else {
                    resolve({players: players});
                }
            });
        }
    });
}

function getPlayerBySlug(slug) {
    return new Promise((resolve, reject) => {
        if (!slug) { return resolve({ players: [] }); }

        function escapeRegex(s) {
            return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }

        // Accept slug as-is (case-insensitive) OR match by name derived from slug
        var namePattern = escapeRegex(slug.replace(/-/g, ' '));
        var orConditions = [
            { Slug: { $regex: new RegExp('^' + escapeRegex(slug) + '$', 'i') } },
            { Name: { $regex: new RegExp('^' + namePattern + '$', 'i') } },
        ];

        withCallback(Player.aggregate([{ $match: { $or: orConditions } }]), async function (error, players) {
            if (error) {
                reject(error);
            } else {
                try {
                    for (var i = 0; i < players.length; i++) {
                        var p = players[i];
                        if (p.GamesPlayed && p.GamesPlayed.length > 0) {
                            await populateGamesPlayed(p);
                        } else {
                            p.GamesPlayed = await deriveGamesPlayedFromMatches(p._id);
                        }
                    }
                    resolve({ players: players });
                } catch (e) {
                    reject(e);
                }
            }
        });
    });
}

// Collections holding a plain ObjectId reference to a player. These are the
// ingestion-pipeline collections (MicroServices/tournament-ingestion-service)
// and postdate the original merge, which never touched them — a merge that
// skips these deletes the player and leaves the rows pointing at a dead id.
var PLAYER_SCALAR_REFS = [
    { model: TournamentEntrant, field: 'PlayerId' },
    { model: TournamentStanding, field: 'PlayerId' },
    { model: PlayerRating, field: 'PlayerId' },
];

// Collections holding [{ Id, CharacterIds, Slot }] arrays.
var PLAYER_ARRAY_REFS = [
    { model: Match, fields: ['Team1Players', 'Team2Players'] },
    { model: TournamentMatch, fields: ['Team1Players', 'Team2Players'] },
];

/**
 * Merges `player1Id` into `player2Id`: every reference is repointed at
 * player2, then player1 is deleted.
 *
 * Rewrites use arrayFilters so only the matching element changes. The previous
 * implementation used the all-positional `Team1Players.$[].Id`, which sets
 * EVERY element — on a doubles/team entry that overwrote the merged player's
 * teammates too. Roughly 190 matches and 32 tournament-matches carry more than
 * one player on a team, so that was live corruption, not a theoretical edge.
 *
 * Everything is awaited before the delete; the previous version fired the
 * updates off un-awaited and deleted the player immediately, so a slow update
 * could land after its target was gone. Its callbacks were also declared
 * `(res, error)` — the reverse of node's `(error, result)` — so failures were
 * never actually detected.
 */
async function mergePlayers(player1Id, player2Id) {
    var fromId = new ObjectId(player1Id);
    var toId = new ObjectId(player2Id);

    if (String(fromId) === String(toId)) {
        throw new Error('Cannot merge a player into itself');
    }

    var from = await Player.findById(fromId).lean();
    var to = await Player.findById(toId).lean();
    if (!from) throw new Error('Player to merge from was not found: ' + player1Id);
    if (!to) throw new Error('Player to merge into was not found: ' + player2Id);

    // Before anything changes: refuse a merge that would cost someone their link.
    await linkService.checkMerge(fromId, toId);

    // A rating is unique per (PlayerId, GameId) — if both players hold one for
    // the same game the repoint would violate that index. Drop the merged-away
    // player's copy; the surviving record's rating is the one with history.
    var duplicateRatings = 0;
    var fromRatings = await PlayerRating.find({ PlayerId: fromId }).lean();
    if (fromRatings.length) {
        var toGameIds = (await PlayerRating.find({ PlayerId: toId }).select('GameId').lean())
            .map(function (r) { return String(r.GameId); });
        var clashing = fromRatings
            .filter(function (r) { return toGameIds.indexOf(String(r.GameId)) !== -1; })
            .map(function (r) { return r._id; });
        if (clashing.length) {
            var dropped = await PlayerRating.deleteMany({ _id: { $in: clashing } });
            duplicateRatings = dropped.deletedCount;
        }
    }

    var moved = {};

    for (var i = 0; i < PLAYER_SCALAR_REFS.length; i++) {
        var scalar = PLAYER_SCALAR_REFS[i];
        var scalarResult = await scalar.model.updateMany(
            makeFilter(scalar.field, fromId),
            { $set: makeFilter(scalar.field, toId) }
        );
        moved[scalar.model.modelName + '.' + scalar.field] = scalarResult.modifiedCount;
    }

    for (var j = 0; j < PLAYER_ARRAY_REFS.length; j++) {
        var arrayRef = PLAYER_ARRAY_REFS[j];
        for (var k = 0; k < arrayRef.fields.length; k++) {
            var field = arrayRef.fields[k];
            var arrayResult = await arrayRef.model.updateMany(
                makeFilter(field + '.Id', fromId),
                { $set: makeFilter(field + '.$[elem].Id', toId) },
                { arrayFilters: [{ 'elem.Id': fromId }] }
            );
            moved[arrayRef.model.modelName + '.' + field] = arrayResult.modifiedCount;
        }
    }

    var accounts = await linkService.movePlayer(fromId, toId);

    await Player.deleteOne({ _id: fromId });

    return {
        success: true,
        message: 'Player Merged',
        mergedFrom: { id: String(fromId), name: from.Name },
        mergedInto: { id: String(toId), name: to.Name },
        referencesMoved: moved,
        duplicateRatingsDropped: duplicateRatings,
        accountLinkMoved: accounts.linkMoved,
        followsMoved: accounts.followsMoved,
    };
}

// Small helper so a computed key can be used in an object literal without
// relying on ES6 computed properties (this file is ES5-style throughout).
function makeFilter(key, value) {
    var obj = {};
    obj[key] = value;
    return obj;
}

module.exports = {
    addPlayer,
    getPlayer,
    getPlayers,
    updatePlayer,
    deletePlayer,
    queryPlayer,
    getPlayerBySlug,
    mergePlayers
};
