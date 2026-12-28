// src/controllers/tasksController.js
//
// Handles HTTP requests about individual tasks:
//   PATCH /api/tasks/:id  -> updateTask  (partial update of any field)
//   GET   /api/tasks/:id  -> getTask     (optional — useful for debugging)

const db = require('../config/database');

// Fields a client is allowed to change. Anything else is ignored.
// This whitelist prevents a client from editing e.g. `id` or `note_id`.
const ALLOWED_FIELDS = ['description', 'owner', 'due_date', 'status'];

// PATCH /api/tasks/:id
// Body: any subset of { description, owner, due_date, status }
// Response: the updated task row
async function updateTask(req, res, next) {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'Invalid task id.' });
        }

        const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
        if (!existing) {
            return res.status(404).json({ error: `Task ${id} not found.` });
        }

        const body = req.body || {};
        const updates = {};
        for (const field of ALLOWED_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(body, field)) {
                updates[field] = body[field];
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                error:
                    'No updatable fields provided. Allowed: ' + ALLOWED_FIELDS.join(', '),
            });
        }

        // Validate + normalise each field.
        if ('description' in updates) {
            const d = updates.description;
            if (typeof d !== 'string' || d.trim().length === 0) {
                return res.status(400).json({ error: 'description must be a non-empty string.' });
            }
            updates.description = d.trim();
        }

        if ('owner' in updates) {
            const o = updates.owner;
            if (o === null || o === '') {
                updates.owner = null;
            } else if (typeof o === 'string') {
                updates.owner = o.trim() || null;
            } else {
                return res.status(400).json({ error: 'owner must be a string or null.' });
            }
        }

        if ('due_date' in updates) {
            const dd = updates.due_date;
            if (dd === null || dd === '') {
                updates.due_date = null;
            } else if (typeof dd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dd)) {
                updates.due_date = dd;
            } else {
                return res.status(400).json({ error: 'due_date must be YYYY-MM-DD or null.' });
            }
        }

        if ('status' in updates) {
            if (updates.status !== 'pending' && updates.status !== 'done') {
                return res.status(400).json({ error: "status must be 'pending' or 'done'." });
            }
        }

        // Build the UPDATE statement dynamically from the whitelisted fields.
        const setClauses = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
        const values = Object.values(updates);

        db.prepare(`UPDATE tasks SET ${setClauses} WHERE id = ?`).run(...values, id);

        const updated = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
        return res.json({ task: updated });
    } catch (err) {
        console.error('updateTask failed:', err);
        return next(err);
    }
}

// GET /api/tasks/:id — single task by id (useful for debugging)
async function getTask(req, res, next) {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'Invalid task id.' });
        }
        const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
        if (!task) return res.status(404).json({ error: `Task ${id} not found.` });
        return res.json({ task });
    } catch (err) {
        console.error('getTask failed:', err);
        return next(err);
    }
}

// GET /api/tasks
// Returns ALL tasks, flat, with a few computed fields useful for the dashboard:
//   - is_overdue: true if due_date is in the past and status is 'pending'
//   - days_until_due: integer, negative if overdue; null if no due_date
//   - note_summary: the parent note's summary (for context on the task card)
async function listTasks(req, res, next) {
    try {
        const rows = db.prepare(`
      SELECT
        t.id,
        t.note_id,
        t.description,
        t.owner,
        t.due_date,
        t.status,
        t.created_at,
        n.summary AS note_summary,
        n.content AS note_content
      FROM tasks t
      LEFT JOIN notes n ON n.id = t.note_id
      ORDER BY
        CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END,
        t.due_date ASC,
        t.id ASC
    `).all();

        // Compute derived fields in JS (simpler than doing date math in SQLite,
        // since SQLite's date functions operate on text and we want proper
        // date arithmetic in the browser's local timezone).
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const tasks = rows.map((r) => {
            let is_overdue = false;
            let days_until_due = null;

            if (r.due_date) {
                const due = new Date(r.due_date + 'T00:00:00');
                const msPerDay = 24 * 60 * 60 * 1000;
                days_until_due = Math.round((due - today) / msPerDay);
                is_overdue = days_until_due < 0 && r.status === 'pending';
            }

            return { ...r, is_overdue, days_until_due };
        });

        return res.json({ tasks });
    } catch (err) {
        console.error('listTasks failed:', err);
        return next(err);
    }
}

module.exports = { updateTask, getTask, listTasks };