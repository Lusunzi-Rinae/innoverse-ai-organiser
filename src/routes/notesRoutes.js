// src/routes/notesRoutes.js
//
// Maps URLs to controller functions. No logic lives here.
// Mounted in app.js at: /api/notes
//   POST /api/notes  -> notesController.createNote
//   GET  /api/notes  -> notesController.listNotes

const express = require('express');
const router = express.Router();
const notesController = require('../controllers/notesController');

router.post('/', notesController.createNote);
router.get('/', notesController.listNotes);

module.exports = router;