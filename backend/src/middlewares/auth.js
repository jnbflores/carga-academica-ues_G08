const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const { redisClient } = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'secreto_compartido_ecosistema_ues_2026';
const SERVICE_TOKEN_SECRET = process.env.SERVICE_TOKEN_SECRET || 'svc_carga_g08_secret_2026';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Verifica sesión JWT de usuarios y comprueba revocación en Redis
async function requireUserAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error_code: 'ERR_NO_AUTENTICADO',
      error: 'Token de sesión requerido',
      mensaje: 'Token de sesión requerido',
    });
  }

  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    if (redisClient.isOpen) {
      const revocado = await redisClient.get(`blacklist:jwt:${hashToken(token)}`);
      if (revocado) {
        return res.status(401).json({
          error_code: 'ERR_SESION_REVOCADA',
          error: 'La sesión fue cerrada o revocada. Inicie sesión nuevamente.',
          mensaje: 'La sesión fue cerrada o revocada. Inicie sesión nuevamente.',
        });
      }
    }

    req.user = decoded;
    req.rawToken = token;
    next();
  } catch (err) {
    return res.status(401).json({
      error_code: 'ERR_TOKEN_INVALIDO',
      error: 'Token inválido o expirado',
      mensaje: 'Token inválido o expirado',
    });
  }
}

// Restringe acceso por roles institucionales
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.rol)) {
      return res.status(403).json({
        error_code: 'ERR_FORBIDDEN',
        error: 'No tiene permisos para realizar esta acción',
        mensaje: 'No tiene permisos para realizar esta acción',
      });
    }
    next();
  };
}

// Verifica tokens machine-to-machine (svc_*) usados por otros grupos en INT-04 / INT-05
function requireServiceAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error_code: 'ERR_NO_AUTENTICADO_M2M',
      error: 'Credencial de servicio (Bearer svc_*) requerida',
      mensaje: 'Credencial de servicio (Bearer svc_*) requerida',
    });
  }

  const token = authHeader.slice(7);
  if (token !== SERVICE_TOKEN_SECRET && !token.startsWith('svc_')) {
    return res.status(403).json({
      error_code: 'ERR_TOKEN_M2M_INVALIDO',
      error: 'Token de servicio no autorizado',
      mensaje: 'Token de servicio no autorizado',
    });
  }

  if (process.env.INTEGRACION_MODO === 'REAL' && token !== SERVICE_TOKEN_SECRET) {
    return res.status(403).json({
      error_code: 'ERR_TOKEN_M2M_INVALIDO',
      error: 'Token de servicio inválido en modo REAL',
      mensaje: 'Token de servicio inválido en modo REAL',
    });
  }

  req.serviceCaller = token.split('_')[1] || 'externo';
  next();
}

module.exports = { requireUserAuth, requireRole, requireServiceAuth, hashToken };
