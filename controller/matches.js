var Match = require("../models/matches");
var Character = require("../models/characters");
var creatorResolve = require("../service/creator-resolve-service");
var Player = require("../models/players");
var ObjectId = require('mongodb').ObjectId;
var escapeRegex = require('../utils/escape-regex');
var { parseLimit, parseSkip } = require('../utils/query-utils');

function safeObjectId(value) {
  try { return new ObjectId(String(value)); } catch (e) { return null; }
}

// Shared filter that strips user-submitted matches from all public feeds.
// Documents where Origin is absent (legacy) are NOT excluded — only the
// explicit 'user-submitted' value is filtered out.
const EXCLUDE_USER_SUBMITTED = { Origin: { $ne: 'user-submitted' } };

// Every character a param can mean: one for an ObjectId, or those with that slug.
async function resolveCharacterIds(value) {
  if (!value) return [];
  if (/^[0-9a-f]{24}$/i.test(value)) return [ObjectId(value)];
  const found = await Character.find({ Slug: new RegExp('^' + escapeRegex(value) + '$', 'i') })
    .select('_id').lean();
  return found.map((c) => c._id);
}

const lookup = (from, localField, as) =>
  ({ $lookup: { from, localField, foreignField: '_id', as } });
const CHARACTER_LOOKUPS = [
  lookup('characters', 'Team1Players.CharacterIds', 'Team1PlayerCharacters'),
  lookup('characters', 'Team2Players.CharacterIds', 'Team2PlayerCharacters'),
];
const PLAYER_LOOKUPS = [
  lookup('players', 'Team1Players.Id', 'Team1Player'),
  lookup('players', 'Team2Players.Id', 'Team2Player'),
];

const eitherTeam = (condition) => ({ $or: [
  { Team1Players: { $elemMatch: condition } },
  { Team2Players: { $elemMatch: condition } },
] });
// Written on the indexed path, unlike eitherTeam.
const eitherTeamHas = (field, ids) => ({ $or: [
  { ['Team1Players.' + field]: { $in: ids } },
  { ['Team2Players.' + field]: { $in: ids } },
] });

// One page of five, newest first. Joins run last, on those five only: joining
// first meant every request read the whole collection.
async function sendPage(req, res, conditions, lookups) {
  const matches = await Match.aggregate([
    ...(conditions.length ? [{ $match: { $and: conditions } }] : []),
    { $sort: { _id: -1 } },
    { $skip: parseSkip(req) },
    { $limit: 5 },
    ...lookups,
  ]);
  res.send({ matches });
}

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error('[matches]', err.message);
    if (!res.headersSent) res.status(500).send({ error: 'Query failed' });
  }
};

// ?queryName=A,B&queryValue=1,2 as [['A', '1'], ['B', '2']]
function queryPairs(req) {
  const values = (req.query.queryValue || '').split(',');
  return (req.query.queryName || '').split(',').map((name, i) => [name, values[i] || '']);
}


// Add new matches(s)
async function addMatches(req, res) {
    if(!req.query.bulk){
      var Team1Players = req.body.Team1Players;
      var Team2Players = req.body.Team2Players
      var VideoUrl = req.body.VideoUrl;
      var GameId = ObjectId(req.body.GameId);
      var GameVersion = req.body.GameVersion
      var WinningPlayersId = req.body.WinningPlayersId ? req.body.WinningPlayersId : null;
      var LosingPlayersId = req.body.LosingPlayersId ? req.body.LosingPlayersId : null;
      var TournamentId = ObjectId(req.body.TournamentId);
      var TournamentMatchType = ObjectId(req.body.TournamentMatchType)
      var StartTime = req.body.StartTime;
      var EndTime = req.body.EndTime;

      if (!req.body.ContentCreatorId) {
        try {
          await creatorResolve.findOrCreateFromVideo({
            videoType: req.body.VideoType || 'youtube',
            url: VideoUrl,
            importVideoUrl: req.body.ImportVideoUrl,
          });
        } catch (creatorErr) {
          console.error('creator resolve on addMatches:', creatorErr.message);
        }
      }

      var new_match = new Match({
        Team1Players: Team1Players.map(player => {
          return {
            Slot: player.Slot,
            Id: ObjectId(player.Id),
            CharacterIds: player.CharacterIds.map(character => { return ObjectId(character.id)})
          }
        }),
        Team2Players: Team2Players.map(player => {
          return {
            Slot: player.Slot,
            Id: ObjectId(player.Id),
            CharacterIds: player.CharacterIds.map(character => {return ObjectId(character.id)})
          }
        }),
        VideoUrl: VideoUrl,
        GameId: GameId,
        GameVersion: GameVersion,
        TournamentId: TournamentId,
        WinningPlayersId: WinningPlayersId,
        LosingPlayersId: LosingPlayersId,
        StartTime: StartTime,
        EndTime: EndTime,
        TournamentMatchType:TournamentMatchType
      });
    
      new_match.save(function (error,match) {
        if (error) {
          console.log(error)
        }
        res.send({
          match: match,
          success: true,
          message: 'Post saved successfully!'
        })
      })
    }
    else {
      var matches = req.body.map(match =>{
        return {
          VideoUrl: match.VideoUrl,
          GameId: ObjectId(match.GameId),
          GameVersion: GameVersion,
          WinnerIds: match.WinnerIds,
          LoserIds: match.LoserIds,
          Team1Players: [
            {
              Slot:1,
              Id: ObjectId(match.Team1Players[0].Id),
              CharacterIds: match.Team1Players[0].CharacterIds.map(id => { return ObjectId(id)})
            }
          ],
          Team2Players: [
            {
              Slot:2,
              Id: ObjectId(match.Team2Players[0].Id),
              CharacterIds: match.Team2Players[0].CharacterIds.map(id => { return ObjectId(id)})
            }
          ],
          StartTime: match.StartTime,
          EndTime: match.EndTime,
          SubmittedBy: match.SubmittedBy,
          UpdatedBy: match.UpdatedBy,
          TournamentId: ObjectId(match.TournamentId),
          TournamentMatchType: match.TournamentMatchType
        }
      })

      Match.insertMany(matches, function(error){
        if (error) {
          console.log(error)
        }
        res.send({
          success: true,
          message: 'Match saved successfully!',
          matches: matches
        })     
      }); 
    }
  };
  
// Fetch all matches
function getMatches(req, res) {
  Match.find({}, 'VideoUrl', function (error, matches) {
    if (error) { console.error(error); }
    res.send({
      matches: matches
    })
  }).sort({ _id: -1 }).skip(parseSkip(req)).limit(parseLimit(req, 100, 100))
}

// Update a match
function patchMatch(req, res) {
  console.log('=== PATCH MATCH REQUEST ===');
  console.log('Match ID:', req.params.id);
  console.log('Request Body:', JSON.stringify(req.body, null, 2));
  
  Match.findById(ObjectId(req.params.id), 'Team1Players Team2Players VideoUrl GameId GameVersion WinnerIds LoserIds', function (error, match) {
    if (error) { console.error(error); return res.status(500).send({ error }); }
    if (!match) { return res.status(404).send({ error: 'Match not found' }); }

    var Team1Players = req.body.Team1Players;
    var Team2Players = req.body.Team2Players;
    var VideoUrl = req.body.VideoUrl;
    var GameId = ObjectId(req.body.GameId);

    console.log('Team1Players from request:', JSON.stringify(Team1Players, null, 2));
    console.log('Team2Players from request:', JSON.stringify(Team2Players, null, 2));

    // Map the new players
    const newTeam1Players = Team1Players.map(player => {
      return {
        Slot: player.Slot,
        Id: ObjectId(player.Id),
        CharacterIds: player.CharacterIds.map(id => { return ObjectId(id) })
      }
    });
    const newTeam2Players = Team2Players.map(player => {
      return {
        Slot: player.Slot,
        Id: ObjectId(player.Id),
        CharacterIds: player.CharacterIds.map(id => { return ObjectId(id) })
      }
    });

    // Clear existing arrays and set new values
    match.Team1Players = [];
    match.Team2Players = [];
    match.Team1Players = newTeam1Players;
    match.Team2Players = newTeam2Players;
    
    // Explicitly mark arrays as modified (important for Mongoose)
    match.markModified('Team1Players');
    match.markModified('Team2Players');
    
    match.VideoUrl = VideoUrl;
    match.GameId = GameId;

    console.log('Mapped Team1Players:', JSON.stringify(match.Team1Players, null, 2));
    console.log('Mapped Team2Players:', JSON.stringify(match.Team2Players, null, 2));

    match.save(function (error) {
      if (error) {
        console.log('Save error:', error);
        return res.status(500).send({ error });
      }
      console.log('Match saved successfully');
      res.send({ success: true });
    });
  });
}

// Fetch single match
function getMatch(req, res) {
  var matchId =  ObjectId(req.params.id);

  var aggregate = [
    {
      '$lookup': {
        'from': 'players', 
        'localField': 'Team1Players.Id', 
        'foreignField': '_id', 
        'as': 'Team1Player'
      }
    }, {
      '$lookup': {
        'from': 'players', 
        'localField': 'Team2Players.Id', 
        'foreignField': '_id', 
        'as': 'Team2Player'
      }
    }, {
      '$lookup': {
        'from': 'characters', 
        'localField': 'Team1Players.CharacterIds', 
        'foreignField': '_id', 
        'as': 'Team1PlayerCharacters'
      }
    }, {
      '$lookup': {
        'from': 'characters', 
        'localField': 'Team2Players.CharacterIds', 
        'foreignField': '_id', 
        'as': 'Team2PlayerCharacters'
      }
    }, {
      '$lookup': {
        'from': 'games', 
        'localField': 'GameId', 
        'foreignField': '_id', 
        'as': 'Game'
      }
    },
  ]

  aggregate.unshift({$match: { _id: matchId }});

  Match.aggregate(aggregate, function (error, matches) {
    if (error) { console.error(error); }
    res.send({
      matches: matches
    })
  })
}

// Delete single match
function deleteMatch(req, res) {
  var db = req.db;
  Match.remove({
    _id: req.params.id
  }, function (err, character) {
    if (err)
      res.send(err)
    res.send({
      success: true
    })
  })
}

// Query Matches
function queryMatches(req, res) {
  var names = req.query.queryName.split(",");
  var values = req.query.queryValue.split(",");
  var queries = [];
  var aggregate = [];
  
  
  if (names.length > 0){
      for(var i = 0; i < names.length; i++){
        var query = {};
        if (names[i] === 'GameId') {
          query[names[i]] =  {'$eq': ObjectId(values[i])};
        }
        if (names[i] === 'Id') {
          query['_id'] =  {'$eq': ObjectId(values[i])};
        }
        else {
          query[names[i]] =  {'$eq': values[i]}
        }
        queries.push(query);
      }
  } 
  else {
      for(var i = 0; i < names.length; i++){
          var query = {};
          query[names[i]] = values[i];
          queries.push(query);
      }
  }
  
  
  if(queries.length > 0) {
      aggregate.push({$match: {$or: queries}});
  }
  
  if(queries.length > 0) {
      Match.find({ $or: queries }, 'Team1Players Team2Players VideoUrl GameId GameVersion WinnerIds LoserIds', function (error, matches) {
          if (error) { console.error(error); }
          res.send({
            matches: matches
          })
        }).sort({ _id: -1 }).skip(parseSkip(req)).limit(parseLimit(req, 100, 100))    
  }
  else {
    Match.find(queries[0], 'Team1Players Team2Players VideoUrl GameId GameVersion WinnerIds LoserIds', function (error, matches) {
      if (error) { console.error(error); }
      res.send({
        matches: matches
      })
      }).sort({ _id: -1 }).skip(parseSkip(req)).limit(parseLimit(req, 100, 100))    
  }
  }

// Update a matches
function patchMatches(req, res) {
  var queries = req.body.map(match => {
    return  ObjectId(match.id)
  });

  var now = Date.now();

  const update = {$set: {"Updated": now}};
  // const update = {$set: {"_v": 1}};
  const settings = { upsert: true };
  Match.updateMany({}, update, function (error, results) {
    if (error) { console.error(error); }
    if (!error) {
      console.log('success with reject');
      res.sendStatus(200);
    }
  })

}

// Query by character
const queryByCharacter = handle(async function (req, res) {
  const conditions = [EXCLUDE_USER_SUBMITTED];
  for (const [name, value] of queryPairs(req)) {
    if (name === 'CharacterId') conditions.push(eitherTeamHas('CharacterIds', [ObjectId(value)]));
    if (name === 'CharacterSlug') {
      const ids = (await Character.find({ Slug: value }).select('_id').lean()).map((c) => c._id);
      conditions.push(eitherTeamHas('CharacterIds', ids));
    }
  }

  // Optional point-character narrowing: the character must be the FIRST entry
  // in some player's CharacterIds.
  if (req.query.pointChar) {
    const pointChar = safeObjectId(req.query.pointChar);
    if (!pointChar) return res.status(400).send({ error: 'Invalid point character id' });
    conditions.push(eitherTeam({ 'CharacterIds.0': pointChar }));
  }

  await sendPage(req, res, conditions, CHARACTER_LOOKUPS);
});

// Query by player
const queryByPlayer = handle(async function (req, res) {
  const conditions = [];
  let playerIds = null;
  let characterId = null;
  let slug = null;

  for (const [name, value] of queryPairs(req)) {
    const id = safeObjectId(value);
    if (name === 'PlayerId' && id) playerIds = [id];
    if (name === 'PlayerSlug') slug = value;
    if (name === 'GameId' && id) conditions.push({ GameId: id });
    if (name === 'CharacterId' && id) characterId = id;
  }
  if (!playerIds && slug) {
    playerIds = (await Player.find({ Slug: slug }).select('_id').lean()).map((p) => p._id);
  }

  if (playerIds) conditions.push(eitherTeamHas('Id', playerIds));
  if (characterId) {
    conditions.push(eitherTeamHas('CharacterIds', [characterId]));
    // With a player given, it has to be that player using the character.
    if (playerIds) conditions.push(eitherTeam({ Id: { $in: playerIds }, CharacterIds: characterId }));
  }

  await sendPage(req, res, conditions, [...PLAYER_LOOKUPS, ...CHARACTER_LOOKUPS]);
});

// Query by Game
const queryByGame = handle(async function (req, res) {
  const conditions = [{ GameId: ObjectId(req.query.queryValue) }, EXCLUDE_USER_SUBMITTED];
  await sendPage(req, res, conditions, [lookup('games', 'GameId', 'Game')]);
});

// Matches with one character on each team. Takes ids or slugs.
const getMatchupVideos = handle(async function (req, res) {
  const [first, second] = await Promise.all([
    resolveCharacterIds(req.query.character1),
    resolveCharacterIds(req.query.character2),
  ]);
  if (!first.length || !second.length) return res.send({ matches: [] });
  const versus = (a, b) => ({
    'Team1Players.CharacterIds': { $in: a },
    'Team2Players.CharacterIds': { $in: b },
  });
  const conditions = [EXCLUDE_USER_SUBMITTED, { $or: [versus(first, second), versus(second, first)] }];
  await sendPage(req, res, conditions, CHARACTER_LOOKUPS);
});

// Lean feed query — returns only _id array, no joins.
// Used by the /matches browse page. Cards self-fetch their own display data.
function queryMatchesFeed(req, res) {
  var skip  = parseInt(req.query.skip)  || 0;
  var limit = parseInt(req.query.limit) || 5;
  if (limit > 20) limit = 20;

  var query = { Origin: { $ne: 'user-submitted' } };

  if (req.query.gameId) {
    try { query.GameId = ObjectId(req.query.gameId); } catch (e) {}
  }

  if (req.query.characterId) {
    try {
      var charId = ObjectId(req.query.characterId);
      query.$or = [
        { 'Team1Players.CharacterIds': charId },
        { 'Team2Players.CharacterIds': charId },
      ];
    } catch (e) {}
  } else if (req.query.playerId) {
    try {
      var playerId = ObjectId(req.query.playerId);
      query.$or = [
        { 'Team1Players.Id': playerId },
        { 'Team2Players.Id': playerId },
      ];
    } catch (e) {}
  }

  Match.find(query, '_id')
    .sort({ _id: -1 })
    .skip(skip)
    .limit(limit)
    .lean()
    .exec(function (error, matches) {
      if (error) {
        console.error(error);
        return res.status(500).send({ matches: [] });
      }
      res.send({ matches: matches });
    });
}

// Filter matches where two characters are on the SAME team (both in Team1 OR both in Team2).
// Also supports `pointChar`: the point character is the FIRST entry in a player's
// CharacterIds array (the order characters were listed when the match was recorded).
function queryByTeam(req, res) {
  const skip      = parseInt(req.query.skip)  || 0;
  const limit     = parseInt(req.query.limit) || 10;
  const gameId    = req.query.gameId;
  const char1     = req.query.char1;
  const char2     = req.query.char2;
  const pointChar = req.query.pointChar;

  if (!gameId) {
    return res.status(400).send({ error: 'gameId is required' });
  }

  const pipeline = [];

  pipeline.push({ $match: EXCLUDE_USER_SUBMITTED });

  // Filter by game first (uses GameId index)
  try {
    pipeline.push({ $match: { GameId: ObjectId(gameId) } });
  } catch (e) {
    return res.status(400).send({ error: 'Invalid gameId' });
  }

  // Team filter: both characters must appear in Team1 OR both in Team2
  if (char1 && char2) {
    let c1, c2;
    try { c1 = ObjectId(char1); c2 = ObjectId(char2); }
    catch (e) { return res.status(400).send({ error: 'Invalid character ids' }); }

    pipeline.push({
      $match: {
        $or: [
          { $and: [{ 'Team1Players.CharacterIds': c1 }, { 'Team1Players.CharacterIds': c2 }] },
          { $and: [{ 'Team2Players.CharacterIds': c1 }, { 'Team2Players.CharacterIds': c2 }] },
        ]
      }
    });
  } else if (char1 || char2) {
    const singleCharId = char1 || char2;
    let c1;
    try { c1 = ObjectId(singleCharId); } catch (e) {
      return res.status(400).send({ error: 'Invalid character id' });
    }
    pipeline.push({
      $match: {
        $or: [
          { 'Team1Players.CharacterIds': c1 },
          { 'Team2Players.CharacterIds': c1 },
        ]
      }
    });
  }

  // Point character: must be the first character listed for some player on
  // either team. $elemMatch keeps the position check scoped to a single
  // player entry, so it can't match across two different players.
  if (pointChar) {
    let pc;
    try { pc = ObjectId(pointChar); } catch (e) {
      return res.status(400).send({ error: 'Invalid point character id' });
    }
    pipeline.push({
      $match: {
        $or: [
          { Team1Players: { $elemMatch: { 'CharacterIds.0': pc } } },
          { Team2Players: { $elemMatch: { 'CharacterIds.0': pc } } },
        ]
      }
    });
  }

  pipeline.push({ $sort: { _id: -1 } });
  pipeline.push({ $skip: skip });
  pipeline.push({ $limit: Math.min(limit, 20) });

  Match.aggregate(pipeline, function (error, matches) {
    if (error) { console.error(error); return res.status(500).send({ error }); }
    res.send({ matches });
  });
}

module.exports = { 
  addMatches, 
  getMatches, 
  patchMatch, 
  getMatch, 
  deleteMatch, 
  queryMatches, 
  patchMatches, 
  queryByCharacter, 
  getMatchupVideos,
  queryByPlayer,
  queryByGame,
  queryMatchesFeed,
  queryByTeam,
}