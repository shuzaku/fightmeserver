var Account = require('../models/accounts');
var Player = require('../models/players');
var PlayerLinkRequest = require('../models/player-link-requests');
var mongoose = require('mongoose');
var withCallback = require('../utils/with-callback');
var ObjectId = mongoose.Types.ObjectId;

function isObjectIdString(id) {
  return id && ObjectId.isValid(String(id)) && String(new ObjectId(String(id))) === String(id);
}

/** Merge array field + legacy single into string ids. */
function mergedPlayerIdsForAccount(doc) {
  if (!doc) {
    return [];
  }
  var out = [];
  if (Array.isArray(doc.LinkedPlayerIds)) {
    for (var i = 0; i < doc.LinkedPlayerIds.length; i += 1) {
      out.push(String(doc.LinkedPlayerIds[i]));
    }
  }
  if (doc.LinkedPlayerId) {
    out.push(String(doc.LinkedPlayerId));
  }
  var u = [];
  for (var j = 0; j < out.length; j += 1) {
    if (u.indexOf(out[j]) < 0) {
      u.push(out[j]);
    }
  }
  return u;
}

/**
 * @param {string} playerId
 * @param {string} accountId
 */
function linkPlayerToAccountWithDocs(player, account, done) {
  var pOid = player._id;
  if (player.AccountId && !player.AccountId.equals(account._id)) {
    return withCallback(Account.findById(player.AccountId), function (eOld, oldAcc) {
      if (eOld) {
        return done(eOld);
      }
      if (oldAcc) {
        if (oldAcc.LinkedPlayerIds) {
          oldAcc.LinkedPlayerIds.pull(pOid);
        }
        oldAcc.set('LinkedPlayerId', null);
        return withCallback(oldAcc.save(), function (eS) {
          if (eS) {
            return done(eS);
          }
          return applyAddPlayerToAccount(player, account, done);
        });
      }
      return applyAddPlayerToAccount(player, account, done);
    });
  }
  return applyAddPlayerToAccount(player, account, done);
}

/**
 * @param {import('mongoose').Document} player
 * @param {import('mongoose').Document} account
 */
function applyAddPlayerToAccount(player, account, done) {
  var pOid = player._id;
  var aOid = account._id;
  if (!account.LinkedPlayerIds) {
    account.LinkedPlayerIds = [];
  }
  if (!account.LinkedPlayerIds.some(function (x) { return x.equals(pOid); })) {
    account.LinkedPlayerIds.push(pOid);
  }
  account.set('LinkedPlayerId', null);
  player.set('AccountId', aOid);
  return withCallback(account.save(), function (e1) {
    if (e1) {
      return done(e1);
    }
    return withCallback(player.save(), function (e2) {
      done(e2);
    });
  });
}

/**
 * @param {string} playerId
 * @param {string|null|undefined} accountId  use null, '', or "null" to unlink
 * @param {function} done (err) =>
 */
function setLinkByPlayerId(playerId, accountId, done) {
  if (!isObjectIdString(playerId)) {
    return done(new Error('Invalid player id'));
  }
  if (accountId === null || accountId === '' || (typeof accountId === 'string' && accountId.toLowerCase() === 'null')) {
    return withCallback(Player.findById(new ObjectId(String(playerId))), function (e2, player) {
      if (e2) {
        return done(e2);
      }
      if (!player) {
        return done(new Error('Player not found'));
      }
      return clearPlayerLink(player, done);
    });
  }
  if (!isObjectIdString(accountId)) {
    return done(new Error('Invalid account id'));
  }
  const pOid = new ObjectId(String(playerId));
  const aOid = new ObjectId(String(accountId));
  return withCallback(Player.findById(pOid), function (err, player) {
    if (err) {
      return done(err);
    }
    if (!player) {
      return done(new Error('Player not found'));
    }
    return withCallback(Account.findById(aOid), function (e2, account) {
      if (e2) {
        return done(e2);
      }
      if (!account) {
        return done(new Error('Account not found'));
      }
      return linkPlayerToAccountWithDocs(player, account, done);
    });
  });
}

/**
 * @param {import('mongoose').Document} player
 */
function clearPlayerLink(player, done) {
  if (!player) {
    return done(new Error('Player not found'));
  }
  if (!player.AccountId) {
    return done();
  }
  var aid = player.AccountId;
  withCallback(Account.findById(aid), function (err, acc) {
    if (err) {
      return done(err);
    }
    player.set('AccountId', null);
    if (acc) {
      if (acc.LinkedPlayerIds) {
        acc.LinkedPlayerIds.pull(player._id);
      }
      acc.set('LinkedPlayerId', null);
      return withCallback(acc.save(), function (e2) {
        if (e2) {
          return done(e2);
        }
        return withCallback(player.save(), done);
      });
    }
    return withCallback(player.save(), done);
  });
}

/**
 * @param {string} accountMongoId
 * @param {string[]|null} desiredIds
 * @param {function} done
 */
function reconcileAccountLinkedPlayerIds(accountMongoId, desiredIds, done) {
  if (!isObjectIdString(accountMongoId)) {
    return done(new Error('Invalid account id'));
  }
  if (!Array.isArray(desiredIds)) {
    return done(new Error('LinkedPlayerIds must be an array'));
  }
  return withCallback(Account.findById(new ObjectId(String(accountMongoId))), function (e, account) {
    if (e) {
      return done(e);
    }
    if (!account) {
      return done(new Error('Account not found'));
    }
    var want = desiredIds
      .map(function (x) { return String(x); })
      .filter(function (s) { return s && s !== 'null' && s !== 'undefined' && isObjectIdString(s); });
    var current = mergedPlayerIdsForAccount(account);
    var toAdd = want.filter(function (p) { return current.indexOf(p) < 0; });
    var toRemove = current.filter(function (p) { return want.indexOf(p) < 0; });

    function doRemove(i) {
      if (i >= toRemove.length) {
        return doAdd(0);
      }
      return setLinkByPlayerId(toRemove[i], null, function (er) {
        if (er) {
          return done(er);
        }
        return doRemove(i + 1);
      });
    }

    function doAdd(i) {
      if (i >= toAdd.length) {
        return done();
      }
      return setLinkByPlayerId(toAdd[i], String(accountMongoId), function (er) {
        if (er) {
          return done(er);
        }
        return doAdd(i + 1);
      });
    }

    return doRemove(0);
  });
}

/**
 * @param {mongoose.Types.ObjectId} aOid
 */
function unlinkAccountCompletely(aOid, done) {
  return reconcileAccountLinkedPlayerIds(String(aOid), [], done);
}

/**
 * @param {string|null|undefined} linkedPlayerId
 * @param {string} accountMongoId
 */
function setLinkByAccountId(linkedPlayerId, accountMongoId, done) {
  if (!isObjectIdString(accountMongoId)) {
    return done(new Error('Invalid account id'));
  }
  if (linkedPlayerId === null || linkedPlayerId === '' || (typeof linkedPlayerId === 'string' && linkedPlayerId.toLowerCase() === 'null')) {
    return unlinkAccountCompletely(new ObjectId(String(accountMongoId)), done);
  }
  if (!isObjectIdString(linkedPlayerId)) {
    return done(new Error('Invalid player id'));
  }
  return setLinkByPlayerId(String(linkedPlayerId), String(accountMongoId), done);
}

/**
 * The account already holding this player, or null. Checks the accounts as well
 * as the player, because older links were only written to the account.
 */
async function findHolder(playerId) {
  const pOid = new ObjectId(String(playerId));
  const player = await Player.findById(pOid).select('AccountId').lean();
  if (player && player.AccountId) {
    return player.AccountId;
  }
  const account = await Account.findOne({
    $or: [{ LinkedPlayerIds: pOid }, { LinkedPlayerId: pOid }],
  }).select('_id').lean();
  return account ? account._id : null;
}

/** Removes this player's link from the player and from every account. */
async function unlinkPlayer(playerId) {
  const pOid = new ObjectId(String(playerId));
  await Account.updateMany({ LinkedPlayerIds: pOid }, { $pull: { LinkedPlayerIds: pOid } });
  await Account.updateMany({ LinkedPlayerId: pOid }, { $set: { LinkedPlayerId: null } });
  await Player.updateOne({ _id: pOid }, { $set: { AccountId: null } });
}

/** Throws when merging these two players would leave one account without its link. */
async function checkMerge(fromId, toId) {
  const from = await findHolder(fromId);
  const to = from && await findHolder(toId);
  if (to && String(from) !== String(to)) {
    throw Object.assign(new Error(
      'These players are linked to two different accounts. Unlink one of them first, then merge.'
    ), { status: 409 });
  }
}

// When an account asked for both players, the request that got furthest stays.
const REQUEST_RANK = { rejected: 0, pending: 1, approved: 2 };

/** Moves links, link requests and follows from one player to another, for a merge. */
async function movePlayer(fromId, toId) {
  const from = new ObjectId(String(fromId));
  const to = new ObjectId(String(toId));

  const holder = await findHolder(from);
  if (holder) {
    // Swapped in place: AutoStream treats the first linked player as the main one.
    await Account.updateMany(
      { $and: [{ LinkedPlayerIds: from }, { LinkedPlayerIds: { $ne: to } }] },
      { $set: { 'LinkedPlayerIds.$[link]': to } },
      { arrayFilters: [{ link: from }] }
    );
    await Account.updateMany({ LinkedPlayerIds: from }, { $pull: { LinkedPlayerIds: from } });
    await Account.updateMany({ LinkedPlayerId: from }, { $set: { LinkedPlayerId: to } });
    await Account.updateOne({ _id: holder }, { $addToSet: { LinkedPlayerIds: to } });
    await Player.updateOne({ _id: to }, { $set: { AccountId: holder } });
  }

  for (const request of await PlayerLinkRequest.find({ PlayerId: from })) {
    const other = await PlayerLinkRequest.findOne({ AccountId: request.AccountId, PlayerId: to });
    if (other && REQUEST_RANK[other.Status] >= REQUEST_RANK[request.Status]) {
      await PlayerLinkRequest.deleteOne({ _id: request._id });
      continue;
    }
    if (other) await PlayerLinkRequest.deleteOne({ _id: other._id });
    await PlayerLinkRequest.updateOne({ _id: request._id }, { $set: { PlayerId: to } });
  }

  const follows = await Account.updateMany(
    { $and: [{ 'FollowedPlayers.PlayerId': from }, { 'FollowedPlayers.PlayerId': { $ne: to } }] },
    { $set: { 'FollowedPlayers.$[follow].PlayerId': to } },
    { arrayFilters: [{ 'follow.PlayerId': from }] }
  );
  await Account.updateMany(
    { 'FollowedPlayers.PlayerId': from },
    { $pull: { FollowedPlayers: { PlayerId: from } } }
  );

  return { linkMoved: Boolean(holder), followsMoved: follows.modifiedCount };
}

module.exports = {
  checkMerge: checkMerge,
  movePlayer: movePlayer,
  findHolder: findHolder,
  unlinkPlayer: unlinkPlayer,
  setLinkByPlayerId: setLinkByPlayerId,
  setLinkByAccountId: setLinkByAccountId,
  reconcileAccountLinkedPlayerIds: reconcileAccountLinkedPlayerIds,
  mergedPlayerIdsForAccount: mergedPlayerIdsForAccount,
};
