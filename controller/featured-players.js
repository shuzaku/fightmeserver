var ObjectId = require('mongoose').Types.ObjectId;
var FeaturedPlayer = require("../models/featured-players");
var withCallback = require('../utils/with-callback');

// Fetch all tournament
function getFeaturedPlayers(req, res) {
  var aggregate = [
    {'$lookup': {
        'from': 'players', 
        'localField': 'PlayerId', 
        'foreignField': '_id', 
        'as': 'FeaturedPlayer'
      }
    }
  ]

  withCallback(FeaturedPlayer.aggregate(aggregate), function (error, featuredPlayers) {
    if (error) { console.error(error); }
    res.send({
      featuredPlayers: featuredPlayers
    })
  })
}

module.exports = 
{
  getFeaturedPlayers
}