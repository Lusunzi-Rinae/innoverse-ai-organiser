// src/controllers/askController.js
//
// POST /api/ask
// Body: { question: string }
// Builds a context string from all stored notes + tasks, then asks Gemini.
// Response: { answer: string, context_used: { notes: N, tasks: M } }

const db = require('../config/database');
const aiService = require('../services/aiService');

function buildContext() {
    const notes = db
        .prepare('SELECT id, content, summary, created_at FROM notes ORDER BY id ASC')
        .all();
    const tasks = db
        .prepare('SELECT id, description, owner, due_date, status FROM tasks ORDER BY id ASC')
        .all();

    const lines = [];

    if (notes.length === 0) {
        lines.push('(No notes have been submitted yet.)');
    } else {
        lines.push(`NOTES (${notes.length}):`);
        for (const n of notes) {
            lines.push(`- Note #${n.id} (${n.created_at}): ${n.summary || '(no summary)'}`);
            lines.push(
                `  Raw: ${n.content.slice(0, 500)}${n.content.length > 500 ? '…' : ''}`
            );
        }
    }

    if (tasks.length > 0) {
        lines.push('');
        lines.push(`TASKS (${tasks.length}):`);
        for (const t of tasks) {
            const owner = t.owner || 'unassigned';
            const due = t.due_date || 'no deadline';
            lines.push(`- [${t.status}] ${t.description} | owner: ${owner} | due: ${due}`);
        }
    }

    return {
        contextText: lines.join('\n'),
        notesCount: notes.length,
        tasksCount: tasks.length,
    };
}

async function askQuestion(req, res, next) {
    try {
        const question = (req.body && req.body.question) || '';
        if (typeof question !== 'string' || question.trim().length === 0) {
            return res
                .status(400)
                .json({ error: 'Request must include a non-empty "question" string.' });
        }
        if (question.length > 1000) {
            return res
                .status(400)
                .json({ error: 'Question is too long (max 1000 characters).' });
        }

        const { contextText, notesCount, tasksCount } = buildContext();
        const answer = await aiService.askAboutNotes(question.trim(), contextText);

        return res.json({ answer, context_used: { notes: notesCount, tasks: tasksCount } });
    } catch (err) {
        console.error('askQuestion failed:', err);
        return next(err);
    }
}

module.exports = { askQuestion };