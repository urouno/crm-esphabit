/**
 * CRM Esphabit v2 — Interfaz por rol (Gerente / Coordinador / Asesor) y catálogos personalizables
 */
(function () {
  const S = window.CRMStore;

  const ui = {
    view: 'resumen',
    lastUserId: null,
    prospectsMode: 'tabla',
    ajustesTab: 'desarrollos',
    filters: {
      q: '',
      etapa: 'ALL',
      resp: 'ALL',
      origen: 'ALL',
      soloApoyo: false
    },
    drawerProspectId: null,
    searchTimer: null,
    toastTimer: null
  };

  // ---- Utilidades ----
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function norm(str) {
    return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function fmtMoney(val) {
    const n = Number(String(val || '').replace(/[^0-9.-]/g, ''));
    if (!n || isNaN(n)) return '—';
    return new Intl.NumberFormat('es-MX', {
      style: 'currency', currency: 'MXN', maximumFractionDigits: 0
    }).format(n);
  }

  function fmtPct(part, total) {
    if (!total) return '0%';
    return `${Math.round((part / total) * 100)}%`;
  }

  function fmtDateShort(iso) {
    if (!iso) return '—';
    const parts = String(iso).slice(0, 10).split('-');
    if (parts.length !== 3) return iso;
    const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const m = parseInt(parts[1], 10) - 1;
    const extra = String(iso).length > 10 ? ' · ' + String(iso).slice(11, 16) : '';
    return `${parseInt(parts[2], 10)} ${meses[m] || parts[1]}${extra}`;
  }

  function daysSince(iso) {
    if (!iso) return 0;
    const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d.getTime())) return 0;
    return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
  }

  function cleanPhone(tel) {
    const digits = String(tel || '').replace(/\D/g, '');
    return digits.length === 10 ? '52' + digits : digits;
  }

  function waUrl(tel, msg) {
    const num = cleanPhone(tel);
    if (!num) return '#';
    return `https://wa.me/${num}${msg ? '?text=' + encodeURIComponent(msg) : ''}`;
  }

  function initials(name) {
    const words = String(name || 'US').trim().split(/\s+/);
    return ((words[0]?.[0] || '') + (words[1]?.[0] || words[0]?.[1] || '')).toUpperCase();
  }

  function stageBadgeClass(etapa) {
    switch (etapa) {
      case 'Nuevo': return 'badge-info';
      case 'Contactado': return 'badge-neutral';
      case 'Precalificado':
      case 'Cita agendada':
      case 'En expediente': return 'badge-accent';
      case 'Apartado':
      case 'Escriturado': return 'badge-success';
      case 'Perdido / Descartado': return 'badge-danger';
      default: return 'badge-neutral';
    }
  }

  function ventaBadgeClass(estatus) {
    if (estatus === 'Escriturado') return 'badge-success';
    if (estatus === 'Cancelado') return 'badge-danger';
    if (estatus === 'Listo para firma') return 'badge-accent';
    return 'badge-info';
  }

  function califBadgeClass(calif) {
    if (calif === 'Alto') return 'badge-success';
    if (calif === 'Caliente') return 'badge-danger';
    if (calif === 'Medio' || calif === 'Tibio') return 'badge-accent';
    return 'badge-neutral';
  }

  function getDev(id) { return S.getState().data.desarrollos.find((d) => d.id === id) || null; }
  function getUser(id) { return S.getState().data.equipo.find((u) => u.id === id) || null; }
  function isOverdue(d) { return !!d && String(d).slice(0, 10) < S.nowDate(); }
  function isToday(d) { return !!d && String(d).slice(0, 10) === S.nowDate(); }

  // ---- Toast con Deshacer ----
  function showToast(message, opts) {
    const options = opts || {};
    const region = document.getElementById('toast-region');
    if (!region) return;
    region.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast' + (options.isError ? ' is-error' : '');
    el.innerHTML = `<span>${esc(message)}</span>`;
    if (options.undoFn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.textContent = 'Deshacer';
      let clicked = false;
      btn.addEventListener('click', async () => {
        if (clicked) return;
        clicked = true;
        btn.disabled = true;
        clearTimeout(ui.toastTimer);
        el.remove();
        try {
          await options.undoFn();
          showToast('Cambio deshecho.');
        } catch (err) {
          showToast(err.message || 'No se pudo deshacer.', { isError: true });
        }
      });
      el.appendChild(btn);
    }
    region.appendChild(el);
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => { el.remove(); }, options.duration || 6000);
  }

  function renderGlobalAlert() {
    const st = S.getState();
    const el = document.getElementById('global-alert');
    const title = document.getElementById('global-alert-title');
    const msg = document.getElementById('global-alert-msg');
    const act = document.getElementById('global-alert-action');
    if (st.syncError) {
      title.textContent = 'Sin sincronizar con Google Sheets:';
      msg.textContent = st.syncError;
      act.hidden = false;
      act.onclick = () => S.syncFromSheets();
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  // ---- Adaptación de navegación y pantalla de inicio según rol ----
  function syncRoleLanding() {
    const u = S.getState().currentUser;
    if (!u) return;
    if (ui.lastUserId !== u.id) {
      ui.lastUserId = u.id;
      ui.filters = { q: '', etapa: 'ALL', resp: 'ALL', origen: 'ALL', soloApoyo: false };
      if (S.isAsesor(u)) {
        ui.view = 'agenda'; // Asesor aterriza directo en su agenda funcional ("Mi día")
        ui.ajustesTab = 'conexion';
      } else {
        ui.view = 'resumen'; // Coordinador ("Mi equipo") o Gerente ("Dirección")
        ui.ajustesTab = S.isAdmin(u) ? 'desarrollos' : 'conexion';
      }
    }
  }

  function renderChrome() {
    syncRoleLanding();
    const st = S.getState();
    const u = st.currentUser;
    const devs = S.getVisibleDesarrollos();
    const asesor = S.isAsesor(u);
    const coord = S.isCoord(u);

    // Selector global de desarrollo
    const devSel = document.getElementById('select-desarrollo-global');
    const opts = [];
    if (devs.length > 1 || S.isAdmin(u)) {
      opts.push(`<option value="ALL"${st.devFilter === 'ALL' ? ' selected' : ''}>Todos los desarrollos (${devs.length})</option>`);
    }
    devs.forEach((d) => {
      opts.push(`<option value="${esc(d.id)}"${st.devFilter === d.id ? ' selected' : ''}>${esc(d.nombre)}</option>`);
    });
    devSel.innerHTML = opts.join('');
    if (devs.length === 1 && !S.isAdmin(u) && st.devFilter !== devs[0].id) {
      S.setDevFilter(devs[0].id);
    }

    // Estado de sincronización
    const pill = document.getElementById('sync-status-pill');
    const syncText = document.getElementById('sync-status-text');
    const demoTag = document.getElementById('demo-banner-tag');
    const btnSync = document.getElementById('btn-sync-now');

    pill.classList.remove('is-online', 'is-error');
    if (st.mode === 'sheets') {
      demoTag.hidden = true;
      btnSync.hidden = false;
      if (st.syncError) {
        pill.classList.add('is-error');
        syncText.textContent = 'Error al sincronizar';
      } else if (st.syncing) {
        syncText.textContent = 'Sincronizando…';
      } else {
        pill.classList.add('is-online');
        syncText.textContent = 'Conectado a Sheets';
      }
    } else {
      demoTag.hidden = false;
      btnSync.hidden = true;
      syncText.textContent = 'Modo demostración';
    }

    // Usuario actual
    if (u) {
      document.getElementById('user-avatar').textContent = initials(u.nombre);
      document.getElementById('mobile-profile-initials').textContent = initials(u.nombre);
      document.getElementById('user-name-label').textContent = u.nombre;
      document.getElementById('user-role-label').textContent = u.rol;
    }

    // Etiquetas y visibilidad de pestañas según rol
    const labels = asesor
      ? { resumen: 'Resumen', prospectos: 'Mis prospectos', agenda: 'Mi día', ventas: 'Ventas', ajustes: 'Ajustes' }
      : (coord
          ? { resumen: 'Mi equipo', prospectos: 'Cartera', agenda: 'Agenda', ventas: 'Ventas', ajustes: 'Ajustes' }
          : { resumen: 'Dirección', prospectos: 'Prospectos', agenda: 'Agenda', ventas: 'Ventas', ajustes: 'Ajustes' });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      const v = btn.getAttribute('data-view');
      const hideForAsesor = asesor && (v === 'resumen' || v === 'ventas');
      btn.hidden = hideForAsesor;
      const lbl = btn.querySelector('.nav-label') || btn.querySelector('span:last-child');
      if (lbl && labels[v]) lbl.textContent = labels[v];
      const active = v === ui.view;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    // Contadores laterales
    const pros = S.getVisibleProspectos();
    const activos = pros.filter((p) => !['Escriturado', 'Perdido / Descartado'].includes(p.etapa));
    const ventas = S.getVisibleVentas();
    const agendaUrgente = activos.filter((p) =>
      isOverdue(p.proximo_contacto) || isToday(p.proximo_contacto) || isToday(p.cita_fecha) || isOverdue(p.cita_fecha)
    );

    document.getElementById('nav-badge-prospectos').textContent = activos.length;
    document.getElementById('nav-badge-ventas').textContent = ventas.filter((v) => v.estatus_venta !== 'Cancelado').length;
    const badgeAgenda = document.getElementById('nav-badge-agenda');
    badgeAgenda.textContent = agendaUrgente.length;
    badgeAgenda.hidden = agendaUrgente.length === 0;

    // Tema
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    document.getElementById('icon-theme-sun').hidden = !isDark;
    document.getElementById('icon-theme-moon').hidden = isDark;

    renderGlobalAlert();
  }

  // ---- Vista 1A: Dirección / Gerente (Desempeño global + Clientes importantes + Ventas) ----
  function renderResumenGerente(root) {
    const st = S.getState();
    const pros = S.getVisibleProspectos();
    const ventas = S.getVisibleVentas();
    const total = pros.length;
    const activos = pros.filter((p) => !['Escriturado', 'Perdido / Descartado'].includes(p.etapa));
    const sinAsignar = pros.filter((p) => !p.coordinador_id && p.etapa !== 'Perdido / Descartado');
    const clientesImportantes = pros.filter((p) => ['Precalificado', 'En expediente', 'Apartado'].includes(p.etapa));
    const solicitudesApoyo = activos.filter((p) => p.apoyo_solicitado);
    const vencidos = activos.filter((p) => isOverdue(p.proximo_contacto) || isOverdue(p.cita_fecha));

    const ventasVigentes = ventas.filter((v) => v.estatus_venta !== 'Cancelado');
    const apartados = ventasVigentes.filter((v) => v.estatus_venta !== 'Escriturado');
    const escriturados = ventasVigentes.filter((v) => v.estatus_venta === 'Escriturado');
    const valorTotal = ventasVigentes.reduce((acc, v) => acc + (Number(String(v.precio_venta || 0).replace(/[^0-9.-]/g, '')) || 0), 0);

    const activeDev = st.devFilter !== 'ALL' ? getDev(st.devFilter) : null;
    const subtitle = activeDev
      ? `${activeDev.nombre} · Supervisión de coordinadores, clientes en cierre y ventas`
      : `Constructora Esphabit · Desempeño global de ${S.getVisibleDesarrollos().length} desarrollo${S.getVisibleDesarrollos().length === 1 ? '' : 's'}`;

    let alertsHtml = '';
    if (sinAsignar.length > 0) {
      alertsHtml += `
        <div class="action-banner">
          <div class="action-banner-text">
            <strong>${sinAsignar.length} prospecto${sinAsignar.length === 1 ? '' : 's'} nuevo${sinAsignar.length === 1 ? '' : 's'} sin coordinador asignado.</strong>
            Puedes repartirlos en orden equitativo entre los coordinadores activos.
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-dash-repartir">Repartir por turno</button>
        </div>
      `;
    }
    if (solicitudesApoyo.length > 0) {
      alertsHtml += `
        <div class="action-banner is-urgent">
          <div class="action-banner-text">
            <strong>${solicitudesApoyo.length} solicitud${solicitudesApoyo.length === 1 ? '' : 'es'} de trámite/apoyo pendiente${solicitudesApoyo.length === 1 ? '' : 's'}</strong>
            enviadas por asesores a sus coordinadores.
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-dash-apoyos">Ver solicitudes</button>
        </div>
      `;
    }

    // Desempeño por coordinador (con desglose de asesores, porcentajes y monto)
    const coords = st.data.equipo.filter((u) => u.rol === 'Coordinador' && String(u.activo).toLowerCase() !== 'no');
    const coordRows = coords.map((c) => {
      const misAsesores = st.data.equipo.filter((a) => a.coordinador_id === c.id && String(a.activo).toLowerCase() !== 'no');
      const misIds = misAsesores.map((a) => a.id);
      const list = pros.filter((p) => p.coordinador_id === c.id || misIds.includes(p.asesor_id));
      const vList = ventasVigentes.filter((v) => v.coordinador_id === c.id || misIds.includes(v.asesor_id));
      const enCierre = list.filter((p) => ['Precalificado', 'En expediente', 'Apartado'].includes(p.etapa)).length;
      const escri = vList.filter((v) => v.estatus_venta === 'Escriturado').length;
      const apart = vList.filter((v) => v.estatus_venta !== 'Escriturado').length;
      const monto = vList.reduce((acc, v) => acc + (Number(String(v.precio_venta || 0).replace(/[^0-9.-]/g, '')) || 0), 0);
      return `
        <tr>
          <td>
            <div class="cell-primary">${esc(c.nombre)}</div>
            <div class="cell-secondary">${misAsesores.length} asesor${misAsesores.length === 1 ? '' : 'es'} en equipo</div>
          </td>
          <td class="tabular"><strong>${list.length}</strong></td>
          <td class="tabular">${enCierre} <span class="cell-secondary">(${fmtPct(enCierre, list.length)})</span></td>
          <td class="tabular">${apart} apart. / <strong>${escri} escrit.</strong></td>
          <td class="tabular"><strong>${fmtPct(vList.length, list.length)}</strong></td>
          <td class="tabular"><strong>${fmtMoney(monto)}</strong></td>
        </tr>
      `;
    }).join('');

    // Clientes importantes en proceso de cierre
    const impRows = clientesImportantes.map((p) => {
      const coord = getUser(p.coordinador_id);
      const asesor = getUser(p.asesor_id);
      const dev = getDev(p.desarrollo_id);
      const dias = daysSince(p.fecha_alta);
      return `
        <tr class="is-clickable" data-open-prospect="${esc(p.id)}">
          <td>
            <div class="cell-primary">${esc(p.nombre)}</div>
            <div class="cell-secondary">${esc(dev?.nombre || '—')} · ${esc(p.unidad_interes || p.prototipo_interes || 'Sin unidad')}</div>
          </td>
          <td>
            <span class="badge ${stageBadgeClass(p.etapa)}"><span class="badge-dot"></span>${esc(p.etapa)}</span>
            ${p.apoyo_solicitado ? `<div class="cell-secondary" style="color:var(--acento-texto);font-weight:600;">Apoyo: ${esc(p.apoyo_solicitado)}</div>` : ''}
          </td>
          <td class="tabular">${esc(p.tipo_credito || '—')}<div class="cell-secondary">${p.monto_credito ? fmtMoney(p.monto_credito) : '—'}</div></td>
          <td>
            <div>${esc(coord ? coord.nombre : 'Sin asignar')}</div>
            ${asesor ? `<div class="cell-secondary">Asesor: ${esc(asesor.nombre)}</div>` : ''}
          </td>
          <td class="tabular">${dias} d<div class="cell-secondary">Act.: ${fmtDateShort(p.actualizado_el)}</div></td>
        </tr>
      `;
    }).join('');

    // Embudo y orígenes
    const etapas = S.getCatalogo('etapas');
    const funnelRows = etapas.map((etapa) => {
      const count = pros.filter((p) => p.etapa === etapa).length;
      const pct = total ? Math.round((count / total) * 100) : 0;
      let barClass = '';
      if (['Precalificado', 'Cita agendada', 'En expediente'].includes(etapa)) barClass = 'is-accent';
      else if (['Apartado', 'Escriturado'].includes(etapa)) barClass = 'is-success';
      else if (etapa === 'Perdido / Descartado') barClass = 'is-danger';
      return `
        <div class="funnel-row">
          <div class="funnel-label">${esc(etapa)}</div>
          <div class="funnel-bar-track"><div class="funnel-bar-fill ${barClass}" style="width:${Math.max(pct, count ? 4 : 0)}%"></div></div>
          <div class="funnel-metric"><strong>${count}</strong><span>(${pct}%)</span></div>
        </div>
      `;
    }).join('');

    const origMap = {};
    pros.forEach((p) => { const o = p.origen || 'Otro'; origMap[o] = (origMap[o] || 0) + 1; });
    const origHtml = Object.entries(origMap).sort((a, b) => b[1] - a[1]).map(([o, cnt]) => {
      const pct = total ? Math.round((cnt / total) * 100) : 0;
      return `
        <div class="funnel-row">
          <div class="funnel-label">${esc(o)}</div>
          <div class="funnel-bar-track"><div class="funnel-bar-fill is-accent" style="width:${Math.max(pct, 4)}%"></div></div>
          <div class="funnel-metric"><strong>${cnt}</strong><span>(${pct}%)</span></div>
        </div>
      `;
    }).join('');

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Panel de dirección comercial</h1>
          <p class="page-subtitle">${esc(subtitle)}</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-secondary" id="btn-dir-ventas">Ver ventas y escrituras</button>
        </div>
      </div>

      ${alertsHtml ? `<div class="action-banners">${alertsHtml}</div>` : ''}

      <section class="kpi-grid">
        <article class="kpi-card">
          <span class="kpi-label">Cartera activa</span>
          <div class="kpi-value">${activos.length}</div>
          <div class="kpi-context">De <strong>${total}</strong> totales (${fmtPct(activos.length, total)})</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Clientes importantes en cierre</span>
          <div class="kpi-value">${clientesImportantes.length}</div>
          <div class="kpi-context">${fmtPct(clientesImportantes.length, activos.length)} de la cartera activa ${vencidos.length ? `· ${vencidos.length} venc.` : ''}</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Apartados y escrituras</span>
          <div class="kpi-value">${ventasVigentes.length}</div>
          <div class="kpi-context is-positive"><strong>${fmtPct(ventasVigentes.length, total)}</strong> conversión · ${apartados.length} apart. / ${escriturados.length} escrit.</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Monto en ventas</span>
          <div class="kpi-value">${fmtMoney(valorTotal)}</div>
          <div class="kpi-context">Operaciones activas y escrituradas</div>
        </article>
      </section>

      <section class="card" style="margin-bottom:24px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Desempeño por coordinador y su equipo</h2>
            <p class="card-subtitle">Cartera total, avance a trámite/cierre, tasa de conversión y monto vendido</p>
          </div>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Coordinador / Equipo</th>
                <th>Cartera</th>
                <th>En cierre</th>
                <th>Apartados / Escrituras</th>
                <th>% Conversión</th>
                <th>Monto vendido</th>
              </tr>
            </thead>
            <tbody>${coordRows || '<tr><td colspan="6" class="cell-secondary">Sin coordinadores registrados.</td></tr>'}</tbody>
          </table>
        </div>
      </section>

      <section class="card" style="margin-bottom:24px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Clientes importantes en proceso de cierre</h2>
            <p class="card-subtitle">Prospectos en Precalificado, En expediente y Apartado — toca cualquiera para revisar su trámite</p>
          </div>
          <span class="badge badge-accent">${clientesImportantes.length} en cierre</span>
        </div>
        ${clientesImportantes.length ? `
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Cliente / Unidad</th>
                  <th>Etapa actual</th>
                  <th>Crédito / Monto</th>
                  <th>Coordinador / Asesor</th>
                  <th>Antigüedad</th>
                </tr>
              </thead>
              <tbody>${impRows}</tbody>
            </table>
          </div>
        ` : `<p class="cell-secondary">No hay clientes en etapas de precalificación, expediente o apartado en este filtro.</p>`}
      </section>

      <div class="grid-dashboard">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Embudo comercial</h2>
              <p class="card-subtitle">Distribución por etapa con porcentajes</p>
            </div>
          </div>
          <div class="funnel-list">${funnelRows}</div>
        </section>
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Origen de prospectos</h2>
              <p class="card-subtitle">Participación por canal de captación</p>
            </div>
          </div>
          <div class="funnel-list">${origHtml || '<p class="cell-secondary">Sin datos aún.</p>'}</div>
        </section>
      </div>
    `;

    root.querySelector('#btn-dir-ventas')?.addEventListener('click', () => navigate('ventas'));
    root.querySelector('#btn-dash-repartir')?.addEventListener('click', handleRepartirTurno);
    root.querySelector('#btn-dash-apoyos')?.addEventListener('click', () => {
      ui.filters.soloApoyo = true;
      navigate('prospectos');
    });
    root.querySelectorAll('[data-open-prospect]').forEach((el) => {
      el.addEventListener('click', () => openProspectDrawer(el.getAttribute('data-open-prospect')));
    });
  }

  // ---- Vista 1B: Coordinador (Cartera centralizada de su equipo + Bandeja de trámites) ----
  function renderResumenCoordinador(root) {
    const st = S.getState();
    const me = st.currentUser;
    const pros = S.getVisibleProspectos();
    const ventas = S.getVisibleVentas().filter((v) => v.estatus_venta !== 'Cancelado');
    const activos = pros.filter((p) => !['Escriturado', 'Perdido / Descartado'].includes(p.etapa));
    const apoyos = activos.filter((p) => p.apoyo_solicitado);
    const enTramite = activos.filter((p) => ['Precalificado', 'En expediente', 'Apartado'].includes(p.etapa));
    const misAsesores = S.getMyAsesores(me.id);

    const apoyosHtml = apoyos.length
      ? apoyos.map((p) => {
          const asesor = getUser(p.asesor_id);
          return `
            <article class="agenda-item" style="border-left:4px solid var(--acento);">
              <div class="agenda-item-main">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-accent">${esc(p.apoyo_solicitado)}</span>
                  <span class="cell-primary">${esc(p.nombre)}</span>
                  <span class="badge ${stageBadgeClass(p.etapa)}">${esc(p.etapa)}</span>
                </div>
                <div class="cell-secondary">
                  Asesor: <strong>${esc(asesor ? asesor.nombre : 'Directo')}</strong> · ${esc(p.apoyo_nota || 'Sin nota adicional')}
                </div>
              </div>
              <div class="agenda-item-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-open-prospect="${esc(p.id)}">Ver ficha</button>
                <button type="button" class="btn btn-primary btn-sm" data-atender-apoyo="${esc(p.id)}">Atender trámite</button>
              </div>
            </article>
          `;
        }).join('')
      : `<p class="cell-secondary">No tienes solicitudes de apoyo pendientes de tus asesores.</p>`;

    // Tarjetas de los asesores de su equipo
    const asesoresCards = misAsesores.map((a) => {
      const aPros = pros.filter((p) => p.asesor_id === a.id);
      const aActivos = aPros.filter((p) => !['Escriturado', 'Perdido / Descartado'].includes(p.etapa));
      const aVenc = aActivos.filter((p) => isOverdue(p.proximo_contacto) || isOverdue(p.cita_fecha));
      const aCierre = aPros.filter((p) => ['Apartado', 'Escriturado'].includes(p.etapa));
      const aApoyos = aActivos.filter((p) => p.apoyo_solicitado).length;
      return `
        <article class="asesor-card">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div>
              <div class="cell-primary">${esc(a.nombre)}</div>
              <div class="cell-secondary">${esc(a.telefono || 'Asesor comercial')}</div>
            </div>
            ${aApoyos ? `<span class="badge badge-accent">${aApoyos} trámite${aApoyos === 1 ? '' : 's'}</span>` : ''}
          </div>
          <div class="asesor-stats">
            <div><div class="asesor-stat-num">${aActivos.length}</div><div class="asesor-stat-lbl">Activos</div></div>
            <div><div class="asesor-stat-num" style="${aVenc.length ? 'color:var(--peligro);' : ''}">${aVenc.length}</div><div class="asesor-stat-lbl">Vencidos</div></div>
            <div><div class="asesor-stat-num" style="color:var(--exito);">${aCierre.length}</div><div class="asesor-stat-lbl">Cierres</div></div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-ver-asesor="${esc(a.id)}">Ver cartera del asesor</button>
        </article>
      `;
    }).join('');

    const etapas = S.getCatalogo('etapas');
    const funnelRows = etapas.map((etapa) => {
      const count = pros.filter((p) => p.etapa === etapa).length;
      const pct = pros.length ? Math.round((count / pros.length) * 100) : 0;
      let barClass = '';
      if (['Precalificado', 'Cita agendada', 'En expediente'].includes(etapa)) barClass = 'is-accent';
      else if (['Apartado', 'Escriturado'].includes(etapa)) barClass = 'is-success';
      else if (etapa === 'Perdido / Descartado') barClass = 'is-danger';
      return `
        <div class="funnel-row">
          <div class="funnel-label">${esc(etapa)}</div>
          <div class="funnel-bar-track"><div class="funnel-bar-fill ${barClass}" style="width:${Math.max(pct, count ? 4 : 0)}%"></div></div>
          <div class="funnel-metric"><strong>${count}</strong><span>(${pct}%)</span></div>
        </div>
      `;
    }).join('');

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Cartera de mi equipo</h1>
          <p class="page-subtitle">Base centralizada de ${esc(me.nombre)} · ${misAsesores.length} asesor${misAsesores.length === 1 ? '' : 'es'} a cargo</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-secondary" id="btn-coord-cartera">Ver cartera completa</button>
        </div>
      </div>

      <section class="kpi-grid">
        <article class="kpi-card">
          <span class="kpi-label">Cartera activa del equipo</span>
          <div class="kpi-value">${activos.length}</div>
          <div class="kpi-context">De <strong>${pros.length}</strong> totales (${fmtPct(activos.length, pros.length)})</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Trámites / apoyos pendientes</span>
          <div class="kpi-value">${apoyos.length}</div>
          <div class="kpi-context ${apoyos.length ? 'is-alert' : ''}">${apoyos.length ? 'Solicitados por tus asesores' : 'Todo al día'}</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">En trámite o cierre</span>
          <div class="kpi-value">${enTramite.length}</div>
          <div class="kpi-context">Precalificados, expediente y apartado</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Ventas de mi equipo</span>
          <div class="kpi-value">${ventas.length}</div>
          <div class="kpi-context is-positive"><strong>${fmtPct(ventas.length, pros.length)}</strong> conversión</div>
        </article>
      </section>

      <section class="card" style="margin-bottom:24px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Bandeja de apoyos y trámites solicitados</h2>
            <p class="card-subtitle">Cuando tus asesores solicitan precalificación, revisión de expediente o apoyo en cierre aparece aquí</p>
          </div>
          <span class="badge ${apoyos.length ? 'badge-accent' : 'badge-neutral'}">${apoyos.length} pendiente${apoyos.length === 1 ? '' : 's'}</span>
        </div>
        <div class="agenda-list">${apoyosHtml}</div>
      </section>

      <div class="card-header" style="margin-bottom:12px;">
        <div>
          <h2 class="card-title">Mis asesores de ventas (${misAsesores.length})</h2>
          <p class="card-subtitle">Toca un asesor para revisar su cartera completa y estatus</p>
        </div>
      </div>
      ${misAsesores.length ? `<div class="asesor-cards">${asesoresCards}</div>` : `<div class="role-notice" style="margin-bottom:24px;">Aún no tienes asesores asignados en Ajustes → Equipo. Todos los prospectos se muestran bajo tu atención directa.</div>`}

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Estatus general de mi cartera</h2>
            <p class="card-subtitle">Avance del equipo completo por etapa</p>
          </div>
        </div>
        <div class="funnel-list">${funnelRows}</div>
      </section>
    `;

    root.querySelector('#btn-coord-cartera')?.addEventListener('click', () => {
      ui.filters.resp = 'ALL';
      ui.filters.soloApoyo = false;
      navigate('prospectos');
    });
    root.querySelectorAll('[data-ver-asesor]').forEach((b) => {
      b.addEventListener('click', () => {
        ui.filters.resp = b.getAttribute('data-ver-asesor');
        ui.filters.soloApoyo = false;
        navigate('prospectos');
      });
    });
    root.querySelectorAll('[data-open-prospect]').forEach((b) => {
      b.addEventListener('click', () => openProspectDrawer(b.getAttribute('data-open-prospect')));
    });
    root.querySelectorAll('[data-atender-apoyo]').forEach((b) => {
      b.addEventListener('click', () => openAtenderApoyoModal(b.getAttribute('data-atender-apoyo')));
    });
  }

  function renderResumen(root) {
    if (S.isCoord()) return renderResumenCoordinador(root);
    return renderResumenGerente(root);
  }

  // ---- Vista 2: Prospectos / Cartera ----
  function getFilteredProspectos() {
    const f = ui.filters;
    const q = norm(f.q);
    return S.getVisibleProspectos().filter((p) => {
      if (f.etapa !== 'ALL' && p.etapa !== f.etapa) return false;
      if (f.origen !== 'ALL' && p.origen !== f.origen) return false;
      if (f.soloApoyo && !p.apoyo_solicitado) return false;
      if (f.resp !== 'ALL') {
        if (f.resp === 'UNASSIGNED') {
          if (p.coordinador_id) return false;
        } else if (p.coordinador_id !== f.resp && p.asesor_id !== f.resp) {
          return false;
        }
      }
      if (q) {
        const dev = getDev(p.desarrollo_id);
        const hay = norm([
          p.id, p.nombre, p.telefono, p.empresa_trabajo,
          p.unidad_interes, p.prototipo_interes, p.notas, p.apoyo_solicitado, dev?.nombre
        ].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderProspectos(root) {
    const st = S.getState();
    const list = getFilteredProspectos();
    const allVis = S.getVisibleProspectos();
    const sinAsignarCount = allVis.filter((p) => !p.coordinador_id && p.etapa !== 'Perdido / Descartado').length;
    const apoyosCount = allVis.filter((p) => p.apoyo_solicitado).length;
    const showDevCol = st.devFilter === 'ALL' && S.getVisibleDesarrollos().length > 1;
    const etapas = S.getCatalogo('etapas');
    const origenes = S.getCatalogo('origenes');

    // En filtro responsable: Admin ve todo el equipo; Coordinador ve a sí mismo + sus asesores
    let teamList = [];
    if (S.isAdmin()) {
      teamList = st.data.equipo.filter((u) => ['Coordinador', 'Asesor'].includes(u.rol) && String(u.activo).toLowerCase() !== 'no');
    } else if (S.isCoord()) {
      teamList = [st.currentUser].concat(S.getMyAsesores());
    }
    const teamOpts = teamList
      .map((u) => `<option value="${esc(u.id)}"${ui.filters.resp === u.id ? ' selected' : ''}>${esc(u.nombre)} (${esc(u.rol)})</option>`)
      .join('');

    let bodyHtml = '';
    if (list.length === 0) {
      bodyHtml = `
        <div class="empty-state">
          <h3>Sin prospectos con estos filtros</h3>
          <p>Ajusta la búsqueda o registra un nuevo prospecto para comenzar su seguimiento.</p>
          <div style="display:flex; gap:10px; margin-top:6px;">
            <button type="button" class="btn btn-secondary" id="btn-limpiar-filtros">Limpiar filtros</button>
            <button type="button" class="btn btn-primary" id="btn-empty-nuevo">Nuevo prospecto</button>
          </div>
        </div>
      `;
    } else if (ui.prospectsMode === 'tablero') {
      const cols = etapas.map((etapa) => {
        const items = list.filter((p) => p.etapa === etapa);
        const cards = items.map((p) => {
          const coord = getUser(p.coordinador_id);
          const asesor = getUser(p.asesor_id);
          const respName = asesor ? asesor.nombre : (coord ? coord.nombre : 'Sin asignar');
          const overdue = isOverdue(p.proximo_contacto) && !['Escriturado', 'Perdido / Descartado'].includes(p.etapa);
          return `
            <article class="board-card" data-open-prospect="${esc(p.id)}" tabindex="0">
              <div style="display:flex; justify-content:space-between; gap:6px; align-items:flex-start;">
                <div class="cell-primary">${esc(p.nombre)}</div>
                <span class="badge ${califBadgeClass(p.calificacion)}">${esc(p.calificacion || 'Sin definir')}</span>
              </div>
              ${p.apoyo_solicitado ? `<span class="badge badge-accent" style="align-self:flex-start;">Apoyo: ${esc(p.apoyo_solicitado)}</span>` : ''}
              <div class="cell-secondary">${esc(p.telefono)} · ${esc(p.origen)}</div>
              <div class="cell-secondary">${esc(p.tipo_credito || 'Por definir')}${p.monto_credito ? ' · ' + fmtMoney(p.monto_credito) : ''}</div>
              <div class="board-card-foot">
                <span>${esc(respName)}</span>
                <span style="${overdue ? 'color:var(--peligro);font-weight:600;' : ''}">${p.proximo_contacto ? fmtDateShort(p.proximo_contacto) : 'Sin fecha'}</span>
              </div>
            </article>
          `;
        }).join('');
        return `
          <div class="board-col">
            <div class="board-col-head">
              <span class="board-col-title">${esc(etapa)}</span>
              <span class="board-count tabular">${items.length}</span>
            </div>
            ${cards || '<div class="cell-secondary" style="padding:8px 4px;">Sin prospectos</div>'}
          </div>
        `;
      }).join('');
      bodyHtml = `<div class="board-scroll">${cols}</div>`;
    } else {
      const rowsHtml = list.map((p) => {
        const dev = getDev(p.desarrollo_id);
        const coord = getUser(p.coordinador_id);
        const asesor = getUser(p.asesor_id);
        const overdue = isOverdue(p.proximo_contacto) && !['Escriturado', 'Perdido / Descartado'].includes(p.etapa);
        const today = isToday(p.proximo_contacto);
        return `
          <tr class="is-clickable" data-open-prospect="${esc(p.id)}">
            <td>
              <div class="cell-primary">${esc(p.nombre)}</div>
              <div class="cell-secondary">${esc(p.telefono)} · ${esc(p.id)}</div>
            </td>
            ${showDevCol ? `<td><span style="display:inline-flex;align-items:center;gap:6px;"><span class="dev-dot" style="background:${esc(dev?.color_acento || '#B68E50')}"></span>${esc(dev?.nombre || '—')}</span></td>` : ''}
            <td>
              <span class="badge ${stageBadgeClass(p.etapa)}"><span class="badge-dot"></span>${esc(p.etapa)}</span>
              ${p.apoyo_solicitado
                ? `<div class="cell-secondary" style="color:var(--acento-texto);font-weight:600;">Trámite: ${esc(p.apoyo_solicitado)}</div>`
                : `<div class="cell-secondary">${esc(p.calificacion || 'Sin definir')}</div>`}
            </td>
            <td>
              <div>${esc(p.tipo_credito || 'Por definir')}</div>
              <div class="cell-secondary tabular">${p.monto_credito ? fmtMoney(p.monto_credito) : (p.prototipo_interes || '—')}</div>
            </td>
            <td>
              <div>${esc(asesor ? asesor.nombre : (coord ? coord.nombre : 'Sin asignar'))}</div>
              ${asesor && coord ? `<div class="cell-secondary">Coord.: ${esc(coord.nombre)}</div>` : ''}
            </td>
            <td>
              <div class="cell-secondary" style="${overdue ? 'color:var(--peligro);font-weight:600;' : (today ? 'color:var(--acento-texto);font-weight:600;' : '')}">
                ${p.proximo_contacto ? (overdue ? 'Vencido · ' : (today ? 'Hoy · ' : '')) + fmtDateShort(p.proximo_contacto) : 'Sin agendar'}
              </div>
              <div class="cell-secondary">${esc(p.origen || '—')}</div>
            </td>
            <td>
              <div class="cell-actions">
                <a href="${esc(waUrl(p.telefono))}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm" data-stop-prop="1">WhatsApp</a>
              </div>
            </td>
          </tr>
        `;
      }).join('');

      const cardsHtml = list.map((p) => {
        const coord = getUser(p.coordinador_id);
        const asesor = getUser(p.asesor_id);
        const overdue = isOverdue(p.proximo_contacto) && !['Escriturado', 'Perdido / Descartado'].includes(p.etapa);
        return `
          <article class="prospect-card" data-open-prospect="${esc(p.id)}">
            <div class="prospect-card-top">
              <div>
                <div class="cell-primary">${esc(p.nombre)}</div>
                <div class="cell-secondary">${esc(p.telefono)} · ${esc(p.origen)}</div>
              </div>
              <span class="badge ${stageBadgeClass(p.etapa)}"><span class="badge-dot"></span>${esc(p.etapa)}</span>
            </div>
            ${p.apoyo_solicitado ? `<span class="badge badge-accent" style="align-self:flex-start;">Apoyo: ${esc(p.apoyo_solicitado)}</span>` : ''}
            <div class="prospect-card-meta">
              <span>${esc(p.tipo_credito || 'Por definir')}${p.monto_credito ? ' · ' + fmtMoney(p.monto_credito) : ''}</span>
              <span>Resp.: ${esc(asesor ? asesor.nombre : (coord ? coord.nombre : 'Sin asignar'))}</span>
              <span style="${overdue ? 'color:var(--peligro);font-weight:600;' : ''}">Próx.: ${p.proximo_contacto ? fmtDateShort(p.proximo_contacto) : 'Sin agendar'}</span>
            </div>
          </article>
        `;
      }).join('');

      bodyHtml = `
        <div class="table-card has-mobile-cards">
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Prospecto</th>
                  ${showDevCol ? '<th>Desarrollo</th>' : ''}
                  <th>Etapa / Trámite</th>
                  <th>Crédito / Interés</th>
                  <th>Asesor / Coord.</th>
                  <th>Seguimiento</th>
                  <th style="text-align:right;">Acción</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
        <div class="mobile-cards">${cardsHtml}</div>
      `;
    }

    const title = S.isAsesor() ? 'Mis prospectos' : (S.isCoord() ? 'Cartera del equipo' : 'Prospectos');

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${title}</h1>
          <p class="page-subtitle">Mostrando ${list.length} de ${allVis.length} prospectos</p>
        </div>
        <div class="page-actions">
          ${sinAsignarCount > 0 && S.isAdmin() ? `<button type="button" class="btn btn-secondary" id="btn-pros-repartir">Repartir por turno (${sinAsignarCount})</button>` : ''}
          <div class="segmented" role="group" aria-label="Modo de visualización">
            <button type="button" data-pmode="tabla" class="${ui.prospectsMode === 'tabla' ? 'is-active' : ''}">Tabla</button>
            <button type="button" data-pmode="tablero" class="${ui.prospectsMode === 'tablero' ? 'is-active' : ''}">Tablero</button>
          </div>
        </div>
      </div>

      <div class="toolbar">
        <div class="toolbar-filters">
          <div class="search-box">
            <svg class="search-box-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="search" id="input-search-pros" placeholder="Buscar nombre, teléfono, empresa…" value="${esc(ui.filters.q)}" aria-label="Buscar prospectos">
            ${ui.filters.q ? `<button type="button" class="search-clear" id="btn-clear-search" aria-label="Borrar búsqueda">✕</button>` : ''}
          </div>

          <select class="filter-select" id="filter-etapa" aria-label="Filtrar por etapa">
            <option value="ALL">Todas las etapas</option>
            ${etapas.map((e) => `<option value="${esc(e)}"${ui.filters.etapa === e ? ' selected' : ''}>${esc(e)}</option>`).join('')}
          </select>

          ${!S.isAsesor() ? `
            <select class="filter-select" id="filter-resp" aria-label="Filtrar por responsable">
              <option value="ALL">${S.isCoord() ? 'Todo mi equipo' : 'Todo el equipo'}</option>
              ${S.isAdmin() ? `<option value="UNASSIGNED"${ui.filters.resp === 'UNASSIGNED' ? ' selected' : ''}>Sin asignar</option>` : ''}
              ${teamOpts}
            </select>
          ` : ''}

          <select class="filter-select" id="filter-origen" aria-label="Filtrar por origen">
            <option value="ALL">Todos los orígenes</option>
            ${origenes.map((o) => `<option value="${esc(o)}"${ui.filters.origen === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}
          </select>

          ${!S.isAsesor() && apoyosCount > 0 ? `
            <button type="button" class="choice-pill ${ui.filters.soloApoyo ? 'is-selected' : ''}" id="btn-toggle-apoyo">
              Apoyo solicitado (${apoyosCount})
            </button>
          ` : ''}
        </div>
      </div>

      ${bodyHtml}
    `;

    const searchEl = root.querySelector('#input-search-pros');
    searchEl?.addEventListener('input', (e) => {
      const val = e.target.value;
      clearTimeout(ui.searchTimer);
      ui.searchTimer = setTimeout(() => {
        ui.filters.q = val;
        renderActiveView();
        const nextInput = document.getElementById('input-search-pros');
        if (nextInput) { nextInput.focus(); nextInput.setSelectionRange(val.length, val.length); }
      }, 180);
    });
    root.querySelector('#btn-clear-search')?.addEventListener('click', () => { ui.filters.q = ''; renderActiveView(); });
    root.querySelector('#filter-etapa')?.addEventListener('change', (e) => { ui.filters.etapa = e.target.value; renderActiveView(); });
    root.querySelector('#filter-resp')?.addEventListener('change', (e) => { ui.filters.resp = e.target.value; renderActiveView(); });
    root.querySelector('#filter-origen')?.addEventListener('change', (e) => { ui.filters.origen = e.target.value; renderActiveView(); });
    root.querySelector('#btn-toggle-apoyo')?.addEventListener('click', () => { ui.filters.soloApoyo = !ui.filters.soloApoyo; renderActiveView(); });
    root.querySelectorAll('[data-pmode]').forEach((b) => {
      b.addEventListener('click', () => { ui.prospectsMode = b.getAttribute('data-pmode'); renderActiveView(); });
    });
    root.querySelector('#btn-pros-repartir')?.addEventListener('click', handleRepartirTurno);
    root.querySelector('#btn-limpiar-filtros')?.addEventListener('click', () => {
      ui.filters = { q: '', etapa: 'ALL', resp: 'ALL', origen: 'ALL', soloApoyo: false };
      renderActiveView();
    });
    root.querySelector('#btn-empty-nuevo')?.addEventListener('click', () => openProspectModal(null));
    root.querySelectorAll('[data-open-prospect]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-stop-prop]')) return;
        openProspectDrawer(el.getAttribute('data-open-prospect'));
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProspectDrawer(el.getAttribute('data-open-prospect')); }
      });
    });
  }

  // ---- Vista 3: Agenda funcional ("Mi día" para Asesor / Agenda del equipo) ----
  function renderAgenda(root) {
    const today = S.nowDate();
    const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const activos = S.getVisibleProspectos().filter((p) => !['Escriturado', 'Perdido / Descartado'].includes(p.etapa));
    const isAsesor = S.isAsesor();
    const me = S.getState().currentUser;
    const miCoord = me?.coordinador_id ? getUser(me.coordinador_id) : null;

    const items = [];
    activos.forEach((p) => {
      if (p.cita_fecha && !['Realizada', 'No asistió', 'Sin cita'].includes(p.cita_estatus)) {
        items.push({ kind: 'Cita', date: p.cita_fecha, day: p.cita_fecha.slice(0, 10), prospecto: p });
      }
      if (p.proximo_contacto) {
        items.push({ kind: 'Seguimiento', date: p.proximo_contacto, day: p.proximo_contacto.slice(0, 10), prospecto: p });
      }
    });
    items.sort((a, b) => a.date.localeCompare(b.date));

    const vencidos = items.filter((i) => i.day < today);
    const hoyList = items.filter((i) => i.day === today);
    const proximos = items.filter((i) => i.day > today && i.day <= in7);

    const kpisAsesor = isAsesor ? `
      <section class="kpi-grid kpi-grid-3">
        <article class="kpi-card">
          <span class="kpi-label">Pendientes vencidos</span>
          <div class="kpi-value" style="${vencidos.length ? 'color:var(--peligro);' : ''}">${vencidos.length}</div>
          <div class="kpi-context">${vencidos.length ? 'Contactar primero hoy' : 'Sin atrasos'}</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Para hoy</span>
          <div class="kpi-value">${hoyList.length}</div>
          <div class="kpi-context">Citas y seguimientos programados</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Mis prospectos activos</span>
          <div class="kpi-value">${activos.length}</div>
          <div class="kpi-context">${miCoord ? `Coordinador: ${esc(miCoord.nombre)}` : 'Seguimiento directo'}</div>
        </article>
      </section>
    ` : '';

    const renderGroup = (title, list, isOverdueGroup) => {
      if (!list.length) return '';
      return `
        <section class="agenda-group">
          <h2 class="agenda-group-title">
            <span>${esc(title)}</span>
            <span class="badge ${isOverdueGroup ? 'badge-danger' : 'badge-neutral'}">${list.length}</span>
          </h2>
          <div class="agenda-list">
            ${list.map((item) => {
              const p = item.prospecto;
              const coord = getUser(p.coordinador_id);
              const asesor = getUser(p.asesor_id);
              return `
                <article class="agenda-item ${isOverdueGroup ? 'is-overdue' : ''}">
                  <div class="agenda-item-main">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                      <span class="badge ${item.kind === 'Cita' ? 'badge-accent' : 'badge-info'}">${esc(item.kind)}</span>
                      <span class="cell-primary">${esc(p.nombre)}</span>
                      <span class="cell-secondary">${esc(fmtDateShort(item.date))}</span>
                    </div>
                    <div class="cell-secondary">
                      ${esc(p.etapa)} · ${esc(p.telefono)}${!isAsesor ? ' · Resp.: ' + esc(asesor ? asesor.nombre : (coord ? coord.nombre : 'Sin asignar')) : ''}
                    </div>
                  </div>
                  <div class="agenda-item-actions">
                    <a href="${esc(waUrl(p.telefono))}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm">WhatsApp</a>
                    <a href="tel:${esc(cleanPhone(p.telefono))}" class="btn btn-secondary btn-sm">Llamar</a>
                    <button type="button" class="btn btn-primary btn-sm" data-open-prospect="${esc(p.id)}">Registrar avance</button>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </section>
      `;
    };

    const empty = !vencidos.length && !hoyList.length && !proximos.length;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${isAsesor ? 'Mi día · Agenda de seguimiento' : 'Agenda comercial'}</h1>
          <p class="page-subtitle">${isAsesor ? 'Tus llamadas, mensajes y citas ordenados por prioridad para dar seguimiento a tus clientes' : 'Citas y seguimientos programados para los próximos 7 días'}</p>
        </div>
        ${isAsesor ? `<div class="page-actions"><button type="button" class="btn btn-secondary" id="btn-asesor-todos">Ver todos mis prospectos</button></div>` : ''}
      </div>

      ${kpisAsesor}

      ${empty ? `
        <div class="empty-state">
          <h3>Sin pendientes próximos</h3>
          <p>No tienes citas ni seguimientos vencidos o programados para los siguientes 7 días.</p>
          <button type="button" class="btn btn-primary" id="btn-agenda-ir-pros">Ver mis prospectos</button>
        </div>
      ` : `
        ${renderGroup('Vencidos', vencidos, true)}
        ${renderGroup('Para hoy', hoyList, false)}
        ${renderGroup('Próximos 7 días', proximos, false)}
      `}
    `;

    root.querySelector('#btn-asesor-todos')?.addEventListener('click', () => navigate('prospectos'));
    root.querySelector('#btn-agenda-ir-pros')?.addEventListener('click', () => navigate('prospectos'));
    root.querySelectorAll('[data-open-prospect]').forEach((b) => {
      b.addEventListener('click', () => openProspectDrawer(b.getAttribute('data-open-prospect')));
    });
  }

  // ---- Vista 4: Ventas (Apartados y Escrituras) ----
  function renderVentas(root) {
    const ventas = S.getVisibleVentas();
    const vigentes = ventas.filter((v) => v.estatus_venta !== 'Cancelado');
    const apartados = vigentes.filter((v) => v.estatus_venta !== 'Escriturado');
    const escriturados = vigentes.filter((v) => v.estatus_venta === 'Escriturado');
    const valorTotal = vigentes.reduce((sum, v) => sum + (Number(String(v.precio_venta || 0).replace(/[^0-9.-]/g, '')) || 0), 0);

    const rowsHtml = ventas.map((v) => {
      const dev = getDev(v.desarrollo_id);
      const coord = getUser(v.coordinador_id);
      const asesor = getUser(v.asesor_id);
      return `
        <tr class="${S.canManageVentas() ? 'is-clickable' : ''}" data-edit-venta="${esc(v.id)}">
          <td>
            <div class="cell-primary">${esc(v.cliente)}</div>
            <div class="cell-secondary">${esc(v.id)} · ${esc(v.telefono)}</div>
          </td>
          <td>
            <div>${esc(dev?.nombre || '—')}</div>
            <div class="cell-secondary">${esc(v.unidad || v.prototipo || '—')}</div>
          </td>
          <td>
            <span class="badge ${ventaBadgeClass(v.estatus_venta)}"><span class="badge-dot"></span>${esc(v.estatus_venta)}</span>
            <div class="cell-secondary">${esc(v.tipo_credito || '—')}</div>
          </td>
          <td class="tabular">
            <div class="cell-primary">${fmtMoney(v.precio_venta)}</div>
            <div class="cell-secondary">Apartado: ${fmtMoney(v.monto_apartado)}</div>
          </td>
          <td>
            <div>${esc(coord?.nombre || '—')}</div>
            <div class="cell-secondary">${asesor ? 'Asesor: ' + esc(asesor.nombre) : esc(v.origen || '—')}</div>
          </td>
          <td>
            <div class="cell-secondary">Apart.: ${fmtDateShort(v.fecha_apartado)}</div>
            <div class="cell-secondary">Escrit.: ${fmtDateShort(v.fecha_escritura)}</div>
          </td>
        </tr>
      `;
    }).join('');

    const cardsHtml = ventas.map((v) => `
      <article class="prospect-card" data-edit-venta="${esc(v.id)}">
        <div class="prospect-card-top">
          <div>
            <div class="cell-primary">${esc(v.cliente)}</div>
            <div class="cell-secondary">${esc(v.unidad || v.prototipo || '—')} · ${esc(v.tipo_credito)}</div>
          </div>
          <span class="badge ${ventaBadgeClass(v.estatus_venta)}"><span class="badge-dot"></span>${esc(v.estatus_venta)}</span>
        </div>
        <div class="prospect-card-meta">
          <strong class="tabular">${fmtMoney(v.precio_venta)}</strong>
          <span>Apartado: ${fmtDateShort(v.fecha_apartado)}</span>
          ${v.fecha_escritura ? `<span>Escritura: ${fmtDateShort(v.fecha_escritura)}</span>` : ''}
        </div>
      </article>
    `).join('');

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Ventas y escrituras</h1>
          <p class="page-subtitle">Control de apartados, trámite de crédito y escrituración</p>
        </div>
        <div class="page-actions">
          ${S.canManageVentas() ? `<button type="button" class="btn btn-primary" id="btn-nueva-venta">Registrar venta</button>` : ''}
        </div>
      </div>

      <section class="kpi-grid">
        <article class="kpi-card">
          <span class="kpi-label">Operaciones vigentes</span>
          <div class="kpi-value">${vigentes.length}</div>
          <div class="kpi-context">${ventas.length - vigentes.length} cancelada${ventas.length - vigentes.length === 1 ? '' : 's'}</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">En apartado / trámite</span>
          <div class="kpi-value">${apartados.length}</div>
          <div class="kpi-context">${fmtPct(apartados.length, vigentes.length)} de las vigentes</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Escrituradas</span>
          <div class="kpi-value">${escriturados.length}</div>
          <div class="kpi-context is-positive">${fmtPct(escriturados.length, vigentes.length)} tasa de escrituración</div>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Monto total</span>
          <div class="kpi-value">${fmtMoney(valorTotal)}</div>
          <div class="kpi-context">Suma de operaciones vigentes</div>
        </article>
      </section>

      ${ventas.length === 0 ? `
        <div class="empty-state">
          <h3>Aún no hay ventas registradas</h3>
          <p>Cuando un prospecto realice su apartado, regístralo aquí o directamente desde su ficha.</p>
          ${S.canManageVentas() ? `<button type="button" class="btn btn-primary" id="btn-empty-venta">Registrar primera venta</button>` : ''}
        </div>
      ` : `
        <div class="table-card has-mobile-cards">
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Desarrollo / Unidad</th>
                  <th>Estatus / Crédito</th>
                  <th>Monto</th>
                  <th>Coordinador / Asesor</th>
                  <th>Fechas</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
        <div class="mobile-cards">${cardsHtml}</div>
      `}
    `;

    root.querySelector('#btn-nueva-venta')?.addEventListener('click', () => openVentaModal(null, null));
    root.querySelector('#btn-empty-venta')?.addEventListener('click', () => openVentaModal(null, null));
    if (S.canManageVentas()) {
      root.querySelectorAll('[data-edit-venta]').forEach((el) => {
        el.addEventListener('click', () => {
          const v = S.getState().data.ventas.find((x) => x.id === el.getAttribute('data-edit-venta'));
          if (v) openVentaModal(v, null);
        });
      });
    }
  }

  // ---- Vista 5: Ajustes (Desarrollos, Equipo, Catálogos personalizables y Google Sheets) ----
  function renderAjustes(root) {
    const st = S.getState();
    const isAdmin = S.canManageSettings();
    if (!isAdmin && ui.ajustesTab !== 'conexion') {
      ui.ajustesTab = 'conexion';
    }

    let tabHtml = '';
    if (ui.ajustesTab === 'desarrollos') {
      const cards = st.data.desarrollos.map((d) => {
        const count = st.data.prospectos.filter((p) => p.desarrollo_id === d.id).length;
        return `
          <article class="dev-card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
              <div style="display:flex; align-items:center; gap:10px;">
                <span class="dev-dot" style="background:${esc(d.color_acento || '#B68E50')}"></span>
                <div>
                  <h3 style="font-size:17px;">${esc(d.nombre)}</h3>
                  <div class="cell-secondary">${esc(d.tipo || 'Vivienda')} · ${esc(d.id)}</div>
                </div>
              </div>
              <span class="badge ${d.estatus === 'Activo' ? 'badge-success' : 'badge-neutral'}">${esc(d.estatus || 'Activo')}</span>
            </div>
            <div class="cell-secondary">${esc(d.ubicacion || 'Sin ubicación')}</div>
            <div class="detail-grid" style="padding-top:6px;">
              <div><div class="detail-kv-label">Precio desde</div><div class="detail-kv-val tabular">${fmtMoney(d.precio_desde)}</div></div>
              <div><div class="detail-kv-label">Prospectos</div><div class="detail-kv-val tabular">${count}</div></div>
            </div>
            <div class="cell-secondary"><strong>Prototipos:</strong> ${esc(String(d.prototipos || '—').replace(/\|/g, ' · '))}</div>
            <div style="margin-top:auto; padding-top:8px;"><button type="button" class="btn btn-secondary btn-sm" data-edit-dev="${esc(d.id)}">Editar desarrollo</button></div>
          </article>
        `;
      }).join('');

      tabHtml = `
        <div class="card-header">
          <div>
            <h2 class="card-title">Desarrollos de Esphabit</h2>
            <p class="card-subtitle">Agrega nuevos fraccionamientos o proyectos sin modificar el sistema</p>
          </div>
          <button type="button" class="btn btn-primary" id="btn-nuevo-dev">Agregar desarrollo</button>
        </div>
        <div class="dev-cards">${cards}</div>
      `;
    } else if (ui.ajustesTab === 'equipo') {
      const rows = st.data.equipo.map((u) => {
        const jefe = u.coordinador_id ? getUser(u.coordinador_id) : null;
        return `
          <tr>
            <td>
              <div class="cell-primary">${esc(u.nombre)}</div>
              <div class="cell-secondary">${esc(u.telefono || u.correo || u.id)}</div>
            </td>
            <td><span class="badge ${u.rol.includes('Admin') ? 'badge-info' : (u.rol === 'Coordinador' ? 'badge-accent' : 'badge-neutral')}">${esc(u.rol)}</span></td>
            <td>${esc(jefe ? jefe.nombre : '—')}</td>
            <td>${esc(u.desarrollos || 'Todos')}</td>
            <td><span class="badge ${String(u.activo).toLowerCase() !== 'no' ? 'badge-success' : 'badge-danger'}">${String(u.activo).toLowerCase() !== 'no' ? 'Activo' : 'Inactivo'}</span></td>
            <td style="text-align:right;"><button type="button" class="btn btn-secondary btn-sm" data-edit-user="${esc(u.id)}">Editar</button></td>
          </tr>
        `;
      }).join('');

      tabHtml = `
        <div class="card-header">
          <div>
            <h2 class="card-title">Equipo y jerarquía comercial</h2>
            <p class="card-subtitle">Cada Coordinador puede tener varios Asesores vinculados en la columna «Reporta a»</p>
          </div>
          <button type="button" class="btn btn-primary" id="btn-nuevo-user">Agregar miembro</button>
        </div>
        <div class="table-card">
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Persona</th>
                  <th>Rol</th>
                  <th>Reporta a (Coordinador)</th>
                  <th>Desarrollos</th>
                  <th>Estatus</th>
                  <th style="text-align:right;">Acción</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `;
    } else if (ui.ajustesTab === 'catalogos') {
      const editableCats = [
        { clave: 'origenes', titulo: 'Canales de captación / orígenes', ayuda: 'Dónde llega cada prospecto (ej. Meta Ads WhatsApp, Referido, Guardia, Cambaceo).' },
        { clave: 'tipos_credito', titulo: 'Tipos de crédito y pago', ayuda: 'Esquemas aceptados en tus desarrollos (Infonavit, Fovissste, Bancario, Contado…).' },
        { clave: 'motivos_perdida', titulo: 'Motivos de pérdida o descarte', ayuda: 'Razones estandarizadas para analizar por qué se caen oportunidades.' },
        { clave: 'estatus_venta', titulo: 'Estatus de cierre y escrituración', ayuda: 'Pasos que controla el coordinador y gerencia después del apartado.' }
      ];
      tabHtml = `
        <div class="card-header">
          <div>
            <h2 class="card-title">Catálogos personalizables</h2>
            <p class="card-subtitle">Agrega o quita opciones aquí y se guardan automáticamente en la pestaña Catalogos de Google Sheets</p>
          </div>
        </div>
        <div class="grid-2">
          ${editableCats.map((cat) => {
            const vals = S.getCatalogo(cat.clave);
            return `
              <section class="card" data-cat-card="${esc(cat.clave)}">
                <h3 class="card-title" style="margin-bottom:4px;">${esc(cat.titulo)}</h3>
                <p class="card-subtitle" style="margin-bottom:14px;">${esc(cat.ayuda)}</p>
                <div class="chip-list">
                  ${vals.map((v) => `
                    <span class="chip-tag">
                      <span>${esc(v)}</span>
                      <button type="button" class="chip-remove" data-cat-del="${esc(cat.clave)}" data-cat-val="${esc(v)}" aria-label="Quitar ${esc(v)}">✕</button>
                    </span>
                  `).join('')}
                </div>
                <form class="catalog-add-row" data-cat-add="${esc(cat.clave)}">
                  <input type="text" placeholder="Nueva opción…" required aria-label="Agregar opción en ${esc(cat.titulo)}">
                  <button type="submit" class="btn btn-secondary btn-sm">Agregar</button>
                </form>
              </section>
            `;
          }).join('')}
        </div>
      `;
    } else {
      const connected = st.mode === 'sheets';
      tabHtml = `
        <div class="grid-2">
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Conexión con Google Sheets</h2>
                <p class="card-subtitle">${connected ? 'Sincronizando en vivo con CRM_Esphabit_BD' : 'Actualmente usando datos ficticios de demostración'}</p>
              </div>
              <span class="badge ${connected ? 'badge-success' : 'badge-accent'}">${connected ? 'Conectado' : 'Demostración'}</span>
            </div>

            <form id="form-sheets-connect" class="form-stack">
              <div class="field">
                <label for="cfg-sheets-url">URL de la aplicación web (Google Apps Script)</label>
                <input type="url" id="cfg-sheets-url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(st.sheetsUrl)}" required>
                <span class="field-help">Se obtiene al implementar apps-script/Code.gs en tu hoja CRM_Esphabit_BD.</span>
              </div>
              <div class="field">
                <label for="cfg-sheets-pin">Tu PIN de acceso (pestaña Equipo)</label>
                <input type="password" inputmode="numeric" id="cfg-sheets-pin" placeholder="Ej. 1000" value="${esc(st.sheetsPin)}" required>
                <span class="field-help">Identifica tu perfil (Dirección, Coordinador o Asesor) de forma segura.</span>
              </div>
              <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button type="submit" class="btn btn-primary" id="btn-connect-sheets">${connected ? 'Actualizar conexión' : 'Conectar con Google Sheets'}</button>
                ${connected ? `<button type="button" class="btn btn-secondary" id="btn-to-demo">Volver a demostración</button>` : ''}
              </div>
            </form>
          </section>

          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Respaldos y utilidades</h2>
                <p class="card-subtitle">Descarga tus tablas en CSV compatibles con Excel o Google Sheets</p>
              </div>
            </div>
            <div class="form-stack">
              <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary" id="btn-export-pros">Descargar prospectos (CSV)</button>
                ${!S.isAsesor() ? `<button type="button" class="btn btn-secondary" id="btn-export-ventas">Descargar ventas (CSV)</button>` : ''}
              </div>
              ${!connected ? `
                <div class="role-notice">
                  <strong>Modo demostración activo:</strong> prueba los 3 perfiles (Gerencia, Coordinador y Asesor) con el botón de cambio de perfil.
                  <div style="margin-top:10px;">
                    <button type="button" class="btn btn-secondary btn-sm" id="btn-reset-demo">Restaurar datos de ejemplo</button>
                  </div>
                </div>
              ` : ''}
            </div>
          </section>
        </div>
      `;
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Ajustes</h1>
          <p class="page-subtitle">${isAdmin ? 'Personaliza desarrollos, equipo, catálogos y conexión con Google Sheets' : 'Conexión con Google Sheets y respaldo de tus datos'}</p>
        </div>
      </div>

      <div class="tabs-bar" role="tablist">
        ${isAdmin ? `
          <button type="button" class="tab-btn ${ui.ajustesTab === 'desarrollos' ? 'is-active' : ''}" data-atab="desarrollos" role="tab">Desarrollos</button>
          <button type="button" class="tab-btn ${ui.ajustesTab === 'equipo' ? 'is-active' : ''}" data-atab="equipo" role="tab">Equipo y roles</button>
          <button type="button" class="tab-btn ${ui.ajustesTab === 'catalogos' ? 'is-active' : ''}" data-atab="catalogos" role="tab">Catálogos</button>
        ` : ''}
        <button type="button" class="tab-btn ${ui.ajustesTab === 'conexion' ? 'is-active' : ''}" data-atab="conexion" role="tab">Google Sheets y respaldos</button>
      </div>

      ${tabHtml}
    `;

    root.querySelectorAll('[data-atab]').forEach((b) => {
      b.addEventListener('click', () => { ui.ajustesTab = b.getAttribute('data-atab'); renderActiveView(); });
    });
    root.querySelector('#btn-nuevo-dev')?.addEventListener('click', () => openDevModal(null));
    root.querySelectorAll('[data-edit-dev]').forEach((b) => {
      b.addEventListener('click', () => openDevModal(getDev(b.getAttribute('data-edit-dev'))));
    });
    root.querySelector('#btn-nuevo-user')?.addEventListener('click', () => openUserModal(null));
    root.querySelectorAll('[data-edit-user]').forEach((b) => {
      b.addEventListener('click', () => openUserModal(getUser(b.getAttribute('data-edit-user'))));
    });

    // Editor de catálogos
    root.querySelectorAll('[data-cat-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const clave = btn.getAttribute('data-cat-del');
        const val = btn.getAttribute('data-cat-val');
        const next = S.getCatalogo(clave).filter((x) => x !== val);
        try {
          await S.saveCatalogo(clave, next);
          showToast(`Se quitó "${val}".`);
        } catch (err) {
          showToast(err.message || 'No se pudo actualizar.', { isError: true });
        }
      });
    });
    root.querySelectorAll('[data-cat-add]').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const clave = form.getAttribute('data-cat-add');
        const inp = form.querySelector('input');
        const nuevo = inp.value.trim();
        if (!nuevo) return;
        const cur = S.getCatalogo(clave);
        if (cur.some((x) => norm(x) === norm(nuevo))) {
          showToast('Esa opción ya existe.');
          return;
        }
        try {
          await S.saveCatalogo(clave, cur.concat([nuevo]));
          inp.value = '';
          showToast(`Se agregó "${nuevo}".`);
        } catch (err) {
          showToast(err.message || 'No se pudo agregar.', { isError: true });
        }
      });
    });

    root.querySelector('#form-sheets-connect')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = root.querySelector('#btn-connect-sheets');
      const url = root.querySelector('#cfg-sheets-url').value.trim();
      const pin = root.querySelector('#cfg-sheets-pin').value.trim();
      btn.disabled = true;
      btn.textContent = 'Conectando…';
      try {
        await S.connectSheets(url, pin);
        showToast('Conectado a Google Sheets correctamente.');
      } catch (err) {
        showToast(err.message || 'No se pudo conectar.', { isError: true });
      } finally {
        btn.disabled = false;
        renderActiveView();
      }
    });
    root.querySelector('#btn-to-demo')?.addEventListener('click', () => { S.switchToDemo(false); showToast('Cambiaste a Modo demostración.'); });
    root.querySelector('#btn-reset-demo')?.addEventListener('click', () => { S.switchToDemo(true); showToast('Datos de demostración restaurados.'); });
    root.querySelector('#btn-export-pros')?.addEventListener('click', () => exportCSV('prospectos_esphabit.csv', S.getVisibleProspectos()));
    root.querySelector('#btn-export-ventas')?.addEventListener('click', () => exportCSV('ventas_esphabit.csv', S.getVisibleVentas()));
  }

  // ---- Drawer: Ficha de Prospecto ----
  function openProspectDrawer(id) {
    ui.drawerProspectId = id;
    renderDrawerContent();
    document.getElementById('drawer-backdrop').hidden = false;
    document.getElementById('drawer').hidden = false;
  }

  function closeDrawer() {
    ui.drawerProspectId = null;
    document.getElementById('drawer-backdrop').hidden = true;
    document.getElementById('drawer').hidden = true;
  }

  function renderDrawerContent() {
    if (!ui.drawerProspectId) return;
    const st = S.getState();
    const p = st.data.prospectos.find((x) => x.id === ui.drawerProspectId);
    if (!p) { closeDrawer(); return; }

    const dev = getDev(p.desarrollo_id);
    const coord = getUser(p.coordinador_id);
    const asesor = getUser(p.asesor_id);
    const segs = st.data.seguimientos.filter((s) => s.prospecto_id === p.id);
    const canCrit = S.canEditCriticalStage();
    const etapas = S.getCatalogo('etapas');
    const criticas = S.getCatalogo('etapas_criticas');

    document.getElementById('drawer-kicker').textContent = `${p.id} · ${dev ? dev.nombre : 'Sin desarrollo'}`;
    document.getElementById('drawer-title').textContent = p.nombre;

    const stagePills = etapas.map((et) => {
      const selected = p.etapa === et;
      const locked = !canCrit && criticas.includes(et) && !selected;
      return `<button type="button" class="choice-pill ${selected ? 'is-selected' : ''}" data-stage-pick="${esc(et)}" ${locked ? 'disabled title="Solo Coordinador o Gerencia"' : ''}>${esc(et)}</button>`;
    }).join('');

    const segStageOpts = etapas.map((et) => {
      const locked = !canCrit && criticas.includes(et) && et !== p.etapa;
      return `<option value="${esc(et)}"${et === p.etapa ? ' selected' : ''}${locked ? ' disabled' : ''}>${esc(et)}${locked ? ' (solo Coord./Dir.)' : ''}</option>`;
    }).join('');

    const apoyoBanner = p.apoyo_solicitado ? `
      <div class="apoyo-box">
        <div class="apoyo-box-title">Trámite / apoyo solicitado: ${esc(p.apoyo_solicitado)}</div>
        ${p.apoyo_nota ? `<div class="apoyo-box-note">${esc(p.apoyo_nota)}</div>` : ''}
        ${S.canManageVentas() ? `<div><button type="button" class="btn btn-primary btn-sm" id="btn-drawer-atender-apoyo">Atender trámite y avanzar</button></div>` : `<div class="cell-secondary">Tu coordinador verá esta solicitud en su bandeja de trámites.</div>`}
      </div>
    ` : '';

    const body = document.getElementById('drawer-body');
    body.innerHTML = `
      ${apoyoBanner}

      <div class="quick-contact-bar">
        <a href="${esc(waUrl(p.telefono, `Hola ${p.nombre.split(' ')[0]}, te saludo de ${dev ? dev.nombre : 'Esphabit'} para dar seguimiento a tu interés en vivienda.`))}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm">WhatsApp</a>
        <a href="tel:${esc(cleanPhone(p.telefono))}" class="btn btn-secondary btn-sm">Llamar</a>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-drawer-edit">Editar ficha</button>
        ${S.isAsesor() && !p.apoyo_solicitado ? `<button type="button" class="btn btn-primary btn-sm" id="btn-drawer-pedir-apoyo">Pedir apoyo al coordinador</button>` : ''}
        ${S.canManageVentas() ? `<button type="button" class="btn btn-primary btn-sm" id="btn-drawer-venta">Registrar apartado / venta</button>` : ''}
      </div>

      <section class="detail-section">
        <h3 class="detail-section-title">Etapa del proceso</h3>
        <div class="choice-pills">${stagePills}</div>
        ${!canCrit ? `<div class="role-notice">Como <strong>Asesor</strong> llevas el contacto y citas. Para avanzar a <em>Precalificado, En expediente, Apartado o Escriturado</em>, usa «Pedir apoyo al coordinador».</div>` : ''}
      </section>

      <section class="detail-section">
        <h3 class="detail-section-title">Datos del prospecto</h3>
        <div class="detail-grid">
          <div><div class="detail-kv-label">Teléfono</div><div class="detail-kv-val tabular">${esc(p.telefono || '—')}</div></div>
          <div><div class="detail-kv-label">Origen</div><div class="detail-kv-val">${esc(p.origen || '—')}</div></div>
          <div><div class="detail-kv-label">Coordinador</div><div class="detail-kv-val">${esc(coord ? coord.nombre : 'Sin asignar')}</div></div>
          <div><div class="detail-kv-label">Asesor</div><div class="detail-kv-val">${esc(asesor ? asesor.nombre : '—')}</div></div>
          <div><div class="detail-kv-label">Crédito / Monto</div><div class="detail-kv-val tabular">${esc(p.tipo_credito || '—')}${p.monto_credito ? ' · ' + fmtMoney(p.monto_credito) : ''}</div></div>
          <div><div class="detail-kv-label">Prototipo / Unidad</div><div class="detail-kv-val">${esc([p.prototipo_interes, p.unidad_interes].filter(Boolean).join(' · ') || '—')}</div></div>
          <div><div class="detail-kv-label">Empresa / Precalificación</div><div class="detail-kv-val">${esc(p.empresa_trabajo || '—')} · ${esc(p.nss_capturado || 'Sin confirmar')}</div></div>
          <div><div class="detail-kv-label">Cita</div><div class="detail-kv-val">${p.cita_fecha ? esc(fmtDateShort(p.cita_fecha) + ' (' + p.cita_estatus + ')') : 'Sin cita'}</div></div>
        </div>
        ${p.notas ? `<div class="role-notice" style="margin-top:12px;"><strong>Notas:</strong> ${esc(p.notas)}</div>` : ''}
      </section>

      <section class="detail-section">
        <h3 class="detail-section-title">Registrar seguimiento</h3>
        <form id="form-quick-seg" class="form-stack">
          <div class="form-row">
            <div class="field">
              <label for="seg-tipo">Tipo de contacto</label>
              <select id="seg-tipo">${S.TIPOS_SEGUIMIENTO.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select>
            </div>
            <div class="field">
              <label for="seg-etapa">Etapa después del contacto</label>
              <select id="seg-etapa">${segStageOpts}</select>
            </div>
          </div>
          <div class="field">
            <label for="seg-resumen">Qué pasó o qué acordaron</label>
            <textarea id="seg-resumen" placeholder="Ej. Confirmó interés en planta baja; mandará foto de su INE mañana." required></textarea>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="seg-prox">Próximo seguimiento</label>
              <input type="date" id="seg-prox" value="${esc(p.proximo_contacto || '')}">
            </div>
            <div class="field">
              <label for="seg-cita-fecha">Fecha y hora de cita (opcional)</label>
              <input type="datetime-local" id="seg-cita-fecha" value="${esc(p.cita_fecha ? p.cita_fecha.replace(' ', 'T') : '')}">
            </div>
          </div>
          <div style="display:flex; justify-content:flex-end;">
            <button type="submit" class="btn btn-primary" id="btn-save-seg">Guardar seguimiento</button>
          </div>
        </form>
      </section>

      <section class="detail-section">
        <h3 class="detail-section-title">Bitácora (${segs.length})</h3>
        ${segs.length ? `
          <div class="timeline">
            ${segs.map((s) => `
              <div class="timeline-item">
                <div class="timeline-head">
                  <strong>${esc(s.tipo)} · ${esc(s.usuario_nombre)}</strong>
                  <span>${esc(s.fecha_hora)}</span>
                </div>
                <div class="timeline-body">${esc(s.resumen)}</div>
                ${s.etapa_anterior && s.etapa_nueva && s.etapa_anterior !== s.etapa_nueva
                  ? `<div class="cell-secondary" style="margin-top:4px;">${esc(s.etapa_anterior)} → <strong>${esc(s.etapa_nueva)}</strong></div>` : ''}
              </div>
            `).join('')}
          </div>
        ` : `<p class="cell-secondary">Aún no hay seguimientos anotados en este prospecto.</p>`}
      </section>
    `;

    body.querySelectorAll('[data-stage-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextStage = btn.getAttribute('data-stage-pick');
        if (nextStage === p.etapa) return;
        const prevStage = p.etapa;
        try {
          await S.saveProspecto({ id: p.id, etapa: nextStage }, `Cambio rápido de etapa a ${nextStage}`);
          renderDrawerContent();
          showToast(`Etapa cambiada a "${nextStage}".`, {
            undoFn: async () => {
              await S.saveProspecto({ id: p.id, etapa: prevStage }, `Revertido a ${prevStage}`);
              renderDrawerContent();
            }
          });
        } catch (err) {
          showToast(err.message || 'No se pudo actualizar la etapa.', { isError: true });
        }
      });
    });

    body.querySelector('#btn-drawer-edit')?.addEventListener('click', () => openProspectModal(p));
    body.querySelector('#btn-drawer-pedir-apoyo')?.addEventListener('click', () => openSolicitarApoyoModal(p));
    body.querySelector('#btn-drawer-atender-apoyo')?.addEventListener('click', () => openAtenderApoyoModal(p.id));
    body.querySelector('#btn-drawer-venta')?.addEventListener('click', () => {
      const existingVenta = S.getState().data.ventas.find((v) => v.prospecto_id === p.id);
      openVentaModal(existingVenta || null, p);
    });

    body.querySelector('#form-quick-seg')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = body.querySelector('#btn-save-seg');
      const resumen = body.querySelector('#seg-resumen').value.trim();
      if (!resumen) return;
      const citaRaw = body.querySelector('#seg-cita-fecha').value;
      btn.disabled = true;
      btn.textContent = 'Guardando…';
      try {
        await S.addSeguimiento({
          prospecto_id: p.id,
          tipo: body.querySelector('#seg-tipo').value,
          etapa_nueva: body.querySelector('#seg-etapa').value,
          resumen,
          proximo_contacto: body.querySelector('#seg-prox').value,
          cita_fecha: citaRaw ? citaRaw.replace('T', ' ') : p.cita_fecha,
          cita_estatus: citaRaw ? 'Agendada' : p.cita_estatus
        });
        showToast('Seguimiento guardado.');
        renderDrawerContent();
      } catch (err) {
        showToast(err.message || 'Error al guardar seguimiento.', { isError: true });
        btn.disabled = false;
        btn.textContent = 'Guardar seguimiento';
      }
    });
  }

  // ---- Modales ----
  function openModal(title, htmlContent, opts) {
    const modal = document.getElementById('modal');
    modal.classList.remove('modal-prospect');
    if (opts && opts.modalClass) modal.classList.add(opts.modalClass);
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = htmlContent;
    document.getElementById('modal-backdrop').hidden = false;
    modal.hidden = false;
  }

  function closeModal() {
    const modal = document.getElementById('modal');
    document.getElementById('modal-backdrop').hidden = true;
    modal.hidden = true;
    modal.classList.remove('modal-prospect');
  }

  function openSolicitarApoyoModal(p) {
    openModal(`Solicitar apoyo · ${p.nombre}`, `
      <form id="form-pedir-apoyo" class="form-stack">
        <div class="field">
          <label for="ap-motivo">Qué trámite o apoyo necesitas</label>
          <select id="ap-motivo">
            ${S.MOTIVOS_APOYO.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="ap-nota">Detalle para tu coordinador</label>
          <textarea id="ap-nota" placeholder="Ej. Ya envió NSS y foto del INE, quiere confirmar si alcanza para 54 m²." required></textarea>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-send-apoyo">Enviar solicitud</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
    document.getElementById('form-pedir-apoyo').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-send-apoyo');
      btn.disabled = true;
      btn.textContent = 'Enviando…';
      try {
        await S.solicitarApoyo(p.id, document.getElementById('ap-motivo').value, document.getElementById('ap-nota').value.trim());
        closeModal();
        showToast('Solicitud enviada a tu coordinador.');
        if (ui.drawerProspectId === p.id) renderDrawerContent();
      } catch (err) {
        showToast(err.message || 'No se pudo enviar.', { isError: true });
        btn.disabled = false;
        btn.textContent = 'Enviar solicitud';
      }
    });
  }

  function openAtenderApoyoModal(prospectoId) {
    const p = S.getState().data.prospectos.find((x) => x.id === prospectoId);
    if (!p) return;
    const etapas = S.getCatalogo('etapas');
    openModal(`Atender trámite · ${p.nombre}`, `
      <div class="role-notice" style="margin-bottom:14px;">
        <strong>Solicitud:</strong> ${esc(p.apoyo_solicitado)}<br>
        ${esc(p.apoyo_nota || '')}
      </div>
      <form id="form-atender-apoyo" class="form-stack">
        <div class="field">
          <label for="at-etapa">Nueva etapa del prospecto</label>
          <select id="at-etapa">
            ${etapas.map((et) => `<option value="${esc(et)}"${et === p.etapa ? ' selected' : ''}>${esc(et)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="at-resp">Resultado o respuesta para el asesor</label>
          <textarea id="at-resp" placeholder="Ej. Precalificación confirmada por $760,000. Agendar visita para firma de apartado." required></textarea>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-done-apoyo">Guardar y marcar atendido</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
    document.getElementById('form-atender-apoyo').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-done-apoyo');
      btn.disabled = true;
      btn.textContent = 'Guardando…';
      try {
        await S.atenderApoyo(p.id, document.getElementById('at-resp').value.trim(), document.getElementById('at-etapa').value);
        closeModal();
        showToast('Trámite atendido y registrado en bitácora.');
        if (ui.drawerProspectId === p.id) renderDrawerContent();
      } catch (err) {
        showToast(err.message || 'No se pudo guardar.', { isError: true });
        btn.disabled = false;
        btn.textContent = 'Guardar y marcar atendido';
      }
    });
  }

  // ---- Helpers para captura rápida de prospectos ----
  function formatPhoneMX(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length > 10 && digits.startsWith('52')) {
      const rest = digits.slice(2, 12);
      if (rest.length <= 2) return `+52 ${rest}`;
      if (rest.length <= 6) return `+52 ${rest.slice(0, 2)} ${rest.slice(2)}`;
      return `+52 ${rest.slice(0, 2)} ${rest.slice(2, 6)} ${rest.slice(6, 10)}`;
    }
    const d = digits.slice(0, 10);
    if (d.length <= 2) return d;
    if (d.length <= 6) return `${d.slice(0, 2)} ${d.slice(2)}`;
    return `${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6, 10)}`;
  }

  function phoneKey10(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
  }

  function formatMoneyInput(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    return '$' + Number(digits).toLocaleString('es-MX');
  }

  function parseMoneyDigits(raw) {
    return String(raw || '').replace(/\D/g, '');
  }

  function dateOffsetISO(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function detectIntegrationOrigin(origenes) {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const raw = params.get('origen') || params.get('utm_source') || params.get('source') || params.get('ref') || '';
      const hasFb = params.has('fbclid');
      const hasG = params.has('gclid');
      const key = norm(raw);
      if (!key && !hasFb && !hasG) return '';
      const exact = origenes.find((o) => norm(o) === key);
      if (exact) return exact;
      if (key.includes('whatsapp') || key === 'wa' || key.includes('meta')) {
        return origenes.find((o) => norm(o).includes('whatsapp')) || 'Meta Ads WhatsApp';
      }
      if (key.includes('messenger') || key === 'msg') {
        return origenes.find((o) => norm(o).includes('messenger')) || 'Messenger';
      }
      if (key.includes('instagram') || key === 'ig') {
        return origenes.find((o) => norm(o).includes('instagram')) || 'Instagram';
      }
      if (key.includes('facebook') || key === 'fb' || hasFb) {
        return origenes.find((o) => norm(o).includes('facebook')) || 'Facebook';
      }
      if (key.includes('refer')) {
        return origenes.find((o) => norm(o).includes('referido')) || 'Referido';
      }
      if (hasG) return origenes.find((o) => norm(o).includes('google')) || origenes.find((o) => norm(o) === 'otro') || '';
      return '';
    } catch (_) {
      return '';
    }
  }

  function normalizeInterestValue(val) {
    const v = String(val || '').trim();
    if (v === 'Caliente' || v === 'Alto') return 'Alto';
    if (v === 'Tibio' || v === 'Medio') return 'Medio';
    if (v === 'Frío' || v === 'Bajo') return 'Bajo';
    return '';
  }

  function isLostStage(etapa) {
    const n = norm(etapa);
    return n.includes('perdido') || n.includes('descartado');
  }

  function openProspectModal(existing) {
    const st = S.getState();
    const draftKey = existing ? `edit_${existing.id}` : 'new_prospect';
    const savedDraft = S.getDraft(draftKey);
    const origenes = S.getCatalogo('origenes');
    const etapas = S.getCatalogo('etapas');
    const criticas = S.getCatalogo('etapas_criticas');
    const creditos = S.getCatalogo('tipos_credito');
    const motivos = S.getCatalogo('motivos_perdida');

    const detectedOrigin = !existing ? detectIntegrationOrigin(origenes) : '';

    const data = Object.assign({
      desarrollo_id: (st.devFilter !== 'ALL' ? st.devFilter : st.data.desarrollos[0]?.id) || 'DES-01',
      nombre: '',
      telefono: '',
      correo: '',
      origen: detectedOrigin || '',
      etapa: 'Nuevo',
      calificacion: '',
      coordinador_id: S.isCoord() ? st.currentUser.id : (S.isAsesor() ? (st.currentUser.coordinador_id || '') : ''),
      asesor_id: S.isAsesor() ? st.currentUser.id : '',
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
      notas: ''
    }, existing || {}, savedDraft || {});

    const devs = S.getVisibleDesarrollos();
    const coords = st.data.equipo.filter((u) => u.rol === 'Coordinador' && String(u.activo).toLowerCase() !== 'no');
    const asesores = S.isCoord() ? S.getMyAsesores() : st.data.equipo.filter((u) => u.rol === 'Asesor' && String(u.activo).toLowerCase() !== 'no');
    const canCrit = S.canEditCriticalStage();

    const todayISO = dateOffsetISO(0);
    const tomorrowISO = dateOffsetISO(1);
    const initialInterest = normalizeInterestValue(data.calificacion);

    const primaryCreditButtons = ['Infonavit', 'Bancario', 'Contado', 'Otro'];
    const otherCreditOptions = creditos.filter((c) => !['Infonavit', 'Bancario', 'Contado'].includes(c));
    let activeCreditBtn = '';
    if (['Infonavit', 'Bancario', 'Contado'].includes(data.tipo_credito)) {
      activeCreditBtn = data.tipo_credito;
    } else if (data.tipo_credito) {
      activeCreditBtn = 'Otro';
    }

    let initialFollowMode = '';
    if (data.proximo_contacto) {
      const d10 = String(data.proximo_contacto).slice(0, 10);
      if (d10 === todayISO) initialFollowMode = 'hoy';
      else if (d10 === tomorrowISO) initialFollowMode = 'manana';
      else initialFollowMode = 'otra';
    }

    const iconCheck = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
    const iconCal = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`;
    const iconChevron = `<svg class="pm-acc-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;

    openModal(existing ? `Editar prospecto · ${existing.id}` : 'Nuevo prospecto', `
      <p class="pm-subtitle">${existing ? 'Actualiza solo los datos que necesites.' : 'Con nombre y teléfono puedes guardar.'}</p>
      <form id="form-prospect" class="pm-form" novalidate>
        <div class="pm-scroll">
          ${savedDraft ? `
            <div class="draft-banner" style="margin-bottom:2px;">
              <span>Sigues donde te quedaste.</span>
              <button type="button" class="btn btn-ghost btn-sm" id="btn-clear-draft">Empezar de cero</button>
            </div>
          ` : ''}

          <div class="field pm-field-main" id="f-nombre">
            <label for="p-nombre">Nombre completo</label>
            <div class="pm-input-icon-wrap">
              <svg class="pm-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <input type="text" id="p-nombre" name="nombre" value="${esc(data.nombre)}" required autocomplete="name" placeholder="Ej. Ana López">
            </div>
            <span class="field-error" hidden>Escribe el nombre del prospecto.</span>
          </div>

          <div class="field pm-field-main" id="f-telefono">
            <label for="p-telefono">Teléfono / WhatsApp</label>
            <div class="pm-input-icon-wrap">
              <svg class="pm-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              <input type="tel" id="p-telefono" name="telefono" inputmode="tel" autocomplete="tel" value="${esc(formatPhoneMX(data.telefono))}" required placeholder="10 dígitos">
            </div>
            <span class="field-error" hidden>Escribe un teléfono de contacto.</span>
            <div class="pm-dup-alert" id="pm-dup-alert" hidden></div>
          </div>

          <div class="pm-opt-heading">Datos opcionales</div>

          <div class="pm-accordion" id="pm-accordion">
            <!-- Sección 1: Vivienda de interés -->
            <section class="pm-acc-item" data-acc="vivienda">
              <button type="button" class="pm-acc-trigger" aria-expanded="false" aria-controls="pm-panel-vivienda">
                <span class="pm-acc-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9.5 21v-6h5v6"/></svg>
                </span>
                <span class="pm-acc-label">Vivienda de interés</span>
                <span class="pm-acc-badge" id="pm-badge-vivienda" hidden></span>
                ${iconChevron}
              </button>
              <div class="pm-acc-panel" id="pm-panel-vivienda" hidden>
                <div class="field">
                  <label for="p-dev">¿Qué desarrollo le interesa?</label>
                  <select id="p-dev" name="desarrollo_id">
                    ${devs.map((d) => `<option value="${esc(d.id)}"${d.id === data.desarrollo_id ? ' selected' : ''}>${esc(d.nombre)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="p-proto">¿Qué modelo le gustó?</label>
                  <div class="pm-proto-chips" id="pm-proto-chips"></div>
                  <input type="text" id="p-proto" name="prototipo_interes" value="${esc(data.prototipo_interes)}" placeholder="Ej. 47 m² o 54 m²">
                </div>
                <div class="field">
                  <label for="p-unidad">¿Dónde quiere vivir?</label>
                  <input type="text" id="p-unidad" name="unidad_interes" value="${esc(data.unidad_interes)}" placeholder="Ej. Planta baja, Edif. B-101">
                </div>
              </div>
            </section>

            <!-- Sección 2: Crédito -->
            <section class="pm-acc-item" data-acc="credito">
              <button type="button" class="pm-acc-trigger" aria-expanded="false" aria-controls="pm-panel-credito">
                <span class="pm-acc-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
                </span>
                <span class="pm-acc-label">Crédito</span>
                <span class="pm-acc-badge" id="pm-badge-credito" hidden></span>
                ${iconChevron}
              </button>
              <div class="pm-acc-panel" id="pm-panel-credito" hidden>
                <div class="field">
                  <label>¿Con qué va a comprar?</label>
                  <input type="hidden" id="p-credito" name="tipo_credito" value="${esc(data.tipo_credito)}">
                  <div class="pm-choices pm-choices-4" id="pm-credit-btns">
                    ${primaryCreditButtons.map((opt) => `
                      <button type="button" class="pm-choice-btn${activeCreditBtn === opt ? ' is-selected' : ''}" data-credit-opt="${esc(opt)}">${esc(opt)}</button>
                    `).join('')}
                  </div>
                </div>

                <div class="field" id="pm-otro-credito-wrap" hidden>
                  <label for="p-credito-otro">Especifica el tipo de crédito</label>
                  <select id="p-credito-otro">
                    <option value="Otro">Otro</option>
                    ${otherCreditOptions.map((c) => `<option value="${esc(c)}"${c === data.tipo_credito ? ' selected' : ''}>${esc(c)}</option>`).join('')}
                  </select>
                </div>

                <div id="pm-credit-financials" class="form-stack" style="gap:14px;" hidden>
                  <div class="field">
                    <label for="p-monto">¿Cuánto crédito tiene?</label>
                    <input type="text" inputmode="numeric" id="p-monto" name="monto_credito" value="${esc(formatMoneyInput(data.monto_credito))}" placeholder="Ej. $730,000">
                  </div>

                  <div class="field" id="pm-empresa-wrap">
                    <label for="p-empresa">Empresa donde labora</label>
                    <input type="text" id="p-empresa" name="empresa_trabajo" value="${esc(data.empresa_trabajo)}" placeholder="Opcional">
                  </div>

                  <div class="field">
                    <label>¿Tiene precalificación?</label>
                    <input type="hidden" id="p-nss" name="nss_capturado" value="${esc(data.nss_capturado)}">
                    <div class="pm-choices pm-choices-3" id="pm-precal-btns">
                      ${['Sí', 'No', 'No sabe'].map((opt) => `
                        <button type="button" class="pm-choice-btn${data.nss_capturado === opt ? ' is-selected' : ''}" data-precal-opt="${esc(opt)}">${esc(opt)}</button>
                      `).join('')}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- Sección 3: Origen y nivel de interés -->
            <section class="pm-acc-item" data-acc="origen">
              <button type="button" class="pm-acc-trigger" aria-expanded="false" aria-controls="pm-panel-origen">
                <span class="pm-acc-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11v2a1 1 0 0 0 1 1h2l4 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M14 9.5a5 5 0 0 1 0 5"/><path d="M17.5 7a8.5 8.5 0 0 1 0 10"/></svg>
                </span>
                <span class="pm-acc-label">Origen y nivel de interés</span>
                <span class="pm-acc-badge" id="pm-badge-origen" hidden></span>
                ${iconChevron}
              </button>
              <div class="pm-acc-panel" id="pm-panel-origen" hidden>
                <div class="field">
                  <div class="pm-label-row">
                    <label for="p-origen">¿Cómo nos encontró?</label>
                    ${detectedOrigin && !savedDraft ? `<span class="pm-auto-tag">Detectado automáticamente</span>` : ''}
                  </div>
                  <select id="p-origen" name="origen">
                    <option value="">Sin especificar</option>
                    ${origenes.map((o) => `<option value="${esc(o)}"${o === data.origen ? ' selected' : ''}>${esc(o)}</option>`).join('')}
                  </select>
                </div>

                <div class="field">
                  <label>¿Qué tan interesado está?</label>
                  <input type="hidden" id="p-calif" name="calificacion" value="${esc(initialInterest)}">
                  <div class="pm-choices pm-choices-3" id="pm-interest-btns">
                    <button type="button" class="pm-choice-btn${initialInterest === 'Bajo' ? ' is-selected' : ''}" data-interest-opt="Bajo">
                      <span class="pm-dot pm-dot-bajo" aria-hidden="true"></span>Bajo
                    </button>
                    <button type="button" class="pm-choice-btn${initialInterest === 'Medio' ? ' is-selected' : ''}" data-interest-opt="Medio">
                      <span class="pm-dot pm-dot-medio" aria-hidden="true"></span>Medio
                    </button>
                    <button type="button" class="pm-choice-btn${initialInterest === 'Alto' ? ' is-selected' : ''}" data-interest-opt="Alto">
                      <span class="pm-dot pm-dot-alto" aria-hidden="true"></span>Alto
                    </button>
                  </div>
                </div>

                <div class="field">
                  <label for="p-etapa">Etapa</label>
                  <select id="p-etapa" name="etapa">
                    ${etapas.map((et) => {
                      const locked = !canCrit && criticas.includes(et) && et !== (existing?.etapa || 'Nuevo');
                      return `<option value="${esc(et)}"${et === data.etapa ? ' selected' : ''}${locked ? ' disabled' : ''}>${esc(et)}${locked ? ' (solo Coord./Dir.)' : ''}</option>`;
                    }).join('')}
                  </select>
                </div>

                <div class="field" id="pm-motivo-wrap" ${isLostStage(data.etapa) ? '' : 'hidden'}>
                  <label for="p-motivo">Motivo de pérdida</label>
                  <select id="p-motivo" name="motivo_perdida">
                    <option value="">Selecciona un motivo</option>
                    ${motivos.map((m) => `<option value="${esc(m)}"${m === data.motivo_perdida ? ' selected' : ''}>${esc(m)}</option>`).join('')}
                  </select>
                </div>

                ${!S.isAsesor() ? `
                  ${S.isAdmin() ? `
                    <div class="field">
                      <label for="p-coord">Coordinador</label>
                      <select id="p-coord" name="coordinador_id">
                        <option value="">Sin asignar (por turno)</option>
                        ${coords.map((c) => `<option value="${esc(c.id)}"${c.id === data.coordinador_id ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}
                      </select>
                    </div>
                  ` : ''}
                  <div class="field">
                    <label for="p-asesor">${S.isCoord() ? 'Asignar a asesor de mi equipo' : 'Asesor asignado (opcional)'}</label>
                    <select id="p-asesor" name="asesor_id">
                      <option value="">Atiende coordinador directamente</option>
                      ${asesores.map((a) => `<option value="${esc(a.id)}"${a.id === data.asesor_id ? ' selected' : ''}>${esc(a.nombre)}</option>`).join('')}
                    </select>
                  </div>
                ` : ''}
              </div>
            </section>

            <!-- Sección 4: Seguimiento y notas -->
            <section class="pm-acc-item" data-acc="seguimiento">
              <button type="button" class="pm-acc-trigger" aria-expanded="false" aria-controls="pm-panel-seguimiento">
                <span class="pm-acc-icon" aria-hidden="true">${iconCal}</span>
                <span class="pm-acc-label">Seguimiento y notas</span>
                <span class="pm-acc-badge" id="pm-badge-seguimiento" hidden></span>
                ${iconChevron}
              </button>
              <div class="pm-acc-panel" id="pm-panel-seguimiento" hidden>
                <div class="field">
                  <label>¿Cuándo lo contactas de nuevo?</label>
                  <div class="pm-choices pm-choices-3" id="pm-follow-btns">
                    <button type="button" class="pm-choice-btn${initialFollowMode === 'hoy' ? ' is-selected' : ''}" data-follow-opt="hoy">
                      ${initialFollowMode === 'hoy' ? iconCheck : iconCal}<span>Hoy</span>
                    </button>
                    <button type="button" class="pm-choice-btn${initialFollowMode === 'manana' ? ' is-selected' : ''}" data-follow-opt="manana">
                      ${initialFollowMode === 'manana' ? iconCheck : iconCal}<span>Mañana</span>
                    </button>
                    <button type="button" class="pm-choice-btn${initialFollowMode === 'otra' ? ' is-selected' : ''}" data-follow-opt="otra">
                      ${initialFollowMode === 'otra' ? iconCheck : iconCal}<span>Otra fecha</span>
                    </button>
                  </div>
                  <div id="pm-otra-fecha-wrap" style="margin-top:8px;" ${initialFollowMode === 'otra' ? '' : 'hidden'}>
                    <input type="date" id="p-prox" name="proximo_contacto" value="${esc(data.proximo_contacto)}">
                  </div>
                </div>

                <div class="field">
                  <label for="p-notas">¿Algo importante que recordar?</label>
                  <textarea id="p-notas" name="notas" placeholder="Ej. Llamar después de las 5, horario de turno…">${esc(data.notas)}</textarea>
                </div>
              </div>
            </section>
          </div>
        </div>

        <div class="pm-footer">
          <button type="button" class="btn btn-ghost pm-btn-cancel" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn pm-btn-save" id="btn-submit-prospect">${existing ? 'Guardar cambios' : 'Guardar prospecto'}</button>
        </div>
      </form>
    `, { modalClass: 'modal-prospect' });

    const form = document.getElementById('form-prospect');
    const telInput = document.getElementById('p-telefono');
    const montoInput = document.getElementById('p-monto');
    const devSelect = document.getElementById('p-dev');
    const protoInput = document.getElementById('p-proto');
    const protoChipsEl = document.getElementById('pm-proto-chips');
    const creditoHidden = document.getElementById('p-credito');
    const creditoOtroWrap = document.getElementById('pm-otro-credito-wrap');
    const creditoOtroSelect = document.getElementById('p-credito-otro');
    const financialsWrap = document.getElementById('pm-credit-financials');
    const empresaWrap = document.getElementById('pm-empresa-wrap');
    const nssHidden = document.getElementById('p-nss');
    const califHidden = document.getElementById('p-calif');
    const etapaSelect = document.getElementById('p-etapa');
    const motivoWrap = document.getElementById('pm-motivo-wrap');
    const motivoSelect = document.getElementById('p-motivo');
    const proxInput = document.getElementById('p-prox');
    const otraFechaWrap = document.getElementById('pm-otra-fecha-wrap');
    const dupAlert = document.getElementById('pm-dup-alert');

    // ---- Recolectar datos limpios para borrador y guardado ----
    const collect = () => {
      const fd = new FormData(form);
      const obj = {};
      fd.forEach((v, k) => { obj[k] = String(v).trim(); });
      obj.monto_credito = parseMoneyDigits(obj.monto_credito);
      if (obj.tipo_credito === 'Contado') {
        obj.monto_credito = '';
        obj.empresa_trabajo = '';
        obj.nss_capturado = '';
      } else if (obj.tipo_credito === 'Bancario') {
        obj.empresa_trabajo = '';
      }
      if (!isLostStage(obj.etapa)) {
        obj.motivo_perdida = '';
      }
      if (existing) obj.id = existing.id;
      return obj;
    };

    const persistDraft = () => {
      S.setDraft(draftKey, collect());
      updateSectionBadges();
    };

    // ---- Acordeón: una sección abierta a la vez ----
    const accItems = Array.from(form.querySelectorAll('.pm-acc-item'));
    const toggleSection = (targetItem) => {
      const willOpen = !targetItem.classList.contains('is-open');
      accItems.forEach((item) => {
        const open = willOpen && item === targetItem;
        item.classList.toggle('is-open', open);
        const btn = item.querySelector('.pm-acc-trigger');
        const panel = item.querySelector('.pm-acc-panel');
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        panel.hidden = !open;
      });
    };
    accItems.forEach((item) => {
      item.querySelector('.pm-acc-trigger').addEventListener('click', () => toggleSection(item));
    });

    // ---- Badges de resumen cuando la sección tiene datos ----
    function setBadge(id, text) {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text || '';
      el.hidden = !text;
    }

    function updateSectionBadges() {
      const d = collect();
      // Vivienda: mostrar prototipo/unidad o desarrollo si el usuario capturó algo
      const vivParts = [d.prototipo_interes, d.unidad_interes].filter(Boolean);
      const devObj = getDev(d.desarrollo_id);
      setBadge('pm-badge-vivienda', vivParts.length ? vivParts.join(' · ') : (devs.length > 1 && devObj ? devObj.nombre : ''));

      // Crédito
      const credParts = [d.tipo_credito, d.monto_credito ? formatMoneyInput(d.monto_credito) : ''].filter(Boolean);
      setBadge('pm-badge-credito', credParts.join(' · '));

      // Origen y nivel de interés
      const origParts = [d.calificacion, d.origen].filter(Boolean);
      setBadge('pm-badge-origen', origParts.join(' · '));

      // Seguimiento
      let segLabel = '';
      if (d.proximo_contacto) {
        if (d.proximo_contacto === todayISO) segLabel = 'Hoy';
        else if (d.proximo_contacto === tomorrowISO) segLabel = 'Mañana';
        else segLabel = fmtDateShort(d.proximo_contacto);
      } else if (d.notas) {
        segLabel = 'Con nota';
      }
      setBadge('pm-badge-seguimiento', segLabel);
    }

    // ---- Prototipos dinámicos según desarrollo ----
    function renderProtoChips() {
      const dev = getDev(devSelect.value) || devs[0];
      const list = dev && dev.prototipos ? String(dev.prototipos).split('|').map((s) => s.trim()).filter(Boolean) : [];
      if (!list.length) {
        protoChipsEl.innerHTML = '';
        protoChipsEl.hidden = true;
        return;
      }
      protoChipsEl.hidden = false;
      const cur = protoInput.value.trim();
      protoChipsEl.innerHTML = list.map((pr) => `
        <button type="button" class="pm-proto-chip${cur === pr ? ' is-selected' : ''}" data-proto-val="${esc(pr)}">${esc(pr)}</button>
      `).join('');
      protoChipsEl.querySelectorAll('[data-proto-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-proto-val');
          protoInput.value = protoInput.value.trim() === val ? '' : val;
          renderProtoChips();
          persistDraft();
        });
      });
    }
    devSelect.addEventListener('change', () => { renderProtoChips(); persistDraft(); });
    protoInput.addEventListener('input', () => {
      const cur = protoInput.value.trim();
      protoChipsEl.querySelectorAll('[data-proto-val]').forEach((btn) => {
        btn.classList.toggle('is-selected', btn.getAttribute('data-proto-val') === cur);
      });
    });
    renderProtoChips();

    // ---- Teléfono: formato automático y detección de duplicados ----
    function checkDuplicatePhone() {
      const key = phoneKey10(telInput.value);
      if (key.length < 10) {
        dupAlert.hidden = true;
        dupAlert.innerHTML = '';
        return;
      }
      const match = S.getState().data.prospectos.find((p) => {
        if (existing && p.id === existing.id) return false;
        return phoneKey10(p.telefono) === key;
      });
      if (!match) {
        dupAlert.hidden = true;
        dupAlert.innerHTML = '';
        return;
      }
      dupAlert.hidden = false;
      dupAlert.innerHTML = `
        <div><strong>Posible duplicado:</strong> ${esc(match.nombre)} (${esc(match.etapa)})</div>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-open-dup">Ver ficha</button>
      `;
      dupAlert.querySelector('#btn-open-dup')?.addEventListener('click', () => {
        closeModal();
        openProspectDrawer(match.id);
      });
    }

    telInput.addEventListener('input', () => {
      const formatted = formatPhoneMX(telInput.value);
      if (telInput.value !== formatted) telInput.value = formatted;
      checkDuplicatePhone();
    });
    checkDuplicatePhone();

    // ---- Monto: formato automático $730,000 ----
    montoInput.addEventListener('input', () => {
      const formatted = formatMoneyInput(montoInput.value);
      if (montoInput.value !== formatted) montoInput.value = formatted;
    });

    // ---- Crédito: selección directa y visibilidad condicional ----
    function syncCreditVisibility() {
      const val = creditoHidden.value;
      const isOtro = !!val && !['Infonavit', 'Bancario', 'Contado'].includes(val);
      creditoOtroWrap.hidden = !isOtro;
      if (isOtro && creditoOtroSelect.value !== val) {
        const hasOpt = Array.from(creditoOtroSelect.options).some((o) => o.value === val);
        if (hasOpt) creditoOtroSelect.value = val;
      }

      const hasExistingFin = !!(existing && (existing.monto_credito || existing.empresa_trabajo || existing.nss_capturado));
      const showFinancials = (val && val !== 'Contado') || (!val && hasExistingFin);
      financialsWrap.hidden = !showFinancials;
      empresaWrap.hidden = val === 'Bancario' || val === 'Contado';
    }

    form.querySelectorAll('[data-credit-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const opt = btn.getAttribute('data-credit-opt');
        const wasSelected = btn.classList.contains('is-selected');
        form.querySelectorAll('[data-credit-opt]').forEach((b) => b.classList.remove('is-selected'));
        if (wasSelected) {
          creditoHidden.value = '';
        } else {
          btn.classList.add('is-selected');
          creditoHidden.value = opt === 'Otro' ? (creditoOtroSelect.value || 'Otro') : opt;
        }
        syncCreditVisibility();
        persistDraft();
      });
    });

    creditoOtroSelect.addEventListener('change', () => {
      creditoHidden.value = creditoOtroSelect.value;
      syncCreditVisibility();
      persistDraft();
    });
    syncCreditVisibility();

    // ---- Precalificación: Sí / No / No sabe (toggleable) ----
    form.querySelectorAll('[data-precal-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const opt = btn.getAttribute('data-precal-opt');
        const wasSelected = btn.classList.contains('is-selected');
        form.querySelectorAll('[data-precal-opt]').forEach((b) => b.classList.remove('is-selected'));
        if (wasSelected) {
          nssHidden.value = '';
        } else {
          btn.classList.add('is-selected');
          nssHidden.value = opt;
        }
        persistDraft();
      });
    });

    // ---- Nivel de interés: Bajo / Medio / Alto (toggleable) ----
    form.querySelectorAll('[data-interest-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const opt = btn.getAttribute('data-interest-opt');
        const wasSelected = btn.classList.contains('is-selected');
        form.querySelectorAll('[data-interest-opt]').forEach((b) => b.classList.remove('is-selected'));
        if (wasSelected) {
          califHidden.value = '';
        } else {
          btn.classList.add('is-selected');
          califHidden.value = opt;
        }
        persistDraft();
      });
    });

    // ---- Etapa y Motivo de pérdida condicional ----
    etapaSelect.addEventListener('change', () => {
      const lost = isLostStage(etapaSelect.value);
      motivoWrap.hidden = !lost;
      if (!lost) motivoSelect.value = '';
      persistDraft();
    });

    // ---- Próximo contacto: Hoy / Mañana / Otra fecha ----
    function renderFollowButtons(activeMode) {
      form.querySelectorAll('[data-follow-opt]').forEach((btn) => {
        const mode = btn.getAttribute('data-follow-opt');
        const isSel = mode === activeMode;
        btn.classList.toggle('is-selected', isSel);
        const label = mode === 'hoy' ? 'Hoy' : (mode === 'manana' ? 'Mañana' : 'Otra fecha');
        btn.innerHTML = `${isSel ? iconCheck : iconCal}<span>${label}</span>`;
      });
      otraFechaWrap.hidden = activeMode !== 'otra';
    }

    form.querySelectorAll('[data-follow-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-follow-opt');
        const wasSelected = btn.classList.contains('is-selected');
        if (wasSelected) {
          proxInput.value = '';
          renderFollowButtons('');
        } else if (mode === 'hoy') {
          proxInput.value = todayISO;
          renderFollowButtons('hoy');
        } else if (mode === 'manana') {
          proxInput.value = tomorrowISO;
          renderFollowButtons('manana');
        } else {
          renderFollowButtons('otra');
          if (!proxInput.value || proxInput.value === todayISO || proxInput.value === tomorrowISO) {
            proxInput.value = dateOffsetISO(2);
          }
          proxInput.focus();
        }
        persistDraft();
      });
    });

    proxInput.addEventListener('change', () => {
      if (proxInput.value === todayISO) renderFollowButtons('hoy');
      else if (proxInput.value === tomorrowISO) renderFollowButtons('manana');
      else if (proxInput.value) renderFollowButtons('otra');
      else renderFollowButtons('');
      persistDraft();
    });

    // ---- Borrador, cancelar, validación y envío ----
    form.addEventListener('input', persistDraft);
    form.addEventListener('change', persistDraft);
    document.getElementById('btn-clear-draft')?.addEventListener('click', () => { S.clearDraft(draftKey); openProspectModal(existing); });
    document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);

    const validateField = (inputId, wrapId) => {
      const inp = document.getElementById(inputId);
      const wrap = document.getElementById(wrapId);
      const err = wrap.querySelector('.field-error');
      const ok = inp.value.trim().length > 0;
      wrap.classList.toggle('has-error', !ok);
      err.hidden = ok;
      return ok;
    };
    document.getElementById('p-nombre').addEventListener('blur', () => validateField('p-nombre', 'f-nombre'));
    telInput.addEventListener('blur', () => validateField('p-telefono', 'f-telefono'));

    updateSectionBadges();
    if (!existing && !data.nombre) {
      setTimeout(() => document.getElementById('p-nombre')?.focus(), 40);
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const okNom = validateField('p-nombre', 'f-nombre');
      const okTel = validateField('p-telefono', 'f-telefono');
      if (!okNom || !okTel) {
        if (!okNom) document.getElementById('p-nombre').focus();
        else telInput.focus();
        return;
      }
      const btn = document.getElementById('btn-submit-prospect');
      btn.disabled = true;
      btn.textContent = 'Guardando…';
      try {
        const saved = await S.saveProspecto(collect());
        S.clearDraft(draftKey);
        closeModal();
        showToast(existing ? 'Cambios guardados.' : `Prospecto ${saved.nombre} creado.`);
        if (ui.drawerProspectId === saved.id) renderDrawerContent();
      } catch (err) {
        showToast(err.message || 'No se pudo guardar.', { isError: true });
        btn.disabled = false;
        btn.textContent = existing ? 'Guardar cambios' : 'Guardar prospecto';
      }
    });
  }

  function openVentaModal(existing, fromProspect) {
    const st = S.getState();
    const devs = S.getVisibleDesarrollos();
    const coords = st.data.equipo.filter((u) => u.rol === 'Coordinador' && String(u.activo).toLowerCase() !== 'no');
    const estatusVenta = S.getCatalogo('estatus_venta');
    const creditos = S.getCatalogo('tipos_credito');

    const data = Object.assign({
      prospecto_id: fromProspect?.id || '',
      desarrollo_id: fromProspect?.desarrollo_id || (st.devFilter !== 'ALL' ? st.devFilter : devs[0]?.id) || 'DES-01',
      cliente: fromProspect?.nombre || '',
      telefono: fromProspect?.telefono || '',
      origen: fromProspect?.origen || 'Meta Ads WhatsApp',
      coordinador_id: fromProspect?.coordinador_id || (S.isCoord() ? st.currentUser.id : ''),
      asesor_id: fromProspect?.asesor_id || '',
      prototipo: fromProspect?.prototipo_interes || '',
      unidad: fromProspect?.unidad_interes || '',
      tipo_credito: fromProspect?.tipo_credito || 'Infonavit',
      precio_venta: '730000', monto_apartado: '5000',
      fecha_apartado: S.nowDate(), fecha_firma_contrato: '', fecha_escritura: '',
      estatus_venta: 'Apartado', notas: ''
    }, existing || {});

    openModal(existing ? `Editar venta · ${existing.id}` : 'Registrar apartado / venta', `
      <form id="form-venta" class="form-stack">
        <div class="form-row">
          <div class="field"><label for="v-cliente">Nombre del cliente *</label><input type="text" id="v-cliente" name="cliente" value="${esc(data.cliente)}" required></div>
          <div class="field"><label for="v-tel">Teléfono</label><input type="tel" id="v-tel" name="telefono" inputmode="tel" value="${esc(data.telefono)}"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="v-dev">Desarrollo</label>
            <select id="v-dev" name="desarrollo_id">${devs.map((d) => `<option value="${esc(d.id)}"${d.id === data.desarrollo_id ? ' selected' : ''}>${esc(d.nombre)}</option>`).join('')}</select>
          </div>
          <div class="field">
            <label for="v-estatus">Estatus de la venta</label>
            <select id="v-estatus" name="estatus_venta">${estatusVenta.map((s) => `<option value="${esc(s)}"${s === data.estatus_venta ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label for="v-proto">Prototipo</label><input type="text" id="v-proto" name="prototipo" value="${esc(data.prototipo)}"></div>
          <div class="field"><label for="v-unidad">Unidad / Departamento</label><input type="text" id="v-unidad" name="unidad" value="${esc(data.unidad)}"></div>
        </div>
        <div class="form-row">
          <div class="field"><label for="v-precio">Precio de venta (MXN)</label><input type="text" inputmode="decimal" id="v-precio" name="precio_venta" value="${esc(data.precio_venta)}"></div>
          <div class="field"><label for="v-apart">Monto de apartado (MXN)</label><input type="text" inputmode="decimal" id="v-apart" name="monto_apartado" value="${esc(data.monto_apartado)}"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="v-credito">Tipo de crédito</label>
            <select id="v-credito" name="tipo_credito">${creditos.map((t) => `<option value="${esc(t)}"${t === data.tipo_credito ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
          </div>
          <div class="field">
            <label for="v-coord">Coordinador</label>
            <select id="v-coord" name="coordinador_id">
              <option value="">Sin especificar</option>
              ${coords.map((c) => `<option value="${esc(c.id)}"${c.id === data.coordinador_id ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label for="v-f-apart">Fecha de apartado</label><input type="date" id="v-f-apart" name="fecha_apartado" value="${esc(data.fecha_apartado)}"></div>
          <div class="field"><label for="v-f-esc">Fecha de escrituración</label><input type="date" id="v-f-esc" name="fecha_escritura" value="${esc(data.fecha_escritura)}"></div>
        </div>
        <div class="field"><label for="v-notas">Notas de cierre / expediente</label><textarea id="v-notas" name="notas">${esc(data.notas)}</textarea></div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-save-venta">${existing ? 'Guardar cambios' : 'Registrar venta'}</button>
        </div>
      </form>
    `);

    document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
    document.getElementById('form-venta').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-venta');
      btn.disabled = true;
      btn.textContent = 'Guardando…';
      const fd = new FormData(e.target);
      const payload = { prospecto_id: data.prospecto_id, origen: data.origen, asesor_id: data.asesor_id };
      fd.forEach((v, k) => { payload[k] = String(v).trim(); });
      if (existing) payload.id = existing.id;
      try {
        await S.saveVenta(payload);
        closeModal();
        showToast(existing ? 'Venta actualizada.' : 'Apartado / venta registrado.');
        if (ui.drawerProspectId) renderDrawerContent();
      } catch (err) {
        showToast(err.message || 'No se pudo guardar.', { isError: true });
        btn.disabled = false;
        btn.textContent = existing ? 'Guardar cambios' : 'Registrar venta';
      }
    });
  }

  function openDevModal(existing) {
    const d = Object.assign({
      nombre: '', ubicacion: '', tipo: 'Departamentos',
      precio_desde: '730000', prototipos: '', color_acento: '#B68E50', estatus: 'Activo', notas: ''
    }, existing || {});
    openModal(existing ? `Editar desarrollo · ${existing.nombre}` : 'Agregar desarrollo', `
      <form id="form-dev" class="form-stack">
        <div class="form-row">
          <div class="field"><label for="d-nombre">Nombre del desarrollo *</label><input type="text" id="d-nombre" name="nombre" value="${esc(d.nombre)}" required></div>
          <div class="field"><label for="d-tipo">Tipo</label><select id="d-tipo" name="tipo">${['Departamentos', 'Casas', 'Terrenos', 'Mixto'].map((t) => `<option value="${t}"${t === d.tipo ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label for="d-ubic">Ubicación</label><input type="text" id="d-ubic" name="ubicacion" value="${esc(d.ubicacion)}"></div>
        <div class="form-row">
          <div class="field"><label for="d-precio">Precio desde (MXN)</label><input type="text" inputmode="decimal" id="d-precio" name="precio_desde" value="${esc(d.precio_desde)}"></div>
          <div class="field"><label for="d-estatus">Estatus</label><select id="d-estatus" name="estatus">${['Activo', 'Preventa', 'Próximamente', 'Cerrado'].map((s) => `<option value="${s}"${s === d.estatus ? ' selected' : ''}>${s}</option>`).join('')}</select></div>
        </div>
        <div class="form-row">
          <div class="field"><label for="d-protos">Prototipos (separados con |)</label><input type="text" id="d-protos" name="prototipos" value="${esc(d.prototipos)}"></div>
          <div class="field"><label for="d-color">Color identificador</label><input type="color" id="d-color" name="color_acento" value="${esc(d.color_acento || '#B68E50')}" style="padding:4px;"></div>
        </div>
        <div class="field"><label for="d-notas">Notas</label><textarea id="d-notas" name="notas">${esc(d.notas)}</textarea></div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Guardar cambios' : 'Crear desarrollo'}</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
    document.getElementById('form-dev').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {};
      fd.forEach((v, k) => { payload[k] = String(v).trim(); });
      if (existing) payload.id = existing.id;
      try { await S.saveDesarrollo(payload); closeModal(); showToast(existing ? 'Desarrollo actualizado.' : 'Desarrollo agregado.'); }
      catch (err) { showToast(err.message || 'No se pudo guardar.', { isError: true }); }
    });
  }

  function openUserModal(existing) {
    const st = S.getState();
    const u = Object.assign({
      nombre: '', rol: 'Asesor', coordinador_id: '', telefono: '', correo: '',
      desarrollos: 'DES-01', activo: 'Sí', pin_acceso: '', notas: ''
    }, existing || {});
    const coords = st.data.equipo.filter((c) => c.rol === 'Coordinador');
    openModal(existing ? `Editar miembro · ${existing.nombre}` : 'Agregar miembro al equipo', `
      <form id="form-user" class="form-stack">
        <div class="form-row">
          <div class="field"><label for="u-nombre">Nombre completo *</label><input type="text" id="u-nombre" name="nombre" value="${esc(u.nombre)}" required></div>
          <div class="field"><label for="u-rol">Rol de acceso</label><select id="u-rol" name="rol">${['Dirección / Admin', 'Coordinador', 'Asesor'].map((r) => `<option value="${r}"${r === u.rol ? ' selected' : ''}>${r}</option>`).join('')}</select></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="u-coord">Coordinador (si es Asesor)</label>
            <select id="u-coord" name="coordinador_id">
              <option value="">Ninguno</option>
              ${coords.map((c) => `<option value="${esc(c.id)}"${c.id === u.coordinador_id ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label for="u-devs">Desarrollos (IDs o "Todos")</label><input type="text" id="u-devs" name="desarrollos" value="${esc(u.desarrollos)}"></div>
        </div>
        <div class="form-row">
          <div class="field"><label for="u-tel">Teléfono</label><input type="tel" id="u-tel" name="telefono" inputmode="tel" value="${esc(u.telefono)}"></div>
          <div class="field"><label for="u-pin">PIN de acceso (4 dígitos)</label><input type="text" inputmode="numeric" id="u-pin" name="pin_acceso" value="${esc(u.pin_acceso || '')}" placeholder="Ej. 2004"></div>
        </div>
        <div class="field">
          <label for="u-activo">Estatus</label>
          <select id="u-activo" name="activo">
            <option value="Sí"${String(u.activo).toLowerCase() !== 'no' ? ' selected' : ''}>Activo</option>
            <option value="No"${String(u.activo).toLowerCase() === 'no' ? ' selected' : ''}>Inactivo</option>
          </select>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar miembro</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
    document.getElementById('form-user').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {};
      fd.forEach((v, k) => { payload[k] = String(v).trim(); });
      if (existing) payload.id = existing.id;
      try { await S.saveUsuario(payload); closeModal(); showToast(existing ? 'Miembro actualizado.' : 'Miembro agregado.'); }
      catch (err) { showToast(err.message || 'No se pudo guardar.', { isError: true }); }
    });
  }

  function openProfileModal() {
    const st = S.getState();
    if (st.mode === 'demo') {
      const items = st.data.equipo.map((u) => {
        const active = st.currentUser && st.currentUser.id === u.id;
        return `
          <button type="button" class="agenda-item" style="width:100%; text-align:left; cursor:pointer; ${active ? 'border-color:var(--accion); background:var(--superficie-sutil);' : ''}" data-pick-demo-user="${esc(u.id)}">
            <div>
              <div class="cell-primary">${esc(u.nombre)} ${active ? '(Activo)' : ''}</div>
              <div class="cell-secondary">${esc(u.notas || u.rol)}</div>
            </div>
            <span class="badge ${u.rol.includes('Admin') ? 'badge-info' : (u.rol === 'Coordinador' ? 'badge-accent' : 'badge-neutral')}">${esc(u.rol)}</span>
          </button>
        `;
      }).join('');
      openModal('Cambiar perfil (Modo demostración)', `
        <p class="page-subtitle" style="margin-bottom:16px;">Cambia entre Gerencia, Coordinador y Asesor para probar cómo se adapta la pantalla a cada función:</p>
        <div class="agenda-list">${items}</div>
      `);
      document.querySelectorAll('[data-pick-demo-user]').forEach((btn) => {
        btn.addEventListener('click', () => {
          S.setDemoUser(btn.getAttribute('data-pick-demo-user'));
          closeModal();
          showToast(`Perfil activo: ${S.getState().currentUser.nombre} (${S.getState().currentUser.rol}).`);
        });
      });
    } else {
      openModal('Cambiar usuario con PIN', `
        <form id="form-switch-pin" class="form-stack">
          <div class="field">
            <label for="switch-pin-input">Ingresa tu PIN personal</label>
            <input type="password" inputmode="numeric" id="switch-pin-input" required placeholder="4 dígitos">
            <span class="field-help">El CRM ajustará automáticamente las vistas a tu rol.</span>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
            <button type="submit" class="btn btn-primary">Ingresar</button>
          </div>
        </form>
      `);
      document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);
      document.getElementById('form-switch-pin').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await S.connectSheets(st.sheetsUrl, document.getElementById('switch-pin-input').value.trim());
          closeModal();
          showToast(`Bienvenido, ${S.getState().currentUser.nombre}.`);
        } catch (err) {
          showToast(err.message || 'PIN incorrecto.', { isError: true });
        }
      });
    }
  }

  // ---- Acciones globales ----
  async function handleRepartirTurno() {
    try {
      const n = await S.repartirPorTurno();
      showToast(n === 0 ? 'Todos los prospectos ya tienen coordinador.' : `Se repartieron ${n} prospecto${n === 1 ? '' : 's'} por turno.`);
    } catch (err) {
      showToast(err.message || 'No se pudo repartir.', { isError: true });
    }
  }

  function exportCSV(filename, rows) {
    if (!rows || !rows.length) { showToast('No hay registros para exportar.'); return; }
    const headers = Object.keys(rows[0]);
    const csvLines = [headers.join(',')];
    rows.forEach((r) => {
      csvLines.push(headers.map((h) => `"${String(r[h] == null ? '' : r[h]).replace(/"/g, '""')}"`).join(','));
    });
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
    showToast(`Archivo ${filename} descargado.`);
  }

  function navigate(view) {
    ui.view = view;
    renderChrome();
    renderActiveView();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderActiveView() {
    const root = document.getElementById('contenido-principal');
    if (!root) return;
    if (ui.view === 'resumen') renderResumen(root);
    else if (ui.view === 'prospectos') renderProspectos(root);
    else if (ui.view === 'agenda') renderAgenda(root);
    else if (ui.view === 'ventas') renderVentas(root);
    else if (ui.view === 'ajustes') renderAjustes(root);
  }

  async function boot() {
    S.initTheme();
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-view')));
    });
    document.getElementById('select-desarrollo-global').addEventListener('change', (e) => S.setDevFilter(e.target.value));
    document.getElementById('btn-nuevo-prospecto').addEventListener('click', () => openProspectModal(null));
    document.getElementById('btn-cambiar-perfil').addEventListener('click', openProfileModal);
    document.getElementById('btn-mobile-profile').addEventListener('click', openProfileModal);
    document.getElementById('btn-theme-toggle').addEventListener('click', () => { S.toggleTheme(); renderChrome(); });
    document.getElementById('btn-sync-now').addEventListener('click', async () => {
      if (await S.syncFromSheets()) showToast('Datos actualizados desde Google Sheets.');
    });
    document.getElementById('global-alert-close').addEventListener('click', () => { document.getElementById('global-alert').hidden = true; });
    document.getElementById('drawer-close').addEventListener('click', closeDrawer);
    document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('modal-backdrop').addEventListener('click', closeModal);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!document.getElementById('modal').hidden) closeModal();
        else if (!document.getElementById('drawer').hidden) closeDrawer();
      }
    });

    S.subscribe(() => {
      renderChrome();
      renderActiveView();
      if (ui.drawerProspectId) renderDrawerContent();
    });

    await S.init();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
