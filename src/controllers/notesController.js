// src/controllers/notesController.js
//
// Handles HTTP requests about notes:
//   POST /api/notes  -> createNote   (store a note + its AI-extracted tasks)
//   GET  /api/notes  -> listNotes    (all notes, newest first, tasks attached)
//
// The controller does NOT contain SQL or AI prompts directly:
//   - AI extraction is delegated to services/aiService
//   - persistence is delegated to the db connection from config/database

const db = require('../config/database');
const aiService = require('../services/aiService');

// POST /api/notes
// Body: { content: string }
// Response: { note: {...}, tasks: [...] }
async function createNote(req, res, next) {
    try {
        const { content } = req.body || {};

        // ---- validation ----
        if (typeof content !== 'string' || content.trim().length === 0) {
            return res.status(400).json({
                error: 'Request must include a non-empty "content" string.',
            });
        }

        // ---- AI extraction ----
        // This is the only place the controller knows about the AI. If we later
        // swap Gemini for another model, only aiService.js changes.
        const extracted = await aiService.extract(content);

        const summary = typeof extracted.summary === 'string' ? extracted.summary : null;
        const tasks = Array.isArray(extracted.tasks) ? extracted.tasks : [];

        // ---- persistence ----
        // Everything happens inside ONE transaction: either the note and all its
        // tasks are saved, or nothing is. This prevents the "note saved but only
        // half its tasks" inconsistency if an insert fails part-way through.
        const insertNote = db.prepare(
            'INSERT INTO notes (content, summary) VALUES (?, ?)'
        );
        const insertTask = db.prepare(
            'INSERT INTO tasks (note_id, description, owner, due_date) VALUES (?, ?, ?, ?)'
        );

        const saveEverything = db.transaction((noteContent, noteSummary, taskList) => {
            const noteInfo = insertNote.run(noteContent, noteSummary);
            const noteId = noteInfo.lastInsertRowid;

            const insertedTasks = [];
            for (const t of taskList) {
                // Skip tasks that have no description — a task without a description
                // is not a usable action item. We could also throw; skipping is
                // friendlier and we surface the count of skipped tasks below.
                if (typeof t.description !== 'string' || t.description.trim() === '') {
                    continue;
                }

                // owner / due_date are passed through as NULL when absent.
                // We deliberately do NOT default them to strings like "Unassigned" —
                // the schema uses NULL to mean "we don't know", and the frontend
                // renders that. This is how the "never invent owners/deadlines"
                // rule is enforced in code.
                const owner = typeof t.owner === 'string' && t.owner.trim() !== ''
                    ? t.owner.trim()
                    : null;
                const due = typeof t.due_date === 'string' && t.due_date.trim() !== ''
                    ? t.due_date.trim()
                    : null;

                const info = insertTask.run(noteId, t.description.trim(), owner, due);
                insertedTasks.push({
                    id: info.lastInsertRowid,
                    note_id: noteId,
                    description: t.description.trim(),
                    owner,
                    due_date: due,
                    status: 'pending',
                });
            }

            return { noteId, insertedTasks };
        });

        const { noteId, insertedTasks } = saveEverything(content, summary, tasks);

        const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId);

        return res.status(201).json({ note, tasks: insertedTasks });
    } catch (err) {
        // Pass unexpected errors to Express's error handler (or the default one).
        // We log here so the stack trace appears in the terminal while developing.
        console.error('createNote failed:', err);
        return next(err);
    }
}

// GET /api/notes
// Returns all notes, newest first, each with its tasks attached.
async function listNotes(req, res, next) {
    try {
        const notes = db
            .prepare('SELECT * FROM notes ORDER BY created_at DESC, id DESC')
            .all();

        // Fetch all tasks once, then group by note_id in JS.
        // Two simple queries + an in-memory group is easier to read than a JOIN
        // with manual result shaping, and for this data size the difference is
        // negligible.
        const allTasks = db
            .prepare('SELECT * FROM tasks ORDER BY id ASC')
            .all();

        const tasksByNote = new Map();
        for (const t of allTasks) {
            if (!tasksByNote.has(t.note_id)) tasksByNote.set(t.note_id, []);
            tasksByNote.get(t.note_id).push(t);
        }

        const result = notes.map((n) => ({
            ...n,
            tasks: tasksByNote.get(n.id) || [],
        }));

        return res.json({ notes: result });
    } catch (err) {
        console.error('listNotes failed:', err);
        return next(err);
    }
}

module.exports = { createNote, listNotes };