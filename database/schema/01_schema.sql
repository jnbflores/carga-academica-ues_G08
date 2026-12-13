-- ============================================================================
-- ESQUEMA CANÓNICO IDEMPOTENTE - SISTEMA DE CARGA ACADÉMICA (UES - G08)
-- ============================================================================

-- 1. Catálogo local sincronizable de Facultades
CREATE TABLE IF NOT EXISTS facultades (
    id              VARCHAR(20) PRIMARY KEY,
    nombre          VARCHAR(150) NOT NULL,
    codigo_oficial  VARCHAR(20) UNIQUE NOT NULL,
    activa          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Catálogo local sincronizable de Escuelas / Departamentos
CREATE TABLE IF NOT EXISTS escuelas (
    id              VARCHAR(20) PRIMARY KEY,
    facultad_id     VARCHAR(20) NOT NULL REFERENCES facultades(id) ON DELETE RESTRICT,
    nombre          VARCHAR(150) NOT NULL,
    activa          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Ciclos Académicos (ej. 01-2026, 02-2026)
CREATE TABLE IF NOT EXISTS ciclos (
    id              VARCHAR(20) PRIMARY KEY,
    nombre          VARCHAR(100) NOT NULL,
    anio            INTEGER NOT NULL CHECK (anio >= 2020 AND anio <= 2100),
    numero          INTEGER NOT NULL CHECK (numero IN (1, 2, 3)),
    estado          VARCHAR(20) NOT NULL DEFAULT 'PLANIFICACION'
                    CHECK (estado IN ('PLANIFICACION', 'ACTIVO', 'CERRADO')),
    fecha_inicio    DATE NOT NULL,
    fecha_fin       DATE NOT NULL CHECK (fecha_fin >= fecha_inicio),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (anio, numero)
);

-- 4. Catálogo de Materias / Asignaturas
CREATE TABLE IF NOT EXISTS materias (
    id              VARCHAR(20) PRIMARY KEY,
    escuela_id      VARCHAR(20) NOT NULL REFERENCES escuelas(id) ON DELETE RESTRICT,
    codigo          VARCHAR(20) UNIQUE NOT NULL,
    nombre          VARCHAR(150) NOT NULL,
    uv              INTEGER NOT NULL CHECK (uv >= 1 AND uv <= 10),
    horas_teoricas  INTEGER NOT NULL DEFAULT 0 CHECK (horas_teoricas >= 0 AND horas_teoricas <= 20),
    horas_practicas INTEGER NOT NULL DEFAULT 0 CHECK (horas_practicas >= 0 AND horas_practicas <= 20),
    ciclo_pensum    INTEGER,
    paridad_ciclo   VARCHAR(10) NOT NULL DEFAULT 'AMBOS'
                    CHECK (paridad_ciclo IN ('PAR', 'IMPAR', 'AMBOS')),
    activa          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (horas_teoricas + horas_practicas > 0)
);

-- 5. Docentes (vinculados con Identidad UES / Ecosistema)
CREATE TABLE IF NOT EXISTS docentes (
    id                  VARCHAR(36) PRIMARY KEY,
    escuela_id          VARCHAR(20) NOT NULL REFERENCES escuelas(id) ON DELETE RESTRICT,
    carnet_empleado     VARCHAR(30) UNIQUE NOT NULL,
    nombres             VARCHAR(100) NOT NULL,
    apellidos           VARCHAR(100) NOT NULL,
    correo              VARCHAR(150) UNIQUE NOT NULL,
    tipo_contratacion   VARCHAR(30) NOT NULL DEFAULT 'TIEMPO_COMPLETO'
                        CHECK (tipo_contratacion IN ('TIEMPO_COMPLETO', 'MEDIO_TIEMPO', 'HORA_CLASE')),
    max_horas_semanales INTEGER NOT NULL DEFAULT 40 CHECK (max_horas_semanales >= 1 AND max_horas_semanales <= 60),
    activo              BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Asignaciones de Carga Académica (con control de versión para concurrencia optimista)
CREATE TABLE IF NOT EXISTS asignaciones_carga (
    id                  SERIAL PRIMARY KEY,
    ciclo_id            VARCHAR(20) NOT NULL REFERENCES ciclos(id) ON DELETE RESTRICT,
    materia_id          VARCHAR(20) NOT NULL REFERENCES materias(id) ON DELETE RESTRICT,
    docente_id          VARCHAR(36) NOT NULL REFERENCES docentes(id) ON DELETE RESTRICT,
    grupo_teorico       VARCHAR(10) NOT NULL DEFAULT '01',
    grupo_laboratorio   VARCHAR(10) NOT NULL DEFAULT '00',
    horas_asignadas     INTEGER NOT NULL CHECK (horas_asignadas >= 1 AND horas_asignadas <= 40),
    observaciones       TEXT,
    estado              VARCHAR(20) NOT NULL DEFAULT 'BORRADOR'
                        CHECK (estado IN ('BORRADOR', 'EN_REVISION', 'APROBADA', 'RECHAZADA')),
    version             INTEGER NOT NULL DEFAULT 1,
    asignado_por        VARCHAR(100) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Evita duplicar exactamente el mismo grupo teórico/laboratorio de una materia en un mismo ciclo
    UNIQUE (ciclo_id, materia_id, grupo_teorico, grupo_laboratorio)
);

-- 7. Bitácora de Auditoría de Cambios (trazabilidad administrativa)
CREATE TABLE IF NOT EXISTS auditoria_carga (
    id              SERIAL PRIMARY KEY,
    entidad         VARCHAR(50) NOT NULL,
    entidad_id      VARCHAR(50) NOT NULL,
    accion          VARCHAR(30) NOT NULL,
    usuario_id      VARCHAR(100) NOT NULL,
    detalle         JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices para consultas frecuentes y reportes
CREATE INDEX IF NOT EXISTS idx_escuelas_facultad ON escuelas(facultad_id);
CREATE INDEX IF NOT EXISTS idx_materias_escuela ON materias(escuela_id);
ALTER TABLE materias ADD COLUMN IF NOT EXISTS ciclo_pensum INTEGER;
ALTER TABLE materias ADD COLUMN IF NOT EXISTS paridad_ciclo VARCHAR(10) NOT NULL DEFAULT 'AMBOS';
CREATE INDEX IF NOT EXISTS idx_docentes_escuela ON docentes(escuela_id);
CREATE INDEX IF NOT EXISTS idx_carga_ciclo ON asignaciones_carga(ciclo_id);
CREATE INDEX IF NOT EXISTS idx_carga_docente ON asignaciones_carga(docente_id);
CREATE INDEX IF NOT EXISTS idx_carga_materia ON asignaciones_carga(materia_id);

-- 8. Protección de inmutabilidad para la bitácora de auditoría
CREATE OR REPLACE FUNCTION prevenir_modificacion_auditoria()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Operación denegada: los registros de auditoria_carga son inmutables';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_auditoria_inmutable ON auditoria_carga;
CREATE TRIGGER trg_auditoria_inmutable
BEFORE UPDATE OR DELETE ON auditoria_carga
FOR EACH ROW EXECUTE FUNCTION prevenir_modificacion_auditoria();
-- 9. Usuario de aplicación con mínimo privilegio (sin DDL: DROP, ALTER, TRUNCATE)
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
        CREATE ROLE app_user LOGIN PASSWORD 'app_pass_ues_2026';
    END IF;
END
$$;

GRANT CONNECT ON DATABASE carga_academica TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_user;
