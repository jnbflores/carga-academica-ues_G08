# Manual funcional y reglas de negocio

## Roles

| Rol | Capacidades visibles |
|---|---|
| `ADMIN` | Catálogos, docentes, materias, asignaciones, ciclos y auditoría |
| `VICEDECANO` | Materias de su facultad, carga, ciclos y aprobación; auditoría |
| `DIRECTOR` | Materias y docentes de su escuela; creación y modificación de carga de su escuela |
| `DOCENTE` | Consulta de su propia carga |

El acceso se controla con JWT y el rol interno incluido en el token. Las restricciones adicionales se aplican en PostgreSQL para escuela, facultad y ciclo.

## 1. Carga Académica

### Crear una asignación

1. Seleccionar el ciclo activo en el filtro superior.
2. Para usuarios no Director, seleccionar la escuela.
3. Elegir asignatura y docente.
4. Registrar grupo teórico, grupo de laboratorio y horas semanales.
5. Guardar.

La asignación comienza en `BORRADOR`.

El backend aplica las siguientes reglas:

- El ciclo no puede estar `CERRADO`.
- El Director solo puede asignar materias de su escuela.
- El docente debe existir.
- `horas_asignadas` debe estar entre 1 y 40.
- No puede repetirse la combinación ciclo, materia, grupo teórico y grupo de laboratorio.
- El docente no puede superar el límite efectivo del ciclo.

El límite efectivo se calcula como el menor entre el máximo contractual del docente y 14 horas. Si existen tesis activas reportadas por G06, se restan 2 horas por tesis.

### Estados y flujo de aprobación

```mermaid
stateDiagram-v2
    [*] --> BORRADOR
    BORRADOR --> EN_REVISION: Director/Admin envía
    EN_REVISION --> APROBADA: Vicedecano/Admin aprueba
    EN_REVISION --> RECHAZADA: Vicedecano/Admin rechaza
    RECHAZADA --> BORRADOR: Director/Admin edita
    BORRADOR --> [*]: Director/Admin elimina
```

- Solo Director o Administrador pueden crear asignaciones.
- Director y Administrador pueden eliminar exclusivamente registros en `BORRADOR`.
- Vicedecano y Administrador pueden aprobar o rechazar únicamente cuando el registro está en `EN_REVISION`.
- Las asignaciones no pueden modificarse ni eliminarse en un ciclo `CERRADO`.
- Las modificaciones usan el campo `version` para detectar concurrencia optimista.

### Grupos y observaciones

- Grupo teórico predeterminado: `01`.
- Grupo de laboratorio predeterminado: `00`.
- El formulario permite textos de hasta cinco caracteres para ambos grupos.
- Las observaciones pueden contener horario o aula sugerida.

## 2. Resumen por Docente

El módulo muestra el docente, su escuela, máximo de horas y carga calculada. Excluye asignaciones `RECHAZADA` de los totales semanales.

El filtro de escuela:

- Está disponible para Vicedecano, Administrador y usuarios sin restricción de escuela.
- Está oculto para Director y Docente.
- El Director ve solo docentes y materias de su escuela.
- El Docente no tiene acceso a este resumen global y se limita a su carga.

Director y Administrador pueden actualizar el tipo de contratación, el máximo semanal y la escuela del docente. El máximo queda limitado por la tabla a 1–60 horas, pero las reglas internas de asignación no permiten superar el límite efectivo de 14 horas menos descuentos por tesis.

## 3. Catálogo de Asignaturas

### Registro local

Director, Vicedecano y Administrador pueden registrar manualmente una asignatura con:

- Escuela.
- Código único.
- Nombre.
- UV entre 1 y 10.
- Horas teóricas entre 0 y 20.
- Horas prácticas entre 0 y 20.

La base exige que las horas teóricas más prácticas sean mayores que cero.

### Filtro reactivo por escuela y paridad

- La lista de materias se filtra por la escuela seleccionada.
- Director siempre queda restringido a su escuela.
- El filtro de paridad acepta `TODOS`, `IMPAR` y `PAR`.
- Una materia `AMBOS` aparece en ambos filtros.
- `PAR` corresponde al Ciclo II.
- `IMPAR` corresponde al Ciclo I.

El formulario principal de asignación filtra las materias por escuela, pero actualmente no aplica automáticamente el filtro de paridad al elegir el ciclo; el filtro de paridad está disponible en el módulo de catálogo.

### Sincronización institucional

Solo Administrador puede consultar facultades, sincronizar escuelas y docentes. Director, Vicedecano y Administrador pueden sincronizar materias para la escuela autorizada.

Al importar materias puede elegir:

- Todos los ciclos.
- Ciclos impares.
- Ciclos pares.

El importador crea o actualiza materias mediante UPSERT según el código. Las materias reciben `paridad_ciclo` según su ciclo de pensum o según el filtro solicitado.

## 4. Ciclos y Auditoría

### Crear ciclo

Vicedecano o Administrador pueden registrar un ciclo con:

- ID único, por ejemplo `02-2026`.
- Nombre.
- Año.
- Número de ciclo: `1` o `2`.
- Fecha de inicio.
- Fecha de fin.

Fechas predeterminadas:

| Número | Inicio predeterminado | Fin predeterminado |
|---|---|---|
| 1 | 15 de enero | 30 de junio |
| 2 | 15 de julio | 15 de diciembre |

El identificador único y la combinación año/número deben ser únicos. Los estados permitidos son `PLANIFICACION`, `ACTIVO` y `CERRADO`.

### Control de ciclo activo

- `ACTIVO` es el ciclo seleccionado automáticamente por la PWA si existe.
- `PLANIFICACION` permite preparar carga.
- `CERRADO` bloquea crear, modificar o eliminar asignaciones.
- Los ciclos cerrados conservan la carga histórica.

El backend no impide que existan múltiples ciclos en estado `ACTIVO`; el frontend selecciona el primer resultado activo según el orden descendente recibido. La defensa debe presentar la promoción de estados como una decisión administrativa bajo control del Vicedecano o Administrador.

### Auditoría

Solo Vicedecano y Administrador pueden consultar las últimas 50 entradas de `auditoria_carga`.

Se registran acciones de:

- Crear, editar y eliminar asignaciones.
- Enviar a revisión, aprobar y rechazar.
- Crear ciclos y cambiar estados.
- Crear o actualizar docentes.
- Sincronizar materias.
- Publicar/sincronizar con el ecosistema.

Cada entrada contiene usuario, entidad, identificador, acción, detalle JSON y fecha.

### Publicación oficial

Vicedecano o Administrador pueden solicitar la publicación de la carga aprobada del ciclo seleccionado. El backend cuenta las asignaciones `APROBADA` y devuelve el resultado de integración. En modo REAL puede consultar el catálogo externo de docentes; en modo STUB no requiere esa conexión.

## Reglas de paridad

```mermaid
flowchart LR
    C1[Ciclo académico numero 1] --> I[IMPAR / Ciclo I]
    C2[Ciclo académico numero 2] --> P[PAR / Ciclo II]
    M[Materia sin ciclo definido] --> A[AMBOS]
```

La base define `paridad_ciclo` como `IMPAR`, `PAR` o `AMBOS`. El módulo de catálogo aplica el filtro reactivo sin mezclar asignaturas con paridad distinta, excepto `AMBOS`.
