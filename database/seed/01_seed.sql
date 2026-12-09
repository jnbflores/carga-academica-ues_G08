-- ============================================================================
-- DATOS SEMILLA IDEMPOTENTES (PRUEBAS / DEMOSTRACIÓN)
-- ============================================================================

INSERT INTO facultades (id, nombre, codigo_oficial) VALUES
    ('FAC-ING', 'Facultad de Ingeniería y Arquitectura', 'FIA'),
    ('FAC-CCNN', 'Facultad de Ciencias Naturales y Matemática', 'FCNM')
ON CONFLICT (id) DO NOTHING;

INSERT INTO escuelas (id, facultad_id, nombre) VALUES
    ('ESC-ISI', 'FAC-ING', 'Escuela de Ingeniería de Sistemas Informáticos'),
    ('ESC-IND', 'FAC-ING', 'Escuela de Ingeniería Industrial'),
    ('ESC-MAT', 'FAC-CCNN', 'Escuela de Matemática')
ON CONFLICT (id) DO NOTHING;

INSERT INTO ciclos (id, nombre, anio, numero, estado, fecha_inicio, fecha_fin) VALUES
    ('02-2025', 'Ciclo II - 2025', 2025, 2, 'CERRADO', '2025-07-14', '2025-11-28'),
    ('01-2026', 'Ciclo I - 2026', 2026, 1, 'ACTIVO', '2026-02-02', '2026-06-19'),
    ('02-2026', 'Ciclo II - 2026', 2026, 2, 'PLANIFICACION', '2026-07-20', '2026-12-04')
ON CONFLICT (id) DO NOTHING;

INSERT INTO materias (id, escuela_id, codigo, nombre, uv, horas_teoricas, horas_practicas) VALUES
    ('MAT-TPI115', 'ESC-ISI', 'TPI115', 'Técnicas de Programación para Internet', 4, 2, 2),
    ('MAT-SBD115', 'ESC-ISI', 'SBD115', 'Sistemas de Bases de Datos', 4, 2, 2),
    ('MAT-PRN315', 'ESC-ISI', 'PRN315', 'Programación III', 4, 2, 2),
    ('MAT-IAI115', 'ESC-ISI', 'IAI115', 'Introducción a la Informática', 4, 2, 2),
    ('MAT-IOP115', 'ESC-IND', 'IOP115', 'Investigación de Operaciones I', 4, 3, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO docentes (id, escuela_id, carnet_empleado, nombres, apellidos, correo, tipo_contratacion, max_horas_semanales) VALUES
    ('DOC-001', 'ESC-ISI', 'EMP-1001', 'Carlos Alberto', 'Méndez Rivas', 'carlos.mendez@ues.edu.sv', 'TIEMPO_COMPLETO', 40),
    ('DOC-002', 'ESC-ISI', 'EMP-1002', 'Ana Sofía', 'Castillo Flores', 'ana.castillo@ues.edu.sv', 'TIEMPO_COMPLETO', 40),
    ('DOC-003', 'ESC-ISI', 'EMP-1003', 'Roberto Enrique', 'Pineda López', 'roberto.pineda@ues.edu.sv', 'MEDIO_TIEMPO', 20),
    ('DOC-004', 'ESC-IND', 'EMP-1004', 'María Fernanda', 'Gómez Zelaya', 'maria.gomez@ues.edu.sv', 'HORA_CLASE', 12)
ON CONFLICT (id) DO NOTHING;

INSERT INTO asignaciones_carga (id, ciclo_id, materia_id, docente_id, grupo_teorico, grupo_laboratorio, horas_asignadas, observaciones, estado, asignado_por) VALUES
    (1, '01-2026', 'MAT-TPI115', 'DOC-001', '01', '01', 4, 'Grupo principal diurno', 'APROBADA', 'admin@ues.edu.sv'),
    (2, '01-2026', 'MAT-SBD115', 'DOC-002', '01', '02', 4, 'Laboratorio asignado en LCOMP-2', 'APROBADA', 'admin@ues.edu.sv'),
    (3, '01-2026', 'MAT-PRN315', 'DOC-003', '02', '01', 4, 'Pendiente revisión de horario', 'BORRADOR', 'director.isi@ues.edu.sv'),
    (4, '02-2025', 'MAT-TPI115', 'DOC-001', '01', '01', 4, 'Carga histórica ciclo cerrado', 'APROBADA', 'admin@ues.edu.sv')
ON CONFLICT (id) DO NOTHING;

-- Sincronizar la secuencia de asignaciones_carga después de insertar IDs explícitos
SELECT setval('asignaciones_carga_id_seq', COALESCE((SELECT MAX(id) FROM asignaciones_carga), 1), true);