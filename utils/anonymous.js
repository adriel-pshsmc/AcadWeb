'use strict';

// Generate the shared public alias format without encoding a private identity.
const crypto = require('node:crypto');

// Keep anonymous paper, thread, and comment labels consistent across features.
function createAnonymousAlias() {
  return `Anonymous Scholar #${String(crypto.randomInt(1000, 10000))}`;
}

// Export the single alias generator used by all public anonymity controls.
module.exports = {
  createAnonymousAlias
};
