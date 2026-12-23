var Character = require("../models/characters");
var ObjectId = require('mongoose').Types.ObjectId;
var { parseLimit, parseSkip, parseSort, parseSortWithDirection } = require("../utils/query-utils");
var withCallback = require('../utils/with-callback');

// Add new character(s)
function addCharacter(characterData, isBulk = false) {
    return new Promise((resolve, reject) => {
        if (!isBulk) {
            var new_character = new Character({
                Name: characterData.Name,
                GameId: characterData.GameId,
            });

            if (characterData.ImageUrl    !== undefined) new_character.ImageUrl    = characterData.ImageUrl;
            if (characterData.AvatarUrl   !== undefined) new_character.AvatarUrl   = characterData.AvatarUrl;
            if (characterData.Slug        !== undefined) new_character.Slug        = characterData.Slug;
            if (characterData.Archetype   !== undefined) new_character.Archetype   = characterData.Archetype;
            if (characterData.Gameplan    !== undefined) new_character.Gameplan    = characterData.Gameplan;
            if (characterData.Strengths   !== undefined) new_character.Strengths   = characterData.Strengths;
            if (characterData.Weakness    !== undefined) new_character.Weakness    = characterData.Weakness;
            if (characterData.OverviewUrl !== undefined) new_character.OverviewUrl = characterData.OverviewUrl;
            if (characterData.Wiki        !== undefined) new_character.Wiki        = characterData.Wiki;
            if (characterData.releaseDate !== undefined) new_character.releaseDate = characterData.releaseDate;

            withCallback(new_character.save(), function (error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({
                        success: true,
                        message: 'Character saved successfully!'
                    });
                }
            });
        } else {
            withCallback(Character.insertMany(characterData), function(error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({
                        success: true,
                        message: 'Characters saved successfully!'
                    });
                }
            });
        }
    });
}

// Query Characters
function queryCharacter(queryParams) {
    return new Promise((resolve, reject) => {
        var names = queryParams.queryName?.split(",");
        var values = queryParams.queryValue?.split(",");
        var queries = [];
        // Create a mock req object for the query utils
        const mockReq = { query: queryParams };
        var limit = parseLimit(mockReq, undefined, 50);
        var skip = parseSkip(mockReq);
        var sortObj = parseSortWithDirection(mockReq, 'Name', 1);

        if (names) {
            for (var i = 0; i < names.length; i++) {
                var query = {};
                if (names[i] === ('Id')) {
                    var query = {'_id': new ObjectId(values[i])};
                    queries.push(query);
                } else if (names[i] === 'GameId') {
                    var query = {'GameId': new ObjectId(values[i])};
                    queries.push(query);
                } else {
                    query[names[i]] = values[i];
                    queries.push(query);
                }
            }
        }

        if (queries.length > 1) {
            var query = Character.find({ $or: queries }, 'Name ImageUrl AvatarUrl Slug').sort(sortObj).skip(skip);
            if (limit !== undefined) {
                query = query.limit(limit);
            }
            withCallback(query.exec(), function (error, characters) {
                if (error) {
                    reject(error);
                } else {
                    resolve({ characters: characters });
                }
            });
        } else {
            var query = Character.find(queries[0], 'Name ImageUrl AvatarUrl Slug').sort(sortObj).skip(skip);
            if (limit !== undefined) {
                query = query.limit(limit);
            }
            withCallback(query.exec(), function (error, characters) {
                if (error) {
                    reject(error);
                } else {
                    resolve({ characters: characters });
                }
            });
        }
    });
}

// Fetch all characters
function getCharacters(queryParams = {}) {
    return new Promise((resolve, reject) => {
        // Create a mock req object for the query utils
        const mockReq = { query: queryParams };
        var limit = parseLimit(mockReq, undefined, 100);
        var skip = parseSkip(mockReq);
        var sortObj = parseSortWithDirection(mockReq, '_id', -1);

        var query = Character.find({}, 'Name GameId ImageUrl AvatarUrl Slug FeaturedPlayers releaseDate').sort(sortObj).skip(skip);
        if (limit !== undefined) {
            query = query.limit(limit);
        }
        withCallback(query.exec(), function (error, characters) {
            if (error) {
                reject(error);
            } else {
                resolve({ characters: characters });
            }
        });
    });
}

// Fetch single character
function getCharacter(characterId) {
    return new Promise((resolve, reject) => {
        var aggregate = [{
            '$lookup': {
                'from': 'players',
                'localField': 'Players',
                'foreignField': '_id',
                'as': 'Players'
            }
        }];
        aggregate.push({$match: {"_id": new ObjectId(characterId)}});

        withCallback(Character.aggregate(aggregate), function (error, characters) {
            if (error) {
                reject(error);
            } else {
                resolve({ characters: characters });
            }
        });
    });
}

// When multiple characters share a name (e.g. Tekken 7 vs 8 Kunimitsu),
// prefer an exact Slug match before legacy name-suffix fallbacks.
function pickCharactersForSlug(characters, slug) {
    if (!characters || !characters.length) {
        return characters;
    }
    var key = String(slug).trim().toLowerCase();
    var byExactSlug = characters.filter(function (c) {
        return c.Slug && String(c.Slug).trim().toLowerCase() === key;
    });
    if (byExactSlug.length > 0) {
        return byExactSlug;
    }

    var underscoreIdx = key.indexOf('_');
    if (underscoreIdx !== -1 && underscoreIdx < key.length - 1) {
        var prefix = key.slice(0, underscoreIdx + 1);
        var bySlugPrefix = characters.filter(function (c) {
            return c.Slug && String(c.Slug).trim().toLowerCase().indexOf(prefix) === 0;
        });
        if (bySlugPrefix.length > 0) {
            return bySlugPrefix;
        }
    }

    return characters;
}

// Fetch single character by slug or name
function getCharacterBySlug(slug) {
    return new Promise((resolve, reject) => {
        var lookupStage = {
            '$lookup': {
                'from': 'players',
                'localField': 'Players',
                'foreignField': '_id',
                'as': 'Players'
            }
        };

        function escapeRegex(s) {
            return s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
        }

        // Convert hyphens to spaces for name matching (e.g. "mai-shiranui" → "mai shiranui")
        var namePattern = escapeRegex(slug.replace(/-/g, ' '));

        var orConditions = [
            { Slug: { $regex: new RegExp('^' + escapeRegex(slug) + '$', 'i') } },
            { Name: { $regex: new RegExp('^' + namePattern + '$', 'i') } }
        ];

        // If slug looks like a compound key (GAME_CHARACTER, e.g. SF6_JAMIE),
        // also try matching just the part after the first underscore.
        // Handles SF6_JAMIE → "Jamie", GGST_SOL_BADGUY → "Sol Badguy", etc.
        var underscoreIdx = slug.indexOf('_');
        if (underscoreIdx !== -1) {
            var afterPrefix = slug.slice(underscoreIdx + 1).replace(/_/g, ' ');
            orConditions.push({
                Name: { $regex: new RegExp('^' + escapeRegex(afterPrefix) + '$', 'i') }
            });
        }

        var matchStage = { $match: { $or: orConditions } };

        withCallback(Character.aggregate([lookupStage, matchStage]), function (error, characters) {
            if (error) {
                reject(error);
            } else {
                resolve({ characters: pickCharactersForSlug(characters, slug) });
            }
        });
    });
}

// Update a character
function updateCharacter(characterId, characterData) {
    return new Promise((resolve, reject) => {
        withCallback(Character.findById(characterId), function (error, character) {
            if (error) { reject(error); return; }
            if (!character) { reject(new Error('Character not found')); return; }

            if (characterData.Name        !== undefined) character.Name        = characterData.Name;
            if (characterData.GameId      !== undefined) character.GameId      = characterData.GameId;
            if (characterData.ImageUrl    !== undefined) character.ImageUrl    = characterData.ImageUrl;
            if (characterData.AvatarUrl   !== undefined) character.AvatarUrl   = characterData.AvatarUrl;
            if (characterData.Slug        !== undefined) character.Slug        = characterData.Slug;
            if (characterData.Archetype   !== undefined) character.Archetype   = characterData.Archetype;
            if (characterData.Gameplan    !== undefined) character.Gameplan    = characterData.Gameplan;
            if (characterData.Strengths   !== undefined) character.Strengths   = characterData.Strengths;
            if (characterData.Weakness    !== undefined) character.Weakness    = characterData.Weakness;
            if (characterData.OverviewUrl !== undefined) character.OverviewUrl = characterData.OverviewUrl;
            if (characterData.Wiki        !== undefined) character.Wiki        = characterData.Wiki;
            if (characterData.releaseDate !== undefined) character.releaseDate = characterData.releaseDate;

            withCallback(character.save(), function (error) {
                if (error) { reject(error); }
                else { resolve({ success: true }); }
            });
        });
    });
}

// Delete a character
function deleteCharacter(characterId) {
    return new Promise((resolve, reject) => {
        withCallback(Character.deleteOne({
            _id: characterId
        }), function (err, character) {
            if (err) {
                reject(err);
            } else {
                resolve({ success: true });
            }
        });
    });
}

// Query matchup info
function getMatchupInfo(character1Id, character2Id) {
    return new Promise((resolve, reject) => {
        var queries = [];
        var character1 = new ObjectId(character1Id);
        var character2 = new ObjectId(character2Id);

        queries.push({'_id': character1});
        queries.push({'_id': character2});

        withCallback(Character.find({ $or: queries }, 'Name ImageUrl AvatarUrl GameId FeaturedPlayers'), function (error, characters) {
            if (error) {
                reject(error);
            } else {
                resolve({ characters: characters });
            }
        });
    });
}

module.exports = {
    addCharacter,
    queryCharacter,
    getCharacters,
    getCharacter,
    updateCharacter,
    deleteCharacter,
    getMatchupInfo,
    getCharacterBySlug
};
