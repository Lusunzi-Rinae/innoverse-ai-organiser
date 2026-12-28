// tests/check-db.js
// Quick sanity check: opens the database and lists the tables.
// Run with: node tests/check-db.js

const db = require('../src/config/database');

const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();

console.log('Tables in database:', tables);