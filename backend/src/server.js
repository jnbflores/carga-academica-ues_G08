const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { connectRedis } = require('./config/db');
const systemRoutes = require('./routes/system');
const cargaRoutes = require('./routes/carga');
const integracionesRoutes = require('./routes/integraciones');

const app = express();
const PORT = process.env.PORT || 3000;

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
      return callback(null, true);
    },
  })
);
app.use(express.json());

// Rutas v1
app.use('/api/v1', systemRoutes);
app.use('/api/v1/carga', cargaRoutes);
app.use('/api/v1/integraciones', integracionesRoutes);

async function bootstrap() {
  try {
    await connectRedis();
    app.listen(PORT, () => {
      console.log(`[${process.env.NODE_ID || 'app'}] Backend escuchando en puerto ${PORT}`);
    });
  } catch (err) {
    console.error('Error fatal al iniciar backend:', err);
    process.exit(1);
  }
}

bootstrap();