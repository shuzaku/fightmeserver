var Creator = require("../models/creators");
var ObjectId = require('mongoose').Types.ObjectId;
var withCallback = require('../utils/with-callback');

// Add new creator
function addCreator(creatorData) {
    return new Promise((resolve, reject) => {
        var new_creator = new Creator({
            Name: creatorData.Name,
            Url: creatorData.Url,
            LogoUrl: creatorData.LogoUrl,
            YoutubeUrl: creatorData.YoutubeUrl,
            YoutubeId: creatorData.YoutubeId
        });

        withCallback(new_creator.save(), function (error, creator) {
            if (error) {
                reject(error);
            } else {
                resolve({
                    success: true,
                    message: 'Post saved successfully!',
                    id: creator.id
                });
            }
        });
    });
}

// Fetch all creators
function getCreators() {
    return new Promise((resolve, reject) => {
        withCallback(Creator.find({}, 'Name LogoUrl YoutubeUrl YoutubeId').sort({_id: -1}), function (error, creators) {
            if (error) {
                reject(error);
            } else {
                resolve({creators: creators});
            }
        });
    });
}

// Fetch single creator
function getCreator(creatorId) {
    return new Promise((resolve, reject) => {
        withCallback(Creator.findById(creatorId, 'Name LogoUrl YoutubeUrl YoutubeId'), function (error, creator) {
            if (error) {
                reject(error);
            } else {
                resolve(creator);
            }
        });
    });
}

// Update a creator
function updateCreator(creatorId, creatorData) {
    return new Promise((resolve, reject) => {
        withCallback(Creator.findById(creatorId, 'Name LogoUrl YoutubeUrl YoutubeId'), function (error, creator) {
            if (error) {
                reject(error);
                return;
            }

            creator.Name = creatorData.Name;
            creator.LogoUrl = creatorData.LogoUrl;
            creator.YoutubeUrl = creatorData.YoutubeUrl;
            creator.YoutubeId = creatorData.YoutubeId;

            withCallback(creator.save(), function (error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({success: true});
                }
            });
        });
    });
}

// Delete a creator
function deleteCreator(creatorId) {
    return new Promise((resolve, reject) => {
        withCallback(Creator.deleteOne({
            _id: creatorId
        }), function (err, creator) {
            if (err) {
                reject(err);
            } else {
                resolve({success: true});
            }
        });
    });
}

module.exports = {
    addCreator,
    getCreators,
    getCreator,
    updateCreator,
    deleteCreator
};
