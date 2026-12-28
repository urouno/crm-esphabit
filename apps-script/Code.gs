/**
 * CRM Esphabit — Puente Google Apps Script para CRM_Esphabit_BD
 *
 * Cómo instalarlo (una sola vez):
 * 1. Abre tu hoja de Google "CRM_Esphabit_BD".
 * 2. Menú Extensiones → Apps Script.
 * 3. Borra el código de ejemplo, pega todo este archivo y guarda.
 * 4. Clic en "Implementar" → "Nueva implementación" → Tipo: "Aplicación web".
 *    - Ejecutar como: "Yo"
 *    - Quién tiene acceso: "Cualquier persona" (la seguridad la controla el PIN de cada usuario en la pestaña Equipo)
 * 5. Copia la URL de la aplicación web y pégala en CRM Esphabit → Ajustes → Conexión Google Sheets.
 */

const SHEETS = {
  prospectos: 'Prospectos',
  seguimientos: 'Seguimientos',
  ventas: 'Ventas',
  desarrollos: 'Desarrollos',
  equipo: 'Equipo',
  catalogos: 'Catalogos'
};

const CRITICAL_STAGES = [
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
      return jsonOut({ ok: true, service: 'CRM Esphabit', time: new Date().toISOString() });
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
    } else if (action === 'saveVenta') {
      result = saveVenta_(user, body.data || {});
    } else if (action === 'saveDesarrollo') {
      assertAdmin_(user);
      result = upsertRow_(SHEETS.desarrollos, body.data || {}, 'DES');
    } else if (action === 'saveUsuario') {
      assertAdmin_(user);
      result = upsertRow_(SHEETS.equipo, body.data || {}, 'USR');
    } else if (action === 'repartirTurno') {
      assertCoordOrAdmin_(user);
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
  const rowArr = headers.map((h) => (merged[h] === undefined || merged[h] === null) ? '' : String(merged[h]));

  if (existingRowIdx > 0) {
    sh.getRange(existingRowIdx, 1, 1, lastCol).setValues([rowArr]);
  } else {
    sh.appendRow(rowArr);
  }
  return merged;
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

function authenticateByPin_(pin) {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return null;
  const equipo = readTable_(SHEETS.equipo);
  const found = equipo.find((u) => String(u.pin_acceso).trim() === cleanPin && String(u.activo).toLowerCase() !== 'no');
  if (!found) return null;
  const safe = Object.assign({}, found);
  delete safe.pin_acceso;
  return safe;
}

function isAdmin_(user) {
  return String(user.rol || '').indexOf('Admin') >= 0 || String(user.rol || '').indexOf('Dirección') >= 0;
}

function isCoord_(user) {
  return String(user.rol || '') === 'Coordinador';
}

function assertAdmin_(user) {
  if (!isAdmin_(user)) throw new Error('Solo Dirección / Admin puede realizar esta acción.');
}

function assertCoordOrAdmin_(user) {
  if (!isAdmin_(user) && !isCoord_(user)) {
    throw new Error('Solo Coordinador o Dirección puede realizar esta acción.');
  }
}

function saveProspecto_(user, data) {
  const all = readTable_(SHEETS.prospectos);
  const existing = data.id ? all.find((p) => p.id === data.id) : null;
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');

  // Reglas de rol para Asesor
  if (!isAdmin_(user) && !isCoord_(user)) {
    if (existing && existing.asesor_id && existing.asesor_id !== user.id) {
      throw new Error('Solo puedes editar prospectos asignados a ti.');
    }
    const newStage = data.etapa || (existing ? existing.etapa : 'Nuevo');
    const prevStage = existing ? existing.etapa : 'Nuevo';
    if (newStage !== prevStage && CRITICAL_STAGES.indexOf(newStage) >= 0) {
      throw new Error('Solo un Coordinador o Dirección puede mover a la etapa ' + newStage + '.');
    }
    if (!existing) {
      data.asesor_id = user.id;
      if (user.coordinador_id) data.coordinador_id = user.coordinador_id;
    }
  }

  if (!existing) {
    data.fecha_alta = data.fecha_alta || Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd');
    data.creado_por = user.nombre;
  }
  data.actualizado_el = now;

  const saved = upsertRow_(SHEETS.prospectos, data, 'PRO');

  // Si cambió de etapa, registrar en Seguimientos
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
  const all = readTable_(SHEETS.prospectos);
  const p = all.find((x) => x.id === data.prospecto_id);
  if (!p) throw new Error('Prospecto no encontrado.');

  if (!isAdmin_(user) && !isCoord_(user) && p.asesor_id !== user.id) {
    throw new Error('Solo puedes registrar seguimiento en tus prospectos asignados.');
  }

  const nextStage = data.etapa_nueva || p.etapa;
  if (nextStage !== p.etapa && !isAdmin_(user) && !isCoord_(user) && CRITICAL_STAGES.indexOf(nextStage) >= 0) {
    throw new Error('Solo un Coordinador o Dirección puede cambiar a ' + nextStage + '.');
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

function saveVenta_(user, data) {
  assertCoordOrAdmin_(user);
  const now = Utilities.formatDate(new Date(), 'America/Mexico_City', 'yyyy-MM-dd HH:mm');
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
      actualizado_el: now
    }, 'PRO');
  }
  return saved;
}

function repartirTurno_(user, data) {
  const equipo = readTable_(SHEETS.equipo).filter((u) => u.rol === 'Coordinador' && String(u.activo).toLowerCase() !== 'no');
  if (!equipo.length) throw new Error('No hay coordinadores activos para repartir.');
  const cat = readTable_(SHEETS.catalogos);
  const turnoRow = cat.find((c) => c.clave === 'turno_coordinador_idx');
  let idx = turnoRow ? parseInt(turnoRow.valores || '0', 10) : 0;
  if (isNaN(idx)) idx = 0;

  const prospectos = readTable_(SHEETS.prospectos);
  const sinAsignar = prospectos.filter((p) => !p.coordinador_id && p.etapa !== 'Perdido / Descartado' && (!data.desarrollo_id || data.desarrollo_id === 'ALL' || p.desarrollo_id === data.desarrollo_id));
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

  // Guardar nuevo índice
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const shCat = ss.getSheetByName(SHEETS.catalogos);
  if (shCat) {
    const vals = shCat.getDataRange().getDisplayValues();
    for (let i = 1; i < vals.length; i++) {
      if (vals[i][0] === 'turno_coordinador_idx') {
        shCat.getRange(i + 1, 2).setValue(String(idx % equipo.length));
        break;
      }
    }
  }
  return { asignados: assignedCount };
}

function buildBootstrapPayload_(user) {
  const desarrollos = readTable_(SHEETS.desarrollos);
  const equipoRaw = readTable_(SHEETS.equipo);
  const equipo = equipoRaw.map((u) => {
    const copy = Object.assign({}, u);
    if (!isAdmin_(user)) delete copy.pin_acceso;
    return copy;
  });

  let prospectos = readTable_(SHEETS.prospectos);
  let seguimientos = readTable_(SHEETS.seguimientos);
  let ventas = readTable_(SHEETS.ventas);

  if (isCoord_(user)) {
    const misAsesores = equipoRaw.filter((u) => u.coordinador_id === user.id).map((u) => u.id);
    prospectos = prospectos.filter((p) => p.coordinador_id === user.id || misAsesores.indexOf(p.asesor_id) >= 0);
    const pIds = {};
    prospectos.forEach((p) => { pIds[p.id] = true; });
    seguimientos = seguimientos.filter((s) => pIds[s.prospecto_id]);
    ventas = ventas.filter((v) => v.coordinador_id === user.id || misAsesores.indexOf(v.asesor_id) >= 0);
  } else if (!isAdmin_(user)) {
    // Asesor
    prospectos = prospectos.filter((p) => p.asesor_id === user.id);
    const pIds = {};
    prospectos.forEach((p) => { pIds[p.id] = true; });
    seguimientos = seguimientos.filter((s) => pIds[s.prospecto_id]);
    ventas = ventas.filter((v) => v.asesor_id === user.id);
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
