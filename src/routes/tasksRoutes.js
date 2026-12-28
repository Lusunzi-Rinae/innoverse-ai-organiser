// src/routes/tasksRoutes.js
//
// Mounted in app.js at: /api/tasks
//   PATCH /api/tasks/:id  -> tasksController.updateTask
//   GET   /api/tasks/:id  -> tasksController.getTask

const express = require('express');
const router = express.Router();
const tasksController = require('../controllers/tasksController');

router.get('/', tasksController.listTasks);
router.patch('/:id', tasksController.updateTask);
router.get('/:id', tasksController.getTask);

module.exports = router;