const express = require('express');
const { pool, redisClient } = require('../config/db');

const router = express.Router();

// Health check público para Nginx, Docker y otros grupos del ecosistema
router.get('/health', async (_req, res) => {
  const checks = { postgres: false, redis: false };
  try {
    await pool.query('SELECT 1');
    checks.postgres = true;
  } catch (_) {}

  try {
    if (redisClient.isOpen && (await redisClient.ping()) === 'PONG') {
      checks.redis = true;
    }
  } catch (_) {}

  const ok = checks.postgres && checks.redis;
  res.status(ok ? 200 : 503).json({
    status: ok ? 'ok' : 'degraded',
    node: process.env.NODE_ID || 'app-local',
    checks,
    timestamp: new Date().toISOString(),
  });
});

// Información del servicio y nodo activo (útil para validar balanceo Nginx)
router.get('/info', (_req, res) => {
  res.json({
    sistema: 'Carga Académica UES - Grupo 08',
    version: '1.0.0',
    nodo: process.env.NODE_ID || 'app-local',
    entorno: process.env.APP_ENV_MODE || 'INTRANET',
    integracion_modo: process.env.INTEGRACION_MODO || 'STUB',
  });
});

module.exports = router;