# Arquitectura y despliegue

## Alcance y componentes

El sistema es una PWA con API REST para planificar y aprobar carga académica docente. Está desplegado con Docker Compose y se compone de un frontend estático, tres réplicas del backend Node.js/Express, PostgreSQL, Redis y un proxy Nginx.

```mermaid
flowchart LR
    U[Usuario navegador] -->|HTTPS 9443| N[Nginx TLS]
    N -->|HTTP /api| A1[app1 :3000]
    N -->|HTTP /api| A2[app2 :3000]
    N -->|HTTP /api| A3[app3 :3000]
    A1 --> P[(PostgreSQL 15)]
    A2 --> P
    A3 --> P
    A1 --> R[(Redis 7)]
    A2 --> R
    A3 --> R
    N -->|PWA estática| F[frontend]
    A1 -->|HTTPS X-API-Key| C[Catálogos UES G01]
    A1 -->|HTTPS / IdP| I[Proveedor de Identidad]
    A1 -->|HTTPS M2M| G6[Proceso de Grado G06]
```

## Contenedores y puertos

| Servicio | Implementación | Puerto |
|---|---|---|
| `nginx` | Proxy inverso y servidor HTTPS | `8080:80`, `9443:443` |
| `app1`, `app2`, `app3` | Backend Node.js/Express | Interno `3000` |
| `postgres` | PostgreSQL 15 Alpine | Interno, sin publicación en Compose |
| `redis` | Redis 7 Alpine | Interno, sin publicación en Compose |
| `mock-ecosistema` | Mock del ecosistema, solo Intranet | `4000:4000` |
| `mock-g06` | Servicio auxiliar declarado en Compose | Sin puerto publicado |

Nginx usa el upstream `backend_cluster` con estrategia `least_conn` y tres servidores:

```text
app1:3000
app2:3000
app3:3000
```

El proxy tiene `max_fails=2`, `fail_timeout=5s` y permite reintento automático hacia otro backend. El puerto HTTP redirige a HTTPS. La configuración TLS expone TLSv1.2 y TLSv1.3 y usa `/etc/nginx/certs/server.crt` y `server.key`.

## Red y TLS

- VPN institucional documentada: red `10.77.0.0/16`.
- IP recomendada del HUB G08: `10.77.8.10`.
- Máscara recomendada en VPN: `255.255.255.0`.
- Acceso local: `https://localhost:9443`.
- Acceso VPN: `https://10.77.8.10:9443`.
- Catálogos G01 configurados en `https://10.77.1.10:8443/grupo01/api/v1/catalogos`.
- IdP configurado en `https://10.77.1.10:8444/api/v1`.
- Docker Compose no declara una red personalizada; los contenedores se comunican por nombres DNS del compose sobre la red predeterminada de Compose.

Los certificados de cliente/CA se montan dentro de las réplicas en `/etc/ssl/certs/catalogos-ca.crt`, `/etc/ssl/certs/seminario-ca.crt` y `/etc/ssl/certs/mock-g06.crt`. La extensión `docker-compose.catalogos.yml` monta además el certificado G01 como `/run/catalogos/catalogos-ca.crt`.

## Variables de entorno críticas

| Variable | Uso implementado |
|---|---|
| `CATALOGOS_URL` | URL HTTPS de la API de Catálogos UES G01. Debe incluir `/grupo01/api/v1/catalogos`. |
| `CATALOGOS_API_KEY` | Clave enviada por cabecera `X-API-Key` en las consultas de catálogos. |
| `CATALOGOS_CA` | Ruta local del certificado CA usado para validar HTTPS. En Compose de catálogos es `/run/catalogos/catalogos-ca.crt`. |
| `IDP_AUTH_URL` | Base HTTPS del IdP usado por autenticación directa y sincronización de docentes. |
| `IDP_API_KEY` | Clave `X-API-Key` para consultar usuarios docentes del IdP. |
| `NODE_EXTRA_CA_CERTS` | **No está declarado ni usado por el código actual**. No es necesario ni suficiente para reemplazar `CATALOGOS_CA` o `IDP_CA`. |
| `AUTH_IDP_URL` | **No está implementado con ese nombre**. El código utiliza `IDP_AUTH_URL` y también admite `CAMPUS_OIDC_ISSUER` para OIDC. |

Otras variables persistentes relevantes:

- `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`: PostgreSQL.
- `REDIS_URL`: Redis.
- `JWT_SECRET`: firma y verificación de sesiones JWT.
- `CORS_ALLOWED_ORIGINS`: orígenes CORS.
- `INTEGRACION_MODO`: `STUB` o `REAL`.
- `ECOSISTEMA_URL`, `SERVICE_TOKEN_SECRET`: publicación/sincronización externa.
- `CAMPUS_OIDC_ISSUER`, `CAMPUS_OIDC_CLIENT_ID`, `CAMPUS_OIDC_CLIENT_SECRET`, `CAMPUS_OIDC_CALLBACK`: flujo OIDC.
- `PROCESO_GRADO_*`, `GRUPO06_*`, `GRUPO06_CA`: consulta de tesis al G06 por OAuth/M2M.

Las API keys y secretos deben mantenerse fuera del control de versiones o en archivos de secretos con permisos restringidos. `catalogos.local.env` contiene valores locales de pruebas y no debe exponerse públicamente.

## Arranque

Modo intranet:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo intranet
```

La rutina:

1. Configura `deploy/env/.env` desde `.env.intranet.example`.
2. Construye e inicia Compose.
3. Espera PostgreSQL.
4. Copia el esquema y la semilla dentro de PostgreSQL.
5. Muestra el acceso en `9443`.

Comandos de operación:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo logs
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo down
```
