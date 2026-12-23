const express = require('express');
const router = express.Router();
const controller = require('../controller/player-link-requests');

// Linking a player profile to an account. Users ask, admins decide; who may
// call what is in middleware/access.js.
router.post('/player-link-requests', controller.createRequest);
router.get('/player-link-requests', (req, res) =>
    req.query.status
        ? controller.listPending(req, res)
        : controller.getByAccountAndPlayer(req, res));
router.put('/player-link-requests/:id/approve', controller.approveRequest);
router.put('/player-link-requests/:id/reject', controller.rejectRequest);
router.delete('/player-link-requests/:id', controller.cancelRequest);

// Direct link (admins) and unlink (admins, or whoever the player belongs to).
router.put('/players/:id/account', controller.linkDirectly);
router.delete('/players/:id/account', controller.unlink);

module.exports = router;
