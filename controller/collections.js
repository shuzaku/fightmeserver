var Collection = require("../models/collections");
var ObjectId = require('mongoose').Types.ObjectId;
var withCallback = require('../utils/with-callback');

// Query Collections
function queryCollection(req, res) {
var names = req.query.queryName.split(",");
var values = req.query.queryValue.split(",");
var queries = [];
var aggregate = [];

if (names.length > 0){
    for(var i = 0; i < names.length; i++){
      var query = {};
      if (names[i] === 'OwnerId') {
        query[names[i]] =  {'$eq': new ObjectId(values[i])};
      }
      if (names[i] === 'Id') {
        query['_id'] =  {'$eq': new ObjectId(values[i])};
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
    withCallback(Collection.find({ $or: queries }, 'Name Videos OwnerId').sort({ _id: -1 }), function (error, collections) {
        if (error) { console.error(error); }
        res.send({
            collections: collections
        })
      })    
}
else {
    withCallback(Collection.find(queries[0], 'Name Videos OwnerId').sort({ _id: -1 }), function (error, collections) {
    if (error) { console.error(error); }
    res.send({
        collections: collections
    })
    })    
}
}

function addCollection(req, res) {
    var Name = req.body.Name;
    var OwnerId = req.body.OwnerId;

    var new_collection = new Collection({
        Name: Name,
        Videos: [],
        OwnerId: OwnerId
    })

    withCallback(new_collection.save(), function (error,collections) {
        if (error) {
            console.log(error)
        }
        res.send({
            success: true,
            message: 'Post saved successfully!',
            collections: collections
        })
    })
}

  // Update a collection
function patchCollection(req, res) {
    withCallback(Collection.findById(new ObjectId(req.params.id), 'Name Videos Owner'), function (error, collection) {
      if (error) { console.error(error); }
        collection.Name = req.body.Name;
        collection.Videos = req.body.Videos.map(video => {
            return {
                Id: new ObjectId(video.id),
                ContentType: video.contentType
            }
        });
        collection.Owner = req.body.VideOwneroUrl;    
        
        withCallback(collection.save(), function (error) {
            if (error) {
                console.log(error)
            }
                res.send({
                success: true
            })
        })
    })
  }
  

// Query Collections
function getCollection(req, res) {
    var aggregate = [
        {'$sort': {'_id': -1}}
    ];
    
    aggregate.push(
        {$match: 
            {$or: 
                [{'_id': {'$eq': new ObjectId(req.params.id)}}]
            }
        }
    );

    withCallback(Collection.aggregate(aggregate), function (error, collection) {
        if (error) { console.error(error); }
        res.send({
            collection: collection
        })
    })

    }
  module.exports = {queryCollection, addCollection, patchCollection, getCollection}