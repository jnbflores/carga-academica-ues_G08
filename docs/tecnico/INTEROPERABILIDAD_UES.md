# Interoperabilidad UES

## Interfaz con Catálogos G01 e IdP

El backend actúa como consumidor servidor-a-servidor de los catálogos académicos y del directorio/IdP institucional. Las consultas realizadas por el backend se envían mediante HTTPS y autenticación por API key.

```mermaid
sequenceDiagram
    participant A as app1/app2/app3
    participant C as Catálogos G01
    participant I as IdP/Directorio
    participant P as PostgreSQL

    A->>C: GET HTTPS + X-API-Key
    C-->>A: Facultades/Escuelas/Materias
    A->>P: UPSERT ON CONFLICT
    A->>I: GET HTTPS + X-API-Key
    I-->>A: Docentes activos
    A->>P: UPSERT ON CONFLICT(correo)
```

### Catálogos G01

- `CATALOGOS_URL`: base HTTPS.
- `CATALOGOS_API_KEY`: enviada como `X-API-Key`.
- `CATALOGOS_CA`: ruta CA usada por el cliente Node.js.
- Timeout: 8 segundos.
- Página: `por_pagina=100`.
- Endpoints consultados:
  - `/facultades`
  - `/escuelas`
  - `/escuelas/{codigo}/materias`

Las materias se normalizan a `codigo`, `nombre`, `uv`, `ciclo_pensum`, `paridad_ciclo`, `horas_teoricas` y `horas_practicas`. Si no existe `ciclo_pensum`, el ciclo solicitado (`par` o `impar`) define la paridad.

### IdP/directorio

- `IDP_AUTH_URL` o `IDP_URL`: base HTTPS del servicio.
- `IDP_API_KEY`: enviada como `X-API-Key`.
- Consulta: `/integraciones/usuarios?rol=DOCENTE&estado=ACTIVO&page=...&per_page=100`.
- Timeout: 8 segundos.
- El directorio sincroniza ID, carnet, nombres, apellidos y correo.

El nombre de variable solicitado como `AUTH_IDP_URL` no aparece implementado. El repositorio usa `IDP_AUTH_URL`, además de las variables OIDC `CAMPUS_OIDC_*` para el inicio de sesión SSO.

## Sincronización e UPSERT

Las sincronizaciones mantienen una copia local en PostgreSQL:

| Entidad | Estrategia implementada |
|---|---|
| Materias | `INSERT ... ON CONFLICT (codigo) DO UPDATE` |
| Escuelas | `INSERT ... ON CONFLICT (id) DO UPDATE` |
| Facultades | `INSERT ... ON CONFLICT (codigo_oficial) DO UPDATE` |
| Docentes | `INSERT ... ON CONFLICT (correo) DO UPDATE` |

La sincronización de materias registra una entrada de auditoría `SINCRONIZAR_G01`. Las sincronizaciones de escuelas y docentes no crean de forma explícita una entrada de auditoría en el mismo flujo.

El modelo implementado puede mantener como caché local los datos ya sincronizados, pero no contiene una lectura automática de respaldo que atienda las consultas externas de facultades o escuelas cuando G01 está apagado. Ante una consulta fallida, el backend responde HTTP 502 o 404 según el caso.

## IdP y autenticación

El sistema admite dos modos:

1. **Modo demostración**: no requiere IdP si `modo_demo=true`; usa perfiles locales del backend.
2. **Modo real**: envía correo y contraseña al IdP o usa el flujo OIDC con PKCE S256.

En ambos modos la PWA recibe un JWT propio firmado con `JWT_SECRET` y lo envía como `Authorization: Bearer`.

## Integraciones de salida

Los otros servicios externos consultan G08 por:

- `INT-04`: carga aprobada de un docente.
- `INT-05`: oferta académica aprobada de un ciclo.

Estas rutas exigen un Bearer de servicio:

- En modo STUB se acepta un token que empieza por `svc_` o coincide con el secreto.
- En modo REAL debe coincidir exactamente con `SERVICE_TOKEN_SECRET`.

## Tolerancia a fallos

### Catálogos e IdP

- Timeout de 8 segundos.
- Validación de HTTPS y certificado CA.
- Respuesta 502 ante indisponibilidad o formato inválido.
- PostgreSQL conserva el último dato importado; no sustituye el dato remoto si la sincronización falla.

### Proceso de Grado G06

La carga consulta tesis activas para descontar horas del tope docente:

- 14 horas como tope institucional máximo.
- Se resta 2 horas por cada tesis activa.
- Si no hay configuración, falla de conexión o falta el alta M2M, el resultado usa fuente de respaldo con cero tesis.

La integración obtiene un token OAuth/M2M con caché en memoria. También acepta `PROCESO_GRADO_CLIENT_SECRET_FILE` para leer el secreto desde un archivo.

## Variables críticas

| Variable | Propósito |
|---|---|
| `CATALOGOS_URL` | Base de catálogos |
| `CATALOGOS_API_KEY` | API key G01 |
| `CATALOGOS_CA` | Certificado CA |
| `IDP_AUTH_URL` | API REST del IdP/directorio |
| `IDP_API_KEY` | API key del directorio |
| `CAMPUS_OIDC_*` | Configuración SSO/OIDC |
| `SERVICE_TOKEN_SECRET` | Protección de endpoints máquina-a-máquina |
| `PROCESO_GRADO_*` / `GRUPO06_*` | Integración G06 |
