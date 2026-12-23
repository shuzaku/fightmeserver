var accountService = require("../service/accounts-service");

// Add new Account
function addAccount(req, res) {
    accountService.addAccount(req.body, req.firebaseUser)
        .then(result => {
            res.send(result);
        })
        .catch(error => {
            console.log(error);
            res.status(500).send({
                success: false,
                message: 'Error saving account',
                error: error.message
            });
        });
};

// Fetch single account
function getAccount(req, res) {
    accountService.getAccount(req.params.id)
        .then(result => {
            res.send(result);
        })
        .catch(error => {
            console.error(error);
            res.status(500).send({
                success: false,
                message: 'Error fetching account',
                error: error.message
            });
        });
}

function patchAccount(req, res) {
    accountService.patchAccount(req.params.id, req.body)
        .then(result => {
            res.send(result);
        })
        .catch(error => {
            console.log(error);
            res.status(500).send({
                success: false,
                message: 'Error updating account',
                error: error.message
            });
        });
}

module.exports = { addAccount, getAccount, patchAccount }
