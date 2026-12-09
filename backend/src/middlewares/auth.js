const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'secreto_compartido_ecosistema_ues_2026';
const SERVICE_TOKEN_SECRET = process.env.SERVICE_TOKEN_SECRET || 'svc_carga_g08_secret_2026';

// Verifica sesión JWT de usuarios de la PWA (Vicedecano, Director, Docente, Admin)
function requireUserAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de sesión requerido' });
  }

  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token inválido o expirado' });
  }
}

// Restringe acceso por roles institucionales
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.rol)) {
      return res.status(403).json({ error: 'No tiene permisos para realizar esta acción' });
    }
    next();
  };
}

// Verifica tokens machine-to-machine (svc_*) usados por otros grupos en INT-04 / INT-05
function requireServiceAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Credencial de servicio (Bearer svc_*) requerida' });
  }

  const token = authHeader.slice(7);
  if (token !== SERVICE_TOKEN_SECRET && !token.startsWith('svc_')) {
    return res.status(403).json({ error: 'Token de servicio no autorizado' });
  }

  // En modo REAL exige coincidencia exacta con SERVICE_TOKEN_SECRET
  if (process.env.INTEGRACION_MODO === 'REAL' && token !== SERVICE_TOKEN_SECRET) {
    return res.status(403).json({ error: 'Token de servicio inválido en modo REAL' });
  }

  req.serviceCaller = token.split('_')[1] || 'externo';
  next();
}

module.exports = { requireUserAuth, requireRole, requireServiceAuth };