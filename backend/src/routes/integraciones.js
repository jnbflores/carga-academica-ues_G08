const express = require('express');
const { pool } = require('../config/db');
const { requireServiceAuth } = require('../middlewares/auth');

const router = express.Router();

// INT-04: Consulta de carga académica aprobada de un docente (para RRHH / Planillas / Otros grupos)
router.get('/docentes/:identificador/carga', requireServiceAuth, async (req, res) => {
  const { identificador } = req.params;
  const { ciclo_id } = req.query;

  try {
    const docRes = await pool.query(
      'SELECT id, carnet_empleado, nombres, apellidos, correo, tipo_contratacion, max_horas_semanales FROM docentes WHERE id = $1 OR carnet_empleado = $1',
      [identificador]
    );
    if (!docRes.rows.length) {
      return res.status(404).json({ error: 'Docente no encontrado' });
    }

    const docente = docRes.rows[0];
    const params = [docente.id];
    let cicloFilter = "AND c.estado = 'ACTIVO'";
    if (ciclo_id) {
      params.push(ciclo_id);
      cicloFilter = 'AND a.ciclo_id = $2';
    }

    const cargaRes = await pool.query(
      `SELECT a.ciclo_id, m.codigo, m.nombre AS materia, a.grupo_teorico, a.grupo_laboratorio, a.horas_asignadas, a.estado
       FROM asignaciones_carga a
       JOIN materias m ON m.id = a.materia_id
       JOIN ciclos c ON c.id = a.ciclo_id
       WHERE a.docente_id = $1 AND a.estado = 'APROBADA' ${cicloFilter}`,
      params
    );

    const totalHoras = cargaRes.rows.reduce((acc, r) => acc + r.horas_asignadas, 0);

    res.json({
      docente,
      total_horas_aprobadas: totalHoras,
      asignaciones: cargaRes.rows,
    });
  } catch (err) {
    res.status(500).json({ error: 'Error en consulta INT-04', detalle: err.message });
  }
});

// INT-05: Oferta académica aprobada de un ciclo (para Inscripción / Horarios / Aulas)
router.get('/oferta-academica/:ciclo_id', requireServiceAuth, async (req, res) => {
  const { ciclo_id } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT a.id AS asignacion_id, a.ciclo_id, m.codigo AS materia_codigo, m.nombre AS materia_nombre,
              m.uv, a.grupo_teorico, a.grupo_laboratorio,
              d.carnet_empleado AS docente_carnet, d.nombres || ' ' || d.apellidos AS docente_nombre
       FROM asignaciones_carga a
       JOIN materias m ON m.id = a.materia_id
       JOIN docentes d ON d.id = a.docente_id
       WHERE a.ciclo_id = $1 AND a.estado = 'APROBADA'
       ORDER BY m.codigo, a.grupo_teorico`,
      [ciclo_id]
    );
    res.json({ ciclo_id, total_grupos: rows.length, oferta: rows });
  } catch (err) {
    res.status(500).json({ error: 'Error en consulta INT-05', detalle: err.message });
  }
});

module.exports = router;