// Ejecuta el Code.gs real contra una hoja simulada: node tests/permisos.test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');

function nuevo() {
  const t = {
    Equipo: [['id', 'nombre', 'rol', 'coordinador_id', 'telefono', 'activo', 'pin_acceso', 'notas'],
      ['U1', 'Dir', 'Dirección / Admin', '', '', 'Sí', '1', ''], ['U2', 'CoA', 'Coordinador', '', '', 'Sí', '2', ''],
      ['U3', 'CoB', 'Coordinador', '', '', 'Sí', '3', ''], ['U4', 'AsA', 'Asesor', 'U2', '', 'Sí', '4', ''],
      ['U5', 'AsB', 'Asesor', 'U3', '', 'Sí', '5', ''], ['U6', 'Ger', 'Gerente Comercial', '', '', 'Sí', '6', ''],
      ['U7', 'Mae', 'Usuario maestro', '', '', 'Sí', '7', ''], ['U8', 'Suelto', 'Asesor', '', '', 'Sí', '8', ''],
      ['U9', 'Baja', 'Asesor', 'U2', '', 'No', '9', ''], ['U10', 'D1', 'Asesor', 'U2', '', 'Sí', '77', ''], ['U11', 'D2', 'Asesor', 'U3', '', 'Sí', '77', '']],
    Prospectos: [['id', 'nombre', 'etapa', 'coordinador_id', 'asesor_id', 'desarrollo_id', 'apoyo_solicitado', 'telefono'],
      ['P1', 'deA', 'Nuevo', 'U2', 'U4', 'D', '', ''], ['P2', 'deB', 'Nuevo', 'U3', 'U5', 'D', '', ''],
      ['P3', 'libre', 'Nuevo', '', '', 'D', '', ''], ['P4', 'viejoA', 'Nuevo', 'U2', 'U5', 'D', '', ''],
      ['P5', 'suelto', 'Nuevo', '', 'U8', 'D', '', ''], ['P6', 'soloCoA', 'Nuevo', 'U2', '', 'D', '', '']],
    Ventas: [['id', 'prospecto_id', 'cliente', 'coordinador_id', 'asesor_id', 'estatus_venta'], ['V1', 'P1', 'x', 'U2', 'U4', 'Apartado'], ['V2', 'P2', 'y', 'U3', 'U5', 'Apartado']],
    Seguimientos: [['id', 'prospecto_id', 'resumen'], ['S1', 'P1', 'a'], ['S2', 'P2', 'b']],
    Desarrollos: [['id', 'nombre'], ['D', 'Dev']], Catalogos: [['clave', 'valores', 'descripcion']]
  };
  const show = (v) => String(v).replace(/^'/, '');
  const sheet = (r) => ({
    getLastRow: () => r.length, getLastColumn: () => r[0].length, appendRow: (x) => r.push(x),
    getDataRange: () => ({ getDisplayValues: () => r.map((x) => x.map(show)) }),
    getRange: (a, b, n = 1, m = 1) => ({
      getDisplayValues: () => r.slice(a - 1, a - 1 + n).map((x) => x.slice(b - 1, b - 1 + m).map(show)),
      setValues: (v) => v.forEach((x, i) => { r[a - 1 + i] = x; }), setValue: (v) => { r[a - 1][b - 1] = v; }
    })
  });
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => (t[n] ? sheet(t[n]) : null) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, Utilities: { formatDate: () => '2026-01-01 10:00' },
    ContentService: { MimeType: {}, createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }) }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
  return { t, get: (pin) => ctx.doGet({ parameter: { action: 'bootstrap', pin } }), post: (pin, action, data) => ctx.doPost({ postData: { contents: JSON.stringify({ pin, action, data }) } }) };
}
const ids = (l) => l.map((x) => x.id).join();
let h = nuevo();
const ve = (pin, p, v, s, e) => { const r = h.get(pin); assert.deepStrictEqual([ids(r.prospectos), ids(r.ventas), ids(r.seguimientos), ids(r.equipo)], [p, v, s, e], 'PIN ' + pin); return r; };
const todos = 'U1,U2,U3,U4,U5,U6,U7,U8,U9,U10,U11';
['1', '6', '7'].forEach((pin) => ve(pin, 'P1,P2,P3,P4,P5,P6', 'V1,V2', 'S1,S2', todos));
const c = ve('2', 'P1,P6', 'V1', 'S1', 'U2,U4,U9,U10');
ve('3', 'P2,P4', 'V2', 'S2', 'U3,U5,U11');
const as = ve('4', 'P1', 'V1', 'S1', 'U2,U4');
ve('8', 'P5', '', '', 'U8');
[c, as].forEach((r) => assert(r.equipo.every((u) => !('pin_acceso' in u))));
['9', '77', 'nope', ''].forEach((pin) => assert.strictEqual(h.get(pin).ok, false, 'entrada ' + pin));

const no = (pin, action, data) => { const antes = JSON.stringify(h.t); assert.strictEqual(h.post(pin, action, data).ok, false, pin + ' ' + action + JSON.stringify(data)); assert.strictEqual(JSON.stringify(h.t), antes, 'no debe escribir'); };
const si = (pin, action, data) => { const r = h.post(pin, action, data); assert(r.ok, r.error); return r.result; };
['P2', 'P3'].forEach((p) => {
  ['4', '2'].forEach((pin) => {
    no(pin, 'saveProspecto', { id: p, nombre: 'robo' });
    no(pin, 'addSeguimiento', { prospecto_id: p, resumen: 'x' });
    no(pin, 'solicitarApoyo', { prospecto_id: p });
    no(pin, 'atenderApoyo', { prospecto_id: p });
    no(pin, 'saveVenta', { prospecto_id: p, estatus_venta: 'Apartado' });
  });
});
no('4', 'saveProspecto', { id: 'NOEXISTE', nombre: 'x' });
no('4', 'saveProspecto', { id: 'P1', etapa: 'Apartado' });
no('2', 'saveVenta', { id: 'V2', cliente: 'robo' });
no('2', 'saveProspecto', { id: 'P1', asesor_id: 'U5' });
no('2', 'saveVenta', { cliente: 'z', asesor_id: 'U5' });
['2', '4'].forEach((pin) => ['repartirTurno', 'saveUsuario', 'saveDesarrollo', 'saveCatalogo'].forEach((x) => no(pin, x, {})));
no('1', 'saveUsuario', { nombre: 'Dup', rol: 'Asesor', pin_acceso: '4' });

let r = si('4', 'saveProspecto', { id: 'P1', nombre: 'ok', asesor_id: 'U5', coordinador_id: 'U3' });
assert.deepStrictEqual([r.asesor_id, r.coordinador_id], ['U4', 'U2'], 'el asesor no reasigna');
r = si('4', 'saveProspecto', { nombre: '=Prospectos!B3', telefono: '+52 461', asesor_id: 'U5' });
assert.deepStrictEqual([r.asesor_id, r.coordinador_id], ['U4', 'U2']);
assert(h.t.Prospectos.at(-1)[1].startsWith("'="), 'sin fórmulas');
r = si('1', 'saveProspecto', { id: 'P3', asesor_id: 'U5', coordinador_id: 'U2' });
assert.strictEqual(r.coordinador_id, 'U3', 'coordinador según el asesor');
si('2', 'saveVenta', { prospecto_id: 'P1', cliente: 'n', asesor_id: 'U4', estatus_venta: 'Apartado' });
si('2', 'addSeguimiento', { prospecto_id: 'P1', resumen: 'ok' });
si('1', 'saveUsuario', { id: 'U4', coordinador_id: 'U3' });
assert(!ids(h.get('2').prospectos).includes('P1') && ids(h.get('3').prospectos).includes('P1'), 'cambia de equipo');
h = nuevo();
assert.strictEqual(si('1', 'repartirTurno', {}).asignados, 2);
console.log('OK: permisos correctos');
