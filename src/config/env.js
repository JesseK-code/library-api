require('dotenv').config();

module.exports = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-prod',
  dbPath: process.env.DB_PATH || './data/library.db',
};