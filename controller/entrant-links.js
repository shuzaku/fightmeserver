var entrantLinksService = require("../service/entrant-links-service");

// GET /entrant-links/unlinked?gameId=...&limit=50
function getUnlinkedIdentities(req, res) {
    entrantLinksService.getUnlinkedIdentities({
        gameId: req.query.gameId,
        limit: req.query.limit,
    })
        .then(result => {
            res.send(result);
        })
        .catch(error => {
            console.error(error);
            res.status(500).send({
                success: false,
                message: 'Error fetching unlinked identities',
                error: error.message
            });
        });
}

// POST /entrant-links  { startggPlayerId, playerId }
function linkIdentityToPlayer(req, res) {
    var body = req.body || {};
    entrantLinksService.linkIdentityToPlayer(body.startggPlayerId, body.playerId)
        .then(result => {
            res.send(result);
        })
        .catch(error => {
            console.error(error);
            // A bad id is the caller's problem, not a server fault.
            var isBadInput = /must be a number|not a valid id|No player found/i.test(error.message || '');
            res.status(isBadInput ? 400 : 500).send({
                success: false,
                message: 'Error linking identity to player',
                error: error.message
            });
        });
}

module.exports = { getUnlinkedIdentities, linkIdentityToPlayer };
