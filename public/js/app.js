// public/js/app.js — browser-side JS. Talks to /api/notes and /api/tasks.

(function () {
    'use strict';

    // ---- helpers ----
    function escapeHtml(s) {
        if (s == null) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }
    function formatDate(iso) {
        if (!iso) return 'No deadline';
        const d = new Date(iso + 'T00:00:00');
        if (isNaN(d.getTime())) return iso;
        return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

    }

    function formatTimestamp(sqliteUtc) {
        if (!sqliteUtc) return '';
        // SQLite datetime('now') returns "YYYY-MM-DD HH:MM:SS" in UTC.
        // Replace space with 'T' and append 'Z' so JS parses it as UTC, then
        // toLocaleString() converts it to the user's local timezone.
        const d = new Date(sqliteUtc.replace(' ', 'T') + 'Z');
        if (isNaN(d.getTime())) return sqliteUtc;
        return d.toLocaleString(undefined, {
            year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });
    }

    function daysFromToday(iso) {
        if (!iso) return null;
        const due = new Date(iso + 'T00:00:00');
        const today = new Date(); today.setHours(0, 0, 0, 0);
        return Math.round((due - today) / (24 * 60 * 60 * 1000));
    }

    // ---- state ----
    let allTasks = [];
    let allNotes = [];
    let currentFilter = 'all';
    let currentSearch = '';


    // ---- API ----
    async function fetchTasks() {
        const r = await fetch('/api/tasks');
        if (!r.ok) throw new Error(`GET /api/tasks failed: ${r.status}`);
        allTasks = (await r.json()).tasks || [];
    }
    async function fetchNotes() {
        const r = await fetch('/api/notes');
        if (!r.ok) throw new Error(`GET /api/notes failed: ${r.status}`);
        allNotes = (await r.json()).notes || [];
    }
    async function submitNote(content) {
        const r = await fetch('/api/notes', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content }),
        });
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `POST failed: ${r.status}`); }
        return r.json();
    }
    async function patchTask(id, updates) {
        const r = await fetch(`/api/tasks/${id}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updates),
        });
        if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `PATCH failed: ${r.status}`); }
        return r.json();
    }

    async function askQuestion(question) {
        const r = await fetch('/api/ask', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question }),
        });
        if (!r.ok) {
            const e = await r.json().catch(() => ({}));
            throw new Error(e.error || `POST failed: ${r.status}`);
        }
        return r.json();
    }

    // ---- render ----
    function renderTodayPlan() {
        const el = document.getElementById('today-plan');
        const pending = allTasks.filter(t => t.status === 'pending');
        pending.sort((a, b) => {
            if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
            if (a.due_date) return -1;
            if (b.due_date) return 1;
            return a.id - b.id;
        });
        const top3 = pending.slice(0, 3);
        if (top3.length === 0) {
            el.innerHTML = '<div class="empty">Nothing pending. Add some notes to get started.</div>';
            return;
        }
        el.innerHTML = top3.map(t => {
            const d = daysFromToday(t.due_date);
            let cls = '';
            if (d !== null && d < 0) cls = 'overdue';
            else if (d === 0) cls = 'today';
            const dateLabel = t.due_date ? formatDate(t.due_date) : 'No deadline';
            const ownerLabel = t.owner || 'Unassigned';
            return `<div class="plan-item ${cls}"><div class="plan-desc">${escapeHtml(t.description)}</div><div class="plan-meta">${escapeHtml(ownerLabel)} · ${escapeHtml(dateLabel)}</div></div>`;
        }).join('');
    }

    function bucketOf(task) {
        if (task.status === 'done') return 'done';
        if (!task.due_date) return task.owner ? 'nodate' : 'unassigned';
        const d = daysFromToday(task.due_date);
        if (d < 0) return 'overdue';
        if (d === 0) return 'today';
        if (d <= 7) return 'week';
        return 'upcoming';
    }

    function renderTaskCard(task) {
        const ownerLabel = task.owner || 'Unassigned';
        const dateLabel = task.due_date ? formatDate(task.due_date) : 'No deadline';
        const d = daysFromToday(task.due_date);
        const ownerCls = task.owner ? '' : 'unassigned';
        const dateCls = task.due_date ? (d < 0 ? 'overdue' : '') : 'nodate';
        return `
      <div class="task-card ${task.status === 'done' ? 'done' : ''}" data-task-id="${task.id}">
        <input type="checkbox" class="task-checkbox" ${task.status === 'done' ? 'checked' : ''} data-task-id="${task.id}" aria-label="Mark done">
        <div class="task-body">
          <div class="task-desc">${escapeHtml(task.description)}</div>
          <div class="task-meta">
            <span class="meta-pill ${ownerCls}">${escapeHtml(ownerLabel)}</span>
            <span class="meta-pill ${dateCls}">${escapeHtml(dateLabel)}</span>
          </div>
          <div class="task-edit-container" data-task-id="${task.id}"></div>
        </div>
        <button class="task-edit-btn" data-task-id="${task.id}">Edit</button>
      </div>`;
    }
    function renderDashboard() {
        document.querySelectorAll('.bucket').forEach(b => {
            b.querySelector('.bucket-list').innerHTML = '';
            b.querySelector('.count').textContent = '0';
        });

        const searchLower = currentSearch.toLowerCase().trim();

        const filtered = allTasks.filter(t => {
            if (searchLower) {
                const hay = `${t.description} ${t.owner || ''}`.toLowerCase();
                if (!hay.includes(searchLower)) return false;
            }
            if (currentFilter === 'pending' && t.status !== 'pending') return false;
            if (currentFilter === 'done' && t.status !== 'done') return false;
            if (currentFilter === 'overdue' && !t.is_overdue) return false;
            if (currentFilter === 'unassigned' && (t.owner || t.status === 'done')) return false;
            return true;
        });

        const byBucket = {
            overdue: [], today: [], week: [], upcoming: [],
            unassigned: [], nodate: [], done: [],
        };
        for (const t of filtered) byBucket[bucketOf(t)].push(t);

        for (const [name, list] of Object.entries(byBucket)) {
            const bucket = document.querySelector(`.bucket[data-bucket="${name}"]`);
            const listEl = bucket.querySelector('.bucket-list');
            bucket.querySelector('.count').textContent = String(list.length);
            listEl.innerHTML = list.length === 0
                ? '<div class="empty">Nothing here.</div>'
                : list.map(renderTaskCard).join('');
        }
    }

    function renderNotesHistory() {
        const el = document.getElementById('notes-history');
        if (allNotes.length === 0) {
            el.innerHTML = '<div class="empty">No notes yet. Paste something above to get started.</div>';
            return;
        }
        el.innerHTML = allNotes.map(n => `
      <div class="note-item">
        <div class="note-meta">Note #${n.id} · ${escapeHtml(formatTimestamp(n.created_at))}</div>
        <div class="note-summary">${escapeHtml(n.summary || '(no summary)')}</div>
        <div class="note-content">${escapeHtml(n.content)}</div>
      </div>`).join('');
    }

    function renderAll() { renderTodayPlan(); renderDashboard(); renderNotesHistory(); }

    // ---- events ----
    async function handleNoteSubmit(e) {
        e.preventDefault();
        const ta = document.getElementById('note-content');
        const btn = document.getElementById('submit-btn');
        const status = document.getElementById('form-status');
        const content = ta.value.trim();
        if (!content) return;
        btn.disabled = true;
        status.className = 'status';
        status.textContent = 'Analysing with AI... (this can take a few seconds)';
        try {
            await submitNote(content);
            ta.value = '';
            await refresh();
            status.className = 'status success';
            status.textContent = 'Notes analysed and saved.';
            setTimeout(() => { if (status.textContent === 'Notes analysed and saved.') status.textContent = ''; }, 4000);
        } catch (err) {
            status.className = 'status error';
            status.textContent = `Error: ${err.message}`;
        } finally {
            btn.disabled = false;
        }
    }

    function handleTaskClick(e) {
        if (e.target.classList.contains('task-checkbox')) {
            const id = Number(e.target.dataset.taskId);
            const newStatus = e.target.checked ? 'done' : 'pending';
            patchTask(id, { status: newStatus }).then(refresh).catch(err => alert(`Could not update task: ${err.message}`));
            return;
        }
        if (e.target.classList.contains('task-edit-btn')) {
            openEditForm(Number(e.target.dataset.taskId));
        }
    }

    function openEditForm(taskId) {
        const task = allTasks.find(t => t.id === taskId);
        if (!task) return;
        document.querySelectorAll('.task-edit-container').forEach(c => c.innerHTML = '');
        const container = document.querySelector(`.task-edit-container[data-task-id="${taskId}"]`);
        if (!container) return;
        container.innerHTML = `
      <form class="task-edit-form" data-task-id="${taskId}">
        <input type="text" name="description" value="${escapeHtml(task.description)}" placeholder="Description" required>
        <input type="text" name="owner" value="${escapeHtml(task.owner || '')}" placeholder="Owner (blank = unassigned)">
        <input type="date" name="due_date" value="${escapeHtml(task.due_date || '')}">
        <button type="submit">Save</button>
        <button type="button" class="cancel-btn">Cancel</button>
      </form>`;
        const form = container.querySelector('form');
        form.querySelector('.cancel-btn').addEventListener('click', () => { container.innerHTML = ''; });
        form.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(form);
            const updates = {
                description: fd.get('description').trim(),
                owner: fd.get('owner').trim() || null,
                due_date: fd.get('due_date') || null,
            };
            try { await patchTask(taskId, updates); await refresh(); }
            catch (err) { alert(`Could not save: ${err.message}`); }
        });
    }

    async function handleAskSubmit(e) {
        e.preventDefault();
        const input = document.getElementById('ask-input');
        const btn = document.getElementById('ask-btn');
        const answerEl = document.getElementById('ask-answer');
        const q = input.value.trim();
        if (!q) return;

        btn.disabled = true;
        answerEl.className = 'ask-answer visible';
        answerEl.textContent = 'Thinking...';

        try {
            const data = await askQuestion(q);
            answerEl.className = 'ask-answer visible';
            answerEl.textContent = data.answer;
        } catch (err) {
            answerEl.className = 'ask-answer error visible';
            answerEl.textContent = `Error: ${err.message}`;
        } finally {
            btn.disabled = false;
        }
    }
    // ---- boot ----
    async function refresh() { await Promise.all([fetchTasks(), fetchNotes()]); renderAll(); }
    async function init() {
        document.getElementById('note-form').addEventListener('submit', handleNoteSubmit);
        document.getElementById('dashboard-panel').addEventListener('click', handleTaskClick);
        document.getElementById('ask-form').addEventListener('submit', handleAskSubmit);

        document.getElementById('task-search').addEventListener('input', (e) => {
            currentSearch = e.target.value;
            renderDashboard();
        });
        document.getElementById('task-filter').addEventListener('change', (e) => {
            currentFilter = e.target.value;
            renderDashboard();
        });

        try { await refresh(); }
        catch (err) { console.error(err); alert(`Failed to load data: ${err.message}`); }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();