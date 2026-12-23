var CharacterMatchups = require("../models/character-matchups");
var ObjectId = require('mongoose').Types.ObjectId;
var withCallback = require('../utils/with-callback');

// Add new game
function addCharacterMatchup(req, res) {
  var characters = req;
  characters.forEach(character => {
    character.matchups.forEach(matchup =>{
      getMatchup(matchup.characterId, matchup.opposingCharacterId).then((matchupId) =>{
        if(!matchupId) {
          postCharacterMatchup(matchup);
        } else {
          patchCharacterMatchup(matchupId,matchup)
        }
      });
    })
  });
}

function getMatchup(characterId, opposingCharacterId){
  return new Promise((resolve, reject) => {
    withCallback(CharacterMatchups.find({
      '$and': [
        {"CharacterId": new ObjectId(characterId) } , 
        {"OpposingCharacterId": new ObjectId(opposingCharacterId) }
      ]
    }), function (error, matchups) {
      if (error) { console.error(error); reject()}
      resolve(matchups[0]);
    })
  });
}

function postCharacterMatchup(matchup){
  var new_matchup = new CharacterMatchups({
    CharacterId: new ObjectId(matchup.characterId),
    OpposingCharacterId: new ObjectId(matchup.opposingCharacterId),
    Title: matchup.title,
    Class: matchup.class,
    Value: matchup.value,
  })

  withCallback(new_matchup.save(), function (error) {
    if (error) {
      console.log(error)
    } else {
      console.log('matchup created')
    }
  })  
}

function patchCharacterMatchup(matchupId, matchup){
  withCallback(CharacterMatchups.findById(matchupId, 'Title Class Value'), function (error, characterMatchup) {
    characterMatchup.Title = matchup.title;
    characterMatchup.Class = matchup.class;
    characterMatchup.Value = matchup.value;

    withCallback(characterMatchup.save(), function (error, matchup) {
      if (error) {
        console.log(error)
      }
    })
  })
}

function queryCharacterMatchup(req, res){
  var characterId = req.query.characterId;
  var opposingCharacterId = req.query.opposingCharacterId;
  withCallback(CharacterMatchups.find({
    '$and': [
      {"CharacterId": new ObjectId(characterId) } , 
      {"OpposingCharacterId": new ObjectId(opposingCharacterId) }
    ]
  }), function (error, matchups) {
    if (error) { console.error(error); reject()}
    res.send({
      matchups: matchups
    })
  })
}

module.exports = { addCharacterMatchup, queryCharacterMatchup }