// Runs a Mongoose query or save and reports to a Node-style callback. Mongoose 7
// dropped its own callback support; this keeps `function (error, result)` working.
// An error thrown inside the callback is not caught here, so it reaches the
// process-level handlers in src/app.js.
module.exports = function withCallback(operation, callback) {
  operation.then((result) => callback(null, result), callback);
};
