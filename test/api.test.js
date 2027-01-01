const request = require('supertest');
const app = require('../src/app');
const { initDb, resetStore } = require('../src/store');
initDb(':memory:');

async function registerAndLogin(email = 'alice@library.org', password = 'StrongPassword123') {
  await request(app).post('/auth/register').send({
    name: 'Alice',
    email,
    password,
  });

  const res = await request(app).post('/auth/login').send({ email, password });
  return res.body.token;
}

describe('Library Booking REST API', () => {
  beforeEach(() => {
    resetStore();
  });

  // 1
  test('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  // 2
  test('POST /auth/register creates a new user', async () => {
    const res = await request(app).post('/auth/register').send({
      name: 'Alice',
      email: 'alice@library.org',
      password: 'StrongPassword123',
    });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('alice@library.org');
    expect(res.body.passwordHash).toBeUndefined();
  });

  // 3 - Missing data
  test('POST /auth/register rejects missing fields', async () => {
    const res = await request(app).post('/auth/register').send({ email: 'a@b.com' });
    expect(res.status).toBe(400);
  });

  // 4 - Duplicate entry
  test('POST /auth/register rejects duplicate email', async () => {
    await registerAndLogin();
    const res = await request(app).post('/auth/register').send({
      name: 'Alice 2',
      email: 'alice@library.org',
      password: 'StrongPassword123',
    });
    expect(res.status).toBe(409);
  });

  // 5 - Invalid password rule
  test('POST /auth/register rejects short/weak password', async () => {
    const res = await request(app).post('/auth/register').send({
      name: 'Bob',
      email: 'bob@library.org',
      password: '123',
    });
    expect(res.status).toBe(400);
  });

  // 6 - Fake user login
  test('POST /auth/login rejects fake/non-existent user', async () => {
    const res = await request(app).post('/auth/login').send({
      email: 'ghost@library.org',
      password: 'StrongPassword123',
    });
    expect(res.status).toBe(401);
  });

  // 7 - Invalid password on login
  test('POST /auth/login rejects wrong password', async () => {
    await registerAndLogin();
    const res = await request(app).post('/auth/login').send({
      email: 'alice@library.org',
      password: 'WrongPassword!',
    });
    expect(res.status).toBe(401);
  });

  // 8 - Valid login
  test('POST /auth/login returns JWT for valid user', async () => {
    const token = await registerAndLogin();
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(10);
  });

  // 9 - Auth required
  test('POST /books rejects unauthenticated request', async () => {
    const res = await request(app).post('/books').send({
      title: 'Clean Code',
      author: 'Robert C. Martin',
      isbn: '9780132350884',
    });
    expect(res.status).toBe(401);
  });

  // 10 - Create book
  test('POST /books creates a book when authenticated', async () => {
    const token = await registerAndLogin();
    const res = await request(app)
      .post('/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Clean Code',
        author: 'Robert C. Martin',
        isbn: '9780132350884',
      });
    expect(res.status).toBe(201);
    expect(res.body.available).toBe(true);
  });

  // 11 - Duplicate ISBN
  test('POST /books rejects duplicate ISBN', async () => {
    const token = await registerAndLogin();
    const payload = { title: 'Clean Code', author: 'Martin', isbn: '111' };
    await request(app).post('/books').set('Authorization', `Bearer ${token}`).send(payload);
    const res = await request(app).post('/books').set('Authorization', `Bearer ${token}`).send(payload);
    expect(res.status).toBe(409);
  });

  // 12 - Missing book fields
  test('POST /books rejects missing fields', async () => {
    const token = await registerAndLogin();
    const res = await request(app)
      .post('/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Only Title' });
    expect(res.status).toBe(400);
  });

  // 13 - 404 on unknown book
  test('GET /books/:id returns 404 for unknown ID', async () => {
    const res = await request(app).get('/books/9999');
    expect(res.status).toBe(404);
  });

  // 14 - Booking flow + double-booking prevention
  test('POST /bookings reserves book and prevents double booking', async () => {
    const token = await registerAndLogin();
    const bookRes = await request(app)
      .post('/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'DDIA', author: 'Kleppmann', isbn: '222' });

    const first = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: bookRes.body.id });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: bookRes.body.id });
    expect(second.status).toBe(409);
  });

  // 15 - Cross-user return forbidden
  test('POST /bookings/:id/return blocks another user from returning', async () => {
    const aliceToken = await registerAndLogin('alice@library.org', 'StrongPassword123');
    const bobToken = await registerAndLogin('bob@library.org', 'StrongPassword123');

    const bookRes = await request(app)
      .post('/books')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ title: 'Refactoring', author: 'Fowler', isbn: '333' });

    const bookingRes = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ bookId: bookRes.body.id });

    const res = await request(app)
      .post(`/bookings/${bookingRes.body.id}/return`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(res.status).toBe(403);
  });

  // 16 - Return flow & list bookings
  test('POST /bookings/:id/return frees book and GET /bookings lists user bookings', async () => {
    const token = await registerAndLogin();
    const bookRes = await request(app)
      .post('/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: ' Pragmatic Programmer', author: 'Hunt', isbn: '444' });

    const bookingRes = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: bookRes.body.id });

    const returnRes = await request(app)
      .post(`/bookings/${bookingRes.body.id}/return`)
      .set('Authorization', `Bearer ${token}`);
    expect(returnRes.status).toBe(200);
    expect(returnRes.body.status).toBe('returned');

    const listRes = await request(app)
      .get('/bookings')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.bookings).toHaveLength(1);
  });
});