'use strict';

// Express routes expose public profile reads and one owner-only bio update.
const express = require('express');
const profileController = require('../controllers/profileController');

// Keep the bio write separate from the public profile URL.
const router = express.Router();
router.get('/:username', profileController.showProfile);
router.post('/:username/bio', profileController.updateBio);

// Export the modular profile router for app.js.
module.exports = router;
