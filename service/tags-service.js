var Tag = require("../models/tags");
var withCallback = require('../utils/with-callback');

// Fetch all Tags
function getTags() {
    return new Promise((resolve, reject) => {
        withCallback(Tag.find({}, 'TagName').sort({_id: -1}), function (error, tags) {
            if (error) {
                reject(error);
            } else {
                resolve({tags: tags});
            }
        });
    });
}

// Add new Tag
function addTag(tagData) {
    return new Promise((resolve, reject) => {
        var new_tag = new Tag({
            TagName: tagData.TagName
        });

        withCallback(new_tag.save(), function (error) {
            if (error) {
                reject(error);
            } else {
                resolve({
                    success: true,
                    message: 'Tag saved successfully!'
                });
            }
        });
    });
}

module.exports = {
    getTags,
    addTag
};
