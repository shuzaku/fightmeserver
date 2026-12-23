var Account = require("../models/accounts");
var ObjectId = require('mongoose').Types.ObjectId;
const nodemailer = require("nodemailer");
let dotenv = require('dotenv');
let withCallback = require('../utils/with-callback');
dotenv.config();

// Add new Account. Identity comes from the verified login and every new account
// is a standard user; admins are promoted directly in the database.
async function addAccount(accountData, firebaseUser) {
    const existing = await Account.findOne({ Uid: firebaseUser.uid }).select('_id').lean();
    if (existing) {
        return { success: true, message: 'Account already exists.' };
    }

    return new Promise((resolve, reject) => {
        var new_account = new Account({
            DisplayName: accountData.DisplayName,
            Email: firebaseUser.email,
            IsEmailVerified: accountData.IsEmailVerified,
            AccountType: 'Standard User',
            Uid: firebaseUser.uid,
            FavoriteVideos: [],
            FollowedPlayers: [],
            FollowedCharacters: [],
            Collections: []
        });

        withCallback(new_account.save(), function (error) {
            if (error) {
                reject(error);
            } else {
                resolve({
                    success: true,
                    message: 'Account saved successfully!'
                });
                // The account is already saved, so an email fault is only logged.
                sendAdminNotification(new_account).catch((mailError) => {
                    console.error('[accounts] sign-up email failed:', mailError.message);
                });
            }
        });
    });
}

async function sendAdminNotification(account) {
    const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 587,
        secure: false, // upgrades to TLS after connecting
        requireTLS: true,
        auth: {
            user: process.env.SMTP_USERNAME,
            pass: process.env.SMTP_PASSWORD,
        },
    });

    // Plain text only: the display name is chosen by the new user.
    await transporter.sendMail({
        from: { name: 'Fighters Edge Accounts', address: process.env.SMTP_USERNAME },
        to: "mtchau@fighters-edge.com",
        subject: `${account.DisplayName} : New account signup`,
        text: `${account.DisplayName} signed up with email ${account.Email}`,
    });
}

// Fetch single account
function getAccount(uid) {
    return new Promise((resolve, reject) => {
        withCallback(Account.aggregate([
            {$match: {Uid: uid}},
            {$project: {DeviceTokens: 0}},
            {$lookup: {
                from: 'players',
                localField: 'FollowedPlayers.PlayerId',
                foreignField: '_id',
                as: 'FollowedPlayersDetails'
            }},
            {$lookup: {
                from: 'characters',
                localField: 'FollowedCharacters.CharacterId',
                foreignField: '_id',
                as: 'FollowedCharactersDetails'
            }},
            {$lookup: {
                from: 'games',
                localField: 'FollowedGames.GameId',
                foreignField: '_id',
                as: 'FollowedGamesDetails'
            }},
            {$lookup: {
                from: 'collections',
                localField: 'Collections',
                foreignField: '_id',
                as: 'Collections'
            }}
        ]), function (error, account) {
            if (error) {
                reject(error);
            } else {
                resolve({account: account});
            }
        });
    });
}

function patchAccount(accountId, accountData) {
    return new Promise((resolve, reject) => {
        withCallback(Account.findById(accountId, 'FavoriteVideos, FollowedPlayers, FollowedCharacters, FollowedGames, Collections'), function (error, account) {
            if (error) {
                reject(error);
                return;
            }
            
            account.FavoriteVideos = accountData.FavoriteVideos;
            account.FollowedPlayers = accountData.FollowedPlayers.map(player => {
                return {
                    'PlayerId': new ObjectId(player.PlayerId),
                    'AddedDate': player.AddedDate
                }
            });
            account.FollowedCharacters = accountData.FollowedCharacters.map(character => {
                return {
                    'CharacterId': new ObjectId(character.CharacterId),
                    'AddedDate': character.AddedDate
                }
            });
            account.FollowedGames = accountData.FollowedGames.map(game => {
                return {
                    'GameId': new ObjectId(game.GameId),
                    'AddedDate': game.AddedDate
                }
            });

            account.Collections = accountData.Collections.map(collection => new ObjectId(collection));
            withCallback(account.save(), function (error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({success: true});
                }
            });
        });
    });
}

module.exports = {
    addAccount,
    getAccount,
    patchAccount,
    sendAdminNotification
};
