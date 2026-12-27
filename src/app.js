const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { store } = require('./store');
const { requireAuth, JWT_SECRET } = require('../middleware/auth');

const app = express();
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Register user
app.post('/auth/register', async (req, res) => {
  const { name, email, password } = req.body || {};

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'name, email, and password are required' });
  }

  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const exists = store.users.some((u) => u.email === normalizedEmail);
  if (exists) {
    return res.status(409).json({ error: 'User with this email already exists' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = {
    id: store.nextUserId++,
    name: String(name).trim(),
    email: normalizedEmail,
    passwordHash,
  };
  store.users.push(user);

  return res.status(201).json({
    id: user.id,
    name: user.name,
    email: user.email,
  });
});

// Login user
app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const user = store.users.find((u) => u.email === normalizedEmail);
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, {
    expiresIn: '1h',
  });

  return res.json({ token });
});

// Create book (protected)
app.post('/books', requireAuth, (req, res) => {
  const { title, author, isbn } = req.body || {};

  if (!title || !author || !isbn) {
    return res.status(400).json({ error: 'title, author, and isbn are required' });
  }

  const cleanIsbn = String(isbn).trim();
  if (store.books.some((b) => b.isbn === cleanIsbn)) {
    return res.status(409).json({ error: 'Book with this ISBN already exists' });
  }

  const book = {
    id: store.nextBookId++,
    title: String(title).trim(),
    author: String(author).trim(),
    isbn: cleanIsbn,
    available: true,
  };
  store.books.push(book);

  return res.status(201).json(book);
});

// List books
app.get('/books', (req, res) => {
  res.json({ books: store.books });
});

// Get single book
app.get('/books/:id', (req, res) => {
  const id = Number(req.params.id);
  const book = store.books.find((b) => b.id === id);
  if (!book) {
    return res.status(404).json({ error: 'Book not found' });
  }
  return res.json(book);
});

// Borrow / book a book (protected)
app.post('/bookings', requireAuth, (req, res) => {
  const { bookId } = req.body || {};
  if (!bookId) {
    return res.status(400).json({ error: 'bookId is required' });
  }

  const book = store.books.find((b) => b.id === Number(bookId));
  if (!book) {
    return res.status(404).json({ error: 'Book not found' });
  }

  if (!book.available) {
    return res.status(409).json({ error: 'Book is already booked' });
  }

  book.available = false;
  const booking = {
    id: store.nextBookingId++,
    bookId: book.id,
    userId: req.user.sub,
    status: 'active',
  };
  store.bookings.push(booking);

  return res.status(201).json(booking);
});

// Return a booked book (protected)
app.post('/bookings/:id/return', requireAuth, (req, res) => {
  const booking = store.bookings.find((b) => b.id === Number(req.params.id));
  if (!booking) {
    return res.status(404).json({ error: 'Booking not found' });
  }

  if (booking.userId !== req.user.sub) {
    return res.status(403).json({ error: 'You cannot return another user booking' });
  }

  if (booking.status === 'returned') {
    return res.status(409).json({ error: 'Booking already returned' });
  }

  booking.status = 'returned';
  const book = store.books.find((b) => b.id === booking.bookId);
  if (book) book.available = true;

  return res.json(booking);
});

// List current user's bookings (protected)
app.get('/bookings', requireAuth, (req, res) => {
  const mine = store.bookings.filter((b) => b.userId === req.user.sub);
  res.json({ bookings: mine });
});

module.exports = app;