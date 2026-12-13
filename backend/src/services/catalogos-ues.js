const https = require('node:https');
const { readFile } = require('node:fs/promises');

function consultarPagina(url, opciones) {
  return new Promise((resolve, reject) => {
    https.get(url, opciones, (respuesta) => {
      respuesta.on('error', reject);
      if (respuesta.statusCode !== 200) {
        respuesta.resume();
        return reject(new Error(`Catálogos UES respondió HTTP ${respuesta.statusCode}`));
      }

      respuesta.setEncoding('utf8');
      let cuerpo = '';
      respuesta.on('data', (fragmento) => { cuerpo += fragmento; });
      respuesta.on('end', () => {
        try {
          resolve(JSON.parse(cuerpo));
        } catch (error) {
          reject(error);
        }
      });
    }).on('error', reject);
  });
}

async function obtenerConfigCatalogos() {
  const { CATALOGOS_URL, CATALOGOS_API_KEY, CATALOGOS_CA } = process.env;
  if (!CATALOGOS_URL || !CATALOGOS_API_KEY || !CATALOGOS_CA) {
    throw new Error('Falta configurar CATALOGOS_URL, CATALOGOS_API_KEY o CATALOGOS_CA');
  }

  const baseUrl = CATALOGOS_URL.replace(/\/+$/, '');
  const testUrl = new URL(baseUrl);
  if (testUrl.protocol !== 'https:') {
    throw new Error('Catálogos UES requiere una URL HTTPS');
  }

  const opciones = {
    ca: await readFile(CATALOGOS_CA),
    headers: { Accept: 'application/json', 'X-API-Key': CATALOGOS_API_KEY },
    signal: AbortSignal.timeout(8000),
  };

  return { baseUrl, opciones };
}

async function consultarFacultadesUes() {
  const { baseUrl, opciones } = await obtenerConfigCatalogos();
  const url = new URL(`${baseUrl}/facultades`);
  url.searchParams.set('por_pagina', '100');

  const facultades = [];
  let pagina = 1;
  let ultimaPagina;
  do {
    url.searchParams.set('pagina', String(pagina));
    const resultado = await consultarPagina(url, opciones);
    ultimaPagina = resultado?.meta?.ultima_pagina;
    if (!Array.isArray(resultado?.data) ||
        !Number.isInteger(ultimaPagina) ||
        ultimaPagina < 1 ||
        resultado.data.some((f) => typeof f?.codigo !== 'string' || typeof f?.nombre !== 'string')) {
      throw new Error('Catálogos UES devolvió un formato inesperado');
    }
    facultades.push(...resultado.data.map(({ codigo, nombre }) => ({ codigo, nombre })));
    pagina += 1;
  } while (pagina <= ultimaPagina);

  return facultades;
}

async function consultarEscuelasUes(facultadCodigo = '') {
  const { baseUrl, opciones } = await obtenerConfigCatalogos();
  const url = new URL(`${baseUrl}/escuelas`);
  url.searchParams.set('por_pagina', '100');
  if (facultadCodigo) url.searchParams.set('facultad', facultadCodigo);

  const escuelas = [];
  let pagina = 1;
  let ultimaPagina = 1;
  do {
    url.searchParams.set('pagina', String(pagina));
    const resultado = await consultarPagina(url, opciones);
    const lista = Array.isArray(resultado?.data) ? resultado.data : Array.isArray(resultado) ? resultado : [];
    ultimaPagina = Number.isInteger(resultado?.meta?.ultima_pagina) ? resultado.meta.ultima_pagina : 1;
    escuelas.push(...lista);
    pagina += 1;
  } while (pagina <= ultimaPagina);

  return escuelas;
}

async function consultarMateriasEscuelaUes(codigoEscuela, ciclo = '') {
  if (!codigoEscuela) {
    throw new Error('Debe indicar el código oficial de la escuela (ej. EIC, EISI)');
  }
  const { baseUrl, opciones } = await obtenerConfigCatalogos();
  const url = new URL(`${baseUrl}/escuelas/${encodeURIComponent(codigoEscuela.trim())}/materias`);
  if (ciclo && ['par', 'impar'].includes(ciclo.toLowerCase())) {
    url.searchParams.set('ciclo', ciclo.toLowerCase());
  }

  const resultado = await consultarPagina(url, opciones);
  const lista = Array.isArray(resultado?.data)
    ? resultado.data
    : Array.isArray(resultado?.materias)
    ? resultado.materias
    : Array.isArray(resultado)
    ? resultado
    : [];

  return lista.map((m) => {
    const cicloNum = Number(m.ciclo ?? m.ciclo_pensum ?? m.nivel ?? 0) || null;
    const uvNum = Math.max(1, Math.min(10, Math.round(Number(m.uv || 4))));
    let paridad = 'AMBOS';
    if (cicloNum) {
      paridad = cicloNum % 2 === 0 ? 'PAR' : 'IMPAR';
    } else if (ciclo && ['par', 'impar'].includes(ciclo.toLowerCase())) {
      paridad = ciclo.toUpperCase();
    }

    return {
      codigo: String(m.codigo || '').trim().toUpperCase(),
      nombre: String(m.nombre || m.materia || '').trim(),
      uv: uvNum,
      ciclo_pensum: cicloNum,
      paridad_ciclo: paridad,
      horas_teoricas: Number(m.horas_teoricas) > 0 ? Number(m.horas_teoricas) : uvNum,
      horas_practicas: Number(m.horas_practicas) >= 0 ? Number(m.horas_practicas) : 0,
    };
  }).filter((m) => m.codigo && m.nombre);
}

async function consultarDocentesIdp() {
  const baseRaw = process.env.IDP_AUTH_URL || process.env.IDP_URL;
  const apiKey = process.env.IDP_API_KEY;
  const caPath = process.env.CATALOGOS_CA;

  if (!baseRaw || !apiKey) {
    throw new Error('Falta configurar IDP_AUTH_URL e IDP_API_KEY en catalogos.local.env (pedir llave G08 al Grupo 01)');
  }

  const baseUrl = baseRaw.replace(/\/+$/, '');
  const opciones = {
    headers: { Accept: 'application/json', 'X-API-Key': apiKey },
    signal: AbortSignal.timeout(8000),
  };
  if (caPath && baseUrl.startsWith('https://')) {
    opciones.ca = await readFile(caPath);
  }

  const docentes = [];
  let pagina = 1;
  let ultimaPagina = 1;

  do {
    const url = new URL(`${baseUrl}/integraciones/usuarios`);
    url.searchParams.set('rol', 'DOCENTE');
    url.searchParams.set('estado', 'ACTIVO');
    url.searchParams.set('page', String(pagina));
    url.searchParams.set('per_page', '100');

    const resultado = await consultarPagina(url, opciones);
    const lista = Array.isArray(resultado?.data) ? resultado.data : [];
    ultimaPagina = Number.isInteger(resultado?.meta?.last_page) ? resultado.meta.last_page : 1;
    docentes.push(...lista);
    pagina += 1;
  } while (pagina <= ultimaPagina);

  return docentes;
}

module.exports = {
  consultarFacultadesUes,
  consultarEscuelasUes,
  consultarMateriasEscuelaUes,
  consultarDocentesIdp,
};