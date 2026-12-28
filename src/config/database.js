// src/config/database.js
// Opens the SQLite database and ensures the schema exists.
// Any module that needs the database does: const db = require('./config/database');

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const databaseDir = path.join(__dirname, '..', '..', 'database');
const databasePath = path.join(databaseDir, 'app.db');

if (!fs.existsSync(databaseDir)) {
    fs.mkdirSync(databaseDir, { recursive: true });
}

const db = new Database(databasePath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    content    TEXT    NOT NULL,
    summary    TEXT,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id     INTEGER NOT NULL,
    description TEXT    NOT NULL,
    owner       TEXT,
    due_date    TEXT,
    status      TEXT    NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'done')),
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
  );
`);

module.exports = db;