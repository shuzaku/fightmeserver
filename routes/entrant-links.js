const express = require('express');
const router = express.Router();
const entrantLinksController = require('../controller/entrant-links');

// Resolving anonymous start.gg identities that show up unnamed in the
// rankings — see service/entrant-links-service.js.
router.get('/entrant-links/unlinked', entrantLinksController.getUnlinkedIdentities);
router.post('/entrant-links', entrantLinksController.linkIdentityToPlayer);

module.exports = router;
