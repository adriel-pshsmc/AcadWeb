'use strict';

// Express routes apply session/database authorization before accreditation handlers run.
const express = require('express');
const { validatePanelEvaluation } = require('../middleware/validate');
const panelController = require('../controllers/panelController');

// Keep every docket endpoint behind the same committee-member gate.
const router = express.Router();
router.use(panelController.requirePanelMember);

// Render the public-paper accreditation docket and validate submitted rubrics.
router.get('/', panelController.showDocket);
router.post(
  '/papers/:id/accreditation',
  validatePanelEvaluation,
  panelController.submitAccreditation
);

// Preserve the previous endpoint for existing forms and bookmarked clients.
router.post(
  '/papers/:id/evaluation',
  validatePanelEvaluation,
  panelController.submitAccreditation
);

// Export the mounted router for app.js and integration tests.
module.exports = router;
