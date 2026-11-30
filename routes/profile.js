'use strict';

// Express routes expose public profile reads and one owner-only bio update.
const express = require('express');
const profileController = require('../controllers/profileController');

// Keep owner-only profile and legacy bio writes on explicit POST routes.
const router = express.Router();
router.get('/:username', profileController.showProfile);
router.post('/:username/edit', profileController.updateProfile);
router.post('/:username/bio', profileController.updateBio);

// Export the modular profile router for app.js.
module.exports = router;
