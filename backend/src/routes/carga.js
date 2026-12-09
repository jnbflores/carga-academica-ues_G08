const express = require('express');
const { pool } = require('../config/db');
const { requireUserAuth, requireRole } = require('../middlewares/auth');

const router = express.Router();

// Obtener catálogos base (facultades, escuelas, ciclos, materias, docentes)
router.get('/catalogos', requireUserAuth, async (req, res) => {
  try {
    const isVicedecano = req.user.rol === 'VICEDECANO' && req.user.facultad_id;
    const isDirector = req.user.rol === 'DIRECTOR' && req.user.escuela_id;

    const [facultades, escuelas, ciclos, materias, docentes] = await Promise.all([
      isVicedecano
        ? pool.query('SELECT * FROM facultades WHERE activa = TRUE AND id = $1 ORDER BY nombre', [req.user.facultad_id])
        : pool.query('SELECT * FROM facultades WHERE activa = TRUE ORDER BY nombre'),
      isVicedecano
        ? pool.query('SELECT * FROM escuelas WHERE activa = TRUE AND facultad_id = $1 ORDER BY nombre', [req.user.facultad_id])
        : pool.query('SELECT * FROM escuelas WHERE activa = TRUE ORDER BY nombre'),
      pool.query('SELECT * FROM ciclos ORDER BY anio DESC, numero DESC'),
      isDirector
        ? pool.query('SELECT * FROM materias WHERE activa = TRUE AND escuela_id = $1 ORDER BY codigo', [req.user.escuela_id])
        : isVicedecano
        ? pool.query(
            `SELECT m.* FROM materias m
             JOIN escuelas e ON e.id = m.escuela_id
             WHERE m.activa = TRUE AND e.facultad_id = $1
             ORDER BY m.codigo`,
            [req.user.facultad_id]
          )
        : pool.query('SELECT * FROM materias WHERE activa = TRUE ORDER BY codigo'),
      isVicedecano
        ? pool.query(
            `SELECT d.* FROM docentes d
             JOIN escuelas e ON e.id = d.escuela_id
             WHERE d.activo = TRUE AND e.facultad_id = $1
             ORDER BY d.apellidos, d.nombres`,
            [req.user.facultad_id]
          )
        : pool.query('SELECT * FROM docentes WHERE activo = TRUE ORDER BY apellidos, nombres'),
    ]);

    res.json({
      facultades: facultades.rows,
      escuelas: escuelas.rows,
      ciclos: ciclos.rows,
      materias: materias.rows,
      docentes: docentes.rows,
    });
  } catch (err) {
    res.status(500).json({ error: 'Error cargando catálogos', detalle: err.message });
  }
});

// Listar asignaciones de carga filtradas por ciclo, escuela o docente
router.get('/asignaciones', requireUserAuth, async (req, res) => {
  const { ciclo_id, escuela_id, docente_id } = req.query;
  const params = [];
  const filters = [];

  if (ciclo_id) {
    params.push(ciclo_id);
    filters.push(`a.ciclo_id = $${params.length}`);
  }

  if (req.user.rol === 'VICEDECANO' && req.user.facultad_id) {
    params.push(req.user.facultad_id);
    filters.push(`e.facultad_id = $${params.length}`);
  }

  // Si es DIRECTOR con escuela_id asignada en su token, restringir a su escuela
  if (req.user.rol === 'DIRECTOR' && req.user.escuela_id) {
    params.push(req.user.escuela_id);
    filters.push(`m.escuela_id = $${params.length}`);
  } else if (escuela_id) {
    params.push(escuela_id);
    filters.push(`m.escuela_id = $${params.length}`);
  }

  // Si es DOCENTE, forzar filtro por su propio ID/sub o correo
  if (req.user.rol === 'DOCENTE') {
    params.push(req.user.sub, req.user.correo || '');
    filters.push(`(a.docente_id = $${params.length - 1} OR d.correo = $${params.length})`);
  } else if (docente_id) {
    params.push(docente_id);
    filters.push(`a.docente_id = $${params.length}`);
  }

  const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

  try {
    const { rows } = await pool.query(
      `SELECT a.*, m.codigo AS materia_codigo, m.nombre AS materia_nombre, m.escuela_id,
              d.nombres || ' ' || d.apellidos AS docente_nombre, d.max_horas_semanales,
              c.estado AS ciclo_estado
       FROM asignaciones_carga a
       JOIN materias m ON m.id = a.materia_id
       JOIN escuelas e ON e.id = m.escuela_id
       JOIN docentes d ON d.id = a.docente_id
       JOIN ciclos c ON c.id = a.ciclo_id
       ${whereClause}
       ORDER BY m.codigo, a.grupo_teorico, a.grupo_laboratorio`,
      params
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error listando asignaciones', detalle: err.message });
  }
});

// Crear nueva asignación de carga (Director, Vicedecano o Admin)
router.post(
  '/asignaciones',
  requireUserAuth,
  requireRole('DIRECTOR', 'VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const {
      ciclo_id,
      materia_id,
      docente_id,
      grupo_teorico = '01',
      grupo_laboratorio = '00',
      horas_asignadas,
      observaciones = '',
    } = req.body;

    if (!ciclo_id || !materia_id || !docente_id || !horas_asignadas) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Verificar que el ciclo no esté CERRADO
      const cicloRes = await client.query('SELECT estado FROM ciclos WHERE id = $1', [ciclo_id]);
      if (!cicloRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Ciclo académico no encontrado' });
      }
      if (cicloRes.rows[0].estado === 'CERRADO') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'No se puede asignar carga en un ciclo CERRADO' });
      }

      // 2. Verificar pertenencia de escuela si el usuario es DIRECTOR
      const matRes = await client.query('SELECT escuela_id FROM materias WHERE id = $1', [materia_id]);
      if (!matRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Asignatura no encontrada' });
      }
      if (
        req.user.rol === 'DIRECTOR' &&
        req.user.escuela_id &&
        matRes.rows[0].escuela_id !== req.user.escuela_id
      ) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Solo puede asignar carga de asignaturas de su propia escuela' });
      }

      // 3. Validar tope de horas semanales del docente en ese ciclo
      const docRes = await client.query(
        'SELECT max_horas_semanales FROM docentes WHERE id = $1 FOR UPDATE',
        [docente_id]
      );
      if (!docRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Docente no encontrado' });
      }

      const sumRes = await client.query(
        `SELECT COALESCE(SUM(horas_asignadas), 0)::int AS total
         FROM asignaciones_carga
         WHERE ciclo_id = $1 AND docente_id = $2 AND estado != 'RECHAZADA'`,
        [ciclo_id, docente_id]
      );

      const horasActuales = sumRes.rows[0].total;
      const maxHoras = docRes.rows[0].max_horas_semanales;
      if (horasActuales + Number(horas_asignadas) > maxHoras) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `El docente excede su límite semanal (${horasActuales} + ${horas_asignadas} > ${maxHoras}h)`,
        });
      }

      // 4. Insertar asignación
      const insertRes = await client.query(
        `INSERT INTO asignaciones_carga
           (ciclo_id, materia_id, docente_id, grupo_teorico, grupo_laboratorio, horas_asignadas, observaciones, asignado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          ciclo_id,
          materia_id,
          docente_id,
          grupo_teorico,
          grupo_laboratorio,
          Number(horas_asignadas),
          observaciones,
          req.user.correo || req.user.sub,
        ]
      );

      await client.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('asignaciones_carga', $1, 'CREAR', $2, $3)`,
        [String(insertRes.rows[0].id), req.user.correo || req.user.sub, JSON.stringify(insertRes.rows[0])]
      );

      await client.query('COMMIT');
      res.status(201).json(insertRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Ya existe ese grupo teórico/laboratorio para la materia en este ciclo' });
      }
      res.status(500).json({ error: 'Error creando asignación', detalle: err.message });
    } finally {
      client.release();
    }
  }
);

// Actualizar o aprobar/rechazar asignación con concurrencia optimista y validación transaccional
router.put(
  '/asignaciones/:id',
  requireUserAuth,
  requireRole('DIRECTOR', 'VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const { id } = req.params;
    const { docente_id, horas_asignadas, observaciones, estado, version } = req.body;

    if (version === undefined) {
      return res.status(400).json({ error: 'El campo version es obligatorio para control de concurrencia' });
    }

    if ((estado === 'APROBADA' || estado === 'RECHAZADA') && !['VICEDECANO', 'ADMIN'].includes(req.user.rol)) {
      return res.status(403).json({ error: 'Solo el Vicedecano o Administrador puede aprobar/rechazar carga' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 1. Obtener asignación actual junto con estado del ciclo y escuela de la materia
      const currentRes = await client.query(
        `SELECT a.*, c.estado AS ciclo_estado, m.escuela_id
         FROM asignaciones_carga a
         JOIN ciclos c ON c.id = a.ciclo_id
         JOIN materias m ON m.id = a.materia_id
         WHERE a.id = $1 FOR UPDATE`,
        [id]
      );

      if (!currentRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Asignación no encontrada' });
      }

      const actual = currentRes.rows[0];

      // 2. Validar concurrencia optimista
      if (actual.version !== Number(version)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Conflicto de concurrencia: el registro fue modificado por otro usuario',
        });
      }

      // 3. Validar que el ciclo no esté CERRADO
      if (actual.ciclo_estado === 'CERRADO') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'No se pueden modificar asignaciones de un ciclo CERRADO' });
      }

      // 4. Validar pertenencia de escuela si es DIRECTOR
      if (
        req.user.rol === 'DIRECTOR' &&
        req.user.escuela_id &&
        actual.escuela_id !== req.user.escuela_id
      ) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'No tiene permisos sobre asignaciones de otra escuela' });
      }

      // 4.1 Validar transición de estado permitida para Vicedecano
      if ((estado === 'APROBADA' || estado === 'RECHAZADA') && actual.estado !== 'EN_REVISION') {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Solo se pueden aprobar o rechazar asignaciones que estén en estado EN_REVISION',
        });
      }

      // 5. Validar tope de horas si el nuevo estado no es RECHAZADA
      const nuevoDocenteId = docente_id || actual.docente_id;
      const nuevasHoras = horas_asignadas !== undefined ? Number(horas_asignadas) : actual.horas_asignadas;
      const nuevoEstado = estado || actual.estado;

      if (nuevoEstado !== 'RECHAZADA') {
        const docRes = await client.query(
          'SELECT max_horas_semanales FROM docentes WHERE id = $1 FOR UPDATE',
          [nuevoDocenteId]
        );
        if (!docRes.rows.length) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Docente no encontrado' });
        }

        const sumRes = await client.query(
          `SELECT COALESCE(SUM(horas_asignadas), 0)::int AS total
           FROM asignaciones_carga
           WHERE ciclo_id = $1 AND docente_id = $2 AND id != $3 AND estado != 'RECHAZADA'`,
          [actual.ciclo_id, nuevoDocenteId, id]
        );

        const horasOtras = sumRes.rows[0].total;
        const maxHoras = docRes.rows[0].max_horas_semanales;
        if (horasOtras + nuevasHoras > maxHoras) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: `El docente excede su límite semanal (${horasOtras} + ${nuevasHoras} > ${maxHoras}h)`,
          });
        }
      }

      // 6. Ejecutar actualización
      const { rows } = await client.query(
        `UPDATE asignaciones_carga
         SET docente_id = $1,
             horas_asignadas = $2,
             observaciones = COALESCE($3, observaciones),
             estado = $4,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $5
         RETURNING *`,
        [nuevoDocenteId, nuevasHoras, observaciones ?? null, nuevoEstado, id]
      );

      await client.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('asignaciones_carga', $1, $2, $3, $4)`,
        [String(id), estado || 'ACTUALIZAR', req.user.correo || req.user.sub, JSON.stringify(rows[0])]
      );

      await client.query('COMMIT');
      res.json(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'Error actualizando asignación', detalle: err.message });
    } finally {
      client.release();
    }
  }
);

// Eliminar asignación en estado BORRADOR (Director o Admin)
router.delete(
  '/asignaciones/:id',
  requireUserAuth,
  requireRole('DIRECTOR', 'ADMIN'),
  async (req, res) => {
    const { id } = req.params;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const currentRes = await client.query(
        `SELECT a.*, c.estado AS ciclo_estado, m.escuela_id
         FROM asignaciones_carga a
         JOIN ciclos c ON c.id = a.ciclo_id
         JOIN materias m ON m.id = a.materia_id
         WHERE a.id = $1 FOR UPDATE`,
        [id]
      );

      if (!currentRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Asignación no encontrada' });
      }

      const actual = currentRes.rows[0];
      if (actual.ciclo_estado === 'CERRADO') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'No se pueden eliminar asignaciones de un ciclo CERRADO' });
      }
      if (actual.estado !== 'BORRADOR') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Solo se pueden eliminar asignaciones en estado BORRADOR' });
      }
      if (
        req.user.rol === 'DIRECTOR' &&
        req.user.escuela_id &&
        actual.escuela_id !== req.user.escuela_id
      ) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'No tiene permisos sobre asignaciones de otra escuela' });
      }

      await client.query('DELETE FROM asignaciones_carga WHERE id = $1', [id]);

      await client.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('asignaciones_carga', $1, 'ELIMINAR', $2, $3)`,
        [String(id), req.user.correo || req.user.sub, JSON.stringify(actual)]
      );

      await client.query('COMMIT');
      res.json({ deleted: true, id: Number(id) });
    } catch (err) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'Error eliminando asignación', detalle: err.message });
    } finally {
      client.release();
    }
  }
);

// Crear materia nueva en el catálogo
router.post(
  '/materias',
  requireUserAuth,
  requireRole('DIRECTOR', 'VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const { id, escuela_id, codigo, nombre, uv, horas_teoricas, horas_practicas } = req.body;
    if (!escuela_id || !codigo || !nombre || !uv) {
      return res.status(400).json({ error: 'Faltan campos obligatorios de la materia' });
    }

    if (
      req.user.rol === 'DIRECTOR' &&
      req.user.escuela_id &&
      escuela_id !== req.user.escuela_id
    ) {
      return res.status(403).json({ error: 'Solo puede registrar asignaturas para su propia escuela' });
    }

    const matId = id || `MAT-${codigo.toUpperCase()}`;
    try {
      const { rows } = await pool.query(
        `INSERT INTO materias (id, escuela_id, codigo, nombre, uv, horas_teoricas, horas_practicas)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [matId, escuela_id, codigo.toUpperCase(), nombre, Number(uv), Number(horas_teoricas || 0), Number(horas_practicas || 0)]
      );
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'El código de materia ya existe' });
      }
      res.status(500).json({ error: 'Error registrando materia', detalle: err.message });
    }
  }
);

// Crear nuevo ciclo académico (Vicedecano o Admin)
router.post(
  '/ciclos',
  requireUserAuth,
  requireRole('VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const { id, nombre, anio, numero, fecha_inicio, fecha_fin, estado = 'PLANIFICACION' } = req.body;
    if (!id || !nombre || !anio || !numero) {
      return res.status(400).json({ error: 'Faltan campos obligatorios del ciclo' });
    }

    const num = Number(numero);
    const yr = Number(anio);
    const defaultInicio = num === 1 ? `${yr}-01-15` : `${yr}-07-15`;
    const defaultFin = num === 1 ? `${yr}-06-30` : `${yr}-12-15`;

    try {
      const { rows } = await pool.query(
        `INSERT INTO ciclos (id, nombre, anio, numero, fecha_inicio, fecha_fin, estado)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [id.trim(), nombre.trim(), yr, num, fecha_inicio || defaultInicio, fecha_fin || defaultFin, estado]
      );

      await pool.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('ciclos', $1, 'CREAR_CICLO', $2, $3)`,
        [rows[0].id, req.user.correo || req.user.sub, JSON.stringify(rows[0])]
      );

      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Ya existe un ciclo con ese identificador o año/número' });
      }
      res.status(500).json({ error: 'Error creando ciclo académico', detalle: err.message });
    }
  }
);

// Cambiar estado de un ciclo (PLANIFICACION / ACTIVO / CERRADO) (Vicedecano o Admin)
router.patch(
  '/ciclos/:id/estado',
  requireUserAuth,
  requireRole('VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const { id } = req.params;
    const { estado } = req.body;
    if (!['PLANIFICACION', 'ACTIVO', 'CERRADO'].includes(estado)) {
      return res.status(400).json({ error: 'Estado de ciclo inválido (use PLANIFICACION, ACTIVO o CERRADO)' });
    }

    try {
      const { rows } = await pool.query(
        `UPDATE ciclos SET estado = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [estado, id]
      );
      if (!rows.length) {
        return res.status(404).json({ error: 'Ciclo académico no encontrado' });
      }

      await pool.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('ciclos', $1, $2, $3, $4)`,
        [id, `CICLO_${estado}`, req.user.correo || req.user.sub, JSON.stringify(rows[0])]
      );

      res.json(rows[0]);
    } catch (err) {
      res.status(500).json({ error: 'Error actualizando estado del ciclo', detalle: err.message });
    }
  }
);

// Consultar bitácora de auditoría (Vicedecano o Admin)
router.get(
  '/auditoria',
  requireUserAuth,
  requireRole('VICEDECANO', 'ADMIN'),
  async (_req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, entidad, entidad_id, accion, usuario_id, detalle, created_at
         FROM auditoria_carga
         ORDER BY created_at DESC
         LIMIT 50`
      );
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: 'Error consultando auditoría', detalle: err.message });
    }
  }
);

// Registrar nuevo docente en el catálogo local (Director, Vicedecano o Admin)
router.post(
  '/docentes',
  requireUserAuth,
  requireRole('DIRECTOR', 'VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const {
      id,
      escuela_id,
      carnet_empleado,
      nombres,
      apellidos,
      correo,
      tipo_contratacion = 'TIEMPO_COMPLETO',
      max_horas_semanales = 40,
    } = req.body;

    if (!escuela_id || !carnet_empleado || !nombres || !apellidos || !correo) {
      return res.status(400).json({ error: 'Faltan campos obligatorios del docente' });
    }

    if (
      req.user.rol === 'DIRECTOR' &&
      req.user.escuela_id &&
      escuela_id !== req.user.escuela_id
    ) {
      return res.status(403).json({ error: 'Solo puede registrar docentes para su propia escuela' });
    }

    const docId = id || `DOC-${carnet_empleado.trim().toUpperCase()}`;
    try {
      const { rows } = await pool.query(
        `INSERT INTO docentes (id, escuela_id, carnet_empleado, nombres, apellidos, correo, tipo_contratacion, max_horas_semanales)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          docId,
          escuela_id,
          carnet_empleado.trim().toUpperCase(),
          nombres.trim(),
          apellidos.trim(),
          correo.trim().toLowerCase(),
          tipo_contratacion,
          Number(max_horas_semanales),
        ]
      );

      await pool.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('docentes', $1, 'CREAR_DOCENTE', $2, $3)`,
        [rows[0].id, req.user.correo || req.user.sub, JSON.stringify(rows[0])]
      );

      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Ya existe un docente con ese carnet o correo institucional' });
      }
      res.status(500).json({ error: 'Error registrando docente', detalle: err.message });
    }
  }
);

// Actualizar contratación y tope de horas semanales de un docente
router.put(
  '/docentes/:id',
  requireUserAuth,
  requireRole('DIRECTOR', 'VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const { id } = req.params;
    const { tipo_contratacion, max_horas_semanales, escuela_id } = req.body;

    try {
      const currentRes = await pool.query('SELECT * FROM docentes WHERE id = $1', [id]);
      if (!currentRes.rows.length) {
        return res.status(404).json({ error: 'Docente no encontrado' });
      }

      const actual = currentRes.rows[0];
      if (
        req.user.rol === 'DIRECTOR' &&
        req.user.escuela_id &&
        actual.escuela_id !== req.user.escuela_id
      ) {
        return res.status(403).json({ error: 'No tiene permisos sobre docentes de otra escuela' });
      }

      const { rows } = await pool.query(
        `UPDATE docentes
         SET tipo_contratacion = COALESCE($1, tipo_contratacion),
             max_horas_semanales = COALESCE($2, max_horas_semanales),
             escuela_id = COALESCE($3, escuela_id),
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [
          tipo_contratacion || null,
          max_horas_semanales !== undefined ? Number(max_horas_semanales) : null,
          escuela_id || null,
          id,
        ]
      );

      await pool.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('docentes', $1, 'ACTUALIZAR_DOCENTE', $2, $3)`,
        [id, req.user.correo || req.user.sub, JSON.stringify(rows[0])]
      );

      res.json(rows[0]);
    } catch (err) {
      res.status(500).json({ error: 'Error actualizando docente', detalle: err.message });
    }
  }
);

// Estado y sincronización del ecosistema (INT-05 / INT-06)
router.post(
  '/ecosistema/sincronizar',
  requireUserAuth,
  requireRole('VICEDECANO', 'ADMIN'),
  async (req, res) => {
    const { ciclo_id } = req.body;
    const modo = process.env.INTEGRACION_MODO || 'STUB';
    const ecosistemaUrl = process.env.ECOSISTEMA_URL || '';
    let catalogoExterno = 'No requerido (Modo STUB)';

    if (modo === 'REAL' && ecosistemaUrl) {
      try {
        const resp = await fetch(`${ecosistemaUrl}/api/v1/catalogos/docentes`, {
          headers: { Authorization: `Bearer ${process.env.SERVICE_TOKEN_SECRET || ''}` },
        });
        catalogoExterno = resp.ok ? 'Conectado (INT-06 OK)' : `Respuesta HTTP ${resp.status}`;
      } catch (e) {
        catalogoExterno = `Sin conexión con Identidad (${e.message})`;
      }
    }

    try {
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS total_aprobadas
         FROM asignaciones_carga
         WHERE ciclo_id = $1 AND estado = 'APROBADA'`,
        [ciclo_id]
      );

      const resumen = {
        modo,
        ciclo_id,
        grupos_publicados_int05: rows[0].total_aprobadas,
        estado_int06: catalogoExterno,
        endpoints_activos: ['INT-01 (Identidad/JWT)', 'INT-04 (Carga Docente)', 'INT-05 (Oferta Académica)'],
        timestamp: new Date().toISOString(),
      };

      await pool.query(
        `INSERT INTO auditoria_carga (entidad, entidad_id, accion, usuario_id, detalle)
         VALUES ('ecosistema', $1, 'SINCRONIZAR_INT', $2, $3)`,
        [ciclo_id || 'GLOBAL', req.user.correo || req.user.sub, JSON.stringify(resumen)]
      );

      res.json(resumen);
    } catch (err) {
      res.status(500).json({ error: 'Error sincronizando con el ecosistema', detalle: err.message });
    }
  }
);

module.exports = router;