# Guía de pruebas y defensa

## Checklist previo al encendido

### 1. Red y equipo

- [ ] VPN institucional conectada.
- [ ] Equipo con IP en `10.77.0.0/16`.
- [ ] IP de pruebas disponible: `10.77.8.10`.
- [ ] Puertos locales `8080` y `9443` disponibles.
- [ ] Certificados `server.crt` y `server.key` presentes en `deploy/certs`.

### 2. Docker

- [ ] Docker Desktop iniciado.
- [ ] Motor Linux activo.
- [ ] Compose disponible.
- [ ] Espacio suficiente para PostgreSQL, Redis y las imágenes Node.

Comprobación rápida:

```powershell
docker --version
docker compose version
docker info --format '{{.ServerVersion}}'
```

### 3. Variables

- [ ] `deploy/.env` contiene puertos y dominio.
- [ ] `deploy/env/.env` contiene PostgreSQL, Redis y JWT.
- [ ] Para catálogo real, `CATALOGOS_URL`, `CATALOGOS_API_KEY` y `CATALOGOS_CA` están configurados.
- [ ] Para IdP real, `IDP_AUTH_URL` e `IDP_API_KEY` están configurados.
- [ ] Los certificados remotos corresponden a los servicios configurados.

### 4. Inicio

```powershell
cd "C:\Users\kelvi\OneDrive\Documentos\PPI_G8_Asignacion\carga-academica-ues_G08"
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo intranet
```

Verificación:

```powershell
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.intranet.yml ps
curl.exe -k https://localhost:9443/api/v1/health
curl.exe -k https://localhost:9443/api/v1/info
```

El health esperado debe indicar `postgres=true`, `redis=true` y `status=ok`.

## Datos de demostración

Perfiles disponibles en modo demo:

| Perfil | Correo | Rol |
|---|---|---|
| Administrador | `admin@ues.edu.sv` | `ADMIN` |
| Vicedecano | `vicedecano.fia@ues.edu.sv` | `VICEDECANO` |
| Director | `director.isi@ues.edu.sv` | `DIRECTOR` |
| Docente | `carlos.mendez@ues.edu.sv` | `DOCENTE` |

Datos sembrados:

- Ciclo cerrado: `02-2025`.
- Ciclo activo: `01-2026`.
- Ciclo en planificación: `02-2026`.
- Docente Carlos Méndez: `DOC-001`, máximo 40 horas.
- Materia TPI115: Técnicas de Programación para Internet.
- Asignación aprobada inicial: TPI115 a Carlos Méndez en `01-2026`.

## Guion de demostración

### Parte 1: acceso y permisos

1. Abrir `https://localhost:9443`.
2. Desplegar Acceso rápido de pruebas.
3. Entrar como Director.
4. Comprobar que:
   - Solo aparecen asignaturas y docentes de la escuela de Ingeniería de Sistemas.
   - No aparece el módulo de Ciclos y Auditoría.
5. Cerrar sesión y entrar como Vicedecano.
6. Comprobar que aparecen Ciclos y Auditoría.

### Parte 2: crear carga

1. Seleccionar el ciclo activo `01-2026`.
2. Entrar como Director.
3. Crear una asignación para Carlos Méndez.
4. Usar TPI115, grupo teórico `03`, grupo laboratorio `01` y 4 horas.
5. Confirmar que queda `BORRADOR`.
6. Enviar la asignación a revisión.

Si aparece conflicto por grupo duplicado, cambiar GT o GL. Si aparece error de límite, explicar que el backend suma asignaciones no rechazadas en ese ciclo y compara contra el máximo efectivo.

### Parte 3: aprobar carga

1. Entrar como Vicedecano.
2. Seleccionar el ciclo activo.
3. Buscar la asignación en `EN_REVISION`.
4. Aprobarla.
5. Confirmar el cambio a `APROBADA`.
6. Abrir Auditoría y localizar la acción correspondiente.

No intentar aprobar desde Director: el backend devuelve `403`.

### Parte 4: rechazo y ciclo cerrado

1. Crear o seleccionar otra asignación en `EN_REVISION`.
2. Rechazarla con una observación.
3. Confirmar estado `RECHAZADA`.
4. Cambiar `02-2025` a cerrado si fuera necesario y comprobar que no permite editar ni eliminar carga histórica.

### Parte 5: catálogo y paridad

1. Entrar como Administrador.
2. Abrir Catálogo de Asignaturas.
3. Consultar o sincronizar escuelas con G01.
4. Seleccionar la escuela local y el filtro `Ciclos Impares (I)` o `Ciclos Pares (II)`.
5. Ejecutar la importación.
6. Cambiar el filtro `Ciclo Impar`/`Ciclo Par`.
7. Confirmar que las materias `AMBOS` se muestran en ambos filtros.

La sincronización real depende de VPN, certificados y API keys válidos.

### Parte 6: resiliencia

1. Detener temporalmente el servicio externo.
2. Ejecutar una sincronización.
3. Confirmar que el backend responde `502` ante la pérdida de Catálogos/IdP.
4. Confirmar que los datos ya sincronizados permanecen en PostgreSQL.
5. Restaurar la conexión y repetir la sincronización.

## Preguntas frecuentes del jurado

### ¿Qué pasa si falla una réplica?

Nginx usa `least_conn`. Cada servidor de upstream tiene tolerancia a dos fallos. Nginx puede reintentar el API hacia las otras réplicas.

### ¿Qué pasa si falla PostgreSQL?

El backend devuelve estado degradado o error `503/500` según el endpoint. El health responde `503` si PostgreSQL o Redis no están disponibles.

### ¿Redis es obligatorio?

El arranque del backend exige conectarse a Redis. Se utiliza para la infraestructura de sesión/cache configurada en el repositorio, y el health verifica Redis junto con PostgreSQL.

### ¿Cuál es la estrategia de concurrencia?

Cada asignación tiene `version`. Una actualización solo procede si la versión recibida coincide con la almacenada. Si no coincide, devuelve conflicto `409`.

### ¿Cómo se evita exceder las horas del docente?

El sistema suma las horas no rechazadas del docente en el ciclo. El límite efectivo es `min(max_horas_semanales, 14)`, menos dos horas por cada tesis activa proveniente de G06.

### ¿Qué estados existen?

Asignaciones: `BORRADOR`, `EN_REVISION`, `APROBADA`, `RECHAZADA`. Ciclos: `PLANIFICACION`, `ACTIVO`, `CERRADO`.

### ¿Cómo se aplica la paridad?

Ciclo 1 = `IMPAR`/Ciclo I. Ciclo 2 = `PAR`/Ciclo II. Las materias pueden usar `PAR`, `IMPAR` o `AMBOS`.

### ¿Dónde queda la trazabilidad?

En `auditoria_carga`. Los cambios registran usuario, entidad, acción y detalle JSON. Los registros de auditoría no pueden modificarse ni eliminarse por trigger.

### ¿Cómo se consulta desde otro servicio?

INT-04 entrega carga aprobada de un docente. INT-05 entrega la oferta aprobada de un ciclo. Ambas exigen credencial Bearer de servicio.

### ¿Qué diferencia hay entre modo demo y modo real?

Modo demo evita el IdP externo y firma JWT con perfiles locales. Modo real valida credenciales/OIDC contra el proveedor institucional y exige variables de entorno reales.

## Comandos de cierre

Ver logs:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo logs
```

Detener servicios:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Modo down
```