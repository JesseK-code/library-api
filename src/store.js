const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { dbPath } = require('./config/env');

let db;

function initDb(targetPath = dbPath) {
  if (db) {
    db.close();
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(targetPath)), { recursive: true });
  }

  db = new Database(targetPath);
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      isbn TEXT NOT NULL UNIQUE,
      available INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES books(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      returned_at TEXT
    );
  `);

  return db;
}

function getDb() {
  if (!db) {
    return initDb();
  }
  return db;
}

function resetStore() {
  const database = getDb();
  database.exec(`
    DELETE FROM bookings;
    DELETE FROM books;
    DELETE FROM users;
    DELETE FROM sqlite_sequence WHERE name IN ('users', 'books', 'bookings');
  `);
}

module.exports = { initDb, getDb, resetStore };