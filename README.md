
# AI Organiser

An AI-powered organiser that turns unstructured notes (meeting notes, voice-note transcripts, messy text) into a concise summary and a prioritised, editable list of action items.

Built for **The Innoverse Junior Developer assessment** by **Lusunzi Rinae** (`lusunzirinae21@gmail.com`).

---

## Screenshots

### Add notes & Today's plan
![Add notes and Today's plan](screenshots/add-notes.png)

### Ask your notes & Dashboard (urgency buckets)
![Ask your notes and Dashboard](screenshots/ask-notes.png)

### Dashboard (continued) & Notes history
![Dashboard buckets and Notes history](screenshots/dashboard.png)

---

## What it does

1. **Make sense of notes.** Paste text into the web UI — meeting notes, a voice-note transcript, or any messy text. The app sends it to Google Gemini and returns:
   - a short summary (1–3 sentences),
   - a list of action items, each with an `owner` and `due_date` **where the text states them**.

2. **Keep you organised.** Every action item is saved in SQLite and displayed in a dashboard grouped by urgency:
   - **Overdue** · **Due today** · **Due this week** · **Upcoming** · **Unassigned** · **No date** · **Done**
   - A **"Today's plan"** panel at the top surfaces the three pending tasks due soonest.
   - An **"Ask your notes"** panel lets you ask natural-language questions over everything you have submitted (e.g. "What does Sarah need to do?").
   - **Search and filter** across tasks and owners.
   - Every AI-extracted task is **editable**: toggle done, change the owner, change the deadline, or rewrite the description. AI output is treated as a draft, not gospel.

---

## How to run it

### Prerequisites
- **Node.js 20 or newer** (developed on Node 24)
- A **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey) — free tier, no credit card required

### Setup

```bash
# 1. Clone and enter the project
git clone https://github.com/Lusunzi-Rinae/innoverse-ai-organiser.git
cd innoverse-ai-organiser

# 2. Install dependencies
npm install

# 3. Create a .env file in the project root with your API key
#    Create a file named ".env" and put this one line in it:
GEMINI_API_KEY=your_api_key_here

# 4. Start the server
npm start
```

Open **http://localhost:3000** in your browser.

The SQLite database (`database/app.db`) and its two tables (`notes`, `tasks`) are created automatically on first start. No migration step is needed.

*(For development with auto-restart on file changes, use `npm run dev`.)*

### Quick API test (without the browser)

```bash
curl -X POST http://localhost:3000/api/notes \
  -H "Content-Type: application/json" \
  -d '{"content":"John must finish the login page by Friday. Sarah will handle database integration next Monday."}'
```

### Available API endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/notes` | Submit notes → summary + action items |
| GET | `/api/notes` | All notes, newest first, with their tasks |
| GET | `/api/tasks` | All tasks (flat), with `is_overdue` and `days_until_due` |
| PATCH | `/api/tasks/:id` | Update a task's `description`, `owner`, `due_date`, or `status` |
| POST | `/api/ask` | Ask a natural-language question about all stored notes and tasks |

---

## Architecture and decisions

```
Browser (public/)
  └── HTML / CSS / vanilla JS  →  fetch()  →  REST API
                                                │
Express server (src/)                           │
  ├── routes/          URL → controller mapping │
  ├── controllers/     HTTP logic, validation   │
  ├── services/        aiService.js (Gemini)    │
  └── config/          database.js (SQLite) ────┴──► database/app.db
```

### Why this stack?

| Choice | Why |
|---|---|
| **Node.js + Express** | Matches my existing JavaScript / Express experience; no build step; every line is easy to read. |
| **SQLite (`better-sqlite3`)** | Real SQL (which I already know), zero infrastructure, synchronous API keeps controller code short and easy to reason about. |
| **Vanilla HTML/CSS/JS** | The assessment is about AI integration and problem-solving, not framework proficiency. No frontend build step and no framework churn. |
| **Google Gemini** | Free tier, no credit card, good at structured extraction. Isolated behind `aiService.extract(content)` so the model/provider can be swapped by editing one file. |

### Why a stubbed AI service first?

I built `aiService.js` as a stub first (returning a hardcoded summary and one dummy task) and verified the full HTTP → controller → SQLite path **before** adding Gemini. When Gemini was introduced, any new failure had to be in `aiService` — the rest of the pipeline was already proven. That also let me test validation, transactions, and persistence independently of network/AI flakiness.

### How the data is stored

Two tables:

- **`notes`** — `id, content, summary, created_at`
- **`tasks`** — `id, note_id (FK → notes.id, ON DELETE CASCADE), description, owner, due_date, status ('pending' | 'done'), created_at`

Both `owner` and `due_date` are **nullable**, and `NULL` means *"not stated in the notes"*. We never store strings like `"Unassigned"` in the database — the frontend renders `NULL` as "Unassigned" / "No deadline". This enforces the "do not invent missing information" rule at the schema level.

Notes and their tasks are inserted inside a single SQLite transaction (`db.transaction(...)` in `notesController.createNote`), so a failure part-way through cannot leave a note with only half its tasks.

Timestamps are stored in **UTC** (SQLite's `datetime('now')`) and converted to the browser's local timezone in the frontend.

### Single-user scope

This is a **single-user personal organiser** (one local SQLite file, no login). That matches the brief's goal of an assistant *you* would use yourself. A production multi-user version would add user accounts, move from SQLite to Postgres, and scope queries by `user_id`.

---

## How AI was used — both in the product and to build it

### In the product

- Gemini receives a system prompt instructing it to return strict JSON with `{ summary, tasks: [{ description, owner, due_date }] }`.
- `generationConfig.responseMimeType = "application/json"` asks for JSON, and `temperature: 0.2` keeps extraction factual and deterministic.
- Today's date is injected into the user prompt so relative dates ("Friday", "next Monday", "end of month") are resolved against a real date, not the model's guess (the model has no clock).
- For **"Ask your notes"**, a separate text-mode call is used with the stored notes + tasks as context; the system prompt instructs the model to answer **only from the context provided** and to say so if the answer isn't there.

### While building it

- I used an AI coding assistant as a pair programmer: drafting the schema, controller/route structure, CSS, and reviewing error paths.
- I tested each layer in isolation before moving on (database check → HTTP with stub → real AI call → frontend).
- When the AI suggested fixes for errors (e.g. Google's model deprecation 404s, 503 overload errors, PowerShell quoting issues), I verified each fix against the actual response before accepting it.

---

## Where the AI got it wrong — and what I did about it

### 1. Fabricating owners from nearby names (anti-hallucination guard)

In a test note:

> *"John mentioned that someone on the team should fix the login bug. Nobody has been assigned yet."*

The danger is that a model attributes "Fix the login bug" to **John** simply because his name appears nearby, even though he only mentioned the bug and nobody was assigned.

**What I did:** In addition to telling the model "NEVER invent an owner" in the system prompt, `aiService.js` validates every returned owner against the source text. If the owner string does not literally appear in the notes (case-insensitive), the guard rejects it, logs a warning, and stores `null`. The same guard validates `due_date` against `YYYY-MM-DD` and rejects impossible calendar dates (e.g. `2026-02-30`).

### 2. Unreliable JSON and transient 503 / deprecated model errors

During testing, Gemini returned `503 Service Unavailable` ("high demand") and, earlier, a `404` because the initial model name had been retired for new users. Even with `responseMimeType: "application/json"`, LLMs can occasionally wrap JSON in markdown fences.

**What I did:**

- `stripFences()` removes markdown code fences before `JSON.parse`, and `extract()` retries once if the response still isn't valid JSON.
- `callGemini()` retries transient errors (`429`, `5xx`) with exponential backoff (1s, 2s), and **falls back through a list of models** (`gemini-3.8-flash` → `3.7-flash` → `3.6-flash` → `3.5-flash`) when a model returns `503` or `404`. Permanent client errors (`400`, `403`) fail fast with a clear message.

### 3. Handling vague dates and gibberish honestly

- Vague dates ("soon", "when possible", "next week" with no specific day) return `due_date: null` rather than inventing a day.
- Non-coherent notes (e.g. random keystrokes) return an honest summary and an empty task list rather than hallucinated tasks.

---

## Test datasets

Three sets of notes are saved in `tests/` and were run through the API:

| File | What it tests | What happened |
|---|---|---|
| `tests/dataset-1-clean.txt` | Clear owners and relative dates ("Friday", "next Monday", "before Wednesday") plus an unassigned issue | Owners John / Sarah extracted; relative dates resolved to `YYYY-MM-DD`; unassigned issue stored with `owner: null`, `due_date: null`. |
| `tests/dataset-2-missing-info.txt` | A mentioned name ("John mentioned...") who is **not** the owner; "end of month" | Login bug got `owner: null` (not John); "end of month" resolved to `2026-12-31`. |
| `tests/dataset-3-vague-and-messy.txt` | Vague deadlines ("soon", "when possible", "next week") + messy text / typos | Vague deadlines returned `null`; owners Lisa / Tom extracted; the messy sentence produced no false task. |

---

## What I would improve with more time

1. **Adaptive model selection:** remember which model recently returned `503` and put the healthiest model first, avoiding the 1s backoff on every request when the newest model is overloaded.
2. **Structured output via `responseSchema`:** Gemini supports a JSON schema for stricter responses than prompt instructions + `responseMimeType`.
3. **Voice-note recording/transcription:** the brief asks for *pasted* transcripts; as a bonus I'd add browser SpeechRecognition or the Whisper API so users can speak directly instead of pasting.
4. **Delete notes / undo:** allow removing a note (cascade already deletes its tasks) and an undo for status changes.
5. **Persistent storage on deploy:** SQLite on Render's free tier is ephemeral. For production, move to Postgres or a persistent disk.
6. **Automated tests:** turn the manual API checks into an automated test script / CI step.
7. **Client-side rate-limit handling:** a small queue in the frontend so rapid submissions don't hit free-tier RPM limits.

---

## Project structure

```
Innoverse-AI-Organiser/
├── src/
│   ├── config/database.js        # SQLite connection + schema
│   ├── controllers/
│   │   ├── notesController.js    # POST/GET /api/notes
│   │   ├── tasksController.js    # GET/PATCH /api/tasks
│   │   └── askController.js      # POST /api/ask (Q&A over stored notes)
│   ├── services/aiService.js     # Gemini call + JSON guard + model fallbacks
│   ├── routes/
│   │   ├── notesRoutes.js
│   │   ├── tasksRoutes.js
│   │   └── askRoutes.js
│   └── app.js                    # Express server entry point
├── public/
│   ├── index.html
│   ├── css/style.css
│   └── js/app.js                 # browser-side JS
├── database/                     # app.db created at runtime (gitignored)
├── screenshots/                  # images used in this README
├── tests/
│   ├── check-db.js
│   ├── dataset-1-clean.txt
│   ├── dataset-2-missing-info.txt
│   └── dataset-3-vague-and-messy.txt
├── .env                          # GEMINI_API_KEY (gitignored)
├── .gitignore
├── package.json
└── README.md
```

## Security notes

- The Gemini API key lives in `.env` (gitignored) and is never exposed to the browser. All AI calls happen server-side.
- The client can only update whitelisted task fields (`description`, `owner`, `due_date`, `status`) via `PATCH /api/tasks/:id`.
- The database file is gitignored so the repository has no test data or secrets.
```
