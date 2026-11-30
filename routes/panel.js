'use strict';

// Express routes apply session/database authorization before any panel handler runs.
const express = require('express');
const { validatePanelEvaluation } = require('../middleware/validate');
const panelController = require('../controllers/panelController');

// Keep every docket endpoint behind the same committee-member gate.
const router = express.Router();
router.use(panelController.requirePanelMember);

// Render the live docket and persist only manually validated rubric submissions.
router.get('/', panelController.showDocket);
router.post(
  '/papers/:id/evaluation',
  validatePanelEvaluation,
  panelController.submitEvaluation
);

// Export the mounted router for app.js and integration tests.
module.exports = router;
