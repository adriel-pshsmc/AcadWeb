'use strict';

// Express routes expose only the requested session-authentication actions.
const express = require('express');
const authController = require('../controllers/authController');

// Keep login and registration pages public; logout is a POST-only action.
const router = express.Router();
router.get('/login', authController.showLogin);
router.post('/login', authController.login);
router.get('/register', authController.showRegister);
router.post('/register', authController.register);
router.post('/logout', authController.logout);

// Export the modular auth router for app.js.
module.exports = router;
