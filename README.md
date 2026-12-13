# Sistema de Gestion de Carga Academica - UES (Grupo 08)

Plataforma web progresiva (PWA) y API REST distribuida para la planificacion, validacion y aprobacion de carga academica docente por ciclo en la Universidad de El Salvador.

## 1. Arquitectura del Sistema
- Proxy Inverso y TLS (deploy/nginx/): Terminacion HTTPS (:9443) y balanceo de carga (least_conn) con tolerancia a fallos automatica entre 3 replicas del backend (app1, app2, app3).
- Backend API (backend/): Node.js + Express con autenticacion JWT y revocacion distribuida en Redis (blacklist:jwt:<sha256>), control de acceso por roles (ADMIN, VICEDECANO, DIRECTOR, DOCENTE), validacion transaccional atomica (SELECT ... FOR UPDATE) de topes horarios semanales (incluyendo descuento por asesoria de tesis INT-02), bloqueo de ciclos cerrados y control de concurrencia optimista (version).
- Persistencia y Cache (database/): PostgreSQL 15 con esquema DDL idempotente (01_schema.sql) y datos semilla deterministas (01_seed.sql), mas Redis 7 para almacen de sesiones y revocacion compartida.
- Frontend PWA (frontend/): Interfaz institucional instalable (manifest.json + sw.js) sin dependencias externas y purga de credenciales locales al cerrar sesion.
- Simuladores del Ecosistema (mock-ecosistema/ y deploy/mock-g06/): Servicios auxiliares locales para identidad, catalogos (INT-01) y asesoria de tesis / proceso de grado (INT-02).

## 2. Despliegue Rapido (Docker Compose)
1. Descomprimir el archivo ZIP y abrir una terminal (PowerShell en Windows o Bash en Linux/macOS) ubicada en la **carpeta raiz del proyecto** (donde se encuentra este README.md y las carpetas backend/, deploy/, frontend/, tests/):
   cd ruta/a/la/carpeta-extraida
2. Copiar plantilla de entorno (desde la carpeta raiz del proyecto):
   - Windows (PowerShell): Copy-Item deploy\env\.env.intranet.example deploy\env\.env
     Copy-Item deploy\env\.env.intranet.example deploy\.env
   - Linux / macOS: cp deploy/env/.env.intranet.example deploy/env/.env && cp deploy/env/.env.intranet.example deploy/.env
3. Levantar los 8 contenedores (Nginx, app1, app2, app3, PostgreSQL, Redis, mock-ecosistema y mock-g06):
   docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.intranet.yml up -d --build
4. Verificar que todos los servicios esten activos (Up / healthy):
   docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.intranet.yml ps
5. Detener o reiniciar la BD al estado semilla limpio cuando lo desee (desde la raiz):
   docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.intranet.yml down -v

## 3. Ejecucion de Pruebas Automatizadas
### 3.1 Suites Funcionales (ST-01 a ST-06 - 25 datasets)
Desde la carpeta raiz del proyecto, entrar a backend/ e iniciar las pruebas (cada suite restaura automaticamente PostgreSQL al estado semilla 01_seed.sql y deja la base lista para la web):
  cd backend
  npm.cmd install   # (o 'npm install' en Linux/macOS)
  npm.cmd test      # (o 'npm test' en Linux/macOS)
  cd ..

### 3.2 Prueba de Humo y Verificacion No Funcional (PNF-01, PNF-02, PNF-06)
Desde la carpeta raiz del proyecto:
  powershell -ExecutionPolicy Bypass -File .\tests\smoke_test.ps1
- Verificar tolerancia a fallos (PNF-02) deteniendo una replica y consultando /api/v1/health via Nginx:
  docker stop deploy-app1-1
  curl.exe -k https://localhost:9443/api/v1/health
  docker start deploy-app1-1

## 4. Acceso y Usuarios de Prueba (Demo / Seed)
- URL Aplicacion Web (PWA): https://localhost:9443 (aceptar certificado autofirmado local en el navegador).
- Healthcheck del cluster: https://localhost:9443/api/v1/health
- Ingreso rapido desde la pantalla de login institucional demo:
  * Vicedecano FIA: vicedecano.fia@ues.edu.sv (apertura/cierre de ciclos, aprobacion/rechazo y auditoria)
  * Director EISI: director.isi@ues.edu.sv (asignacion de carga y envio a revision en su escuela)
  * Docente EISI: docente.isi@ues.edu.sv (consulta de carga asignada en modo solo lectura)
