var VideoValidate = require("../models/video-validate");
var Match = require("../models/matches");
var Game = require("../models/games");
var Player = require("../models/players");
var Character = require("../models/characters");
var Account = require("../models/accounts");
var ComboClip = require("../models/combo-clips");
var creatorResolve = require("./creator-resolve-service");
var ObjectId = require('mongoose').Types.ObjectId;
var withCallback = require('../utils/with-callback');

async function ensureContentCreatorId(videoValidateData) {
    if (videoValidateData.ContentCreatorId) {
        return videoValidateData;
    }
    try {
        const creator = await creatorResolve.findOrCreateFromVideo({
            videoType: videoValidateData.VideoType,
            url: videoValidateData.Url || videoValidateData.VideoUrl,
            importVideoUrl: videoValidateData.ImportVideoUrl,
        });
        if (creator && creator._id) {
            videoValidateData.ContentCreatorId = creator._id;
        }
    } catch (err) {
        console.error('creator resolve on addVideoValidate:', err.message);
    }
    return videoValidateData;
}

// Add new video for validation
function addVideoValidate(videoValidateData) {
    return ensureContentCreatorId(videoValidateData).then(function (data) {
    return new Promise((resolve, reject) => {
        // If this is a combo video with multiple combos, create separate validateVideo records for each combo
        if (data.ContentType === 'Combo' && data.Combos && data.Combos.length > 0) {
            const validateVideoPromises = data.Combos.map(comboData => {
                return new Promise((resolveCombo, rejectCombo) => {
                    // Create a new validateVideo record for each combo
                    const new_video_validate = new VideoValidate({
                        Url: data.Url,
                        VideoUrl: data.VideoUrl,
                        GameId: data.GameId,
                        Team1Players: data.Team1Players,
                        Team2Players: data.Team2Players,
                        SubmittedBy: data.SubmittedBy,
                        UpdatedBy: data.UpdatedBy,
                        ContentType: data.ContentType,
                        ContentCreatorId: data.ContentCreatorId,
                        VideoType: data.VideoType,
                        Tags: data.Tags,
                        StartTime: comboData.StartTime || data.StartTime,
                        EndTime: comboData.EndTime || data.EndTime,
                        Combos: [comboData] // Single combo per validateVideo record
                    });

                    withCallback(new_video_validate.save(), function (error) {
                        if (error) {
                            rejectCombo(error);
                        } else {
                            resolveCombo({
                                success: true,
                                validateVideoId: new_video_validate._id,
                                combo: comboData
                            });
                        }
                    });
                });
            });

            Promise.all(validateVideoPromises).then(function (results) {
                resolve({
                    success: true,
                    message: `Video submitted for validation successfully! Created ${results.length} individual validateVideo records.`,
                    validateVideoIds: results.map(r => r.validateVideoId),
                    combosProcessed: results.length
                });
            }).catch(function (error) {
                reject(error);
            });
        } else {
            // For non-combo videos or combo videos without combos, create single record as before
            var new_video_validate = new VideoValidate({
                Url: data.Url,
                VideoUrl: data.VideoUrl,
                GameId: data.GameId,
                Team1Players: data.Team1Players,
                Team2Players: data.Team2Players,
                SubmittedBy: data.SubmittedBy,
                UpdatedBy: data.UpdatedBy,
                ContentType: data.ContentType,
                ContentCreatorId: data.ContentCreatorId,
                VideoType: data.VideoType,
                Tags: data.Tags,
                StartTime: data.StartTime,
                EndTime: data.EndTime,
                Combos: data.Combos
            });

            withCallback(new_video_validate.save(), function (error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({
                        success: true,
                        message: 'Video submitted for validation successfully!',
                        validateVideoId: new_video_validate._id
                    });
                }
            });
        }
    });
    });
}

function getVideoValidate() {
    return new Promise((resolve, reject) => {
        VideoValidate.aggregate([
            {
                $lookup: {
                    from: 'games',
                    localField: 'GameId',
                    foreignField: '_id',
                    as: 'Game'
                }
            },
            {
                $unwind: '$Game'
            },
            {
                $lookup: {
                    from: 'characters',
                    localField: 'Combos.CharacterId',
                    foreignField: '_id',
                    as: 'ComboCharacters'
                }
            },
            {
                $addFields: {
                    'Combos': {
                        $map: {
                            input: '$Combos',
                            as: 'combo',
                            in: {
                                $mergeObjects: [
                                    '$$combo',
                                    {
                                        CharacterId: {
                                            $filter: {
                                                input: '$ComboCharacters',
                                                as: 'char',
                                                cond: {
                                                    $in: ['$$char._id', '$$combo.CharacterId']
                                                }
                                            }
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }
            },
            {
                $project: {
                    ComboCharacters: 0
                }
            }
        ]).then(function (video_validates) {
            // Manually populate player and character data for Team1Players and Team2Players
            const populatePlayersAndCharacters = async () => {
                for (let video of video_validates) {
                    // Populate Team1Players
                    if (video.Team1Players && video.Team1Players.length > 0) {
                        for (let player of video.Team1Players) {
                            if (player.Id) {
                                try {
                                    const playerData = await Player.findById(player.Id, 'Name ImageUrl Slug');
                                    if (playerData) {
                                        player.PlayerData = playerData;
                                    }
                                } catch (error) {
                                    console.log('Error populating Team1 player:', error);
                                }
                            }

                            // Populate character data
                            if (player.CharacterIds && player.CharacterIds.length > 0) {
                                try {
                                    const characterData = await Character.find({ '_id': { $in: player.CharacterIds } }, 'Name ImageUrl AvatarUrl Slug');
                                    if (characterData) {
                                        player.CharacterData = characterData;
                                    }
                                } catch (error) {
                                    console.log('Error populating characters:', error);
                                }
                            }
                        }
                    }

                    // Populate Team2Players
                    if (video.Team2Players && video.Team2Players.length > 0) {
                        for (let player of video.Team2Players) {
                            if (player.Id) {
                                try {
                                    const playerData = await Player.findById(player.Id, 'Name ImageUrl Slug');
                                    if (playerData) {
                                        player.PlayerData = playerData;
                                    }
                                } catch (error) {
                                    console.log('Error populating Team2 player:', error);
                                }
                            }

                            // Populate character data
                            if (player.CharacterIds && player.CharacterIds.length > 0) {
                                try {
                                    const characterData = await Character.find({ '_id': { $in: player.CharacterIds } }, 'Name ImageUrl AvatarUrl Slug');
                                    if (characterData) {
                                        player.CharacterData = characterData;
                                    }
                                } catch (error) {
                                    console.log('Error populating characters:', error);
                                }
                            }
                        }
                    }

                    // Populate user data for SubmittedBy and UpdatedBy
                    if (video.SubmittedBy) {
                        try {
                            const submittedByUser = await Account.findById(video.SubmittedBy, 'DisplayName Email AccountType');
                            if (submittedByUser) {
                                video.SubmittedByUser = submittedByUser;
                            }
                        } catch (error) {
                            console.log('Error populating SubmittedBy user:', error);
                        }
                    }

                    if (video.UpdatedBy) {
                        try {
                            const updatedByUser = await Account.findById(video.UpdatedBy, 'DisplayName Email AccountType');
                            if (updatedByUser) {
                                video.UpdatedByUser = updatedByUser;
                            }
                        } catch (error) {
                            console.log('Error populating UpdatedBy user:', error);
                        }
                    }
                }
                return video_validates;
            };

            populatePlayersAndCharacters().then(() => {
                // Transform the response to keep the populated Game object
                const transformedVideos = video_validates.map(video => {
                    const transformedVideo = { ...video };
                    // Remove GameId since we have the populated Game object
                    if (transformedVideo.GameId) {
                        delete transformedVideo.GameId;
                    }

                    // Add user data
                    transformedVideo.SubmittedByUser = video.SubmittedByUser || null;
                    transformedVideo.UpdatedByUser = video.UpdatedByUser || null;

                    // Ensure PlayerData and CharacterData are included
                    if (transformedVideo.Team1Players) {
                        transformedVideo.Team1Players = transformedVideo.Team1Players.map((player, index) => ({
                            ...player,
                            PlayerData: video.Team1Players[index].PlayerData || null,
                            CharacterData: video.Team1Players[index].CharacterData || null
                        }));
                    }

                    if (transformedVideo.Team2Players) {
                        transformedVideo.Team2Players = transformedVideo.Team2Players.map((player, index) => ({
                            ...player,
                            PlayerData: video.Team2Players[index].PlayerData || null,
                            CharacterData: video.Team2Players[index].CharacterData || null
                        }));
                    }

                    return transformedVideo;
                });

                resolve({
                    success: true,
                    video_validates: transformedVideos
                });
            }).catch(error => {
                reject(error);
            });
        }).catch(function (error) {
            reject(error);
        });
    });
}

function approveVideoValidate(videoValidateId, status) {
    return new Promise((resolve, reject) => {
        VideoValidate.findById(videoValidateId).then(function (videoValidate) {
            if (!videoValidate) {
                reject(new Error('Video validation record not found'));
                return;
            }

            // For Combo content type, create a merged ComboClip and skip Video creation
            if (videoValidate.ContentType === 'Combo') {
                if (!videoValidate.Combos || videoValidate.Combos.length === 0) {
                    VideoValidate.findByIdAndDelete(videoValidateId).then(function () {
                        resolve({ success: true, message: 'Combo video approved (no combos to create).' });
                    }).catch(reject);
                    return;
                }

                const comboPromises = videoValidate.Combos.map(function (comboData) {
                    return new Promise(function (resolveCombo, rejectCombo) {
                        var newComboClip = new ComboClip({
                            CharacterId: comboData.CharacterId && comboData.CharacterId.length > 0
                                ? comboData.CharacterId[0]
                                : null,
                            Inputs: comboData.Inputs ? [comboData.Inputs] : [],
                            Hits: comboData.Hits ? parseInt(comboData.Hits) : 0,
                            Damage: comboData.Damage ? parseInt(comboData.Damage) : 0,
                            Tags: videoValidate.Tags || [],
                            Url: videoValidate.Url,
                            VideoType: videoValidate.VideoType,
                            StartTime: comboData.StartTime || videoValidate.StartTime,
                            EndTime: comboData.EndTime || videoValidate.EndTime,
                            SubmittedBy: videoValidate.SubmittedBy,
                            UpdatedBy: videoValidate.UpdatedBy
                        });

                        withCallback(newComboClip.save(), function (err) {
                            if (err) { rejectCombo(err); }
                            else { resolveCombo(newComboClip._id); }
                        });
                    });
                });

                Promise.all(comboPromises).then(function (comboClipIds) {
                    VideoValidate.findByIdAndDelete(videoValidateId).then(function () {
                        resolve({
                            success: true,
                            message: 'Combo video approved and combo-clip records created successfully!',
                            comboClipIds: comboClipIds
                        });
                    }).catch(reject);
                }).catch(reject);
                return;
            }

            // For Match content type: create a Match record directly (no Video wrapper needed)
            var newMatch = new Match({
                Team1Players: videoValidate.Team1Players,
                Team2Players: videoValidate.Team2Players,
                VideoUrl: videoValidate.VideoUrl,
                GameId: videoValidate.GameId,
                Tags: videoValidate.Tags,
                SubmittedBy: videoValidate.SubmittedBy,
                UpdatedBy: videoValidate.UpdatedBy,
                StartTime: videoValidate.StartTime,
                EndTime: videoValidate.EndTime
            });

            withCallback(newMatch.save(), function (matchError) {
                if (matchError) { reject(matchError); return; }

                VideoValidate.findByIdAndDelete(videoValidateId).then(function () {
                    resolve({
                        success: true,
                        message: 'Video approved and records created successfully!',
                        matchId: newMatch._id
                    });
                }).catch(reject);
            });
        }).catch(reject);
    });
}

function rejectVideoValidate(videoValidateId) {
    return new Promise((resolve, reject) => {
        VideoValidate.findByIdAndDelete(videoValidateId)
            .then(function (deletedVideoValidate) {
                if (!deletedVideoValidate) {
                    reject({
                        success: false,
                        message: 'Video validation record not found'
                    });
                    return;
                }

                resolve({
                    success: true,
                    message: 'Video validation record rejected and deleted successfully!',
                    deletedId: deletedVideoValidate._id
                });
            })
            .catch(function (error) {
                reject(error);
            });
    });
}

module.exports = {
    addVideoValidate,
    getVideoValidate,
    approveVideoValidate,
    rejectVideoValidate
};
