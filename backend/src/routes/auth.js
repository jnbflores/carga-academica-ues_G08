const express = require('express');
const jwt = require('jsonwebtoken');
const https = require('node:https');
const crypto = require('node:crypto');
const { readFileSync, existsSync } = require('node:fs');
const { pool, redisClient } = require('../config/db');
const { requireUserAuth, hashToken } = require('../middlewares/auth');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'secreto_compartido_ecosistema_ues_2026';

// Usuarios locales de respaldo para pruebas cuando el IdP del Grupo 01 esté apagado
const USUARIOS_DEMO = [
  {
    sub: 'USR-ADMIN-01',
    nombre: 'Administrador Académico G08',
    correo: 'admin@ues.edu.sv',
    rol: 'ADMIN',
    facultad_id: 'FAC-ING',
    escuela_id: 'ESC-ISI',
  },
  {
    sub: 'USR-VIC-01',
    nombre: 'Ing. Roberto Morales (Vicedecano FIA)',
    correo: 'vicedecano.fia@ues.edu.sv',
    rol: 'VICEDECANO',
    facultad_id: 'FAC-ING',
    escuela_id: null,
  },
  {
    sub: 'USR-DIR-01',
    nombre: 'Ing. Laura Martínez (Directora EISI)',
    correo: 'director.isi@ues.edu.sv',
    rol: 'DIRECTOR',
    facultad_id: 'FAC-ING',
    escuela_id: 'ESC-ISI',
  },
  {
    sub: 'DOC-001',
    nombre: 'Ing. Carlos Alberto Méndez',
    correo: 'carlos.mendez@ues.edu.sv',
    rol: 'DOCENTE',
    facultad_id: 'FAC-ING',
    escuela_id: 'ESC-ISI',
  },
];

// Mapea los roles oficiales del IdP (Grupo 01) a los roles internos del Grupo 08
function mapearRolIdp(usuarioIdp) {
  const listaRoles = Array.isArray(usuarioIdp.roles)
    ? usuarioIdp.roles
    : usuarioIdp.rol
    ? [usuarioIdp.rol]
    : [];

  if (listaRoles.includes('G08_ADMIN_SISTEMA') || listaRoles.includes('ADMIN')) {
    return 'ADMIN';
  }
  if (listaRoles.includes('VICEDECANO')) {
    return 'VICEDECANO';
  }
  if (listaRoles.includes('DIRECTOR_ESCUELA') || listaRoles.includes('JEFE_DEPARTAMENTO')) {
    return 'DIRECTOR';
  }
  if (listaRoles.includes('DOCENTE')) {
    return 'DOCENTE';
  }
  return null;
}

// Sincroniza automáticamente en la tabla local `docentes` a todo docente/autoridad que entre por el IdP
async function sincronizarPerfilLocal(usuarioIdp, rolG08) {
  if (!['DOCENTE', 'DIRECTOR'].includes(rolG08)) return;

  const id = String(usuarioIdp.id || usuarioIdp.sub);
  const correo = String(usuarioIdp.correo || usuarioIdp.email || '').trim().toLowerCase();
  const nombres = String(usuarioIdp.nombres || usuarioIdp.given_name || usuarioIdp.nombre || usuarioIdp.name || 'Docente').trim();
  const apellidos = String(usuarioIdp.apellidos || usuarioIdp.family_name || 'UES').trim();
  const carnet = String(usuarioIdp.codigo || id.slice(0, 12)).trim().toUpperCase();
  const escuelaId = usuarioIdp.unidad_id || 'ESC-EISI';

  try {
  const escCheck = await pool.query('SELECT id FROM escuelas WHERE id = $1', [escuelaId]);
  const escuelaFinal = escCheck.rows.length ? escuelaId : 'ESC-EISI';

    await pool.query(
      `INSERT INTO docentes (id, escuela_id, carnet_empleado, nombres, apellidos, correo, tipo_contratacion, max_horas_semanales, activo)
       VALUES ($1, $2, $3, $4, $5, $6, 'TIEMPO_COMPLETO', 14, TRUE)
       ON CONFLICT (correo) DO UPDATE SET
         nombres = EXCLUDED.nombres,
         apellidos = EXCLUDED.apellidos,
         activo = TRUE,
         updated_at = NOW()`,
      [id, escuelaFinal, carnet, nombres, apellidos, correo]
    );
  } catch (err) {
    console.warn('[IdP Sync] No se pudo sincronizar perfil local:', err.message);
  }
}

function crearAgenteHttps(urlObj) {
  if (urlObj.protocol !== 'https:') return undefined;
  const caPath = process.env.IDP_CA || process.env.CATALOGOS_CA;
  const tieneCa = Boolean(caPath && existsSync(caPath));
  return new https.Agent({
    ca: tieneCa ? readFileSync(caPath) : undefined,
    rejectUnauthorized: tieneCa,
  });
}

function peticionHttps(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const endpoint = new URL(urlStr);
    const reqHeaders = { Accept: 'application/json', ...headers };
    if (body !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const req = https.request(
      endpoint,
      {
        method,
        agent: crearAgenteHttps(endpoint),
        headers: reqHeaders,
        timeout: 8000,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let data = {};
          try {
            data = JSON.parse(raw);
          } catch (_) {}
          resolve({ status: res.statusCode, data, raw });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tiempo de espera agotado al conectar con el proveedor de identidad'));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

// Consulta POST /auth/login al IdP del Grupo 01
function llamarIdpLogin(idpBaseUrl, correo, password) {
  return peticionHttps(`${idpBaseUrl.replace(/\/+$/, '')}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ correo, password }),
  });
}

function obtenerConfigOidc(req) {
  const issuer = (
    process.env.CAMPUS_OIDC_ISSUER ||
    process.env.OIDC_ISSUER ||
    'https://10.77.1.10:8444'
  ).replace(/\/+$/, '');
  const clientId = process.env.CAMPUS_OIDC_CLIENT_ID || process.env.OIDC_CLIENT_ID || 'grupo-08-app';
  const clientSecret = process.env.CAMPUS_OIDC_CLIENT_SECRET || process.env.OIDC_CLIENT_SECRET || '';
  const redirectUri =
    process.env.CAMPUS_OIDC_CALLBACK ||
    process.env.OIDC_REDIRECT_URI ||
    `${req.protocol}://${req.get('host')}/api/v1/auth/callback`;

  return { issuer, clientId, clientSecret, redirectUri };
}

// ============================================================================
// FLUJO OIDC / SSO (Authorization Code con Identidad Campus - Grupo 01)
// ============================================================================

// GET /api/v1/auth/sso/login -> Redirige al formulario de inicio de sesión del Grupo 01 con PKCE S256
router.get('/sso/login', (req, res) => {
  const { issuer, clientId, redirectUri } = obtenerConfigOidc(req);

  const nonce = crypto.randomBytes(16).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  const stateToken = jwt.sign(
    { nonce, redirectUri, codeVerifier },
    JWT_SECRET,
    { expiresIn: '10m' }
  );

  const authUrl = new URL(`${issuer}/oidc/authorize`);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid profile email');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('state', stateToken);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('code_challenge', codeChallenge);

  return res.redirect(authUrl.toString());
});

// GET /api/v1/auth/callback -> Recibe `code`, intercambia por tokens y emite sesión local
router.get('/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;

  if (error) {
    const msg = encodeURIComponent(error_description || error);
    return res.redirect(`/?sso_error=${msg}`);
  }

  if (!code || !state) {
    return res.redirect('/?sso_error=Respuesta+OIDC+incompleta+(falta+code+o+state)');
  }

  let statePayload;
  try {
    statePayload = jwt.verify(String(state), JWT_SECRET);
  } catch (_) {
    return res.redirect('/?sso_error=El+estado+de+sesi%C3%B3n+SSO+expir%C3%B3.+Intente+de+nuevo');
  }

  const { issuer, clientId, clientSecret, redirectUri: defaultRedirectUri } = obtenerConfigOidc(req);
  const redirectUri = statePayload.redirectUri || defaultRedirectUri;

  try {
    // 1. Intercambiar authorization code en /oidc/token con PKCE code_verifier
    const formParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: redirectUri,
      code_verifier: statePayload.codeVerifier || '',
    });

    const tokenHeaders = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (clientSecret) {
      const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      tokenHeaders.Authorization = `Basic ${basicAuth}`;
    } else {
      formParams.set('client_id', clientId);
    }

    const tokenResp = await peticionHttps(`${issuer}/oidc/token`, {
      method: 'POST',
      headers: tokenHeaders,
      body: formParams.toString(),
    });

    if (tokenResp.status !== 200 || !tokenResp.data?.access_token) {
      console.warn('[OIDC Token Error]', tokenResp.status, tokenResp.raw);
      const errDetail = encodeURIComponent(
        tokenResp.data?.error_description || tokenResp.data?.error || `HTTP ${tokenResp.status} en /oidc/token`
      );
      return res.redirect(`/?sso_error=${errDetail}`);
    }

    // 2. Obtener datos del usuario autenticado desde /oidc/userinfo
    const userInfoResp = await peticionHttps(`${issuer}/oidc/userinfo`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenResp.data.access_token}` },
    });

    // Decodificar claims del id_token como respaldo si userinfo viene parcial
    const idTokenClaims = tokenResp.data.id_token ? jwt.decode(tokenResp.data.id_token) || {} : {};
    const perfil = { ...idTokenClaims, ...(userInfoResp.data || {}) };

    const rolG08 = mapearRolIdp(perfil);
    if (!rolG08) {
      return res.redirect(
        '/?sso_error=Su+cuenta+institucional+no+tiene+un+rol+autorizado+en+Carga+Acad%C3%A9mica'
      );
    }

    await sincronizarPerfilLocal(perfil, rolG08);

    const correo = String(perfil.email || perfil.correo || '').trim().toLowerCase();
    const nombreCompleto =
      [perfil.given_name || perfil.nombres, perfil.family_name || perfil.apellidos]
        .filter(Boolean)
        .join(' ') ||
      perfil.name ||
      perfil.nombre ||
      correo;

    const escuelaCruda = perfil.unidad_id || perfil.escuela_id || 'ESC-EISI';
    const escCheck = await pool.query('SELECT id, facultad_id FROM escuelas WHERE id = $1', [escuelaCruda]);
    const escuelaValida = escCheck.rows[0]?.id || 'ESC-EISI';
    const facultadValida = escCheck.rows[0]?.facultad_id || perfil.facultad_id || 'FACULTAD-DE-INGENIER';

    const userPayload = {
      sub: String(perfil.sub || perfil.id),
      nombre: nombreCompleto,
      correo,
      rol: rolG08,
      roles_idp: perfil.roles || (perfil.rol ? [perfil.rol] : []),
      facultad_id: facultadValida,
      escuela_id: rolG08 === 'VICEDECANO' ? null : escuelaValida,
      idp_access_token: tokenResp.data.access_token,
    };

    const appToken = jwt.sign(userPayload, JWT_SECRET, { expiresIn: '8h' });
    return res.redirect(`/?sso_token=${encodeURIComponent(appToken)}`);
  } catch (err) {
    console.warn('[OIDC Callback]', err.message);
    return res.redirect(`/?sso_error=${encodeURIComponent('Error conectando con SSO Campus UES: ' + err.message)}`);
  }
});

// POST /api/v1/auth/login (Login directo o perfiles demo)
router.post('/login', async (req, res) => {
  const { correo, password, modo_demo } = req.body || {};

  if (!correo) {
    return res.status(400).json({ error: 'Debe ingresar su correo institucional' });
  }

  const correoNorm = String(correo).trim().toLowerCase();
  const idpUrl = (process.env.IDP_AUTH_URL || '').trim();

  // 1. Modo demostración explícito o cuando aún no está configurada la URL del IdP
  if (modo_demo === true || !idpUrl) {
    const userDemo = USUARIOS_DEMO.find((u) => u.correo === correoNorm);
    if (!userDemo) {
      return res.status(401).json({
        error: idpUrl
          ? 'Usuario no encontrado en perfiles de demostración'
          : 'Credenciales inválidas (IdP institucional aún no enlazado; use un perfil de demostración)',
      });
    }

    const token = jwt.sign(userDemo, JWT_SECRET, { expiresIn: '8h' });
    return res.json({
      access_token: token,
      user: userDemo,
      auth_source: 'LOCAL_DEMO',
    });
  }

  // 2. Autenticación real contra el Proveedor de Identidad (Grupo 01)
  if (!password) {
    return res.status(400).json({ error: 'Debe ingresar su contraseña institucional' });
  }

  try {
    const idpResp = await llamarIdpLogin(idpUrl, correoNorm, password);

    if (idpResp.status === 401 || idpResp.status === 422) {
      return res.status(401).json({
        error: idpResp.data?.mensaje || 'Correo o contraseña institucional incorrectos',
      });
    }

    if (idpResp.status !== 200 || !idpResp.data?.usuario) {
      return res.status(502).json({
        error: `El Proveedor de Identidad respondió HTTP ${idpResp.status}`,
      });
    }

    const uIdp = idpResp.data.usuario;
    const rolG08 = mapearRolIdp(uIdp);

    if (!rolG08) {
      return res.status(403).json({
        error: 'Su cuenta institucional no tiene un rol autorizado para el Sistema de Carga Académica',
      });
    }

    await sincronizarPerfilLocal(uIdp, rolG08);

    const nombreCompleto =
      [uIdp.nombres, uIdp.apellidos].filter(Boolean).join(' ') || uIdp.nombre || correoNorm;

    const escuelaCruda = uIdp.unidad_id || uIdp.escuela_id || 'ESC-EISI';
    const escCheck = await pool.query('SELECT id, facultad_id FROM escuelas WHERE id = $1', [escuelaCruda]);
    const escuelaValida = escCheck.rows[0]?.id || 'ESC-EISI';
    const facultadValida = escCheck.rows[0]?.facultad_id || uIdp.facultad_id || 'FACULTAD-DE-INGENIER';

    const userPayload = {
      sub: String(uIdp.id),
      nombre: nombreCompleto,
      correo: uIdp.correo || correoNorm,
      rol: rolG08,
      roles_idp: uIdp.roles || [uIdp.rol],
      facultad_id: facultadValida,
      escuela_id: rolG08 === 'VICEDECANO' ? null : escuelaValida,
      idp_access_token: idpResp.data.access_token || null,
    };

    const token = jwt.sign(userPayload, JWT_SECRET, { expiresIn: '8h' });
    return res.json({
      access_token: token,
      user: userPayload,
      auth_source: 'IDP_UES_G01',
    });

  } catch (err) {
    console.warn('[Auth IdP]', err.message);
    return res.status(502).json({
      error: 'No se pudo conectar con el proveedor de identidad. Verifique la conexión o use el acceso local.',
    });
  }
});

// GET /api/v1/auth/me
router.get('/me', requireUserAuth, (req, res) => {
  res.json({ user: req.user });
});

// POST /api/v1/auth/logout -> Revoca el token en Redis para todos los nodos
router.post('/logout', requireUserAuth, async (req, res) => {
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const ttlRestante = Math.max(60, (req.user?.exp || nowSec + 28800) - nowSec);

    if (redisClient.isOpen) {
      await redisClient.set(`blacklist:jwt:${hashToken(req.rawToken)}`, '1', {
        EX: ttlRestante,
      });
    }

    return res.json({
      mensaje: 'Sesión cerrada y revocada correctamente en el almacén distribuido',
    });
  } catch (err) {
    return res.status(503).json({
      error_code: 'ERR_REDIS_NO_DISPONIBLE',
      error: 'No se pudo registrar la revocación en el almacén de sesiones',
      mensaje: 'No se pudo registrar la revocación en el almacén de sesiones',
    });
  }
});

module.exports = router;
