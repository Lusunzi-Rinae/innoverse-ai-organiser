// src/app.js
//
// Entry point. Starts the Express server, wires middleware and routes.
// Run with: npm start   (production)  or   npm run dev   (nodemon)

require('dotenv').config();

const express = require('express');
const path = require('path');

const notesRoutes = require('./routes/notesRoutes');
const tasksRoutes = require('./routes/tasksRoutes');
const askRoutes = require('./routes/askRoutes');

const app = express();
const PORT = process.env.PORT || 3000;

// Parse JSON request bodies into req.body.
// Without this, POST /api/notes would see req.body === undefined.
app.use(express.json());

// Serve static files from /public:
//   GET /               -> public/index.html
//   GET /css/style.css  -> public/css/style.css
//   GET /js/app.js      -> public/js/app.js
app.use(express.static(path.join(__dirname, '..', 'public')));

// API routes
app.use('/api/notes', notesRoutes);
app.use('/api/tasks', tasksRoutes);
app.use('/api/ask', askRoutes);

// Central error handler. Any error passed to next(err) from a route
// lands here and becomes a 500 JSON response instead of an HTML stack trace.
// (Express 5: the 4-argument signature is still required for error middleware.)
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
    console.log(`AI Organiser running at http://localhost:${PORT}`);
});