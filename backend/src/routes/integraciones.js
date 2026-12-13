const express = require('express');
const { pool } = require('../config/db');
const { requireServiceAuth } = require('../middlewares/auth');
const { consultarTesisDocente } = require('../services/proceso-grado');

const router = express.Router();

// INT-04: Consulta de carga académica aprobada de un docente (para RRHH / Planillas / Grupo 06 Proceso de Grado)
router.get('/docentes/:identificador/carga', requireServiceAuth, async (req, res) => {
  const { identificador } = req.params;
  const { ciclo_id } = req.query;

  try {
    const docRes = await pool.query(
      `SELECT id, carnet_empleado, nombres, apellidos, correo, tipo_contratacion, max_horas_semanales
       FROM docentes
       WHERE id = $1 OR carnet_empleado = $1 OR correo = $1`,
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

    const totalHorasClase = cargaRes.rows.reduce((acc, r) => acc + r.horas_asignadas, 0);
    const infoTesis = await consultarTesisDocente(docente, ciclo_id);

    // Regla institucional: tope base de 14h semanales (o contractual si es menor), menos 2h por cada tesis activa
    const topeBaseInstitucional = Math.min(Number(docente.max_horas_semanales || 14), 14);
    const topeEfectivoClase = Math.max(0, topeBaseInstitucional - infoTesis.horas_descontadas);
    const horasDisponiblesClase = Math.max(0, topeEfectivoClase - totalHorasClase);

    res.json({
      docente,
      total_horas_aprobadas: totalHorasClase,
      regla_institucional: {
        tope_base_horas: topeBaseInstitucional,
        tesis_activas: infoTesis.tesis_activas,
        horas_descontadas_por_tesis: infoTesis.horas_descontadas,
        tope_efectivo_horas_clase: topeEfectivoClase,
        horas_disponibles_clase: horasDisponiblesClase,
        puede_asesorar_nueva_tesis: horasDisponiblesClase >= 2,
        fuente_tesis: infoTesis.fuente,
      },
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