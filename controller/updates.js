var Update = require("../models/updates");
var withCallback = require('../utils/with-callback');

// Add new Update
function addUpdate(req, res) {
  var db = req.db;
  var Type = req.body.Type;
  var SubType = req.body.SubType;
  var Games = req.body.Games;
  var Note = req.body.Note;
  var Date = req.body.Date;
  var Image = req.body.Image;
  var Link = req.body.Link;

  var new_update = new Update({
    Type: Type,
    SubType: SubType,
    Games: Games,
    Note: Note,
    Date: Date,
    Image: Image,
    Link: Link
  })

  withCallback(new_update.save(), function (error, update) {
    if (error) {
      console.log(error)
    }
    res.send({
      success: true,
      message: 'Post saved successfully!',
      updateId: update.id
    })
  })
}

// Fetch all Update
function getUpdates(req, res) {
  withCallback(Update.find({}, 'Type SubType Games Note Date Image Link').sort({ Date: 1 }), function (error, updates) {
    if (error) { console.error(error); }
    res.send({
      updates: updates
    })
  })
}

function queryRecentUpdates(req, res) {
    withCallback(Update.find({$and: [{Date: { $lt: new Date(new Date().setHours(0, 0, 0, 0)) }},{Type: "Game Update"}]}, 'Type SubType Games Note Date Image Link').sort({ Date: -1 }), function (error, updates) {
      if (error) { console.error(error); }
      res.send({
        updates: updates
      })
    })  
  
};


// Fetch single Update
function getUpdate(req, res) {
  var db = req.db;
  withCallback(Update.findById(req.params.id, 'Type SubType Games Note Date Image Link'), function (error, update) {
    if (error) { console.error(error); }
    res.send(update)
  })
}

// Delete a tournament
function deleteUpdate(req, res) {
  var db = req.db;
  withCallback(Update.deleteOne({
    _id: req.params.id
  }), function (err, update) {
    if (err)
      res.send(err)
    res.send({
      success: true
    })
  })
}

module.exports = { addUpdate, getUpdates, getUpdate, deleteUpdate, queryRecentUpdates}