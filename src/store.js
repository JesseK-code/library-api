const store = {
  users: [],
  books: [],
  bookings: [],
  nextUserId: 1,
  nextBookId: 1,
  nextBookingId: 1,
};

function resetStore() {
  store.users = [];
  store.books = [];
  store.bookings = [];
  store.nextUserId = 1;
  store.nextBookId = 1;
  store.nextBookingId = 1;
}

module.exports = { store, resetStore };