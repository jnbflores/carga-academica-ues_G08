# Sistema de Gestión de Carga Académica — UES (Grupo 08)

Plataforma web progresiva (PWA) y API REST para la planificación, validación y aprobación de carga académica docente por ciclo en la Universidad de El Salvador.

## Arquitectura del Sistema

- **Proxy Inverso & TLS (`deploy/nginx/`):** Terminación HTTPS y balanceo de carga (`least_conn`) con tolerancia a fallos automática entre 3 réplicas del backend (`app1`, `app2`, `app3`).
- **Backend API (`backend/`):** Node.js + Express con control de acceso por roles (`ADMIN`, `VICEDECANO`, `DIRECTOR`, `DOCENTE`), validación transaccional de topes de horas semanales, bloqueo de ciclos cerrados y control de concurrencia optimista.
- **Persistencia & Caché (`database/`):** PostgreSQL 15 con esquema DDL idempotente y Redis 7 para verificación de estado y sesiones.
- **Frontend PWA (`frontend/`):** Interfaz institucional sin dependencias externas (lista para operar offline en Intranet) con exportación de reportes a CSV.
- **Simulador de Identidad (`mock-ecosistema/`):** Servicio auxiliar para pruebas locales en modo Intranet antes de conectar el proveedor de identidad institucional.

## Despliegue Rápido (Windows PowerShell)

1. **Levantar en modo Intranet / VPN (`HUB_GRUPO8` — IP recomendada `10.77.8.10`, máscara `255.255.255.0`):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo intranet