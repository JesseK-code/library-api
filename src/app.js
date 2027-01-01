const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDb } = require('./store');
const { requireAuth } = require('../middleware/auth');
const { jwtSecret } = require('./config/env');

const app = express();
app.use(express.json());

// Root info route
app.get('/', (req, res) => {
  res.json({
    service: 'Library Booking REST API',
    status: 'ok',
    endpoints: [
      'GET /health',
      'POST /auth/register',
      'POST /auth/login',
      'GET /books',
      'GET /books/:id',
      'POST /books',
      'POST /bookings',
      'POST /bookings/:id/return',
      'GET /bookings',
    ],
  });
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Register user
app.post('/auth/register', async (req, res, next) => {
  try {
    const { name, email, password } = req.body || {};

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email, and password are required' });
    }
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const db = getDb();

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
    if (exists) {
      return res.status(409).json({ error: 'User with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const info = db
      .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
      .run(String(name).trim(), normalizedEmail, passwordHash);

    return res.status(201).json({
      id: Number(info.lastInsertRowid),
      name: String(name).trim(),
      email: normalizedEmail,
    });
  } catch (err) {
    return next(err);
  }
});

// Login user
app.post('/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'email and password are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const db = getDb();
    const user = db
      .prepare('SELECT id, email, password_hash FROM users WHERE email = ?')
      .get(normalizedEmail);

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign({ sub: user.id, email: user.email }, jwtSecret, {
      expiresIn: '1h',
    });

    return res.json({ token });
  } catch (err) {
    return next(err);
  }
});

// Create book (protected)
app.post('/books', requireAuth, (req, res, next) => {
  try {
    const { title, author, isbn } = req.body || {};
    if (!title || !author || !isbn) {
      return res.status(400).json({ error: 'title, author, and isbn are required' });
    }

    const cleanIsbn = String(isbn).trim();
    const db = getDb();

    const dup = db.prepare('SELECT id FROM books WHERE isbn = ?').get(cleanIsbn);
    if (dup) {
      return res.status(409).json({ error: 'Book with this ISBN already exists' });
    }

    const info = db
      .prepare('INSERT INTO books (title, author, isbn, available) VALUES (?, ?, ?, 1)')
      .run(String(title).trim(), String(author).trim(), cleanIsbn);

    const book = db
      .prepare('SELECT id, title, author, isbn, available FROM books WHERE id = ?')
      .get(info.lastInsertRowid);

    return res.status(201).json({
      ...book,
      available: Boolean(book.available),
    });
  } catch (err) {
    return next(err);
  }
});

// List books
app.get('/books', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, title, author, isbn, available FROM books ORDER BY id ASC')
    .all();

  res.json({
    books: rows.map((b) => ({ ...b, available: Boolean(b.available) })),
  });
});

// Get single book
app.get('/books/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid book id' });
  }

  const db = getDb();
  const book = db
    .prepare('SELECT id, title, author, isbn, available FROM books WHERE id = ?')
    .get(id);

  if (!book) {
    return res.status(404).json({ error: 'Book not found' });
  }

  return res.json({ ...book, available: Boolean(book.available) });
});

// Borrow / book a book (protected, atomic transaction)
app.post('/bookings', requireAuth, (req, res, next) => {
  try {
    const { bookId } = req.body || {};
    const parsedBookId = Number(bookId);
    if (!parsedBookId) {
      return res.status(400).json({ error: 'bookId is required' });
    }

    const db = getDb();
    const createBookingTx = db.transaction(() => {
      const book = db.prepare('SELECT id, available FROM books WHERE id = ?').get(parsedBookId);
      if (!book) {
        return { errorStatus: 404, error: 'Book not found' };
      }
      if (!book.available) {
        return { errorStatus: 409, error: 'Book is already booked' };
      }

      db.prepare('UPDATE books SET available = 0 WHERE id = ?').run(parsedBookId);
      const info = db
        .prepare('INSERT INTO bookings (book_id, user_id, status) VALUES (?, ?, ?)')
        .run(parsedBookId, req.user.sub, 'active');

      const booking = db
        .prepare('SELECT id, book_id AS bookId, user_id AS userId, status FROM bookings WHERE id = ?')
        .get(info.lastInsertRowid);

      return { booking };
    });

    const result = createBookingTx();
    if (result.error) {
      return res.status(result.errorStatus).json({ error: result.error });
    }
    return res.status(201).json(result.booking);
  } catch (err) {
    return next(err);
  }
});

// Return a booked book (protected, atomic transaction)
app.post('/bookings/:id/return', requireAuth, (req, res, next) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ error: 'Invalid booking id' });
    }

    const db = getDb();
    const returnTx = db.transaction(() => {
      const booking = db
        .prepare('SELECT id, book_id, user_id, status FROM bookings WHERE id = ?')
        .get(bookingId);

      if (!booking) {
        return { errorStatus: 404, error: 'Booking not found' };
      }
      if (booking.user_id !== req.user.sub) {
        return { errorStatus: 403, error: 'You cannot return another user booking' };
      }
      if (booking.status === 'returned') {
        return { errorStatus: 409, error: 'Booking already returned' };
      }

      db.prepare(
        "UPDATE bookings SET status = 'returned', returned_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(bookingId);
      db.prepare('UPDATE books SET available = 1 WHERE id = ?').run(booking.book_id);

      return {
        booking: {
          id: booking.id,
          bookId: booking.book_id,
          userId: booking.user_id,
          status: 'returned',
        },
      };
    });

    const result = returnTx();
    if (result.error) {
      return res.status(result.errorStatus).json({ error: result.error });
    }
    return res.json(result.booking);
  } catch (err) {
    return next(err);
  }
});

// List current user's bookings (protected)
app.get('/bookings', requireAuth, (req, res) => {
  const db = getDb();
  const bookings = db
    .prepare(
      'SELECT id, book_id AS bookId, user_id AS userId, status FROM bookings WHERE user_id = ? ORDER BY id ASC'
    )
    .all(req.user.sub);

  res.json({ bookings });
});

// 404 fallback
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Central error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;