const https = require('node:https');
const http = require('node:http');
const { readFileSync, existsSync } = require('node:fs');

let cachedM2mToken = null;
let cachedM2mExpiresAt = 0;
let cachedTokenEndpoint = null;

function peticionHttp(urlStr, { method = 'GET', headers = {}, body = null, caPath = '' } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const lib = url.protocol === 'https:' ? https : http;
    const reqHeaders = { Accept: 'application/json', ...headers };

    if (body !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const opciones = {
      method,
      headers: reqHeaders,
      timeout: 6000,
    };

    if (url.protocol === 'https:') {
      opciones.rejectUnauthorized = true;
      if (caPath && existsSync(caPath)) {
        opciones.ca = readFileSync(caPath);
      }
    }

    const req = lib.request(url, opciones, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400) {
        return reject(new Error(`Redirección no permitida (HTTP ${res.statusCode})`));
      }
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        raw += chunk;
      });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error('Respuesta JSON inválida'));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Tiempo de espera agotado en petición externa'));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function leerSecretoCliente() {
  const secretFile = (process.env.PROCESO_GRADO_CLIENT_SECRET_FILE || '').trim();
  if (secretFile && existsSync(secretFile)) {
    return readFileSync(secretFile, 'utf8').trim();
  }
  return (process.env.PROCESO_GRADO_CLIENT_SECRET || process.env.GRUPO06_CLIENT_SECRET || '').trim();
}

async function resolverTokenEndpoint(issuer) {
  const explicit = (process.env.PROCESO_GRADO_TOKEN_URL || '').trim();
  if (explicit) {
    const u = new URL(explicit);
    if (u.protocol !== 'https:' || u.origin !== new URL(issuer).origin) {
      throw new Error('PROCESO_GRADO_TOKEN_URL fuera del origen HTTPS del emisor');
    }
    return explicit;
  }
  return `${issuer}/oidc/token`;
}

async function obtenerTokenM2mGrupo06() {
  const now = Date.now();
  if (cachedM2mToken && now < cachedM2mExpiresAt - 15000) {
    return cachedM2mToken;
  }

  const issuerRaw = (process.env.PROCESO_GRADO_ISSUER || process.env.CAMPUS_OIDC_ISSUER || 'https://10.77.1.10:8444').trim().replace(/\/+$/, '');
  const issuerUrl = new URL(issuerRaw);
  if (issuerUrl.protocol !== 'https:') {
    throw new Error('El emisor OIDC debe usar HTTPS');
  }

  const clientId = (process.env.PROCESO_GRADO_CLIENT_ID || 'grupo-08-proceso-grado').trim();
  const clientSecret = leerSecretoCliente();
  const audience = (process.env.PROCESO_GRADO_AUDIENCE || process.env.GRUPO06_AUDIENCE || 'proceso-grado-api').trim();
  const scope = (process.env.PROCESO_GRADO_SCOPE || process.env.GRUPO06_SCOPE || 'proceso-grado:read').trim();
  const caPath = (process.env.IDP_CA || process.env.CATALOGOS_CA || '').trim();

  if (!clientSecret) return null;

  const tokenEndpoint = await resolverTokenEndpoint(issuerRaw, caPath);
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const form = new URLSearchParams({
    grant_type: 'client_credentials',
    audience,
    scope,
  });

  const resp = await peticionHttp(tokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${basicAuth}`,
    },
    body: form.toString(),
    caPath,
  });

  if (resp?.access_token) {
    cachedM2mToken = resp.access_token;
    const expiresInSec = Number(resp.expires_in || 120);
    cachedM2mExpiresAt = now + expiresInSec * 1000;
    return cachedM2mToken;
  }

  throw new Error('Respuesta sin access_token desde Campus');
}

async function consultarTesisDocente(docente, cicloId) {
  const baseUrlRaw = (process.env.PROCESO_GRADO_BASE_URL || process.env.GRUPO06_URL || '').trim();
  if (!baseUrlRaw) {
    return {
      fuente: 'LOCAL_SIN_CONEXION_G06',
      tesis_activas: 0,
      horas_descontadas: 0,
    };
  }

  const baseUrl = new URL(baseUrlRaw);
  if (baseUrl.protocol !== 'https:') {
    return {
      fuente: 'ERROR_CONFIGURACION_G06',
      tesis_activas: 0,
      horas_descontadas: 0,
      advertencia: 'PROCESO_GRADO_BASE_URL debe usar HTTPS',
    };
  }

  let token;
  try {
    token = await obtenerTokenM2mGrupo06();
  } catch (err) {
    cachedM2mToken = null;
    cachedM2mExpiresAt = 0;
    console.warn('[Proceso de Grado G06 - Token]', err.message);
    return {
      fuente: 'FALLBACK_OFFLINE_G06',
      tesis_activas: 0,
      horas_descontadas: 0,
      advertencia: err.message,
    };
  }

  if (!token) {
    return {
      fuente: 'PENDIENTE_ALTA_M2M_G06',
      tesis_activas: 0,
      horas_descontadas: 0,
    };
  }

  const identificador = encodeURIComponent(docente.id || docente.carnet_empleado);
  const url = new URL(`${baseUrlRaw.replace(/\/+$/, '')}/docentes/${identificador}/tesis`);
  if (cicloId && /^\d{2}-\d{4}$/.test(String(cicloId).trim())) {
    url.searchParams.set('ciclo_id', String(cicloId).trim());
  }

  try {
    const resp = await peticionHttp(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
      caPath: (process.env.GRUPO06_CA || process.env.IDP_CA || '').trim(),
    });

    const tesisActivas = Number(
      resp?.tesis_activas ??
        resp?.total_tesis ??
        (Array.isArray(resp?.tesis) ? resp.tesis.length : Array.isArray(resp?.data) ? resp.data.length : 0)
    );

    const cantidad = Number.isFinite(tesisActivas) && tesisActivas > 0 ? tesisActivas : 0;
    return {
      fuente: 'GRUPO_06_REMOTO',
      tesis_activas: cantidad,
      horas_descontadas: cantidad * 2,
    };
  } catch (err) {
    if (err.message.includes('HTTP 401')) {
      cachedM2mToken = null;
      cachedM2mExpiresAt = 0;
    }
    console.warn('[Proceso de Grado G06]', err.message);
    return {
      fuente: 'FALLBACK_OFFLINE_G06',
      tesis_activas: 0,
      horas_descontadas: 0,
      advertencia: err.message,
    };
  }
}

module.exports = { consultarTesisDocente };
