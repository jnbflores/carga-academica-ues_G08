const { Pool } = require('pg');
const { createClient } = require('redis');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  client_encoding: 'UTF8',
  max: 15,
  idleTimeoutMillis: 30000,
});

const redisClient = createClient({
  url: process.env.REDIS_URL || 'redis://redis:6379',
});

redisClient.on('error', (err) => {
  console.error('[Redis] Error de conexión:', err.message);
});

async function connectRedis() {
  if (!redisClient.isOpen) {
    await redisClient.connect();
  }
}

module.exports = { pool, redisClient, connectRedis };