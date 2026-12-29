/**
 * Capa de estado, permisos por rol, catálogos personalizables, borradores y sincronización Google Sheets.
 */
window.CRMStore = (function () {
  const KEYS = {
    mode: 'crm_esphabit_mode',
    demoDb: 'crm_esphabit_demo_db_v2',
    sheetsUrl: 'crm_esphabit_sheets_url',
    sheetsPin: 'crm_esphabit_sheets_pin',
    demoUserId: 'crm_esphabit_demo_uid',
    devFilter: 'crm_esphabit_dev_filter',
    theme: 'crm_esphabit_theme',
    drafts: 'crm_esphabit_drafts_v1'
  };

  const DEFAULTS = {
    etapas: ['Nuevo', 'Contactado', 'Precalificado', 'Cita agendada', 'En expediente', 'Apartado', 'Escriturado', 'Perdido / Descartado'],
    etapas_criticas: ['Precalificado', 'En expediente', 'Apartado', 'Escriturado', 'Perdido / Descartado'],
    calificaciones: ['Caliente', 'Tibio', 'Frío', 'Sin definir'],
    origenes: ['Meta Ads WhatsApp', 'Messenger', 'Facebook', 'Instagram', 'Referido', 'Físico / Guardia', 'Cambaceo', 'Recontacto', 'Otro'],
    tipos_credito: ['Infonavit', 'Fovissste', 'Cofinavit', 'Bancario', 'Contado', 'Por definir'],
    estatus_cita: ['Sin cita', 'Agendada', 'Confirmada', 'Realizada', 'Reagendada', 'No asistió'],
    estatus_venta: ['Apartado', 'En trámite de crédito', 'Listo para firma', 'Escriturado', 'Cancelado'],
    motivos_perdida: ['No alcanza monto', 'Sin puntos Infonavit', 'Ya compró en otro lado', 'Sin respuesta', 'Desinterés', 'Busca otra zona', 'Buró / MOP', 'Número equivocado', 'Otro']
  };

  const TIPOS_SEGUIMIENTO = [
    'WhatsApp', 'Llamada', 'Visita', 'Precalificación',
    'Documentación', 'Apartado', 'Escrituración', 'Nota interna'
  ];

  const MOTIVOS_APOYO = [
    'Precalificación Infonavit',
    'Integración de expediente',
    'Apoyo en cierre / apartado',
    'Cotización o crédito especial',
    'Trámite de escrituración'
  ];

  let state = {
    mode: 'demo',
    sheetsUrl: '',
    sheetsPin: '',
    syncing: false,
    lastSync: null,
    syncError: null,
    currentUser: null,
    devFilter: 'ALL',
    data: {
      desarrollos: [],
      equipo: [],
      prospectos: [],
      seguimientos: [],
      ventas: [],
      catalogos: [],
      turno_coordinador_idx: 0
    }
  };

  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => fn(state));
  const clone = (obj) => JSON.parse(JSON.stringify(obj));

  function nowDate() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function nowDateTime() {
    const d = new Date();
    return `${nowDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function nextId(list, prefix, padLen) {
    let maxN = 0;
    list.forEach((item) => {
      const m = String(item.id || '').match(/(\d+)$/);
      if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
    });
    return `${prefix}-${String(maxN + 1).padStart(padLen || 4, '0')}`;
  }

  function loadDemoData() {
    try {
      const raw = localStorage.getItem(KEYS.demoDb);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    const fresh = clone(window.CRM_DEMO_DATA);
    saveDemoData(fresh);
    return fresh;
  }

  function saveDemoData(data) {
    try { localStorage.setItem(KEYS.demoDb, JSON.stringify(data)); } catch (_) {}
  }

  async function init() {
    state.mode = localStorage.getItem(KEYS.mode) || 'demo';
    state.sheetsUrl = localStorage.getItem(KEYS.sheetsUrl) || '';
    state.sheetsPin = localStorage.getItem(KEYS.sheetsPin) || '';
    state.devFilter = localStorage.getItem(KEYS.devFilter) || 'ALL';

    if (state.mode === 'sheets' && state.sheetsUrl && state.sheetsPin) {
      await syncFromSheets();
    } else {
      state.mode = 'demo';
      state.data = loadDemoData();
      const savedUid = localStorage.getItem(KEYS.demoUserId) || 'USR-01';
      state.currentUser = state.data.equipo.find((u) => u.id === savedUid) || state.data.equipo[0];
    }
    notify();
  }

  // ---- Catálogos dinámicos (editables desde Ajustes y Google Sheets) ----
  function getCatalogo(clave) {
    const row = (state.data.catalogos || []).find((c) => c.clave === clave);
    if (row && row.valores) {
      const arr = String(row.valores).split('|').map((s) => s.trim()).filter(Boolean);
      if (arr.length) return arr;
    }
    return (DEFAULTS[clave] || []).slice();
  }

  // ---- Permisos por rol ----
  // Dirección / Gerencia ve todo; Coordinador, solo su equipo; cualquier otro rol, solo lo suyo.
  // Mismas reglas que apps-script/Code.gs, que es quien realmente protege los datos.
  const ROLES_ADMIN = ['admin', 'administrador', 'administradora', 'administracion', 'direccion', 'director', 'directora', 'gerente', 'gerencia', 'maestro', 'maestra'];
  const rolPalabras = (u) => String((u && u.rol) || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/);

  function isAdmin(user) {
    return rolPalabras(user || state.currentUser).some((w) => ROLES_ADMIN.includes(w));
  }

  function isCoord(user) {
    const u = user || state.currentUser;
    return !isAdmin(u) && rolPalabras(u).some((w) => w === 'coordinador' || w === 'coordinadora');
  }

  function isAsesor(user) {
    const u = user || state.currentUser;
    return !!u && !isAdmin(u) && !isCoord(u);
  }

  function canEditCriticalStage(user) { return isAdmin(user) || isCoord(user); }
  function canManageSettings(user) { return isAdmin(user); }
  function canManageVentas(user) { return isAdmin(user) || isCoord(user); }

  // Coordinador responsable: manda el equipo actual del asesor; sin él, el coordinador asignado al registro.
  function coordIdDe(rec) {
    const a = rec.asesor_id ? state.data.equipo.find((u) => u.id === rec.asesor_id) : null;
    if (a && isCoord(a)) return a.id;
    return (a && a.coordinador_id) || rec.coordinador_id || '';
  }

  function canSee(rec) {
    const u = state.currentUser;
    if (!u || !rec) return false;
    if (isAdmin(u)) return true;
    if (isCoord(u)) return coordIdDe(rec) === u.id;
    return rec.asesor_id === u.id;
  }

  function findProspecto(id) {
    const p = state.data.prospectos.find((x) => x.id === id);
    if (!p || !canSee(p)) throw new Error('Prospecto no encontrado.');
    return p;
  }

  function aplicarResponsables(data) {
    const u = state.currentUser;
    if (isCoord(u)) {
      const a = data.asesor_id ? state.data.equipo.find((x) => x.id === data.asesor_id) : null;
      if (data.asesor_id && data.asesor_id !== u.id && !(a && a.coordinador_id === u.id)) {
        throw new Error('Solo puedes asignar a asesores de tu equipo.');
      }
      data.coordinador_id = u.id;
    } else if (data.asesor_id) {
      data.coordinador_id = coordIdDe(data);
    }
  }

  function getMyAsesores(coordId) {
    const cid = coordId || (isCoord() ? state.currentUser.id : '');
    const active = state.data.equipo.filter((u) => isAsesor(u) && String(u.activo).toLowerCase() !== 'no');
    if (cid) return active.filter((u) => u.coordinador_id === cid);
    return active;
  }

  function getVisibleDesarrollos() {
    const u = state.currentUser;
    if (!u || isAdmin(u) || !u.desarrollos || u.desarrollos === 'Todos') {
      return state.data.desarrollos;
    }
    const allowed = String(u.desarrollos).split(',').map((s) => s.trim());
    return state.data.desarrollos.filter((d) => allowed.includes(d.id));
  }

  function getVisible(tabla, ignoreDevFilter) {
    const todos = ignoreDevFilter || !state.devFilter || state.devFilter === 'ALL';
    return state.data[tabla].filter((r) => canSee(r) && (todos || r.desarrollo_id === state.devFilter));
  }
  const getVisibleProspectos = (ignoreDevFilter) => getVisible('prospectos', ignoreDevFilter);
  const getVisibleVentas = (ignoreDevFilter) => getVisible('ventas', ignoreDevFilter);

  // Quien entra empieza viendo todo lo que le toca, no el filtro que dejó otra persona
  function resetDevFilter() {
    state.devFilter = 'ALL';
    localStorage.setItem(KEYS.devFilter, 'ALL');
  }

  // ---- Conexión Google Sheets ----
  async function apiPost(action, payload) {
    let res;
    try {
      res = await fetch(state.sheetsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, pin: state.sheetsPin, data: payload || {} })
      });
    } catch (_) {
      throw new Error('Sin conexión: no se guardó. Inténtalo de nuevo.');
    }
    if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || 'La hoja no pudo guardar los cambios.');
    return json;
  }

  async function syncFromSheets() {
    if (!state.sheetsUrl || !state.sheetsPin) return false;
    state.syncing = true;
    state.syncError = null;
    notify();
    try {
      const sep = state.sheetsUrl.includes('?') ? '&' : '?';
      const url = `${state.sheetsUrl}${sep}action=bootstrap&pin=${encodeURIComponent(state.sheetsPin)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`No se pudo conectar (HTTP ${res.status}).`);
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'PIN incorrecto o acceso denegado.');
      state.mode = 'sheets';
      state.currentUser = json.user;
      state.data = {
        desarrollos: json.desarrollos || [],
        equipo: json.equipo || [],
        prospectos: json.prospectos || [],
        seguimientos: json.seguimientos || [],
        ventas: json.ventas || [],
        catalogos: json.catalogos || [],
        turno_coordinador_idx: 0
      };
      state.lastSync = new Date();
      state.syncError = null;
      localStorage.setItem(KEYS.mode, 'sheets');
      localStorage.setItem(KEYS.sheetsUrl, state.sheetsUrl);
      localStorage.setItem(KEYS.sheetsPin, state.sheetsPin);
      return true;
    } catch (err) {
      // «Failed to fetch» y similares: el navegador no llegó a la hoja
      state.syncError = err instanceof TypeError || err instanceof SyntaxError
        ? 'No hubo respuesta de Google Sheets. Revisa tu internet y la URL de conexión.'
        : (err.message || 'Sin conexión con Google Sheets.');
      return false;
    } finally {
      state.syncing = false;
      notify();
    }
  }

  async function connectSheets(url, pin) {
    // Si la URL o el PIN nuevos fallan, se conserva la conexión que ya funcionaba.
    const prev = { url: state.sheetsUrl, pin: state.sheetsPin, err: state.syncError, uid: state.mode === 'sheets' ? state.currentUser?.id : '' };
    state.sheetsUrl = String(url || '').trim();
    state.sheetsPin = String(pin || '').trim();
    const ok = await syncFromSheets();
    if (!ok) {
      const msg = state.syncError || 'No se pudo conectar.';
      state.sheetsUrl = prev.url;
      state.sheetsPin = prev.pin;
      state.syncError = prev.err;
      notify();
      throw new Error(msg);
    }
    if (state.currentUser.id !== prev.uid) { resetDevFilter(); notify(); }
    return true;
  }

  function switchToDemo(resetData) {
    state.mode = 'demo';
    state.syncError = null;
    localStorage.setItem(KEYS.mode, 'demo');
    if (resetData) localStorage.removeItem(KEYS.demoDb);
    state.data = loadDemoData();
    state.currentUser = state.data.equipo[0];
    localStorage.setItem(KEYS.demoUserId, state.currentUser.id);
    notify();
  }

  function setDemoUser(userId) {
    if (state.mode !== 'demo') return;
    const found = state.data.equipo.find((u) => u.id === userId);
    if (found) {
      state.currentUser = found;
      localStorage.setItem(KEYS.demoUserId, found.id);
      resetDevFilter();
      notify();
    }
  }

  function setDevFilter(devId) {
    state.devFilter = devId || 'ALL';
    localStorage.setItem(KEYS.devFilter, state.devFilter);
    notify();
  }

  // ---- Operaciones CRUD ----
  async function saveProspecto(record, notaEtapa) {
    const u = state.currentUser;
    const prev = record.id ? findProspecto(record.id) : null;
    const critical = getCatalogo('etapas_criticas');

    if (!isAsesor(u)) {
      aplicarResponsables(record);
    } else {
      const targetStage = record.etapa || (prev ? prev.etapa : 'Nuevo');
      const prevStage = prev ? prev.etapa : 'Nuevo';
      if (targetStage !== prevStage && critical.includes(targetStage)) {
        throw new Error(`Solo tu Coordinador o Gerencia puede cambiar a "${targetStage}".`);
      }
      delete record.asesor_id;
      delete record.coordinador_id;
      if (!prev) {
        record.asesor_id = u.id;
        record.coordinador_id = u.coordinador_id || '';
      }
    }

    if (state.mode === 'sheets') {
      const payload = Object.assign({}, record, { _nota_etapa: notaEtapa || '' });
      const res = await apiPost('saveProspecto', payload);
      applySnapshot(res.snapshot);
      return res.result;
    }

    const now = nowDateTime();
    let saved;
    if (prev) {
      const prevStage = prev.etapa;
      Object.assign(prev, record, { actualizado_el: now });
      saved = prev;
      if (record.etapa && prevStage !== record.etapa) {
        state.data.seguimientos.unshift({
          id: nextId(state.data.seguimientos, 'SEG', 4),
          fecha_hora: now,
          prospecto_id: saved.id,
          desarrollo_id: saved.desarrollo_id,
          usuario_id: u.id,
          usuario_nombre: u.nombre,
          tipo: 'Cambio de etapa',
          etapa_anterior: prevStage,
          etapa_nueva: record.etapa,
          resumen: notaEtapa || `Etapa actualizada a ${record.etapa}`,
          proximo_contacto: saved.proximo_contacto || ''
        });
      }
    } else {
      saved = Object.assign({
        id: nextId(state.data.prospectos, 'PRO', 4),
        fecha_alta: nowDate(),
        desarrollo_id: state.data.desarrollos[0]?.id || 'DES-01',
        nombre: '',
        telefono: '',
        correo: '',
        origen: '',
        etapa: 'Nuevo',
        calificacion: '',
        coordinador_id: isCoord(u) ? u.id : (isAsesor(u) ? (u.coordinador_id || '') : ''),
        asesor_id: isAsesor(u) ? u.id : '',
        prototipo_interes: '',
        unidad_interes: '',
        tipo_credito: '',
        monto_credito: '',
        empresa_trabajo: '',
        nss_capturado: '',
        proximo_contacto: '',
        cita_fecha: '',
        cita_estatus: 'Sin cita',
        motivo_perdida: '',
        ultimo_seguimiento: '',
        notas: '',
        creado_por: u.nombre,
        actualizado_el: now,
        apoyo_solicitado: '',
        apoyo_nota: ''
      }, record);
      state.data.prospectos.unshift(saved);
    }
    saveDemoData(state.data);
    notify();
    return saved;
  }

  async function addSeguimiento(segData) {
    const u = state.currentUser;
    const p = findProspecto(segData.prospecto_id);
    const critical = getCatalogo('etapas_criticas');

    const nextStage = segData.etapa_nueva || p.etapa;
    if (nextStage !== p.etapa && isAsesor(u) && critical.includes(nextStage)) {
      throw new Error(`Solo tu Coordinador o Gerencia puede cambiar a "${nextStage}".`);
    }

    if (state.mode === 'sheets') {
      const res = await apiPost('addSeguimiento', segData);
      applySnapshot(res.snapshot);
      return res.result;
    }

    const now = nowDateTime();
    const item = {
      id: nextId(state.data.seguimientos, 'SEG', 4),
      fecha_hora: now,
      prospecto_id: p.id,
      desarrollo_id: p.desarrollo_id,
      usuario_id: u.id,
      usuario_nombre: u.nombre,
      tipo: segData.tipo || 'WhatsApp',
      etapa_anterior: p.etapa,
      etapa_nueva: nextStage,
      resumen: segData.resumen || '',
      proximo_contacto: segData.proximo_contacto || ''
    };
    state.data.seguimientos.unshift(item);
    p.etapa = nextStage;
    p.ultimo_seguimiento = now;
    p.actualizado_el = now;
    if (segData.proximo_contacto !== undefined) p.proximo_contacto = segData.proximo_contacto;
    if (segData.cita_fecha !== undefined) p.cita_fecha = segData.cita_fecha;
    if (segData.cita_estatus !== undefined) p.cita_estatus = segData.cita_estatus;

    saveDemoData(state.data);
    notify();
    return item;
  }

  async function solicitarApoyo(prospectoId, motivo, nota) {
    if (state.mode === 'sheets') {
      const res = await apiPost('solicitarApoyo', { prospecto_id: prospectoId, motivo, nota });
      applySnapshot(res.snapshot);
      return res.result;
    }
    const p = findProspecto(prospectoId);
    const now = nowDateTime();
    p.apoyo_solicitado = motivo;
    p.apoyo_nota = nota || '';
    p.actualizado_el = now;
    state.data.seguimientos.unshift({
      id: nextId(state.data.seguimientos, 'SEG', 4),
      fecha_hora: now,
      prospecto_id: p.id,
      desarrollo_id: p.desarrollo_id,
      usuario_id: state.currentUser.id,
      usuario_nombre: state.currentUser.nombre,
      tipo: 'Solicitud de apoyo',
      etapa_anterior: p.etapa,
      etapa_nueva: p.etapa,
      resumen: `Apoyo solicitado a coordinación (${motivo})${nota ? ': ' + nota : ''}`,
      proximo_contacto: p.proximo_contacto || ''
    });
    saveDemoData(state.data);
    notify();
    return p;
  }

  async function atenderApoyo(prospectoId, respuesta, etapaNueva) {
    if (!canManageVentas()) throw new Error('Solo Coordinador o Gerencia puede atender solicitudes de trámite.');
    if (state.mode === 'sheets') {
      const res = await apiPost('atenderApoyo', { prospecto_id: prospectoId, respuesta, etapa_nueva: etapaNueva });
      applySnapshot(res.snapshot);
      return res.result;
    }
    const p = findProspecto(prospectoId);
    const now = nowDateTime();
    const prevStage = p.etapa;
    p.etapa = etapaNueva || p.etapa;
    p.apoyo_solicitado = '';
    p.apoyo_nota = '';
    p.ultimo_seguimiento = now;
    p.actualizado_el = now;
    state.data.seguimientos.unshift({
      id: nextId(state.data.seguimientos, 'SEG', 4),
      fecha_hora: now,
      prospecto_id: p.id,
      desarrollo_id: p.desarrollo_id,
      usuario_id: state.currentUser.id,
      usuario_nombre: state.currentUser.nombre,
      tipo: 'Trámite coordinación',
      etapa_anterior: prevStage,
      etapa_nueva: p.etapa,
      resumen: respuesta || 'Solicitud de trámite atendida.',
      proximo_contacto: p.proximo_contacto || ''
    });
    saveDemoData(state.data);
    notify();
    return p;
  }

  async function saveCatalogo(clave, valoresArr, descripcion) {
    if (!canManageSettings()) throw new Error('Solo Dirección / Gerencia puede personalizar catálogos.');
    const clean = (valoresArr || []).map((s) => String(s).trim()).filter(Boolean);
    if (!clean.length) throw new Error('El catálogo debe conservar al menos una opción.');
    const joined = clean.join('|');

    if (state.mode === 'sheets') {
      const res = await apiPost('saveCatalogo', { clave, valores: joined, descripcion: descripcion || '' });
      applySnapshot(res.snapshot);
      return res.result;
    }

    if (!state.data.catalogos) state.data.catalogos = [];
    const existing = state.data.catalogos.find((c) => c.clave === clave);
    if (existing) existing.valores = joined;
    else state.data.catalogos.push({ clave, valores: joined, descripcion: descripcion || '' });
    saveDemoData(state.data);
    notify();
    return { clave, valores: joined };
  }

  async function saveVenta(ventaData) {
    if (!canManageVentas()) throw new Error('Solo Coordinador o Gerencia puede registrar o editar ventas.');
    if (ventaData.id && !canSee(state.data.ventas.find((v) => v.id === ventaData.id))) throw new Error('Venta no encontrada.');
    if (ventaData.prospecto_id) findProspecto(ventaData.prospecto_id);
    aplicarResponsables(ventaData);
    if (state.mode === 'sheets') {
      const res = await apiPost('saveVenta', ventaData);
      applySnapshot(res.snapshot);
      return res.result;
    }
    const now = nowDateTime();
    const existing = ventaData.id ? state.data.ventas.find((v) => v.id === ventaData.id) : null;
    let saved;
    if (existing) {
      Object.assign(existing, ventaData, { actualizado_el: now });
      saved = existing;
    } else {
      saved = Object.assign({
        id: nextId(state.data.ventas, 'VTA', 4),
        prospecto_id: '',
        desarrollo_id: state.data.desarrollos[0]?.id || 'DES-01',
        cliente: '',
        telefono: '',
        origen: 'Meta Ads WhatsApp',
        coordinador_id: '',
        asesor_id: '',
        prototipo: '',
        unidad: '',
        tipo_credito: 'Infonavit',
        precio_venta: '730000',
        monto_apartado: '5000',
        fecha_apartado: nowDate(),
        fecha_firma_contrato: '',
        fecha_escritura: '',
        estatus_venta: 'Apartado',
        notas: '',
        actualizado_el: now
      }, ventaData);
      state.data.ventas.unshift(saved);
    }

    if (saved.prospecto_id) {
      const p = state.data.prospectos.find((x) => x.id === saved.prospecto_id);
      if (p) {
        const prevStage = p.etapa;
        const targetStage = saved.estatus_venta === 'Escriturado'
          ? 'Escriturado'
          : (saved.estatus_venta === 'Cancelado' ? 'Perdido / Descartado' : 'Apartado');
        p.etapa = targetStage;
        p.unidad_interes = saved.unidad || p.unidad_interes;
        p.prototipo_interes = saved.prototipo || p.prototipo_interes;
        p.apoyo_solicitado = '';
        p.apoyo_nota = '';
        p.actualizado_el = now;
        if (prevStage !== targetStage) {
          state.data.seguimientos.unshift({
            id: nextId(state.data.seguimientos, 'SEG', 4),
            fecha_hora: now,
            prospecto_id: p.id,
            desarrollo_id: p.desarrollo_id,
            usuario_id: state.currentUser.id,
            usuario_nombre: state.currentUser.nombre,
            tipo: targetStage === 'Escriturado' ? 'Escrituración' : 'Apartado',
            etapa_anterior: prevStage,
            etapa_nueva: targetStage,
            resumen: `Venta ${saved.id} (${saved.estatus_venta}) · ${saved.unidad || saved.prototipo || ''}`.trim(),
            proximo_contacto: ''
          });
        }
      }
    }
    saveDemoData(state.data);
    notify();
    return saved;
  }

  async function saveDesarrollo(devData) {
    if (!canManageSettings()) throw new Error('Solo Dirección / Gerencia puede gestionar desarrollos.');
    if (state.mode === 'sheets') {
      const res = await apiPost('saveDesarrollo', devData);
      applySnapshot(res.snapshot);
      return res.result;
    }
    const existing = devData.id ? state.data.desarrollos.find((d) => d.id === devData.id) : null;
    let saved;
    if (existing) {
      Object.assign(existing, devData);
      saved = existing;
    } else {
      saved = Object.assign({
        id: nextId(state.data.desarrollos, 'DES', 2),
        nombre: '', ubicacion: '', tipo: 'Departamentos',
        precio_desde: '730000', prototipos: '', color_acento: '#B68E50',
        estatus: 'Activo', notas: '', creado_el: nowDate()
      }, devData);
      state.data.desarrollos.push(saved);
    }
    saveDemoData(state.data);
    notify();
    return saved;
  }

  async function saveUsuario(usrData) {
    if (!canManageSettings()) throw new Error('Solo Dirección / Gerencia puede gestionar el equipo.');
    if (usrData.rol && !isAsesor(usrData)) usrData.coordinador_id = ''; // solo un asesor reporta a un coordinador
    if (state.mode === 'sheets') {
      const res = await apiPost('saveUsuario', usrData);
      applySnapshot(res.snapshot);
      return res.result;
    }
    const existing = usrData.id ? state.data.equipo.find((u) => u.id === usrData.id) : null;
    let saved;
    if (existing) {
      Object.assign(existing, usrData);
      saved = existing;
    } else {
      saved = Object.assign({
        id: nextId(state.data.equipo, 'USR', 2),
        nombre: '', rol: 'Asesor', coordinador_id: '', telefono: '', correo: '',
        desarrollos: 'DES-01', activo: 'Sí',
        pin_acceso: String(Math.floor(3000 + Math.random() * 6000)), notas: ''
      }, usrData);
      state.data.equipo.push(saved);
    }
    saveDemoData(state.data);
    notify();
    return saved;
  }

  async function repartirPorTurno() {
    if (!isAdmin()) throw new Error('Solo Dirección / Gerencia puede repartir por turno.');
    if (state.mode === 'sheets') {
      const res = await apiPost('repartirTurno', { desarrollo_id: state.devFilter });
      applySnapshot(res.snapshot);
      return res.result?.asignados || 0;
    }
    const coords = state.data.equipo.filter((u) => isCoord(u) && String(u.activo).toLowerCase() !== 'no');
    if (!coords.length) throw new Error('No hay coordinadores activos.');
    let idx = state.data.turno_coordinador_idx || 0;
    const pendientes = getVisibleProspectos().filter((p) => !coordIdDe(p) && p.etapa !== 'Perdido / Descartado');
    const now = nowDateTime();
    pendientes.forEach((p) => {
      const coord = coords[idx % coords.length];
      idx++;
      p.coordinador_id = coord.id;
      p.actualizado_el = now;
      state.data.seguimientos.unshift({
        id: nextId(state.data.seguimientos, 'SEG', 4),
        fecha_hora: now,
        prospecto_id: p.id,
        desarrollo_id: p.desarrollo_id,
        usuario_id: state.currentUser.id,
        usuario_nombre: state.currentUser.nombre,
        tipo: 'Nota interna',
        etapa_anterior: p.etapa,
        etapa_nueva: p.etapa,
        resumen: `Asignado por turno a ${coord.nombre}`,
        proximo_contacto: p.proximo_contacto || ''
      });
    });
    state.data.turno_coordinador_idx = idx % coords.length;
    saveDemoData(state.data);
    notify();
    return pendientes.length;
  }

  function applySnapshot(snap) {
    if (!snap || !snap.ok) return;
    state.currentUser = snap.user || state.currentUser;
    state.data = {
      desarrollos: snap.desarrollos || [],
      equipo: snap.equipo || [],
      prospectos: snap.prospectos || [],
      seguimientos: snap.seguimientos || [],
      ventas: snap.ventas || [],
      catalogos: snap.catalogos || [],
      turno_coordinador_idx: 0
    };
    state.lastSync = new Date();
    state.syncError = null;
    notify();
  }

  // ---- Borradores ----
  // Cada persona tiene los suyos, aunque compartan el mismo equipo de cómputo
  const draftId = (key) => `${state.mode}:${state.currentUser?.id || ''}:${key}`;
  function getDraft(key) {
    try { return JSON.parse(localStorage.getItem(KEYS.drafts) || '{}')[draftId(key)] || null; } catch (_) { return null; }
  }
  function setDraft(key, val) {
    try {
      const all = JSON.parse(localStorage.getItem(KEYS.drafts) || '{}');
      all[draftId(key)] = val;
      localStorage.setItem(KEYS.drafts, JSON.stringify(all));
    } catch (_) {}
  }
  function clearDraft(key) {
    try {
      const all = JSON.parse(localStorage.getItem(KEYS.drafts) || '{}');
      delete all[draftId(key)];
      localStorage.setItem(KEYS.drafts, JSON.stringify(all));
    } catch (_) {}
  }

  // ---- Tema ----
  function initTheme() {
    const saved = localStorage.getItem(KEYS.theme);
    applyTheme(saved || 'light');
  }
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#1B1E22' : '#FFFFFF');
    localStorage.setItem(KEYS.theme, theme);
  }
  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(cur === 'dark' ? 'light' : 'dark');
    return cur === 'dark' ? 'light' : 'dark';
  }

  return {
    TIPOS_SEGUIMIENTO, MOTIVOS_APOYO,
    getCatalogo,
    getState: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    init, initTheme, applyTheme, toggleTheme,
    isAdmin, isCoord, isAsesor, canEditCriticalStage, canManageSettings, canManageVentas,
    canSee, coordIdDe, getMyAsesores, getVisibleDesarrollos, getVisibleProspectos, getVisibleVentas,
    syncFromSheets, connectSheets, switchToDemo, setDemoUser, setDevFilter,
    saveProspecto, addSeguimiento, solicitarApoyo, atenderApoyo, saveCatalogo,
    saveVenta, saveDesarrollo, saveUsuario, repartirPorTurno,
    getDraft, setDraft, clearDraft,
    nowDate, nowDateTime
  };
})();
