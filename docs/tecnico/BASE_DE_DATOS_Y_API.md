# Base de datos y API REST

## Modelo entidad-relación

```mermaid
erDiagram
    FACULTADES ||--o{ ESCUELAS : contiene
    ESCUELAS ||--o{ MATERIAS : ofrece
    ESCUELAS ||--o{ DOCENTES : pertenece
    CICLOS ||--o{ ASIGNACIONES_CARGA : agrupa
    MATERIAS ||--o{ ASIGNACIONES_CARGA : se_asigna
    DOCENTES ||--o{ ASIGNACIONES_CARGA : recibe

    FACULTADES {
        varchar id PK
        varchar nombre
        varchar codigo_oficial UK
        boolean activa
    }
    ESCUELAS {
        varchar id PK
        varchar facultad_id FK
        varchar nombre
        boolean activa
    }
    CICLOS {
        varchar id PK
        varchar nombre
        integer anio
        integer numero
        varchar estado
    }
    MATERIAS {
        varchar id PK
        varchar escuela_id FK
        varchar codigo UK
        varchar nombre
        integer uv
        integer horas_teoricas
        integer horas_practicas
        integer ciclo_pensum
        varchar paridad_ciclo
    }
    DOCENTES {
        varchar id PK
        varchar escuela_id FK
        varchar carnet_empleado UK
        varchar correo UK
        integer max_horas_semanales
    }
    ASIGNACIONES_CARGA {
        serial id PK
        varchar ciclo_id FK
        varchar materia_id FK
        varchar docente_id FK
        varchar grupo_teorico
        varchar grupo_laboratorio
        integer horas_asignadas
        varchar estado
        integer version
    }
    AUDITORIA_CARGA {
        serial id PK
        varchar entidad
        varchar entidad_id
        varchar accion
        varchar usuario_id
        jsonb detalle
    }
```

## Tablas principales

| Tabla | Propósito | Campos y reglas relevantes |
|---|---|---|
| `facultades` | Catálogo local sincronizable | `id`, `nombre`, `codigo_oficial`; `activa`; timestamps |
| `escuelas` | Departamentos o escuelas por facultad | `facultad_id` restringe borrado; `nombre`, `activa` |
| `ciclos` | Ciclos académicos | `anio` 2020–2100, `numero` 1, 2 o 3, estado `PLANIFICACION`, `ACTIVO` o `CERRADO`, fechas |
| `materias` | Asignaturas disponibles | `uv` 1–10, horas teórica/práctica 0–20 y al menos una hora; `ciclo_pensum`; `paridad_ciclo` `PAR`, `IMPAR` o `AMBOS` |
| `docentes` | Docentes institucionales | Carnet y correo únicos, contratación `TIEMPO_COMPLETO`, `MEDIO_TIEMPO` o `HORA_CLASE`, máximo 1–60 horas |
| `asignaciones_carga` | Distribución de carga | Ciclo, materia y docente obligatorios; grupos teórico/laboratorio; 1–40 horas; estados definidos abajo; versión para concurrencia |
| `auditoria_carga` | Bitácora administrativa | `entidad`, `entidad_id`, `accion`, `usuario_id`, `detalle` JSONB y fecha; no admite actualización ni eliminación |

Estados de asignación:

- `BORRADOR`
- `EN_REVISION`
- `APROBADA`
- `RECHAZADA`

Restricción única: una misma combinación de ciclo, materia, grupo teórico y grupo de laboratorio no puede repetirse.

La bitácora está protegida por el trigger `trg_auditoria_inmutable`, que impide `UPDATE` y `DELETE`.

## Base de prefijo

Todas las rutas del backend se encuentran bajo `/api/v1`.

## Endpoints públicos y de sesión

| Método | Ruta | Parámetros | Respuesta principal | Validaciones |
|---|---|---|---|---|
| `GET` | `/api/v1/health` | Ninguno | Estado de PostgreSQL y Redis, nodo y fecha | `200` si ambos están disponibles; `503` degradado |
| `GET` | `/api/v1/info` | Ninguno | Sistema, versión, nodo, entorno e integración | Público |
| `POST` | `/api/v1/auth/login` | JSON `correo`, `password` opcional, `modo_demo` | `access_token`, `user`, `auth_source` | Permite modo demo sin IdP; contraseña obligatoria para IdP real |
| `GET` | `/api/v1/auth/sso/login` | Ninguno | Redirección OIDC con PKCE | Requiere configuración OIDC |
| `GET` | `/api/v1/auth/callback` | Query `code`, `state` | Intercambia código, verifica usuario y registra sesión | Valida state, PKCE y JWT |
| `GET` | `/api/v1/auth/me` | Bearer JWT | Usuario autenticado | Token requerido |

## Catálogos y sincronización

| Método | Ruta | Parámetros | Respuesta principal | Roles |
|---|---|---|---|---|
| `GET` | `/api/v1/carga/catalogos/facultades-ues` | Ninguno | Facultades obtenidas de G01 | `ADMIN` |
| `GET` | `/api/v1/carga/catalogos/escuelas-ues` | `facultad` opcional | Escuelas obtenidas de G01 | `DIRECTOR`, `VICEDECANO`, `ADMIN` |
| `POST` | `/api/v1/carga/catalogos/sincronizar-materias` | JSON `escuela_id`, `codigo_escuela_ues`, `ciclo` opcional | Total y materias sincronizadas mediante UPSERT | `DIRECTOR` solo su escuela; `VICEDECANO`, `ADMIN` |
| `POST` | `/api/v1/carga/catalogos/sincronizar-escuelas` | Ninguno | Facultades y escuelas sincronizadas | `ADMIN` |
| `POST` | `/api/v1/carga/catalogos/sincronizar-docentes` | JSON `escuela_id_defecto` opcional | Docentes activos sincronizados | `ADMIN` |
| `GET` | `/api/v1/carga/catalogos` | Ninguno | Facultades, escuelas, ciclos, materias y docentes visibles | Usuario autenticado |

## Asignaciones y carga académica

| Método | Ruta | Parámetros | Respuesta principal | Validaciones |
|---|---|---|---|---|
| `GET` | `/api/v1/carga/asignaciones` | Query `ciclo_id`, `escuela_id`, `docente_id` | Lista enriquecida de asignaciones | Filtrado por rol: Director, Vicedecano y Docente |
| `POST` | `/api/v1/carga/asignaciones` | JSON `ciclo_id`, `materia_id`, `docente_id`, `grupo_teorico`, `grupo_laboratorio`, `horas_asignadas`, `observaciones` | Asignación creada (`201`) | Ciclo no cerrado, escuela propia del Director, tope horario y unicidad |
| `PUT` | `/api/v1/carga/asignaciones/:id` | JSON `docente_id`, `horas_asignadas`, `observaciones`, `estado`, `version` obligatoria | Asignación actualizada | Concurrencia optimista, ciclo abierto, permisos y transición |
| `DELETE` | `/api/v1/carga/asignaciones/:id` | `id` | `{ deleted, id }` | Solo `BORRADOR`, ciclo abierto y permisos |

Rechazo y aprobación requieren que la asignación esté en `EN_REVISION` y solo pueden realizarlos `VICEDECANO` o `ADMIN`.

## Materias, docentes y ciclos

| Método | Ruta | Parámetros | Respuesta principal | Roles |
|---|---|---|---|---|
| `POST` | `/api/v1/carga/materias` | JSON de escuela, código, nombre, UV y horas | Materia creada | `DIRECTOR`, `VICEDECANO`, `ADMIN` |
| `POST` | `/api/v1/carga/ciclos` | JSON `id`, `nombre`, `anio`, `numero`, fechas y estado | Ciclo creado | `VICEDECANO`, `ADMIN` |
| `PATCH` | `/api/v1/carga/ciclos/:id/estado` | JSON `estado` | Ciclo actualizado | `VICEDECANO`, `ADMIN` |
| `GET` | `/api/v1/carga/auditoria` | Ninguno | Últimas 50 entradas | `VICEDECANO`, `ADMIN` |
| `POST` | `/api/v1/carga/docentes` | Datos institucionales del docente | Docente creado | `DIRECTOR`, `VICEDECANO`, `ADMIN` |
| `PUT` | `/api/v1/carga/docentes/:id` | Contratación, máximo de horas y escuela | Docente actualizado | `DIRECTOR`, `VICEDECANO`, `ADMIN` |
| `POST` | `/api/v1/carga/ecosistema/sincronizar` | JSON `ciclo_id` | Resumen de publicación INT-05/INT-06 | `VICEDECANO`, `ADMIN` |

## Endpoint de interoperabilidad

| Método | Ruta | Autenticación | Respuesta |
|---|---|---|---|
| `GET` | `/api/v1/integraciones/docentes/:identificador/carga` | Bearer de servicio | Carga aprobada, tesis y horas disponibles |
| `GET` | `/api/v1/integraciones/oferta-academica/:ciclo_id` | Bearer de servicio | Oferta aprobada del ciclo |

INT-04 admite identificar al docente por ID, carnet o correo. Si se envía `ciclo_id`, consulta ese ciclo; si no, usa ciclos activos.
