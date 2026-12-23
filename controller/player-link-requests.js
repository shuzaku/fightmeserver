const PlayerLinkRequest = require('../models/player-link-requests');
const Player = require('../models/players');
const Account = require('../models/accounts');
const linkService = require('../service/player-account-link-service');

// Who may call each of these is decided in middleware/access.js. AccountId and
// accountId are filled in there with the real caller, never taken on trust.

// Stops one account from filling the admins' review queue.
const MAX_PENDING = 5;

const isId = (id) => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
const setLink = (playerId, accountId) => new Promise((resolve, reject) =>
    linkService.setLinkByPlayerId(String(playerId), String(accountId), (err) =>
        (err ? reject(err) : resolve())));

function fail(status, message) {
    return Object.assign(new Error(message), { status });
}

const handle = (fn) => async (req, res) => {
    try {
        res.send(await fn(req));
    } catch (err) {
        if (err.status) return res.status(err.status).send({ success: false, message: err.message });
        console.error('[player-links]', err.message);
        res.status(500).send({ success: false, message: 'Something went wrong. Please try again.' });
    }
};

// POST /player-link-requests  { PlayerId }
const createRequest = handle(async (req) => {
    const { AccountId, PlayerId } = req.body;
    if (!isId(PlayerId)) throw fail(400, 'PlayerId is required');
    if (!(await Player.exists({ _id: PlayerId }))) throw fail(404, 'Player not found');

    const holder = await linkService.findHolder(PlayerId);
    if (holder) {
        throw fail(400, String(holder) === AccountId
            ? 'This player is already linked to your account'
            : 'This player is already linked to another account');
    }

    const existing = await PlayerLinkRequest.findOne({ AccountId, PlayerId });
    if (existing && existing.Status === 'pending') {
        return { request: existing, message: 'A request is already pending' };
    }
    if (await PlayerLinkRequest.countDocuments({ AccountId, Status: 'pending' }) >= MAX_PENDING) {
        throw fail(429, `You can have ${MAX_PENDING} requests waiting at once. Cancel one or wait for a review.`);
    }

    // Asking again after a rejection, or after an approved link was removed.
    const request = existing || new PlayerLinkRequest({ AccountId, PlayerId });
    request.Status = 'pending';
    request.RejectionNote = undefined;
    try {
        return { request: await request.save() };
    } catch (err) {
        if (err.code === 11000) throw fail(409, 'A request is already pending');
        throw err;
    }
});

// GET /player-link-requests?playerId=
const getByAccountAndPlayer = handle(async (req) => {
    const { accountId, playerId } = req.query;
    if (!isId(playerId)) throw fail(400, 'playerId is required');
    return { request: await PlayerLinkRequest.findOne({ AccountId: accountId, PlayerId: playerId }) };
});

// GET /player-link-requests?status=pending
const listPending = handle(async (req) => {
    if (req.query.status !== 'pending') throw fail(400, 'Use status=pending');
    const requests = await PlayerLinkRequest.find({ Status: 'pending' })
        .sort({ createdAt: 1 })
        .populate('AccountId', 'DisplayName Email')
        .populate('PlayerId', 'Name Slug');
    return { requests };
});

async function pendingRequest(id) {
    const request = isId(id) ? await PlayerLinkRequest.findById(id) : null;
    if (!request) throw fail(404, 'Request not found');
    if (request.Status !== 'pending') throw fail(400, 'This request is no longer pending');
    return request;
}

async function close(request, note) {
    request.Status = 'rejected';
    request.RejectionNote = note;
    return request.save();
}

// PUT /player-link-requests/:id/approve
const approveRequest = handle(async (req) => {
    const request = await pendingRequest(req.params.id);
    if (!(await Player.exists({ _id: request.PlayerId }))) {
        await close(request, 'Player was deleted');
        throw fail(400, 'That player no longer exists; request closed');
    }
    if (!(await Account.exists({ _id: request.AccountId }))) {
        await close(request, 'Account was deleted');
        throw fail(400, 'That account no longer exists; request closed');
    }
    const holder = await linkService.findHolder(request.PlayerId);
    if (holder && String(holder) !== String(request.AccountId)) {
        await close(request, 'Player is already linked');
        throw fail(400, 'Player is now linked to another account; request closed');
    }
    await setLink(request.PlayerId, request.AccountId);
    request.Status = 'approved';
    request.RejectionNote = undefined;
    return { success: true, request: await request.save() };
});

// PUT /player-link-requests/:id/reject  { RejectionNote? }
const rejectRequest = handle(async (req) => {
    const request = await pendingRequest(req.params.id);
    const note = req.body && req.body.RejectionNote;
    const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : 'Rejected by admin';
    return { success: true, request: await close(request, text) };
});

// DELETE /player-link-requests/:id
const cancelRequest = handle(async (req) => {
    const request = await pendingRequest(req.params.id);
    if (String(request.AccountId) !== req.query.accountId) throw fail(403, 'Not your request');
    await PlayerLinkRequest.deleteOne({ _id: request._id, Status: 'pending' });
    return { success: true };
});

// PUT /players/:id/account  { AccountId }
const linkDirectly = handle(async (req) => {
    const accountId = String((req.body && req.body.AccountId) || '').toLowerCase();
    if (!isId(req.params.id) || !isId(accountId)) throw fail(400, 'A player and an AccountId are required');
    if (!(await Player.exists({ _id: req.params.id }))) throw fail(404, 'Player not found');
    if (!(await Account.exists({ _id: accountId }))) throw fail(404, 'Account not found');
    const holder = await linkService.findHolder(req.params.id);
    if (holder && String(holder) !== accountId) {
        throw fail(409, 'This player is linked to another account. Unlink it first.');
    }
    await setLink(req.params.id, accountId);
    return { success: true };
});

// DELETE /players/:id/account
const unlink = handle(async (req) => {
    if (!isId(req.params.id)) throw fail(400, 'Invalid player');
    await linkService.unlinkPlayer(req.params.id);
    return { success: true };
});

module.exports = {
    createRequest,
    getByAccountAndPlayer,
    listPending,
    approveRequest,
    rejectRequest,
    cancelRequest,
    linkDirectly,
    unlink,
};
