var Move = require("../models/moves");
var ObjectId = require('mongoose').Types.ObjectId;
var withCallback = require('../utils/with-callback');

// Fetch all Tag

  // Fetch single character
  function getCharacterMoves(req, res) {
    var aggregate = [];
    aggregate.push({$match: { "CharacterId" : new ObjectId(req.params.id) }});
  
    withCallback(Move.aggregate(aggregate), function (error, moves) {
        if (error) { console.error(error); }
        res.send({
          moves: moves
        })
      })
    }


module.exports = { getCharacterMoves}