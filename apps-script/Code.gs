/**
 * CRM Esphabit — Puente Google Apps Script para CRM_Esphabit_BD (v2)
 *
 * Cómo instalarlo o actualizarlo:
 * 1. Abre tu hoja de Google "CRM_Esphabit_BD".
 * 2. Menú Extensiones → Apps Script.
 * 3. Borra el código anterior, pega todo este archivo y guarda.
 * 4. Si es primera vez: Implementar → Nueva implementación → Tipo: Aplicación web
 *    (Ejecutar como: "Yo" · Quién tiene acceso: "Cualquier persona").
 *    Si ya lo habías implementado: Implementar → Gestionar implementaciones → ✏️ → Nueva versión → Implementar.
 * 5. Copia la URL de la aplicación web y pégala en CRM Esphabit → Ajustes → Google Sheets y respaldos.
 */

const SHEETS = {
  prospectos: 'Prospectos',
  seguimientos: 'Seguimientos',
  ventas: 'Ventas',
  desarrollos: 'Desarrollos',
  equipo: 'Equipo',
  catalogos: 'Catalogos'
};

const DEFAULT_CRITICAL_STAGES = [
  'Precalificado',
  'En expediente',
  'Apartado',
  'Escriturado',
  'Perdido / Descartado'
];

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = params.action || 'ping';
    if (action === 'ping') {
      return jsonOut({ ok: true, service: 'CRM Esphabit v2', time: new Date().toISOString() });
    }
    const user = authenticateByPin_(params.pin);
    if (!user) {
      return jsonOut({ ok: false, error: 'PIN incorrecto o usuario inactivo.' });
    }
    if (action === 'bootstrap') {
      return jsonOut(buildBootstrapPayload_(user));
    }
    return jsonOut({ ok: false, error: 'Acción GET no reconocida.' });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const user = authenticateByPin_(body.pin);
    if (!user) {
      return jsonOut({ ok: false, error: 'PIN incorrecto o usuario inactivo.' });
    }
    const action = body.action;
    let result = null;

    if (action === 'bootstrap') {
      return jsonOut(buildBootstrapPayload_(user));
    } else if (action === 'saveProspecto') {
      result = saveProspecto_(user, body.data || {});
    } else if (action === 'addSeguimiento') {
      result = addSeguimiento_(user, body.data || {});
    } else if (action === 'solicitarApoyo') {
      result = solicitarApoyo_(user, body.data || {});
    } else if (action === 'atenderApoyo') {
      result = atenderApoyo_(user, body.data || {});
    } else if (action === 'saveVenta') {
      result = saveVenta_(user, body.data || {});
    } else if (action === 'saveDesarrollo') {
      assertAdmin_(user);
      result = upsertRow_(SHEETS.desarrollos, body.data || {}, 'DES');
    } else if (action === 'saveUsuario') {
      assertAdmin_(user);
      result = saveUsuario_(body.data || {});
    } else if (action === 'saveCatalogo') {
      assertAdmin_(user);
      result = saveCatalogo_(body.data || {});
    } else if (action === 'repartirTurno') {
      assertAdmin_(user);
      result = repartirTurno_(user, body.data || {});
    } else {
      return jsonOut({ ok: false, error: 'Acción POST no reconocida: ' + action });
    }

    return jsonOut({ ok: true, result: result, snapshot: buildBootstrapPayload_(user) });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function readTable_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(sheetName);
  if (!sh) return [];
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  const values = sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const headers = values[0].map((h) => String(h).trim());
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every((c) => c === '')) continue;
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = row[j];
    }
    rows.push(obj);
  }
  return rows;
}

function upsertRow_(sheetName, record, prefix) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(sheetName);
  if (!sh) throw new Error('No se encontró la pestaña ' + sheetName);
  const lastCol = sh.getLastColumn();
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map((h) => String(h).trim());
  const lastRow = sh.getLastRow();
  let existingRowIdx = -1;

  if (!record.id) {
    record.id = nextId_(sh, prefix);
  } else if (lastRow >= 2) {
    const ids = sh.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim() === String(record.id).trim()) {
        existingRowIdx = i + 2;
        break;
      }
    }
  }

  let baseObj = {};
  if (existingRowIdx > 0) {
    const prev = sh.getRange(existingRowIdx, 1, 1, lastCol).getDisplayValues()[0];
    headers.forEach((h, idx) => { baseObj[h] = prev[idx]; });
  }
  const merged = Object.assign({}, baseObj, record);
  const rowArr = headers.map((h) => (merged[h] === undefined || merged[h] === null) ? '' : textoSeguro_(merged[h]));

  if (existingRowIdx > 0) {
    sh.getRange(existingRowIdx, 1, 1, lastCol).setValues([rowArr]);
  } else {
    sh.appendRow(rowArr);
  }
  return merged;
}

// Lo capturado se guarda siempre como texto: si alguien escribe «=Prospectos!D2» en un campo,
// la hoja no debe ejecutarlo como fórmula y mostrarle datos de otra persona.
function textoSeguro_(v) {
  const s = String(v);
  return /^[=+]/.test(s) ? "'" + s : s;
}

function nextId_(sh, prefix) {
  const lastRow = sh.getLastRow();
  let maxNum = 0;
  if (lastRow >= 2) {
    const ids = sh.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    ids.forEach((r) => {
      const m = String(r[0]).match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    });
  }
  const n = maxNum + 1;
  return prefix + '-' + String(n).padStart(prefix === 'DES' || prefix === 'USR' ? 2 : 4, '0');
}

function getCriticalStages_() {
  const cat = readTable_(SHEETS.catalogos);
  const row = cat.find((c) => c.clave === 'etapas_criticas');
  if (row && row.valores) {
    return String(row.valores).split('|').map((s) => s.trim()).filter(Boolean);
  }
  return DEFAULT_CRITICAL_STAGES;
}

function authenticateByPin_(pin) {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return null;
  const equipo = readTable_(SHEETS.equipo);
  const matches = equipo.filter((u) => String(u.pin_acceso).trim() === cleanPin && String(u.activo).trim().toLowerCase() !== 'no');
  if (!matches.length) return null;
  // Con un PIN repetido no se sabe quién entra: es mejor no abrir que mostrar la cartera de otro.
  if (matches.length > 1) throw new Error('Ese PIN lo tienen varias personas. Pide a Dirección que te asigne uno distinto.');
  const found = matches[0];
  const safe = Object.assign({}, found);
  delete safe.pin_acceso;
  return safe;
}

// ---- Roles y alcance (mismas reglas que js/store.js) ----
// Dirección / Gerencia: todo. Coordinador: solo su equipo. Cualquier otro rol: solo lo suyo.
const ROLES_ADMIN = ['admin', 'administrador', 'administradora', 'administracion', 'direccion', 'director', 'directora', 'gerente', 'gerencia', 'maestro', 'maestra'];

function rolPalabras_(user) {
  return String((user && user.rol) || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/);
}

function isAdmin_(user) {
  return rolPalabras_(user).some((w) => ROLES_ADMIN.indexOf(w) >= 0);
}

function isCoord_(user) {
  return !isAdmin_(user) && rolPalabras_(user).some((w) => w === 'coordinador' || w === 'coordinadora');
}

// Coordinador responsable de un prospecto o venta: manda el equipo actual del asesor;
// sin asesor (o si el asesor no reporta a nadie) cuenta el coordinador asignado al registro.
function coordIdDe_(rec, equipo) {
  const a = rec.asesor_id ? equipo.find((u) => u.id === rec.asesor_id) : null;
  if (a && isCoord_(a)) return a.id;
  return (a && a.coordinador_id) || rec.coordinador_id || '';
}

function puedeVer_(user, rec, equipo) {
  if (isAdmin_(user)) return true;
  if (isCoord_(user)) return coordIdDe_(rec, equipo) === user.id;
  return !!user.id && rec.asesor_id === user.id;
}

function assertPuedeVer_(user, rec, equipo) {
  if (!puedeVer_(user, rec, equipo)) {
    throw new Error(isCoord_(user) ? 'Ese registro no es de tu equipo.' : 'Ese prospecto no está asignado a ti.');
  }
}

function getProspectoPermitido_(user, id) {
  const p = readTable_(SHEETS.prospectos).find((x) => x.id === id);
  if (!p) throw new Error('Prospecto no encontrado.');
  assertPuedeVer_(user, p, readTable_(SHEETS.equipo));
  return p;
}

// Un coordinador solo asigna dentro de su equipo; el coordinador guardado siempre corresponde al asesor.
function aplicarResponsables_(user, data, equipo) {
  if (isCoord_(user)) {
    const asesor = data.asesor_id ? equipo.find((u) => u.id === data.asesor_id) : null;
    if (data.asesor_id && data.asesor_id !== user.id && !(asesor && asesor.coordinador_id === user.id)) {
      throw new Error('Solo puedes asignar a asesores de tu propio equipo.');
    }
    data.coordinador_id = user.id;
  } else if (data.asesor_id) {
    data.coordinador_id = coordIdDe_(data, equipo);
  }
}

function assertAdmin_(user) {
  if (!isAdmin_(user)) throw new Error('Solo Dirección / Gerencia puede realizar esta acción.');
}

function assertCoordOrAdmin_(user) {
  if (!isAdmin_(user) && !isCoord_(user)) {
    throw new Error('Solo Coordinador o Dirección puede realizar esta acción.');
  }
}

function saveProspecto_(user, data) {
  const all = readTable_(SHEETS.prospectos);
  const equipo = readTable_(SHEETS.equipo);
  const existing = data.id ? all.find((p) => p.id === data.id) : null;
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
  const criticalStages = getCriticalStages_();

  if (data.id && !existing) throw new Error('Prospecto no encontrado.');
  if (existing) assertPuedeVer_(user, existing, equipo);

  if (isAdmin_(user) || isCoord_(user)) {
    aplicarResponsables_(user, data, equipo);
  } else {
    // Asesor: no reasigna ni mueve a etapas críticas
    const newStage = data.etapa || (existing ? existing.etapa : 'Nuevo');
    const prevStage = existing ? existing.etapa : 'Nuevo';
    if (newStage !== prevStage && criticalStages.indexOf(newStage) >= 0) {
      throw new Error('Solo tu Coordinador o Gerencia puede mover a la etapa ' + newStage + '.');
    }
    delete data.asesor_id;
    delete data.coordinador_id;
    if (!existing) {
      data.asesor_id = user.id;
      data.coordinador_id = user.coordinador_id || '';
    }
  }

  if (!existing) {
    data.fecha_alta = data.fecha_alta || Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd');
    data.creado_por = user.nombre;
  }
  data.actualizado_el = now;

  const saved = upsertRow_(SHEETS.prospectos, data, 'PRO');

  if (existing && data.etapa && existing.etapa !== data.etapa) {
    upsertRow_(SHEETS.seguimientos, {
      fecha_hora: now,
      prospecto_id: saved.id,
      desarrollo_id: saved.desarrollo_id,
      usuario_id: user.id,
      usuario_nombre: user.nombre,
      tipo: 'Cambio de etapa',
      etapa_anterior: existing.etapa,
      etapa_nueva: data.etapa,
      resumen: data._nota_etapa || ('Actualizado a ' + data.etapa),
      proximo_contacto: saved.proximo_contacto || ''
    }, 'SEG');
  }
  return saved;
}

function addSeguimiento_(user, data) {
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
  const p = getProspectoPermitido_(user, data.prospecto_id);
  const criticalStages = getCriticalStages_();

  const nextStage = data.etapa_nueva || p.etapa;
  if (nextStage !== p.etapa && !isAdmin_(user) && !isCoord_(user) && criticalStages.indexOf(nextStage) >= 0) {
    throw new Error('Solo tu Coordinador o Gerencia puede cambiar a ' + nextStage + '.');
  }

  const seg = upsertRow_(SHEETS.seguimientos, {
    fecha_hora: now,
    prospecto_id: p.id,
    desarrollo_id: p.desarrollo_id,
    usuario_id: user.id,
    usuario_nombre: user.nombre,
    tipo: data.tipo || 'WhatsApp',
    etapa_anterior: p.etapa,
    etapa_nueva: nextStage,
    resumen: data.resumen || '',
    proximo_contacto: data.proximo_contacto || ''
  }, 'SEG');

  const patch = {
    id: p.id,
    etapa: nextStage,
    ultimo_seguimiento: now,
    actualizado_el: now
  };
  if (data.proximo_contacto !== undefined) patch.proximo_contacto = data.proximo_contacto;
  if (data.cita_fecha !== undefined) patch.cita_fecha = data.cita_fecha;
  if (data.cita_estatus !== undefined) patch.cita_estatus = data.cita_estatus;
  upsertRow_(SHEETS.prospectos, patch, 'PRO');

  return seg;
}

function solicitarApoyo_(user, data) {
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
  const p = getProspectoPermitido_(user, data.prospecto_id);

  const motivo = String(data.motivo || 'Revisión de trámite').trim();
  const nota = String(data.nota || '').trim();

  const saved = upsertRow_(SHEETS.prospectos, {
    id: p.id,
    apoyo_solicitado: motivo,
    apoyo_nota: nota,
    actualizado_el: now
  }, 'PRO');

  upsertRow_(SHEETS.seguimientos, {
    fecha_hora: now,
    prospecto_id: p.id,
    desarrollo_id: p.desarrollo_id,
    usuario_id: user.id,
    usuario_nombre: user.nombre,
    tipo: 'Solicitud de apoyo',
    etapa_anterior: p.etapa,
    etapa_nueva: p.etapa,
    resumen: 'Apoyo solicitado a coordinación (' + motivo + ')' + (nota ? ': ' + nota : ''),
    proximo_contacto: p.proximo_contacto || ''
  }, 'SEG');

  return saved;
}

function atenderApoyo_(user, data) {
  assertCoordOrAdmin_(user);
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
  const p = getProspectoPermitido_(user, data.prospecto_id);

  const respuesta = String(data.respuesta || 'Solicitud atendida por coordinación').trim();
  const nextStage = data.etapa_nueva || p.etapa;

  const saved = upsertRow_(SHEETS.prospectos, {
    id: p.id,
    etapa: nextStage,
    apoyo_solicitado: '',
    apoyo_nota: '',
    ultimo_seguimiento: now,
    actualizado_el: now
  }, 'PRO');

  upsertRow_(SHEETS.seguimientos, {
    fecha_hora: now,
    prospecto_id: p.id,
    desarrollo_id: p.desarrollo_id,
    usuario_id: user.id,
    usuario_nombre: user.nombre,
    tipo: 'Trámite coordinación',
    etapa_anterior: p.etapa,
    etapa_nueva: nextStage,
    resumen: respuesta,
    proximo_contacto: p.proximo_contacto || ''
  }, 'SEG');

  return saved;
}

function saveCatalogo_(data) {
  const clave = String(data.clave || '').trim();
  const valores = String(data.valores || '').trim();
  if (!clave) throw new Error('Falta clave del catálogo.');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEETS.catalogos);
  if (!sh) throw new Error('No se encontró la pestaña Catalogos.');
  const vals = sh.getDataRange().getDisplayValues();
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === clave) {
      sh.getRange(i + 1, 2).setValue(valores);
      return { clave: clave, valores: valores };
    }
  }
  sh.appendRow([clave, valores, data.descripcion || '']);
  return { clave: clave, valores: valores };
}

function saveVenta_(user, data) {
  assertCoordOrAdmin_(user);
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
  const equipo = readTable_(SHEETS.equipo);
  const existing = data.id ? readTable_(SHEETS.ventas).find((v) => v.id === data.id) : null;
  if (data.id && !existing) throw new Error('Venta no encontrada.');
  if (existing) assertPuedeVer_(user, existing, equipo);
  if (data.prospecto_id) getProspectoPermitido_(user, data.prospecto_id);
  aplicarResponsables_(user, data, equipo);
  data.actualizado_el = now;
  const saved = upsertRow_(SHEETS.ventas, data, 'VTA');

  if (saved.prospecto_id) {
    const newStage = saved.estatus_venta === 'Escriturado'
      ? 'Escriturado'
      : (saved.estatus_venta === 'Cancelado' ? 'Perdido / Descartado' : 'Apartado');
    upsertRow_(SHEETS.prospectos, {
      id: saved.prospecto_id,
      etapa: newStage,
      unidad_interes: saved.unidad || '',
      prototipo_interes: saved.prototipo || '',
      apoyo_solicitado: '',
      apoyo_nota: '',
      actualizado_el: now
    }, 'PRO');
  }
  return saved;
}

function saveUsuario_(data) {
  const pin = String(data.pin_acceso || '').trim();
  const dup = pin && readTable_(SHEETS.equipo).find((u) => u.id !== data.id && String(u.pin_acceso).trim() === pin);
  if (dup) throw new Error('Ese PIN ya lo usa ' + dup.nombre + '. Elige otro.');
  // Solo un asesor reporta a un coordinador
  if (data.rol && (isAdmin_(data) || isCoord_(data))) data.coordinador_id = '';
  return upsertRow_(SHEETS.equipo, data, 'USR');
}

function repartirTurno_(user, data) {
  const equipoTodo = readTable_(SHEETS.equipo);
  const equipo = equipoTodo.filter((u) => isCoord_(u) && String(u.activo).toLowerCase() !== 'no');
  if (!equipo.length) throw new Error('No hay coordinadores activos para repartir.');
  const cat = readTable_(SHEETS.catalogos);
  const turnoRow = cat.find((c) => c.clave === 'turno_coordinador_idx');
  let idx = turnoRow ? parseInt(turnoRow.valores || '0', 10) : 0;
  if (isNaN(idx)) idx = 0;

  const prospectos = readTable_(SHEETS.prospectos);
  const sinAsignar = prospectos.filter((p) => !coordIdDe_(p, equipoTodo) && p.etapa !== 'Perdido / Descartado' && (!data.desarrollo_id || data.desarrollo_id === 'ALL' || p.desarrollo_id === data.desarrollo_id));
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
  let assignedCount = 0;

  sinAsignar.forEach((p) => {
    const coord = equipo[idx % equipo.length];
    idx++;
    upsertRow_(SHEETS.prospectos, { id: p.id, coordinador_id: coord.id, actualizado_el: now }, 'PRO');
    upsertRow_(SHEETS.seguimientos, {
      fecha_hora: now,
      prospecto_id: p.id,
      desarrollo_id: p.desarrollo_id,
      usuario_id: user.id,
      usuario_nombre: user.nombre,
      tipo: 'Nota interna',
      etapa_anterior: p.etapa,
      etapa_nueva: p.etapa,
      resumen: 'Asignado por turno a ' + coord.nombre,
      proximo_contacto: p.proximo_contacto || ''
    }, 'SEG');
    assignedCount++;
  });

  saveCatalogo_({ clave: 'turno_coordinador_idx', valores: String(idx % equipo.length) });
  return { asignados: assignedCount };
}

function buildBootstrapPayload_(user) {
  const desarrollos = readTable_(SHEETS.desarrollos);
  const equipoRaw = readTable_(SHEETS.equipo);
  const admin = isAdmin_(user);
  const visible = (rec) => puedeVer_(user, rec, equipoRaw);

  // Lo que no le corresponde al usuario no sale de la hoja: el filtro no depende de la pantalla.
  const prospectos = readTable_(SHEETS.prospectos).filter(visible);
  const ventas = readTable_(SHEETS.ventas).filter(visible);
  let seguimientos = readTable_(SHEETS.seguimientos);
  let equipo = equipoRaw;

  if (!admin) {
    const pIds = {};
    prospectos.forEach((p) => { pIds[p.id] = true; });
    seguimientos = seguimientos.filter((s) => pIds[s.prospecto_id]);

    // Coordinador: él y sus asesores. Asesor: él y el coordinador que lo atiende.
    const uIds = {};
    uIds[user.id] = true;
    if (isCoord_(user)) {
      equipoRaw.forEach((u) => { if (u.coordinador_id === user.id) uIds[u.id] = true; });
    } else {
      if (user.coordinador_id) uIds[user.coordinador_id] = true;
      prospectos.forEach((p) => { uIds[coordIdDe_(p, equipoRaw)] = true; });
    }
    equipo = equipoRaw.filter((u) => uIds[u.id]).map((u) => {
      const copy = Object.assign({}, u);
      delete copy.pin_acceso;
      if (u.id !== user.id) delete copy.notas;
      return copy;
    });
  }

  return {
    ok: true,
    user: user,
    desarrollos: desarrollos,
    equipo: equipo,
    prospectos: prospectos,
    seguimientos: seguimientos,
    ventas: ventas,
    catalogos: readTable_(SHEETS.catalogos),
    synced_at: new Date().toISOString()
  };
}
