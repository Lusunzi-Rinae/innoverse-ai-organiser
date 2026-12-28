// src/routes/askRoutes.js
// Mounted in app.js at: /api/ask
//   POST /api/ask -> askController.askQuestion

const express = require('express');
const router = express.Router();
const askController = require('../controllers/askController');

router.post('/', askController.askQuestion);

module.exports = router;