const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { connectRedis } = require('./config/db');
const systemRoutes = require('./routes/system');
const authRoutes = require('./routes/auth');
const cargaRoutes = require('./routes/carga');
const integracionesRoutes = require('./routes/integraciones');

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.DATABASE_URL || !process.env.JWT_SECRET) {
  console.error('[FATAL] Faltan variables críticas de entorno (DATABASE_URL o JWT_SECRET).');
  process.exit(1);
}

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        origin.includes('10.77.') ||
        origin.endsWith('.ues.edu.sv')
      ) {
        return callback(null, true);
      }
      return callback(new Error('Origen no permitido por política CORS'));
    },
  })
);
app.use(express.json());

// Identificador de nodo activo en cada respuesta HTTP
app.use((_req, res, next) => {
  res.setHeader('X-Node-Name', process.env.NODE_ID || 'app-local');
  next();
});

// Rutas v1
app.use('/api/v1', systemRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/carga', cargaRoutes);
app.use('/api/v1/integraciones', integracionesRoutes);

// Middleware global de errores controlados (sin stack traces)
app.use((err, _req, res, _next) => {
  if (err.message && err.message.includes('CORS')) {
    return res.status(403).json({
      error_code: 'ERR_CORS_DENEGADO',
      error: err.message,
      mensaje: err.message,
    });
  }

  const dbDownCodes = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P01', '57P02', '57P03', '08006', '08001'];
  if (dbDownCodes.includes(err.code) || err.message?.toLowerCase().includes('connect')) {
    return res.status(503).json({
      error_code: 'ERR_BD_NO_DISPONIBLE',
      error: 'Base de datos centralizada no disponible temporalmente.',
      mensaje: 'Base de datos centralizada no disponible temporalmente.',
    });
  }

  return res.status(500).json({
    error_code: 'ERR_INTERNO',
    error: 'Error interno controlado del servidor.',
    mensaje: 'Error interno controlado del servidor.',
  });
});

async function bootstrap() {
  try {
    await connectRedis();
    app.listen(PORT, () => {
      console.log(`[${process.env.NODE_ID || 'app'}] Backend escuchando en puerto ${PORT}`);
    });
  } catch (err) {
    console.error('Error fatal al iniciar backend:', err.message);
    process.exit(1);
  }
}

bootstrap();
