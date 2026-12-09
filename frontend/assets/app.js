const state = {
  token: localStorage.getItem('ues_carga_token') || null,
  user: JSON.parse(localStorage.getItem('ues_carga_user') || 'null'),
  catalogos: { facultades: [], escuelas: [], ciclos: [], materias: [], docentes: [] },
  asignaciones: [],
};

// Registro de Service Worker PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

function showAlert(message, type = 'error') {
  const el = document.getElementById('global-alert');
  el.textContent = message;
  el.className = `alert alert-${type}`;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 5000);
}

async function apiFetch(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    ...options.headers,
  };
  const res = await fetch(`/api/v1${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) logout();
    throw new Error(data.error || 'Error en la operación solicitada');
  }
  return data;
}

// Inicio de sesión contra servicio de autenticación
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const correo = document.getElementById('login-correo').value;
  const loginAlert = document.getElementById('login-alert');
  loginAlert.classList.add('hidden');

  try {
    const res = await fetch('/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ correo }),
    });
    if (!res.ok) throw new Error('No se pudo validar la sesión institucional');
    const data = await res.json();

    state.token = data.access_token;
    state.user = data.user;
    localStorage.setItem('ues_carga_token', state.token);
    localStorage.setItem('ues_carga_user', JSON.stringify(state.user));
    initApp();
  } catch (err) {
    loginAlert.textContent = err.message;
    loginAlert.classList.remove('hidden');
  }
});

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('ues_carga_token');
  localStorage.removeItem('ues_carga_user');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
}

document.getElementById('logout-btn').addEventListener('click', logout);

// Tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.remove('hidden');
  });
});

document.getElementById('btn-sync-ecosistema')?.addEventListener('click', async () => {
  const cicloId = document.getElementById('filter-ciclo').value;
  try {
    const res = await apiFetch('/carga/ecosistema/sincronizar', {
      method: 'POST',
      body: JSON.stringify({ ciclo_id: cicloId }),
    });
    const hora = new Date(res.timestamp).toLocaleTimeString();
    document.getElementById('ecosistema-status-text').textContent =
      `Última publicación (${hora}): ${res.grupos_publicados_int05} grupos aprobados disponibles para Inscripción y Horarios.`;
    showAlert(
      `Oferta académica publicada: ${res.grupos_publicados_int05} grupos aprobados enviados al sistema institucional.`,
      'success'
    );
    await loadAuditoria();
  } catch (err) {
    showAlert(err.message);
  }
});

async function initApp() {
  if (!state.token || !state.user) return;

  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('user-name').textContent = state.user.nombre;
  document.getElementById('user-role').textContent = state.user.rol;

  const rol = state.user.rol;
  const isDocente = rol === 'DOCENTE';
  const canPlanificar = ['DIRECTOR', 'ADMIN'].includes(rol);
  const canGestionarCatalogo = ['DIRECTOR', 'ADMIN'].includes(rol);
  const canGobernar = ['VICEDECANO', 'ADMIN'].includes(rol);

  // Control estricto de visibilidad por rol
  document.getElementById('card-nueva-asignacion').classList.toggle('hidden', !canPlanificar);
  document.getElementById('card-nueva-materia').classList.toggle('hidden', !canGestionarCatalogo);
  document.getElementById('card-nuevo-docente').classList.toggle('hidden', !canGestionarCatalogo);
  document.getElementById('tab-btn-docentes').classList.toggle('hidden', isDocente);
  document.getElementById('group-filter-escuela').classList.toggle('hidden', isDocente || rol === 'DIRECTOR');
  document.getElementById('tab-btn-gobierno').classList.toggle('hidden', !canGobernar);
  document.getElementById('titulo-tabla-asignaciones').textContent = isDocente
    ? 'Mi Carga Académica Asignada'
    : 'Distribución de Carga del Ciclo';

  await loadCatalogos();
  await loadAsignaciones();
}

async function loadCatalogos() {
  try {
    state.catalogos = await apiFetch('/carga/catalogos');
    const { ciclos, escuelas, materias, docentes } = state.catalogos;
    const isDirector = state.user.rol === 'DIRECTOR' && state.user.escuela_id;

    const selCiclo = document.getElementById('filter-ciclo');
    selCiclo.innerHTML = ciclos
      .map((c) => `<option value="${c.id}" ${c.estado === 'ACTIVO' ? 'selected' : ''}>${c.nombre} (${c.estado})</option>`)
      .join('');

    const escuelasVisibles = isDirector
      ? escuelas.filter((e) => e.id === state.user.escuela_id)
      : escuelas;

    const selEscuela = document.getElementById('filter-escuela');
    selEscuela.innerHTML = isDirector
      ? escuelasVisibles.map((e) => `<option value="${e.id}" selected>${e.nombre}</option>`).join('')
      : '<option value="">Todas las escuelas</option>' +
        escuelas.map((e) => `<option value="${e.id}">${e.nombre}</option>`).join('');

    document.getElementById('mat-escuela').innerHTML = escuelasVisibles
      .map((e) => `<option value="${e.id}">${e.nombre}</option>`)
      .join('');

    document.getElementById('doc-escuela').innerHTML = escuelasVisibles
  .map((e) => `<option value="${e.id}">${e.nombre}</option>`)
  .join('');

    const materiasVisibles = isDirector
      ? materias.filter((m) => m.escuela_id === state.user.escuela_id)
      : materias;

    document.getElementById('asig-materia').innerHTML = materiasVisibles
      .map((m) => `<option value="${m.id}">${m.codigo} - ${m.nombre} (${m.uv} UV)</option>`)
      .join('');

    const docentesOrdenados = [...docentes].sort((a, b) => {
      if (isDirector) {
        if (a.escuela_id === state.user.escuela_id && b.escuela_id !== state.user.escuela_id) return -1;
        if (a.escuela_id !== state.user.escuela_id && b.escuela_id === state.user.escuela_id) return 1;
      }
      return a.apellidos.localeCompare(b.apellidos);
    });

    const docentesOptions = docentesOrdenados
      .map((d) => {
        const escTag = d.escuela_id ? `[${d.escuela_id.replace('ESC-', '')}] ` : '';
        return `<option value="${d.id}">${escTag}${d.nombres} ${d.apellidos} (Máx. ${d.max_horas_semanales}h)</option>`;
      })
      .join('');
    document.getElementById('asig-docente').innerHTML = docentesOptions;
    document.getElementById('edit-asig-docente').innerHTML = docentesOptions;

    renderMaterias();
    renderCiclos();
    if (['VICEDECANO', 'ADMIN'].includes(state.user.rol)) {
      await loadAuditoria();
    }
  } catch (err) {
    showAlert(err.message);
  }
}

async function loadAsignaciones() {
  const cicloId = document.getElementById('filter-ciclo').value;
  const escuelaId = document.getElementById('filter-escuela').value;

  const cicloObj = state.catalogos.ciclos.find((c) => c.id === cicloId);
  const badgeEl = document.getElementById('ciclo-status-badge');
  if (cicloObj) {
    badgeEl.innerHTML = `<span class="badge badge-${cicloObj.estado}">${cicloObj.estado}</span>`;
    const isClosed = cicloObj.estado === 'CERRADO';
    const submitBtn = document.querySelector('#form-asignacion button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = isClosed;
      submitBtn.style.opacity = isClosed ? '0.5' : '1';
      submitBtn.style.cursor = isClosed ? 'not-allowed' : 'pointer';
      submitBtn.textContent = isClosed ? 'Ciclo Cerrado (Solo Lectura)' : 'Guardar Asignación';
    }
  }

  const query = new URLSearchParams();
  if (cicloId) query.append('ciclo_id', cicloId);
  if (escuelaId && state.user.rol !== 'DOCENTE') query.append('escuela_id', escuelaId);

  if (state.user.rol === 'DOCENTE') {
    const docPerfil = state.catalogos.docentes.find(
      (d) => d.id === state.user.sub || d.correo === state.user.correo
    );
    if (docPerfil) {
      query.append('docente_id', docPerfil.id);
    }
  }

  try {
    state.asignaciones = await apiFetch(`/carga/asignaciones?${query.toString()}`);
    renderAsignaciones();
    renderDocentesResumen();
    renderMaterias();
  } catch (err) {
    showAlert(err.message);
  }
}

function renderAsignaciones() {
  const tbody = document.getElementById('tbody-asignaciones');
  const rol = state.user.rol;
  const canPlanificar = ['DIRECTOR', 'ADMIN'].includes(rol);
  const canApprove = ['VICEDECANO', 'ADMIN'].includes(rol);

  const total = state.asignaciones.length;
  const totalHoras = state.asignaciones
    .filter((a) => a.estado !== 'RECHAZADA')
    .reduce((acc, a) => acc + a.horas_asignadas, 0);
  const aprobadas = state.asignaciones.filter((a) => a.estado === 'APROBADA').length;
  const pendientes = state.asignaciones.filter((a) => ['BORRADOR', 'EN_REVISION'].includes(a.estado)).length;

  document.getElementById('kpi-total').textContent = total;
  document.getElementById('kpi-horas').textContent = `${totalHoras} h`;
  document.getElementById('kpi-aprobadas').textContent = aprobadas;
  document.getElementById('kpi-pendientes').textContent = pendientes;

  if (!total) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#6b7280;">No hay asignaciones registradas para los filtros seleccionados.</td></tr>';
    return;
  }

  tbody.innerHTML = state.asignaciones
    .map((a) => {
      const cicloAbierto = a.ciclo_estado !== 'CERRADO';
      const botones = [];

      // Acciones de Director / Admin (en BORRADOR o RECHAZADA)
      if (canPlanificar && cicloAbierto && ['BORRADOR', 'RECHAZADA'].includes(a.estado)) {
        botones.push(
          `<button class="btn btn-secondary" onclick="abrirModalEditar(${a.id})">Editar</button>`
        );
        botones.push(
          `<button class="btn btn-primary" onclick="cambiarEstado(${a.id}, 'EN_REVISION', ${a.version})">Enviar a Revisión</button>`
        );
      }

      // Eliminar solo permitido en BORRADOR dentro de ciclo abierto
      if (canPlanificar && cicloAbierto && a.estado === 'BORRADOR') {
        botones.push(
          `<button class="btn btn-danger" onclick="eliminarAsignacion(${a.id})">Eliminar</button>`
        );
      }

// Acciones de Vicedecano / Admin (solo en EN_REVISION)
      if (canApprove && cicloAbierto && a.estado === 'EN_REVISION') {
        botones.push(
          `<button class="btn btn-success" onclick="cambiarEstado(${a.id}, 'APROBADA', ${a.version})">Aprobar</button>`
        );
        botones.push(
          `<button class="btn btn-danger" onclick="abrirModalRechazar(${a.id}, ${a.version})">Rechazar</button>`
        );
      }

      const textoSinAcciones =
        canApprove && cicloAbierto && a.estado === 'BORRADOR'
          ? 'Pendiente de envío por Escuela'
          : 'Sin acciones';

      const accionesHtml = botones.length
        ? botones.join(' ')
        : `<span style="color:#9ca3af;font-size:0.82rem;">${textoSinAcciones}</span>`;

      return `
        <tr>
          <td><strong>${a.materia_codigo}</strong></td>
          <td>${a.materia_nombre}</td>
          <td>GT ${a.grupo_teorico} / GL ${a.grupo_laboratorio}</td>
          <td>${a.docente_nombre}</td>
          <td>${a.horas_asignadas} h</td>
          <td><span class="badge badge-${a.estado}">${a.estado}</span></td>
          <td style="max-width:220px;font-size:0.85rem;color:#4b5563;">${a.observaciones || '—'}</td>
          <td class="actions-cell">${accionesHtml}</td>
        </tr>`;
    })
    .join('');
}

window.eliminarAsignacion = async (id) => {
  if (!confirm('¿Desea eliminar esta asignación en borrador?')) return;
  try {
    await apiFetch(`/carga/asignaciones/${id}`, { method: 'DELETE' });
    showAlert('Asignación en borrador eliminada', 'success');
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
};

window.cambiarEstado = async (id, estado, version, observaciones = null) => {
  try {
    const payload = { estado, version };
    if (observaciones !== null) payload.observaciones = observaciones;

    await apiFetch(`/carga/asignaciones/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    showAlert(`Asignación actualizada a ${estado}`, 'success');
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
};

// Modales de Edición y Rechazo
window.abrirModalEditar = (id) => {
  const asig = state.asignaciones.find((a) => a.id === id);
  if (!asig) return;
  document.getElementById('edit-asig-id').value = asig.id;
  document.getElementById('edit-asig-version').value = asig.version;
  document.getElementById('edit-asig-docente').value = asig.docente_id;
  document.getElementById('edit-asig-horas').value = asig.horas_asignadas;
  document.getElementById('edit-asig-obs').value = asig.observaciones || '';
  document.getElementById('modal-editar').classList.remove('hidden');
};

window.cerrarModalEditar = () => {
  document.getElementById('modal-editar').classList.add('hidden');
};

document.getElementById('form-editar-asignacion').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('edit-asig-id').value;
  const version = Number(document.getElementById('edit-asig-version').value);
  try {
    await apiFetch(`/carga/asignaciones/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        docente_id: document.getElementById('edit-asig-docente').value,
        horas_asignadas: Number(document.getElementById('edit-asig-horas').value),
        observaciones: document.getElementById('edit-asig-obs').value,
        estado: 'BORRADOR',
        version,
      }),
    });
    cerrarModalEditar();
    showAlert('Asignación modificada correctamente', 'success');
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
});

window.abrirModalRechazar = (id, version) => {
  document.getElementById('rej-asig-id').value = id;
  document.getElementById('rej-asig-version').value = version;
  const obsInput = document.getElementById('rej-asig-obs');
  obsInput.value = '';
  document.getElementById('modal-rechazar').classList.remove('hidden');
  obsInput.focus();
};

window.cerrarModalRechazar = () => {
  document.getElementById('modal-rechazar').classList.add('hidden');
};

// Cerrar modales al hacer clic fuera de la tarjeta o presionar Escape
document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      backdrop.classList.add('hidden');
    }
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    cerrarModalEditar();
    cerrarModalRechazar();
    cerrarModalDocente();
  }
});

document.getElementById('form-rechazar-asignacion').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('rej-asig-id').value;
  const version = Number(document.getElementById('rej-asig-version').value);
  const obs = document.getElementById('rej-asig-obs').value.trim();
  cerrarModalRechazar();
  await window.cambiarEstado(id, 'RECHAZADA', version, obs);
});

function renderDocentesResumen() {
  const tbody = document.getElementById('tbody-docentes');
  const canEditDocente = ['DIRECTOR', 'ADMIN'].includes(state.user.rol);
  const escuelaSeleccionada = document.getElementById('filter-escuela').value;

  const docentesFiltrados = escuelaSeleccionada
    ? state.catalogos.docentes.filter((d) => d.escuela_id === escuelaSeleccionada)
    : state.catalogos.docentes;

  if (!docentesFiltrados.length) {
    tbody.innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:#6b7280;">No hay docentes registrados para la escuela seleccionada.</td></tr>';
    return;
  }

  tbody.innerHTML = docentesFiltrados
    .map((d) => {
      const horas = state.asignaciones
        .filter((a) => a.docente_id === d.id && a.estado !== 'RECHAZADA')
        .reduce((acc, a) => acc + a.horas_asignadas, 0);
      const disp = d.max_horas_semanales - horas;
      const accionHtml = canEditDocente
        ? `<button class="btn btn-secondary" onclick="editarTopeDocente('${d.id}', ${d.max_horas_semanales})">Ajustar Tope</button>`
        : '<span style="color:#9ca3af;font-size:0.82rem;">Solo lectura</span>';
      return `
        <tr>
          <td>${d.carnet_empleado}</td>
          <td>${d.nombres} ${d.apellidos}</td>
          <td>${d.tipo_contratacion.replace('_', ' ')}</td>
          <td><strong>${horas} h</strong></td>
          <td>${d.max_horas_semanales} h</td>
          <td>${disp >= 0 ? `${disp} h disponibles` : '<span style="color:#b91c1c;font-weight:600;">Excedido</span>'}</td>
          <td>${accionHtml}</td>
        </tr>`;
    })
    .join('');
}

window.editarTopeDocente = (id) => {
  const doc = state.catalogos.docentes.find((d) => d.id === id);
  if (!doc) return;
  document.getElementById('edit-doc-id').value = doc.id;
  document.getElementById('edit-doc-nombre').value = `${doc.carnet_empleado} — ${doc.nombres} ${doc.apellidos}`;
  document.getElementById('edit-doc-contrato').value = doc.tipo_contratacion;
  const maxInput = document.getElementById('edit-doc-max-horas');
  maxInput.value = doc.max_horas_semanales;
  document.getElementById('modal-docente').classList.remove('hidden');
  maxInput.focus();
};

window.cerrarModalDocente = () => {
  document.getElementById('modal-docente').classList.add('hidden');
};

document.getElementById('edit-doc-contrato')?.addEventListener('change', (e) => {
  const map = { TIEMPO_COMPLETO: 40, MEDIO_TIEMPO: 20, HORA_CLASE: 12 };
  document.getElementById('edit-doc-max-horas').value = map[e.target.value] || 40;
});

document.getElementById('form-editar-docente')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('edit-doc-id').value;
  try {
    await apiFetch(`/carga/docentes/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        tipo_contratacion: document.getElementById('edit-doc-contrato').value,
        max_horas_semanales: Number(document.getElementById('edit-doc-max-horas').value),
      }),
    });
    cerrarModalDocente();
    showAlert('Límite horario del docente actualizado correctamente', 'success');
    await loadCatalogos();
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
});

document.getElementById('doc-contrato')?.addEventListener('change', (e) => {
  const map = { TIEMPO_COMPLETO: 40, MEDIO_TIEMPO: 20, HORA_CLASE: 12 };
  document.getElementById('doc-max-horas').value = map[e.target.value] || 40;
});

document.getElementById('form-docente')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/carga/docentes', {
      method: 'POST',
      body: JSON.stringify({
        escuela_id: document.getElementById('doc-escuela').value,
        carnet_empleado: document.getElementById('doc-carnet').value,
        nombres: document.getElementById('doc-nombres').value,
        apellidos: document.getElementById('doc-apellidos').value,
        correo: document.getElementById('doc-correo').value,
        tipo_contratacion: document.getElementById('doc-contrato').value,
        max_horas_semanales: Number(document.getElementById('doc-max-horas').value),
      }),
    });
    showAlert('Docente registrado correctamente', 'success');
    e.target.reset();
    document.getElementById('doc-max-horas').value = '40';
    await loadCatalogos();
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
});

function renderMaterias() {
  const tbody = document.getElementById('tbody-materias');
  const isDirector = state.user.rol === 'DIRECTOR' && state.user.escuela_id;
  const escuelaSeleccionada = document.getElementById('filter-escuela').value;

  let lista = state.catalogos.materias;
  if (isDirector) {
    lista = lista.filter((m) => m.escuela_id === state.user.escuela_id);
  } else if (escuelaSeleccionada) {
    lista = lista.filter((m) => m.escuela_id === escuelaSeleccionada);
  }

  if (!lista.length) {
    tbody.innerHTML =
      '<tr><td colspan="5" style="text-align:center;color:#6b7280;">No hay asignaturas registradas para la escuela seleccionada.</td></tr>';
    return;
  }

  tbody.innerHTML = lista
    .map(
      (m) => `
      <tr>
        <td><strong>${m.codigo}</strong></td>
        <td>${m.nombre}</td>
        <td>${m.uv}</td>
        <td>${m.horas_teoricas} h</td>
        <td>${m.horas_practicas} h</td>
      </tr>`
    )
    .join('');
}

// Crear asignación
document.getElementById('form-asignacion').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/carga/asignaciones', {
      method: 'POST',
      body: JSON.stringify({
        ciclo_id: document.getElementById('filter-ciclo').value,
        materia_id: document.getElementById('asig-materia').value,
        docente_id: document.getElementById('asig-docente').value,
        grupo_teorico: document.getElementById('asig-gt').value,
        grupo_laboratorio: document.getElementById('asig-gl').value,
        horas_asignadas: Number(document.getElementById('asig-horas').value),
        observaciones: document.getElementById('asig-obs').value,
      }),
    });
    showAlert('Asignación académica registrada correctamente', 'success');
    e.target.reset();
    document.getElementById('asig-gt').value = '01';
    document.getElementById('asig-gl').value = '01';
    document.getElementById('asig-horas').value = '4';
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
});

// Crear materia
document.getElementById('form-materia').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/carga/materias', {
      method: 'POST',
      body: JSON.stringify({
        escuela_id: document.getElementById('mat-escuela').value,
        codigo: document.getElementById('mat-codigo').value,
        nombre: document.getElementById('mat-nombre').value,
        uv: Number(document.getElementById('mat-uv').value),
        horas_teoricas: Number(document.getElementById('mat-ht').value),
        horas_practicas: Number(document.getElementById('mat-hp').value),
      }),
    });
    showAlert('Asignatura agregada al catálogo', 'success');
    e.target.reset();
    await loadCatalogos();
  } catch (err) {
    showAlert(err.message);
  }
});

// Exportar CSV
document.getElementById('btn-export-csv').addEventListener('click', () => {
  if (!state.asignaciones.length) {
    return showAlert('No hay datos para exportar en el ciclo seleccionado');
  }
  const headers = ['Ciclo', 'Codigo', 'Asignatura', 'GT', 'GL', 'Docente', 'Horas', 'Estado', 'Observaciones'];
  const rows = state.asignaciones.map((a) => [
    a.ciclo_id,
    a.materia_codigo,
    `"${a.materia_nombre}"`,
    a.grupo_teorico,
    a.grupo_laboratorio,
    `"${a.docente_nombre}"`,
    a.horas_asignadas,
    a.estado,
    `"${a.observaciones || ''}"`,
  ]);
  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `carga_academica_${document.getElementById('filter-ciclo').value}.csv`;
  link.click();
});

// --- Gestión de Ciclos y Auditoría ---
function renderCiclos() {
  const tbody = document.getElementById('tbody-ciclos');
  if (!tbody) return;
  tbody.innerHTML = state.catalogos.ciclos
    .map((c) => {
      let accionBtn = '';
      if (c.estado === 'PLANIFICACION') {
        accionBtn = `<button class="btn btn-success" onclick="cambiarEstadoCiclo('${c.id}', 'ACTIVO')">Activar Ciclo</button>`;
      } else if (c.estado === 'ACTIVO') {
        accionBtn = `<button class="btn btn-danger" onclick="cambiarEstadoCiclo('${c.id}', 'CERRADO')">Cerrar Ciclo</button>`;
      } else {
        accionBtn = `<button class="btn btn-secondary" onclick="cambiarEstadoCiclo('${c.id}', 'ACTIVO')">Reabrir Ciclo</button>`;
      }
      return `
        <tr>
          <td><strong>${c.id}</strong></td>
          <td>${c.nombre}</td>
          <td>${c.anio}</td>
          <td><span class="badge badge-${c.estado}">${c.estado}</span></td>
          <td>${accionBtn}</td>
        </tr>`;
    })
    .join('');
}

window.cambiarEstadoCiclo = async (id, estado) => {
  try {
    await apiFetch(`/carga/ciclos/${id}/estado`, {
      method: 'PATCH',
      body: JSON.stringify({ estado }),
    });
    showAlert(`Ciclo ${id} actualizado a ${estado}`, 'success');
    await loadCatalogos();
    await loadAsignaciones();
  } catch (err) {
    showAlert(err.message);
  }
};

async function loadAuditoria() {
  const tbody = document.getElementById('tbody-auditoria');
  if (!tbody) return;

  const ACCIONES_LABEL = {
    CREAR: 'Nueva Asignación Registrada',
    ACTUALIZAR: 'Asignación Modificada',
    ELIMINAR: 'Borrador Eliminado',
    EN_REVISION: 'Enviada a Revisión',
    APROBADA: 'Carga Aprobada',
    RECHAZADA: 'Carga Rechazada',
    CREAR_CICLO: 'Apertura de Ciclo Académico',
    CICLO_PLANIFICACION: 'Ciclo en Planificación',
    CICLO_ACTIVO: 'Activación de Ciclo Académico',
    CICLO_CERRADO: 'Cierre de Ciclo Académico',
    CREAR_DOCENTE: 'Docente Registrado',
    ACTUALIZAR_DOCENTE: 'Tope Horario Docente Actualizado',
    SINCRONIZAR_INT: 'Publicación de Oferta Académica',
  };

  const ENTIDADES_LABEL = {
    asignaciones_carga: 'Asignación',
    ciclos: 'Ciclo',
    docentes: 'Docente',
    ecosistema: 'Oferta Ciclo',
  };

  try {
    const logs = await apiFetch('/carga/auditoria');
    if (!logs.length) {
      tbody.innerHTML =
        '<tr><td colspan="4" style="text-align:center;color:#6b7280;">No hay movimientos registrados en la bitácora.</td></tr>';
      return;
    }

    tbody.innerHTML = logs
      .map((l) => {
        const accionTexto = ACCIONES_LABEL[l.accion] || l.accion;
        const entidadTexto = ENTIDADES_LABEL[l.entidad] || l.entidad;
        return `
        <tr>
          <td>${new Date(l.created_at).toLocaleString()}</td>
          <td>${l.usuario_id}</td>
          <td><strong>${accionTexto}</strong></td>
          <td>${entidadTexto} #${l.entidad_id}</td>
        </tr>`;
      })
      .join('');
  } catch (_) {}
}

document.getElementById('form-ciclo').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/carga/ciclos', {
      method: 'POST',
      body: JSON.stringify({
        id: document.getElementById('ciclo-id').value,
        nombre: document.getElementById('ciclo-nombre').value,
        anio: Number(document.getElementById('ciclo-anio').value),
        numero: Number(document.getElementById('ciclo-numero').value),
        fecha_inicio: document.getElementById('ciclo-inicio').value,
        fecha_fin: document.getElementById('ciclo-fin').value,
      }),
    });
    showAlert('Ciclo académico creado correctamente', 'success');
    e.target.reset();
    await loadCatalogos();
  } catch (err) {
    showAlert(err.message);
  }
});

document.getElementById('filter-ciclo').addEventListener('change', loadAsignaciones);
document.getElementById('filter-escuela').addEventListener('change', loadAsignaciones);

initApp();