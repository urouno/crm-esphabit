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
    toastTimer: null,
    modalOpen: false,
    conn: {},
    segDrafts: {},
    dismissedError: ''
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
    const anio = parts[0] === S.nowDate().slice(0, 4) ? '' : ' ' + parts[0];
    const extra = String(iso).length > 10 ? ' · ' + String(iso).slice(11, 16) : '';
    return `${parseInt(parts[2], 10)} ${meses[m] || parts[1]}${anio}${extra}`;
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

  function getDev(id) { return S.getState().data.desarrollos.find((d) => d.id === id) || null; }
  function getUser(id) { return S.getState().data.equipo.find((u) => u.id === id) || null; }
  const getCoordDe = (rec) => getUser(S.coordIdDe(rec));
  function isOverdue(d) { return !!d && String(d).slice(0, 10) < S.nowDate(); }
  function isToday(d) { return !!d && String(d).slice(0, 10) === S.nowDate(); }

  // ---- Reglas compartidas: una sola definición para contadores, tableros y listas ----
  const ETAPAS_CIERRE = ['Precalificado', 'En expediente', 'Apartado'];
  const isActivo = (p) => !['Escriturado', 'Perdido / Descartado'].includes(p.etapa);
  const isMiembroActivo = (u) => String(u.activo).toLowerCase() !== 'no';
  const citaPendiente = (p) => !!p.cita_fecha && !['Realizada', 'No asistió', 'Sin cita'].includes(p.cita_estatus);
  const isVencido = (p) => isActivo(p) && (isOverdue(p.proximo_contacto) || (citaPendiente(p) && isOverdue(p.cita_fecha)));
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const sumPrecio = (list) => list.reduce((acc, v) => acc + (Number(String(v.precio_venta || 0).replace(/[^0-9.-]/g, '')) || 0), 0);

  function getAgendaItems() {
    const items = [];
    S.getVisibleProspectos().filter(isActivo).forEach((p) => {
      if (citaPendiente(p)) items.push({ kind: 'Cita', date: String(p.cita_fecha), prospecto: p });
      if (p.proximo_contacto) items.push({ kind: 'Seguimiento', date: String(p.proximo_contacto), prospecto: p });
    });
    items.forEach((i) => { i.day = i.date.slice(0, 10); });
    return items.sort((a, b) => a.date.localeCompare(b.date));
  }

  // Si el valor guardado ya no está en el catálogo se conserva como opción,
  // para que abrir y guardar un registro nunca cambie datos que nadie tocó.
  function withCurrent(list, current) {
    return current && !list.includes(current) ? list.concat([current]) : list;
  }
  function optionsHtml(list, current) {
    return withCurrent(list, current)
      .map((v) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(v)}</option>`).join('');
  }
  function peopleOptions(list, currentId) {
    const cur = currentId && !list.some((u) => u.id === currentId) ? getUser(currentId) : null;
    return (cur ? list.concat([cur]) : list)
      .map((u) => `<option value="${esc(u.id)}"${u.id === currentId ? ' selected' : ''}>${esc(u.nombre)}${isMiembroActivo(u) ? '' : ' (inactivo)'}</option>`).join('');
  }

  function devOptions(list, currentId) {
    const cur = currentId && !list.some((d) => d.id === currentId) ? getDev(currentId) : null;
    return (cur ? list.concat([cur]) : list)
      .map((d) => `<option value="${esc(d.id)}"${d.id === currentId ? ' selected' : ''}>${esc(d.nombre)}</option>`).join('');
  }

  // ---- Componentes compartidos por todas las pantallas ----
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    chat: svg('<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z"/>'),
    phone: svg('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>'),
    close: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>')
  };

  const badge = (cls, text) => `<span class="badge ${cls}"><span class="badge-dot" aria-hidden="true"></span>${esc(text)}</span>`;
  const stageBadge = (etapa) => badge(stageBadgeClass(etapa), etapa);
  const ventaBadge = (estatus) => badge(ventaBadgeClass(estatus), estatus);
  const roleBadge = (u) => badge(S.isAdmin(u) ? 'badge-info' : (S.isCoord(u) ? 'badge-accent' : 'badge-neutral'), u.rol);
  const apoyoBadge = (p) => (p.apoyo_solicitado ? badge('badge-accent', `Apoyo: ${p.apoyo_solicitado}`) : '');
  const interesText = (p) => { const n = normalizeInterestValue(p.calificacion); return n ? `Interés ${n.toLowerCase()}` : 'Interés sin definir'; };
  const respName = (p) => (getUser(p.asesor_id) || getCoordDe(p))?.nombre || 'Sin asignar';
  const creditoText = (p) => esc(p.tipo_credito || 'Crédito por definir') + (p.monto_credito ? ' · ' + fmtMoney(p.monto_credito) : '');

  function proximoHtml(p) {
    if (!p.proximo_contacto) return '<span class="text-muted">Sin fecha de contacto</span>';
    const f = fmtDateShort(p.proximo_contacto);
    if (isActivo(p) && isOverdue(p.proximo_contacto)) return `<span class="text-danger">Venció ${f}</span>`;
    if (isToday(p.proximo_contacto)) return '<span class="text-accent">Contactar hoy</span>';
    return `<span class="nowrap">Contactar ${f}</span>`;
  }

  function contactButtons(tel, msg) {
    if (!cleanPhone(tel)) return '';
    return `
      <a href="${esc(waUrl(tel, msg))}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm" data-stop-prop="1">${ICON.chat}WhatsApp</a>
      <a href="tel:${esc(cleanPhone(tel))}" class="btn btn-secondary btn-sm" data-stop-prop="1">${ICON.phone}Llamar</a>`;
  }

  function kpiCard(label, value, context, tone) {
    return `
      <article class="kpi-card">
        <span class="kpi-label">${esc(label)}</span>
        <div class="kpi-value${tone === 'danger' ? ' text-danger' : ''}">${value}</div>
        ${context ? `<div class="kpi-context">${context}</div>` : ''}
      </article>`;
  }

  function fmtMoneyKpi(n) {
    if (!n) return '$0';
    if (n >= 1e7) return `<span title="${fmtMoney(n)}">$${(n / 1e6).toLocaleString('es-MX', { maximumFractionDigits: 1 })} M</span>`;
    return fmtMoney(n);
  }

  function emptyState(title, text, actions) {
    return `<div class="empty-state"><h3>${esc(title)}</h3><p>${esc(text)}</p>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;
  }

  function funnelRow(label, count, total, barClass) {
    const pct = total ? Math.round((count / total) * 100) : 0;
    return `
      <div class="funnel-row">
        <div class="funnel-label">${esc(label)}</div>
        <div class="funnel-bar-track"><div class="funnel-bar-fill ${barClass}" style="width:${Math.max(pct, count ? 4 : 0)}%"></div></div>
        <div class="funnel-metric"><strong>${count}</strong><span>${pct}%</span></div>
      </div>`;
  }

  function funnelEtapas(pros) {
    return S.getCatalogo('etapas').map((etapa) => {
      let barClass = '';
      if (['Precalificado', 'Cita agendada', 'En expediente'].includes(etapa)) barClass = 'is-accent';
      else if (['Apartado', 'Escriturado'].includes(etapa)) barClass = 'is-success';
      else if (etapa === 'Perdido / Descartado') barClass = 'is-danger';
      return funnelRow(etapa, pros.filter((p) => p.etapa === etapa).length, pros.length, barClass);
    }).join('');
  }

  function prospectCard(p) {
    return `
      <article class="item-card is-clickable" data-open-prospect="${esc(p.id)}" tabindex="0" role="button">
        <div class="item-card-top">
          <div class="cell-primary">${esc(p.nombre)}</div>
          ${stageBadge(p.etapa)}
        </div>
        ${apoyoBadge(p)}
        <div class="item-card-meta">
          <span>${creditoText(p)}</span>
          ${proximoHtml(p)}
          ${S.isAsesor() ? `<span>${esc(p.origen || 'Sin origen')}</span>` : `<span>${esc(respName(p))}</span>`}
        </div>
      </article>`;
  }

  // Filas y tarjetas que abren una ficha: mismo comportamiento con toque y teclado
  function bindRows(root) {
    const bind = (attr, open) => root.querySelectorAll(`[${attr}]`).forEach((el) => {
      el.addEventListener('click', (e) => {
        if (!e.target.closest('[data-stop-prop]')) open(el);
      });
      if (el.tagName !== 'BUTTON') {
        el.addEventListener('keydown', (e) => {
          if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(el); }
        });
      }
    });
    bind('data-open-prospect', (el) => openProspectDrawer(el.getAttribute('data-open-prospect'), el.hasAttribute('data-go-seg')));
    if (S.canManageVentas()) {
      bind('data-edit-venta', (el) => {
        const v = S.getState().data.ventas.find((x) => x.id === el.getAttribute('data-edit-venta'));
        if (v) openVentaModal(v, null);
      });
    }
  }

  // Botón ocupado: evita el doble envío y se recupera si algo falla
  async function runBusy(btn, label, fn, errMsg) {
    if (!btn || btn.disabled) return;
    const html = btn.innerHTML;
    btn.disabled = true;
    if (label) btn.textContent = label;
    try {
      await fn();
    } catch (err) {
      showToast(err.message || errMsg || 'No se pudo guardar.', { isError: true });
    } finally {
      btn.disabled = false;
      btn.innerHTML = html;
    }
  }

  // Recuerda qué control tenía el foco aunque la pantalla se vuelva a dibujar
  const FOCUS_ATTRS = ['data-open-prospect', 'data-edit-venta', 'data-edit-user', 'data-edit-dev', 'data-atender-apoyo', 'data-ver-asesor', 'data-stage-pick', 'data-atab', 'data-pmode', 'data-theme-pick', 'data-view'];
  function focusKey(el) {
    if (!el || el === document.body) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const a = FOCUS_ATTRS.find((x) => el.hasAttribute(x));
    return a ? `[${a}="${CSS.escape(el.getAttribute(a))}"]${el.hasAttribute('data-go-seg') ? '[data-go-seg]' : ''}` : null;
  }
  function focusByKey(key) {
    if (!key) return;
    const el = Array.from(document.querySelectorAll(key)).find((x) => x.offsetParent !== null || x.getClientRects().length);
    if (el) el.focus({ preventScroll: true });
  }
  function keepFocus(container, render) {
    const el = container.contains(document.activeElement) ? document.activeElement : null;
    const key = focusKey(el);
    let sel = null;
    try { if (el && el.selectionStart != null) sel = [el.selectionStart, el.selectionEnd]; } catch (_) {}
    render();
    if (!key || container.contains(document.activeElement)) return;
    focusByKey(key);
    try { if (sel) document.activeElement.setSelectionRange(sel[0], sel[1]); } catch (_) {}
  }

  // ---- Toast con Deshacer ----
  function showToast(message, opts) {
    const options = opts || {};
    const region = document.getElementById('toast-region');
    if (!region) return;
    region.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast' + (options.isError ? ' is-error' : '');
    el.innerHTML = `<span>${esc(message)}</span>`;
    const action = options.undoFn
      ? { label: 'Deshacer', fn: async () => { await options.undoFn(); showToast('Cambio deshecho.'); } }
      : options.action;
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.textContent = action.label;
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        clearTimeout(ui.toastTimer);
        el.remove();
        try {
          await action.fn();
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
    if (!st.syncError) ui.dismissedError = '';
    if (st.syncError && st.currentUser && st.mode === 'sheets' && st.syncError !== ui.dismissedError) {
      title.textContent = 'Sin sincronizar.';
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
      ui.filters = newFilters();
      ui.segDrafts = {};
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
      opts.push(`<option value="ALL"${st.devFilter === 'ALL' ? ' selected' : ''}>Todo Esphabit</option>`);
    }
    devs.forEach((d) => {
      opts.push(`<option value="${esc(d.id)}"${st.devFilter === d.id ? ' selected' : ''}>${esc(d.nombre)}</option>`);
    });
    devSel.innerHTML = opts.join('');
    // Un filtro guardado que este perfil no puede ver dejaría la pantalla vacía sin explicación
    if (u && devs.length === 1 && !S.isAdmin(u) && st.devFilter !== devs[0].id) {
      S.setDevFilter(devs[0].id);
      return;
    }
    if (u && st.devFilter !== 'ALL' && !devs.some((d) => d.id === st.devFilter)) {
      S.setDevFilter('ALL');
      return;
    }
    document.getElementById('app-shell').classList.toggle('is-asesor', asesor);
    document.getElementById('btn-nuevo-prospecto').disabled = !u;

    // Estado de sincronización
    const pill = document.getElementById('sync-status-pill');
    const syncText = document.getElementById('sync-status-text');
    const demoTag = document.getElementById('demo-banner-tag');
    const btnSync = document.getElementById('btn-sync-now');

    pill.classList.remove('is-online', 'is-error');
    if (st.mode === 'sheets') {
      demoTag.hidden = true;
      btnSync.hidden = false;
      btnSync.disabled = st.syncing;
      btnSync.classList.toggle('is-spinning', st.syncing);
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
    const activos = pros.filter(isActivo);
    const ventas = S.getVisibleVentas();
    const agendaUrgente = getAgendaItems().filter((i) => i.day <= S.nowDate());

    document.getElementById('nav-badge-prospectos').textContent = activos.length;
    document.getElementById('nav-badge-ventas').textContent = ventas.filter((v) => v.estatus_venta !== 'Cancelado').length;
    const badgeAgenda = document.getElementById('nav-badge-agenda');
    badgeAgenda.textContent = agendaUrgente.length;
    badgeAgenda.hidden = agendaUrgente.length === 0;

    // Tema
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    document.getElementById('icon-theme-sun').toggleAttribute('hidden', !isDark);
    document.getElementById('icon-theme-moon').toggleAttribute('hidden', isDark);

    renderGlobalAlert();
  }

  // ---- Vista 1A: Dirección / Gerente (Desempeño global + Clientes en cierre + Ventas) ----
  function bindVerAsesor(root) {
    root.querySelectorAll('[data-ver-asesor]').forEach((b) => {
      b.addEventListener('click', () => {
        ui.filters = newFilters({ resp: b.getAttribute('data-ver-asesor') });
        navigate('prospectos');
      });
    });
  }

  function renderResumenGerente(root) {
    const st = S.getState();
    const pros = S.getVisibleProspectos();
    const total = pros.length;
    const activos = pros.filter(isActivo);
    const sinAsignar = pros.filter((p) => !S.coordIdDe(p) && p.etapa !== 'Perdido / Descartado');
    const enCierre = pros.filter((p) => ETAPAS_CIERRE.includes(p.etapa));
    const apoyos = activos.filter((p) => p.apoyo_solicitado);
    const vencidos = activos.filter(isVencido);

    const vigentes = S.getVisibleVentas().filter((v) => v.estatus_venta !== 'Cancelado');
    const escriturados = vigentes.filter((v) => v.estatus_venta === 'Escriturado');

    const activeDev = st.devFilter !== 'ALL' ? getDev(st.devFilter) : null;
    const nDevs = S.getVisibleDesarrollos().length;
    const subtitle = activeDev ? activeDev.nombre : `Esphabit · ${plural(nDevs, 'desarrollo', 'desarrollos')}`;

    let alertsHtml = '';
    if (sinAsignar.length > 0) {
      alertsHtml += `
        <div class="action-banner">
          <div class="action-banner-text"><strong>${plural(sinAsignar.length, 'prospecto', 'prospectos')} sin coordinador.</strong> Repártelos en orden entre los coordinadores activos.</div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-dash-repartir">Repartir por turno</button>
        </div>`;
    }
    if (apoyos.length > 0) {
      alertsHtml += `
        <div class="action-banner">
          <div class="action-banner-text"><strong>${plural(apoyos.length, 'solicitud de apoyo pendiente', 'solicitudes de apoyo pendientes')}</strong> de asesores a sus coordinadores.</div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-dash-apoyos">Ver solicitudes</button>
        </div>`;
    }

    const asesores = st.data.equipo.filter((u) => S.isAsesor(u) && isMiembroActivo(u));
    const sinEquipo = asesores.filter((u) => !getUser(u.coordinador_id));
    if (sinEquipo.length > 0) {
      alertsHtml += `
        <div class="action-banner">
          <div class="action-banner-text"><strong>${plural(sinEquipo.length, 'asesor', 'asesores')} sin coordinador:</strong> ${esc(sinEquipo.map((u) => u.nombre).join(', '))}. Ningún coordinador los ve en su equipo.</div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-dash-equipo">Asignar en Equipo</button>
        </div>`;
    }

    // Desempeño por asesor
    const porAsesor = asesores.map((u) => {
      const list = pros.filter((p) => p.asesor_id === u.id);
      const act = list.filter(isActivo);
      const vList = vigentes.filter((v) => v.asesor_id === u.id);
      return {
        id: u.id, nombre: u.nombre, coord: getUser(u.coordinador_id)?.nombre || 'Sin coordinador',
        leads: list.length, activos: act.length, vencidos: act.filter(isVencido).length,
        ventas: vList.length, monto: vList.length ? fmtMoney(sumPrecio(vList)) : '$0'
      };
    });
    const venc = (n) => `<span class="${n ? 'text-danger' : ''}">${n}</span>`;
    const asesorRows = porAsesor.map((x) => `
      <tr>
        <td><button type="button" class="link-name" data-ver-asesor="${esc(x.id)}">${esc(x.nombre)}</button><div class="cell-secondary">${esc(x.coord)}</div></td>
        <td class="num">${x.leads}</td>
        <td class="num">${x.activos}</td>
        <td class="num">${venc(x.vencidos)}</td>
        <td class="num">${x.ventas}</td>
        <td class="num"><strong>${x.monto}</strong></td>
      </tr>`).join('');
    const asesorCards = porAsesor.map((x) => `
      <article class="item-card">
        <div class="item-card-top">
          <div><button type="button" class="link-name" data-ver-asesor="${esc(x.id)}">${esc(x.nombre)}</button><div class="cell-secondary">${esc(x.coord)}</div></div>
          <strong class="tabular">${x.monto}</strong>
        </div>
        <div class="stat-row stat-row-4">
          <div><div class="stat-num">${x.leads}</div><div class="stat-lbl">Leads</div></div>
          <div><div class="stat-num">${x.activos}</div><div class="stat-lbl">Activos</div></div>
          <div><div class="stat-num">${venc(x.vencidos)}</div><div class="stat-lbl">Vencidos</div></div>
          <div><div class="stat-num">${x.ventas}</div><div class="stat-lbl">Ventas</div></div>
        </div>
      </article>`).join('');

    // Desempeño por coordinador
    const coords = st.data.equipo.filter((u) => S.isCoord(u) && isMiembroActivo(u)).map((c) => {
      const misIds = st.data.equipo.filter((a) => a.coordinador_id === c.id && isMiembroActivo(a)).map((a) => a.id);
      const list = pros.filter((p) => S.coordIdDe(p) === c.id);
      const vList = vigentes.filter((v) => S.coordIdDe(v) === c.id);
      const escri = vList.filter((v) => v.estatus_venta === 'Escriturado').length;
      return {
        nombre: c.nombre,
        equipo: misIds.length ? plural(misIds.length, 'asesor', 'asesores') : 'Sin asesores',
        cartera: list.length,
        cierre: list.filter((p) => ETAPAS_CIERRE.includes(p.etapa)).length,
        ventas: vList.length,
        apartados: vList.length - escri,
        escri,
        conv: fmtPct(vList.length, list.length),
        monto: vList.length ? fmtMoney(sumPrecio(vList)) : '$0'
      };
    });
    const coordRows = coords.map((c) => `
      <tr>
        <td><div class="cell-primary">${esc(c.nombre)}</div><div class="cell-secondary">${c.equipo}</div></td>
        <td class="num">${c.cartera}</td>
        <td class="num">${c.cierre}</td>
        <td class="num">${c.apartados}</td>
        <td class="num">${c.escri}</td>
        <td class="num">${c.conv}</td>
        <td class="num"><strong>${c.monto}</strong></td>
      </tr>`).join('');
    const coordCards = coords.map((c) => `
      <article class="item-card">
        <div class="item-card-top">
          <div><div class="cell-primary">${esc(c.nombre)}</div><div class="cell-secondary">${c.equipo}</div></div>
          <strong class="tabular">${c.monto}</strong>
        </div>
        <div class="stat-row stat-row-4">
          <div><div class="stat-num">${c.cartera}</div><div class="stat-lbl">Cartera</div></div>
          <div><div class="stat-num">${c.cierre}</div><div class="stat-lbl">En cierre</div></div>
          <div><div class="stat-num">${c.ventas}</div><div class="stat-lbl">Ventas</div></div>
          <div><div class="stat-num">${c.conv}</div><div class="stat-lbl">Conversión</div></div>
        </div>
      </article>`).join('');

    const cierreRows = enCierre.map((p) => {
      const coord = getCoordDe(p);
      const asesor = getUser(p.asesor_id);
      return `
        <tr class="is-clickable" data-open-prospect="${esc(p.id)}" tabindex="0">
          <td><div class="cell-primary">${esc(p.nombre)}</div><div class="cell-secondary">${esc(p.unidad_interes || p.prototipo_interes || 'Sin unidad')}</div></td>
          <td>${stageBadge(p.etapa)}${p.apoyo_solicitado ? `<div class="cell-secondary text-accent">Apoyo: ${esc(p.apoyo_solicitado)}</div>` : ''}</td>
          <td class="tabular">${esc(p.tipo_credito || '—')}<div class="cell-secondary">${p.monto_credito ? fmtMoney(p.monto_credito) : '—'}</div></td>
          <td><div>${esc(coord ? coord.nombre : 'Sin asignar')}</div>${asesor ? `<div class="cell-secondary">${esc(asesor.nombre)}</div>` : ''}</td>
          <td class="tabular">${plural(daysSince(p.fecha_alta), 'día', 'días')}<div class="cell-secondary">Movimiento: ${fmtDateShort(String(p.actualizado_el || '').slice(0, 10))}</div></td>
        </tr>`;
    }).join('');

    const origMap = {};
    pros.forEach((p) => { const o = p.origen || 'Sin especificar'; origMap[o] = (origMap[o] || 0) + 1; });
    const origHtml = Object.entries(origMap).sort((a, b) => b[1] - a[1])
      .map(([o, cnt]) => funnelRow(o, cnt, total, '')).join('');

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Dirección comercial</h1>
          <p class="page-subtitle">${esc(subtitle)}</p>
        </div>
        <div class="page-actions hide-mobile">
          <button type="button" class="btn btn-secondary" id="btn-dir-ventas">Ver ventas</button>
        </div>
      </div>

      ${alertsHtml ? `<div class="action-banners">${alertsHtml}</div>` : ''}

      <section class="kpi-grid" aria-label="Indicadores">
        ${kpiCard('Cartera activa', activos.length, `de ${total} en total${vencidos.length ? ` · <span class="text-danger">${plural(vencidos.length, 'vencido', 'vencidos')}</span>` : ''}`)}
        ${kpiCard('Clientes en cierre', enCierre.length, `${fmtPct(enCierre.length, activos.length)} de la cartera activa`)}
        ${kpiCard('Ventas', vigentes.length, `${plural(escriturados.length, 'escriturada', 'escrituradas')} · ${fmtPct(vigentes.length, total)} conversión`)}
        ${kpiCard('Monto en ventas', fmtMoneyKpi(sumPrecio(vigentes)), 'Sin contar canceladas')}
      </section>

      <section class="card section-gap">
        <div class="card-header">
          <div>
            <h2 class="card-title">Desempeño por coordinador</h2>
            <p class="card-subtitle">Incluye la cartera de sus asesores</p>
          </div>
        </div>
        ${coords.length ? `
          <div class="table-scroll only-wide">
            <table class="data-table">
              <thead><tr><th>Coordinador</th><th class="num">Cartera</th><th class="num">En cierre</th><th class="num">Apartados</th><th class="num">Escrituras</th><th class="num">Conversión</th><th class="num">Monto vendido</th></tr></thead>
              <tbody>${coordRows}</tbody>
            </table>
          </div>
          <div class="item-list is-flat only-narrow">${coordCards}</div>
        ` : '<p class="cell-secondary">Aún no hay coordinadores. Agrégalos en Ajustes → Equipo.</p>'}
      </section>

      <section class="card section-gap">
        <div class="card-header">
          <div>
            <h2 class="card-title">Desempeño por asesor</h2>
            <p class="card-subtitle">Toca un nombre para ver su cartera</p>
          </div>
          <span class="count-pill">${porAsesor.length}</span>
        </div>
        ${porAsesor.length ? `
          <div class="table-scroll only-wide">
            <table class="data-table">
              <thead><tr><th>Asesor</th><th class="num">Leads</th><th class="num">Activos</th><th class="num">Vencidos</th><th class="num">Ventas</th><th class="num">Monto vendido</th></tr></thead>
              <tbody>${asesorRows}</tbody>
            </table>
          </div>
          <div class="item-list is-flat only-narrow">${asesorCards}</div>
        ` : '<p class="cell-secondary">Aún no hay asesores. Agrégalos en Ajustes → Equipo.</p>'}
      </section>

      <section class="card section-gap">
        <div class="card-header">
          <div>
            <h2 class="card-title">Clientes en cierre</h2>
            <p class="card-subtitle">Precalificados, en expediente y apartados</p>
          </div>
          <span class="count-pill">${enCierre.length}</span>
        </div>
        ${enCierre.length ? `
          <div class="table-scroll only-wide">
            <table class="data-table">
              <thead><tr><th>Cliente</th><th>Etapa</th><th>Crédito</th><th>Responsable</th><th>Antigüedad</th></tr></thead>
              <tbody>${cierreRows}</tbody>
            </table>
          </div>
          <div class="item-list is-flat only-narrow">${enCierre.map(prospectCard).join('')}</div>
        ` : '<p class="cell-secondary">Ningún cliente está en precalificación, expediente o apartado.</p>'}
      </section>

      <div class="grid-dashboard">
        <section class="card">
          <div class="card-header"><h2 class="card-title">Prospectos por etapa</h2></div>
          <div class="funnel-list">${funnelEtapas(pros)}</div>
        </section>
        <section class="card">
          <div class="card-header"><h2 class="card-title">Prospectos por origen</h2></div>
          <div class="funnel-list">${origHtml || '<p class="cell-secondary">Sin datos aún.</p>'}</div>
        </section>
      </div>
    `;

    root.querySelector('#btn-dir-ventas')?.addEventListener('click', () => navigate('ventas'));
    root.querySelector('#btn-dash-repartir')?.addEventListener('click', handleRepartirTurno);
    bindVerAsesor(root);
    root.querySelector('#btn-dash-equipo')?.addEventListener('click', () => { ui.ajustesTab = 'equipo'; navigate('ajustes'); });
    root.querySelector('#btn-dash-apoyos')?.addEventListener('click', () => {
      ui.filters = newFilters({ soloApoyo: true });
      navigate('prospectos');
    });
    bindRows(root);
  }

  // ---- Vista 1B: Coordinador (Cartera de su equipo + Bandeja de apoyos) ----
  function renderResumenCoordinador(root) {
    const me = S.getState().currentUser;
    const pros = S.getVisibleProspectos();
    const ventas = S.getVisibleVentas().filter((v) => v.estatus_venta !== 'Cancelado');
    const activos = pros.filter(isActivo);
    const apoyos = activos.filter((p) => p.apoyo_solicitado);
    const enCierre = activos.filter((p) => ETAPAS_CIERRE.includes(p.etapa));
    const vencidos = activos.filter(isVencido);
    const misAsesores = S.getMyAsesores(me.id);

    const apoyosHtml = apoyos.map((p) => `
      <article class="agenda-item">
        <div class="agenda-item-main">
          <div class="agenda-item-head">
            <button type="button" class="link-name" data-open-prospect="${esc(p.id)}">${esc(p.nombre)}</button>
            ${stageBadge(p.etapa)}
          </div>
          <div class="text-accent">${esc(p.apoyo_solicitado)}</div>
          <div class="cell-secondary">${esc(getUser(p.asesor_id)?.nombre || 'Sin asesor')}: ${esc(p.apoyo_nota || 'sin nota adicional')}</div>
        </div>
        <div class="agenda-item-actions">
          <button type="button" class="btn btn-primary btn-sm" data-atender-apoyo="${esc(p.id)}">Atender apoyo</button>
        </div>
      </article>`).join('');

    const asesoresCards = misAsesores.map((a) => {
      const aPros = pros.filter((p) => p.asesor_id === a.id);
      const aActivos = aPros.filter(isActivo);
      const aVenc = aActivos.filter(isVencido).length;
      const aCierre = aPros.filter((p) => ['Apartado', 'Escriturado'].includes(p.etapa)).length;
      const aApoyos = aActivos.filter((p) => p.apoyo_solicitado).length;
      return `
        <article class="item-card">
          <div class="item-card-top">
            <div><div class="cell-primary">${esc(a.nombre)}</div><div class="cell-secondary">${esc(a.telefono || 'Sin teléfono')}</div></div>
            ${aApoyos ? badge('badge-accent', plural(aApoyos, 'apoyo', 'apoyos')) : ''}
          </div>
          <div class="stat-row stat-row-4">
            <div><div class="stat-num">${aPros.length}</div><div class="stat-lbl">Leads</div></div>
            <div><div class="stat-num">${aActivos.length}</div><div class="stat-lbl">Activos</div></div>
            <div><div class="stat-num${aVenc ? ' text-danger' : ''}">${aVenc}</div><div class="stat-lbl">Vencidos</div></div>
            <div><div class="stat-num">${aCierre}</div><div class="stat-lbl">Ventas</div></div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-ver-asesor="${esc(a.id)}">Ver su cartera</button>
        </article>`;
    }).join('');

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Mi equipo</h1>
          <p class="page-subtitle">${esc(me.nombre)} · ${plural(misAsesores.length, 'asesor', 'asesores')} a cargo</p>
        </div>
        <div class="page-actions hide-mobile">
          <button type="button" class="btn btn-secondary" id="btn-coord-cartera">Ver cartera completa</button>
        </div>
      </div>

      <section class="kpi-grid" aria-label="Indicadores">
        ${kpiCard('Cartera activa', activos.length, `de ${pros.length} en total${vencidos.length ? ` · <span class="text-danger">${plural(vencidos.length, 'vencido', 'vencidos')}</span>` : ''}`)}
        ${kpiCard('Apoyos pendientes', apoyos.length, apoyos.length ? 'Solicitados por tus asesores' : 'Todo al día')}
        ${kpiCard('Clientes en cierre', enCierre.length, `${fmtPct(enCierre.length, activos.length)} de la cartera activa`)}
        ${kpiCard('Ventas', ventas.length, `${fmtPct(ventas.length, pros.length)} conversión`)}
      </section>

      <section class="section-gap">
        <div class="section-head">
          <h2 class="card-title">Apoyos solicitados</h2>
          <span class="count-pill">${apoyos.length}</span>
        </div>
        ${apoyos.length ? `<div class="agenda-list">${apoyosHtml}</div>` : '<p class="cell-secondary">Cuando un asesor pida precalificación, expediente o ayuda para cerrar, aparecerá aquí.</p>'}
      </section>

      <section class="section-gap">
        <div class="section-head">
          <h2 class="card-title">Mis asesores</h2>
          <span class="count-pill">${misAsesores.length}</span>
        </div>
        ${misAsesores.length ? `<div class="item-list">${asesoresCards}</div>` : '<p class="cell-secondary">Aún no tienes asesores asignados. Dirección los agrega en Ajustes → Equipo.</p>'}
      </section>

      <section class="card">
        <div class="card-header"><h2 class="card-title">Prospectos por etapa</h2></div>
        <div class="funnel-list">${funnelEtapas(pros)}</div>
      </section>
    `;

    root.querySelector('#btn-coord-cartera')?.addEventListener('click', () => { ui.filters = newFilters(); navigate('prospectos'); });
    bindVerAsesor(root);
    root.querySelectorAll('[data-atender-apoyo]').forEach((b) => {
      b.addEventListener('click', () => openAtenderApoyoModal(b.getAttribute('data-atender-apoyo')));
    });
    bindRows(root);
  }

  function renderResumen(root) {
    if (S.isCoord()) return renderResumenCoordinador(root);
    return renderResumenGerente(root);
  }

  // ---- Vista 2: Prospectos / Cartera ----
  function newFilters(over) {
    return Object.assign({ q: '', etapa: 'ALL', resp: 'ALL', origen: 'ALL', soloApoyo: false }, over || {});
  }

  function getFilteredProspectos() {
    const f = ui.filters;
    const q = norm(f.q);
    const qDigits = f.q.replace(/\D/g, '');
    return S.getVisibleProspectos().filter((p) => {
      if (f.etapa !== 'ALL' && p.etapa !== f.etapa) return false;
      if (f.origen !== 'ALL' && p.origen !== f.origen) return false;
      if (f.soloApoyo && !(p.apoyo_solicitado && isActivo(p))) return false;
      if (f.resp !== 'ALL') {
        if (f.resp === 'UNASSIGNED') {
          if (S.coordIdDe(p)) return false;
        } else if (S.coordIdDe(p) !== f.resp && p.asesor_id !== f.resp) {
          return false;
        }
      }
      if (q) {
        const dev = getDev(p.desarrollo_id);
        const hay = norm([
          p.id, p.nombre, p.telefono, p.empresa_trabajo,
          p.unidad_interes, p.prototipo_interes, p.notas, p.apoyo_solicitado, dev?.nombre
        ].join(' '));
        // El teléfono se encuentra con o sin espacios
        const porTel = qDigits.length >= 4 && !/[a-z]/i.test(f.q) && String(p.telefono).replace(/\D/g, '').includes(qDigits);
        if (!hay.includes(q) && !porTel) return false;
      }
      return true;
    });
  }

  function renderProspectos(root) {
    const st = S.getState();
    const f = ui.filters;
    const list = getFilteredProspectos();
    const allVis = S.getVisibleProspectos();
    const sinAsignarCount = allVis.filter((p) => !S.coordIdDe(p) && p.etapa !== 'Perdido / Descartado').length;
    const apoyosCount = allVis.filter((p) => p.apoyo_solicitado && isActivo(p)).length;
    const showDevCol = st.devFilter === 'ALL' && S.getVisibleDesarrollos().length > 1;
    const etapas = S.getCatalogo('etapas');
    const hayFiltros = !!f.q || f.etapa !== 'ALL' || f.resp !== 'ALL' || f.origen !== 'ALL' || f.soloApoyo;

    // En filtro responsable: Admin ve todo el equipo; Coordinador ve a sí mismo + sus asesores
    let teamList = [];
    if (S.isAdmin()) {
      teamList = st.data.equipo.filter((u) => !S.isAdmin(u) && isMiembroActivo(u));
    } else if (S.isCoord()) {
      teamList = [st.currentUser].concat(S.getMyAsesores());
    }

    let bodyHtml = '';
    if (allVis.length === 0) {
      bodyHtml = emptyState('Aún no hay prospectos', 'Registra el primero con su nombre y teléfono.',
        '<button type="button" class="btn btn-primary" id="btn-empty-nuevo">Nuevo prospecto</button>');
    } else if (list.length === 0) {
      bodyHtml = emptyState('Sin resultados', 'Ningún prospecto coincide con la búsqueda o los filtros.',
        '<button type="button" class="btn btn-secondary" id="btn-empty-limpiar">Limpiar filtros</button>');
    } else if (ui.prospectsMode === 'tablero') {
      const cols = list.reduce((acc, p) => withCurrent(acc, p.etapa), etapas).map((etapa) => {
        const items = list.filter((p) => p.etapa === etapa);
        const cards = items.map((p) => `
          <article class="board-card" data-open-prospect="${esc(p.id)}" tabindex="0" role="button">
            <div class="cell-primary">${esc(p.nombre)}</div>
            ${apoyoBadge(p)}
            <div class="cell-secondary">${creditoText(p)}</div>
            <div class="cell-secondary">${esc(interesText(p))} · ${esc(p.origen || 'Sin origen')}</div>
            <div class="board-card-foot">
              <span>${esc(respName(p))}</span>
              ${proximoHtml(p)}
            </div>
          </article>`).join('');
        return `
          <section class="board-col" aria-label="${esc(etapa)}">
            <div class="board-col-head">
              <h2 class="board-col-title">${esc(etapa)}</h2>
              <span class="count-pill">${items.length}</span>
            </div>
            ${cards || '<div class="cell-secondary">Sin prospectos</div>'}
          </section>`;
      }).join('');
      bodyHtml = `<div class="board-scroll">${cols}</div>`;
    } else {
      const rowsHtml = list.map((p) => {
        const dev = getDev(p.desarrollo_id);
        const coord = getCoordDe(p);
        const asesor = getUser(p.asesor_id);
        return `
          <tr class="is-clickable" data-open-prospect="${esc(p.id)}" tabindex="0">
            <td class="col-name">
              <div class="cell-primary">${esc(p.nombre)}</div>
              <div class="cell-secondary tabular">${esc(p.telefono || 'Sin teléfono')}</div>
            </td>
            ${showDevCol ? `<td><span class="dev-tag"><span class="dev-dot" style="background:${esc(dev?.color_acento || '#B68E50')}"></span>${esc(dev?.nombre || '—')}</span></td>` : ''}
            <td>
              ${stageBadge(p.etapa)}
              <div class="cell-secondary${p.apoyo_solicitado ? ' text-accent' : ''}">${p.apoyo_solicitado ? `Apoyo: ${esc(p.apoyo_solicitado)}` : esc(interesText(p))}</div>
            </td>
            <td>
              <div>${esc(p.tipo_credito || 'Por definir')}</div>
              <div class="cell-secondary tabular">${p.monto_credito ? fmtMoney(p.monto_credito) : esc(p.prototipo_interes || '—')}</div>
            </td>
            <td>
              <div>${esc(respName(p))}</div>
              ${asesor && coord ? `<div class="cell-secondary">Coord. ${esc(coord.nombre)}</div>` : ''}
            </td>
            <td>
              ${proximoHtml(p)}
              <div class="cell-secondary">${esc(p.origen || 'Sin origen')}</div>
            </td>
            <td>
              <div class="cell-actions">
                ${cleanPhone(p.telefono) ? `<a href="${esc(waUrl(p.telefono))}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm" data-stop-prop="1">${ICON.chat}WhatsApp</a>` : ''}
              </div>
            </td>
          </tr>`;
      }).join('');

      bodyHtml = `
        <div class="table-card only-wide">
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr><th>Prospecto</th>${showDevCol ? '<th>Desarrollo</th>' : ''}<th>Etapa</th><th>Crédito</th><th>Responsable</th><th>Seguimiento</th><th><span class="sr-only">Contacto</span></th></tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
        <div class="item-list only-narrow">${list.map(prospectCard).join('')}</div>`;
    }

    const title = S.isAsesor() ? 'Mis prospectos' : (S.isCoord() ? 'Cartera' : 'Prospectos');
    const on = (v) => (v !== 'ALL' ? ' is-on' : '');

    root.innerHTML = `
      <div class="page-header is-inline">
        <div>
          <h1 class="page-title">${title}</h1>
          <p class="page-subtitle" role="status">${hayFiltros ? `${list.length} de ${plural(allVis.length, 'prospecto', 'prospectos')}` : plural(allVis.length, 'prospecto', 'prospectos')}</p>
        </div>
        <div class="page-actions">
          <div class="segmented" role="group" aria-label="Modo de visualización">
            <button type="button" data-pmode="tabla" aria-pressed="${ui.prospectsMode === 'tabla'}" class="${ui.prospectsMode === 'tabla' ? 'is-active' : ''}">Lista</button>
            <button type="button" data-pmode="tablero" aria-pressed="${ui.prospectsMode === 'tablero'}" class="${ui.prospectsMode === 'tablero' ? 'is-active' : ''}">Tablero</button>
          </div>
        </div>
      </div>

      ${sinAsignarCount > 0 && S.isAdmin() ? `
        <div class="action-banners">
          <div class="action-banner">
            <div class="action-banner-text"><strong>${plural(sinAsignarCount, 'prospecto', 'prospectos')} sin coordinador.</strong></div>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-pros-repartir">Repartir por turno</button>
          </div>
        </div>` : ''}

      <div class="toolbar">
        <div class="search-box">
          <svg class="search-box-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="input-search-pros" placeholder="Nombre, teléfono o empresa" value="${esc(f.q)}" aria-label="Buscar prospectos" autocomplete="off">
          ${f.q ? `<button type="button" class="search-clear" id="btn-clear-search" aria-label="Borrar búsqueda">${ICON.close}</button>` : ''}
        </div>

        <select class="filter-select${on(f.etapa)}" id="filter-etapa" aria-label="Filtrar por etapa">
          <option value="ALL">Etapa: todas</option>
          ${optionsHtml(etapas, f.etapa === 'ALL' ? '' : f.etapa)}
        </select>

        ${!S.isAsesor() ? `
          <select class="filter-select${on(f.resp)}" id="filter-resp" aria-label="Filtrar por responsable">
            <option value="ALL">Equipo: todo</option>
            ${S.isAdmin() ? `<option value="UNASSIGNED"${f.resp === 'UNASSIGNED' ? ' selected' : ''}>Sin asignar</option>` : ''}
            ${peopleOptions(teamList, f.resp === 'ALL' || f.resp === 'UNASSIGNED' ? '' : f.resp)}
          </select>` : ''}

        <select class="filter-select${on(f.origen)}" id="filter-origen" aria-label="Filtrar por origen">
          <option value="ALL">Origen: todos</option>
          ${optionsHtml(S.getCatalogo('origenes'), f.origen === 'ALL' ? '' : f.origen)}
        </select>

        ${!S.isAsesor() && (apoyosCount > 0 || f.soloApoyo) ? `
          <button type="button" class="filter-toggle${f.soloApoyo ? ' is-on' : ''}" id="btn-toggle-apoyo" aria-pressed="${f.soloApoyo}">Con apoyo (${apoyosCount})</button>` : ''}
        ${hayFiltros && list.length ? '<button type="button" class="btn btn-ghost" id="btn-limpiar-filtros">Limpiar filtros</button>' : ''}
      </div>

      ${bodyHtml}
    `;

    root.querySelector('#input-search-pros')?.addEventListener('input', (e) => {
      const val = e.target.value;
      clearTimeout(ui.searchTimer);
      ui.searchTimer = setTimeout(() => {
        ui.filters.q = val;
        if (ui.view === 'prospectos') renderActiveView();
      }, 180);
    });
    root.querySelector('#btn-clear-search')?.addEventListener('click', () => {
      ui.filters.q = '';
      renderActiveView();
      document.getElementById('input-search-pros')?.focus();
    });
    root.querySelector('#filter-etapa')?.addEventListener('change', (e) => { ui.filters.etapa = e.target.value; renderActiveView(); });
    root.querySelector('#filter-resp')?.addEventListener('change', (e) => { ui.filters.resp = e.target.value; renderActiveView(); });
    root.querySelector('#filter-origen')?.addEventListener('change', (e) => { ui.filters.origen = e.target.value; renderActiveView(); });
    root.querySelector('#btn-toggle-apoyo')?.addEventListener('click', () => { ui.filters.soloApoyo = !ui.filters.soloApoyo; renderActiveView(); });
    root.querySelectorAll('[data-pmode]').forEach((b) => {
      b.addEventListener('click', () => { ui.prospectsMode = b.getAttribute('data-pmode'); renderActiveView(); });
    });
    root.querySelector('#btn-pros-repartir')?.addEventListener('click', handleRepartirTurno);
    root.querySelectorAll('#btn-limpiar-filtros, #btn-empty-limpiar').forEach((b) => {
      b.addEventListener('click', () => { ui.filters = newFilters(); renderActiveView(); });
    });
    root.querySelector('#btn-empty-nuevo')?.addEventListener('click', () => openProspectModal(null));
    bindRows(root);
  }

  // ---- Vista 3: Agenda ("Mi día" para Asesor / Agenda del equipo) ----
  function renderAgenda(root) {
    const today = S.nowDate();
    const in7 = dateOffsetISO(7);
    const isAsesor = S.isAsesor();
    const miCoord = getUser(S.getState().currentUser?.coordinador_id);
    const activos = S.getVisibleProspectos().filter(isActivo);
    const items = getAgendaItems();

    const vencidos = items.filter((i) => i.day < today);
    const hoyList = items.filter((i) => i.day === today);
    const proximos = items.filter((i) => i.day > today && i.day <= in7);

    const cuando = (item) => {
      const hora = item.date.length > 10 ? item.date.slice(11, 16) : '';
      if (item.day === today) return hora || 'Hoy';
      return fmtDateShort(item.date);
    };

    const renderGroup = (title, list, tone) => (!list.length ? '' : `
      <section class="agenda-group">
        <div class="section-head">
          <h2 class="card-title">${esc(title)}</h2>
          <span class="count-pill${tone === 'danger' ? ' is-danger' : ''}">${list.length}</span>
        </div>
        <div class="agenda-list">
          ${list.map((item) => {
            const p = item.prospecto;
            return `
              <article class="agenda-item">
                <div class="agenda-item-main">
                  <div class="agenda-item-head">
                    <button type="button" class="link-name" data-open-prospect="${esc(p.id)}">${esc(p.nombre)}</button>
                    <span class="agenda-when tabular${tone === 'danger' ? ' text-danger' : ''}">${esc(cuando(item))}</span>
                  </div>
                  <div class="cell-secondary"><span class="${item.kind === 'Cita' ? 'text-accent' : ''}">${esc(item.kind)}</span> · ${esc(p.etapa)}${!isAsesor ? ' · ' + esc(respName(p)) : ''}</div>
                </div>
                <div class="agenda-item-actions">
                  ${contactButtons(p.telefono)}
                  <button type="button" class="btn btn-primary btn-sm" data-open-prospect="${esc(p.id)}" data-go-seg>Registrar</button>
                </div>
              </article>`;
          }).join('')}
        </div>
      </section>`);

    const empty = !vencidos.length && !hoyList.length && !proximos.length;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${isAsesor ? 'Mi día' : 'Agenda'}</h1>
          <p class="page-subtitle">${isAsesor && miCoord ? `Tu coordinador: ${esc(miCoord.nombre)}` : 'Citas y seguimientos de los próximos 7 días'}</p>
        </div>
      </div>

      <section class="kpi-grid kpi-grid-3" aria-label="Pendientes">
        ${kpiCard('Vencidos', vencidos.length, vencidos.length ? 'Atiéndelos primero' : 'Sin atrasos', vencidos.length ? 'danger' : '')}
        ${kpiCard('Para hoy', hoyList.length, 'Citas y seguimientos')}
        ${kpiCard('Activos', activos.length, 'Prospectos en seguimiento')}
      </section>

      ${empty
        ? emptyState('Nada pendiente', 'No hay citas ni seguimientos vencidos o programados para los próximos 7 días.',
          '<button type="button" class="btn btn-secondary" id="btn-agenda-ir-pros">Ver prospectos</button>')
        : renderGroup('Vencidos', vencidos, 'danger') + renderGroup('Hoy', hoyList) + renderGroup('Próximos 7 días', proximos)}
    `;

    root.querySelector('#btn-agenda-ir-pros')?.addEventListener('click', () => navigate('prospectos'));
    bindRows(root);
  }

  // ---- Vista 4: Ventas (Apartados y Escrituras) ----
  function renderVentas(root) {
    const ventas = S.getVisibleVentas();
    const vigentes = ventas.filter((v) => v.estatus_venta !== 'Cancelado');
    const escriturados = vigentes.filter((v) => v.estatus_venta === 'Escriturado');
    const enTramite = vigentes.length - escriturados.length;
    const canceladas = ventas.length - vigentes.length;
    const editable = S.canManageVentas();
    const attrs = (v) => (editable ? `data-edit-venta="${esc(v.id)}" tabindex="0"` : '');

    const rowsHtml = ventas.map((v) => {
      const coord = getCoordDe(v);
      const asesor = getUser(v.asesor_id);
      return `
        <tr class="${editable ? 'is-clickable' : ''}" ${attrs(v)}>
          <td class="col-name"><div class="cell-primary">${esc(v.cliente)}</div><div class="cell-secondary tabular">${esc(v.telefono || 'Sin teléfono')}</div></td>
          <td><div>${esc(getDev(v.desarrollo_id)?.nombre || '—')}</div><div class="cell-secondary">${esc(v.unidad || v.prototipo || 'Sin unidad')}</div></td>
          <td>${ventaBadge(v.estatus_venta)}<div class="cell-secondary">${esc(v.tipo_credito || '—')}</div></td>
          <td><div>${esc(coord?.nombre || 'Sin asignar')}</div>${asesor ? `<div class="cell-secondary">${esc(asesor.nombre)}</div>` : ''}</td>
          <td class="nowrap"><div>Apartado ${fmtDateShort(v.fecha_apartado)}</div><div class="cell-secondary">${v.fecha_escritura ? `Escritura ${fmtDateShort(v.fecha_escritura)}` : 'Sin escriturar'}</div></td>
          <td class="num"><div class="cell-primary">${fmtMoney(v.precio_venta)}</div><div class="cell-secondary">Apartó ${fmtMoney(v.monto_apartado)}</div></td>
        </tr>`;
    }).join('');

    const cardsHtml = ventas.map((v) => `
      <article class="item-card${editable ? ' is-clickable' : ''}" ${attrs(v)}${editable ? ' role="button"' : ''}>
        <div class="item-card-top">
          <div><div class="cell-primary">${esc(v.cliente)}</div><div class="cell-secondary">${esc(v.unidad || v.prototipo || 'Sin unidad')}</div></div>
          ${ventaBadge(v.estatus_venta)}
        </div>
        <div class="item-card-meta">
          <strong class="tabular">${fmtMoney(v.precio_venta)}</strong>
          <span>${esc(v.tipo_credito || 'Crédito por definir')}</span>
          <span>${v.fecha_escritura ? `Escritura ${fmtDateShort(v.fecha_escritura)}` : `Apartado ${fmtDateShort(v.fecha_apartado)}`}</span>
        </div>
      </article>`).join('');

    root.innerHTML = `
      <div class="page-header is-inline">
        <div>
          <h1 class="page-title">Ventas</h1>
          <p class="page-subtitle">Apartados, trámite y escrituras</p>
        </div>
        ${editable && ventas.length ? '<div class="page-actions"><button type="button" class="btn btn-secondary" id="btn-nueva-venta">Registrar venta</button></div>' : ''}
      </div>

      <section class="kpi-grid" aria-label="Indicadores">
        ${kpiCard('Ventas vigentes', vigentes.length, canceladas ? plural(canceladas, 'cancelada', 'canceladas') : 'Sin cancelaciones')}
        ${kpiCard('En trámite', enTramite, `${fmtPct(enTramite, vigentes.length)} de las vigentes`)}
        ${kpiCard('Escrituradas', escriturados.length, `${fmtPct(escriturados.length, vigentes.length)} de las vigentes`)}
        ${kpiCard('Monto en ventas', fmtMoneyKpi(sumPrecio(vigentes)), 'Sin contar canceladas')}
      </section>

      ${ventas.length === 0
        ? emptyState('Aún no hay ventas', 'Registra el primer apartado aquí o desde la ficha del prospecto.',
          editable ? '<button type="button" class="btn btn-primary" id="btn-empty-venta">Registrar venta</button>' : '')
        : `
          <div class="table-card only-wide">
            <div class="table-scroll">
              <table class="data-table">
                <thead><tr><th>Cliente</th><th>Unidad</th><th>Estatus</th><th>Responsable</th><th>Fechas</th><th class="num">Precio</th></tr></thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          </div>
          <div class="item-list only-narrow">${cardsHtml}</div>`}
    `;

    root.querySelectorAll('#btn-nueva-venta, #btn-empty-venta').forEach((b) => b.addEventListener('click', () => openVentaModal(null, null)));
    bindRows(root);
  }

  // ---- Vista 5: Ajustes (Desarrollos, Equipo, Catálogos y Conexión) ----
  function devNames(u) {
    const raw = String(u.desarrollos || 'Todos');
    if (raw === 'Todos') return 'Todos';
    return raw.split(',').map((s) => s.trim()).filter(Boolean).map((id) => getDev(id)?.nombre || id).join(', ');
  }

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
          <article class="item-card">
            <div class="item-card-top">
              <div>
                <h3 class="cell-primary dev-tag"><span class="dev-dot" style="background:${esc(d.color_acento || '#B68E50')}"></span>${esc(d.nombre)}</h3>
                <div class="cell-secondary">${esc(d.tipo || 'Vivienda')} · ${esc(d.ubicacion || 'Sin ubicación')}</div>
              </div>
              ${badge(d.estatus === 'Activo' ? 'badge-success' : 'badge-neutral', d.estatus || 'Activo')}
            </div>
            <div class="detail-grid">
              <div><div class="detail-kv-label">Precio desde</div><div class="detail-kv-val tabular">${fmtMoney(d.precio_desde)}</div></div>
              <div><div class="detail-kv-label">Prospectos</div><div class="detail-kv-val tabular">${count}</div></div>
            </div>
            <div><div class="detail-kv-label">Prototipos</div><div class="detail-kv-val">${esc(String(d.prototipos || '—').replace(/\|/g, ' · '))}</div></div>
            <button type="button" class="btn btn-secondary btn-sm" data-edit-dev="${esc(d.id)}">Editar</button>
          </article>`;
      }).join('');
      tabHtml = `
        <div class="section-head has-action">
          <h2 class="card-title">Desarrollos</h2>
          <button type="button" class="btn btn-primary btn-sm" id="btn-nuevo-dev">Agregar desarrollo</button>
        </div>
        ${cards ? `<div class="item-list">${cards}</div>` : emptyState('Sin desarrollos', 'Agrega el primero para empezar a registrar prospectos.')}`;
    } else if (ui.ajustesTab === 'equipo') {
      const estatus = (u) => badge(isMiembroActivo(u) ? 'badge-success' : 'badge-danger', isMiembroActivo(u) ? 'Activo' : 'Inactivo');
      const rows = st.data.equipo.map((u) => `
        <tr>
          <td class="col-name"><div class="cell-primary">${esc(u.nombre)}</div><div class="cell-secondary">${esc(u.telefono || u.correo || 'Sin teléfono')}</div></td>
          <td>${roleBadge(u)}</td>
          <td>${esc(getUser(u.coordinador_id)?.nombre || '—')}</td>
          <td>${esc(devNames(u))}</td>
          <td>${estatus(u)}</td>
          <td><div class="cell-actions"><button type="button" class="btn btn-secondary btn-sm" data-edit-user="${esc(u.id)}" aria-label="Editar a ${esc(u.nombre)}">Editar</button></div></td>
        </tr>`).join('');
      const cards = st.data.equipo.map((u) => `
        <article class="item-card">
          <div class="item-card-top">
            <div><div class="cell-primary">${esc(u.nombre)}</div><div class="cell-secondary">${esc(u.telefono || u.correo || 'Sin teléfono')}</div></div>
            <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${esc(u.id)}" aria-label="Editar a ${esc(u.nombre)}">Editar</button>
          </div>
          <div class="item-card-meta">
            ${roleBadge(u)}
            ${isMiembroActivo(u) ? '' : estatus(u)}
            ${getUser(u.coordinador_id) ? `<span>Reporta a ${esc(getUser(u.coordinador_id).nombre)}</span>` : ''}
          </div>
        </article>`).join('');
      tabHtml = `
        <div class="section-head has-action">
          <h2 class="card-title">Equipo</h2>
          <button type="button" class="btn btn-primary btn-sm" id="btn-nuevo-user">Agregar miembro</button>
        </div>
        <div class="table-card only-wide">
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>Persona</th><th>Rol</th><th>Reporta a</th><th>Desarrollos</th><th>Estatus</th><th><span class="sr-only">Editar</span></th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
        <div class="item-list only-narrow">${cards}</div>`;
    } else if (ui.ajustesTab === 'catalogos') {
      const editableCats = [
        { clave: 'origenes', titulo: 'Orígenes', ayuda: 'Por dónde llega cada prospecto.' },
        { clave: 'tipos_credito', titulo: 'Tipos de crédito', ayuda: 'Esquemas de pago que aceptan tus desarrollos.' },
        { clave: 'motivos_perdida', titulo: 'Motivos de pérdida', ayuda: 'Para saber por qué se caen las oportunidades.' },
        { clave: 'estatus_venta', titulo: 'Estatus de venta', ayuda: 'Pasos después del apartado.' }
      ];
      tabHtml = `
        <div class="grid-2">
          ${editableCats.map((cat) => `
            <section class="card">
              <div class="card-header"><div><h2 class="card-title">${esc(cat.titulo)}</h2><p class="card-subtitle">${esc(cat.ayuda)}</p></div></div>
              <div class="chip-list">
                ${S.getCatalogo(cat.clave).map((v) => `
                  <span class="chip-tag">
                    <span>${esc(v)}</span>
                    <button type="button" class="chip-remove" data-cat-del="${esc(cat.clave)}" data-cat-val="${esc(v)}" aria-label="Quitar ${esc(v)}">${ICON.close}</button>
                  </span>`).join('')}
              </div>
              <form class="catalog-add-row" data-cat-add="${esc(cat.clave)}">
                <input type="text" id="cat-new-${esc(cat.clave)}" placeholder="Nueva opción" required autocomplete="off" aria-label="Agregar opción en ${esc(cat.titulo)}">
                <button type="submit" class="btn btn-secondary">Agregar</button>
              </form>
            </section>`).join('')}
        </div>`;
    } else {
      const connected = st.mode === 'sheets';
      const c = ui.conn;
      tabHtml = `
        <div class="grid-2">
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Google Sheets</h2>
                <p class="card-subtitle">${connected ? (st.lastSync ? `Actualizado a las ${st.lastSync.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : 'Conectado a CRM_Esphabit_BD') : 'Estás viendo datos de ejemplo'}</p>
              </div>
              ${st.syncError && connected ? badge('badge-danger', 'Sin conexión') : badge(connected ? 'badge-success' : 'badge-accent', connected ? 'Conectado' : 'Demostración')}
            </div>
            <form id="form-sheets-connect" class="form-stack">
              <div class="field">
                <label for="cfg-sheets-url">URL de la aplicación web</label>
                <input type="url" id="cfg-sheets-url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(c.url != null ? c.url : st.sheetsUrl)}" required autocomplete="off">
                <span class="field-help">La obtienes en tu hoja: Extensiones → Apps Script → Implementar.</span>
              </div>
              <div class="field${c.error ? ' has-error' : ''}">
                <label for="cfg-sheets-pin">Tu PIN de acceso</label>
                <input type="password" inputmode="numeric" id="cfg-sheets-pin" placeholder="4 dígitos" value="${esc(c.pin != null ? c.pin : st.sheetsPin)}" required autocomplete="off">
                ${c.error ? `<span class="field-error" role="alert">${esc(c.error)}</span>` : '<span class="field-help">Es el de la pestaña Equipo; define qué puedes ver.</span>'}
              </div>
              <div class="btn-row">
                <button type="submit" class="btn btn-primary" id="btn-connect-sheets" ${c.busy ? 'disabled' : ''}>${c.busy ? 'Conectando…' : (connected ? 'Actualizar conexión' : 'Conectar')}</button>
                ${connected ? '<button type="button" class="btn btn-secondary" id="btn-to-demo">Usar datos de ejemplo</button>' : ''}
              </div>
            </form>
          </section>

          <section class="card">
            <div class="card-header"><div><h2 class="card-title">Respaldos</h2><p class="card-subtitle">Archivos CSV para Excel o Google Sheets</p></div></div>
            <div class="btn-row">
              <button type="button" class="btn btn-secondary" id="btn-export-pros">Descargar prospectos</button>
              ${!S.isAsesor() ? '<button type="button" class="btn btn-secondary" id="btn-export-ventas">Descargar ventas</button>' : ''}
            </div>
            ${!connected ? `
              <div class="card-divider">
                <h3 class="card-title">Modo demostración</h3>
                <p class="card-subtitle">Cambia de perfil para ver cómo cambia la app para Dirección, Coordinador y Asesor.</p>
                <div class="btn-row">
                  <button type="button" class="btn btn-secondary" id="btn-ajustes-perfil">Cambiar perfil</button>
                  <button type="button" class="btn btn-ghost" id="btn-reset-demo">Restaurar datos de ejemplo</button>
                </div>
              </div>` : ''}
          </section>
        </div>`;
    }

    const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const tab = (id, label) => `<button type="button" class="tab-btn${ui.ajustesTab === id ? ' is-active' : ''}" data-atab="${id}" aria-pressed="${ui.ajustesTab === id}">${label}</button>`;

    root.innerHTML = `
      <div class="page-header is-inline">
        <div>
          <h1 class="page-title">Ajustes</h1>
          <p class="page-subtitle">${isAdmin ? 'Desarrollos, equipo y conexión' : 'Conexión y respaldos'}</p>
        </div>
        <div class="page-actions">
          <div class="segmented" role="group" aria-label="Apariencia">
            <button type="button" data-theme-pick="light" aria-pressed="${theme === 'light'}" class="${theme === 'light' ? 'is-active' : ''}">Claro</button>
            <button type="button" data-theme-pick="dark" aria-pressed="${theme === 'dark'}" class="${theme === 'dark' ? 'is-active' : ''}">Oscuro</button>
          </div>
        </div>
      </div>
      ${isAdmin ? `<div class="tabs-bar" role="group" aria-label="Secciones de ajustes">${tab('desarrollos', 'Desarrollos')}${tab('equipo', 'Equipo')}${tab('catalogos', 'Catálogos')}${tab('conexion', 'Conexión')}</div>` : ''}
      ${tabHtml}
    `;

    root.querySelectorAll('[data-atab]').forEach((b) => {
      b.addEventListener('click', () => { ui.ajustesTab = b.getAttribute('data-atab'); renderActiveView(); });
    });
    root.querySelectorAll('[data-theme-pick]').forEach((b) => {
      b.addEventListener('click', () => { S.applyTheme(b.getAttribute('data-theme-pick')); renderChrome(); renderActiveView(); });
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
      btn.addEventListener('click', () => {
        const clave = btn.getAttribute('data-cat-del');
        const val = btn.getAttribute('data-cat-val');
        const antes = S.getCatalogo(clave);
        runBusy(btn, '', async () => {
          await S.saveCatalogo(clave, antes.filter((x) => x !== val));
          showToast(`Se quitó «${val}».`, { undoFn: () => S.saveCatalogo(clave, antes) });
        }, 'No se pudo actualizar.');
      });
    });
    root.querySelectorAll('[data-cat-add]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const clave = form.getAttribute('data-cat-add');
        // «|» separa las opciones en la hoja, por eso no puede ir dentro de una
        const nuevo = form.querySelector('input').value.replace(/\|/g, '/').trim();
        if (!nuevo) return;
        const cur = S.getCatalogo(clave);
        if (cur.some((x) => norm(x) === norm(nuevo))) {
          showToast('Esa opción ya existe.');
          return;
        }
        runBusy(form.querySelector('[type=submit]'), 'Agregando…', async () => {
          await S.saveCatalogo(clave, cur.concat([nuevo]));
          showToast(`Se agregó «${nuevo}».`);
        }, 'No se pudo agregar.');
      });
    });

    const connForm = root.querySelector('#form-sheets-connect');
    connForm?.addEventListener('input', () => {
      ui.conn.url = root.querySelector('#cfg-sheets-url').value;
      ui.conn.pin = root.querySelector('#cfg-sheets-pin').value;
    });
    connForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ui.conn.busy) return;
      const url = root.querySelector('#cfg-sheets-url').value.trim();
      const pin = root.querySelector('#cfg-sheets-pin').value.trim();
      ui.conn = { url, pin, busy: true, error: '' };
      renderActiveView();
      try {
        await S.connectSheets(url, pin);
        ui.conn = {};
        showToast('Conectado a Google Sheets.');
      } catch (err) {
        ui.conn = { url, pin, error: err.message || 'No se pudo conectar.' };
      }
      renderActiveView();
    });
    root.querySelector('#btn-to-demo')?.addEventListener('click', () => { S.switchToDemo(false); showToast('Ahora ves datos de ejemplo.'); });
    root.querySelector('#btn-reset-demo')?.addEventListener('click', () => { S.switchToDemo(true); showToast('Datos de ejemplo restaurados.'); });
    root.querySelector('#btn-ajustes-perfil')?.addEventListener('click', openProfileModal);
    root.querySelector('#btn-export-pros')?.addEventListener('click', () => exportCSV('prospectos_esphabit.csv', S.getVisibleProspectos()));
    root.querySelector('#btn-export-ventas')?.addEventListener('click', () => exportCSV('ventas_esphabit.csv', S.getVisibleVentas()));
  }

  // ---- Capas (ficha y ventanas): foco, fondo y cierre con el mismo comportamiento ----
  const LAYER_OUT_MS = 200;

  function showLayer(id) {
    [id, `${id}-backdrop`].forEach((x) => {
      const el = document.getElementById(x);
      clearTimeout(el._closing);
      el.classList.remove('is-closing');
      el.hidden = false;
    });
  }

  function hideLayer(id) {
    [id, `${id}-backdrop`].forEach((x) => {
      const el = document.getElementById(x);
      if (el.hidden) return;
      el.classList.add('is-closing');
      clearTimeout(el._closing);
      el._closing = setTimeout(() => { el.hidden = true; el.classList.remove('is-closing'); }, LAYER_OUT_MS);
    });
  }

  function syncLayers() {
    const drawerOpen = !!ui.drawerProspectId;
    document.getElementById('app-shell').inert = drawerOpen || ui.modalOpen;
    document.getElementById('drawer').inert = !drawerOpen || ui.modalOpen;
    document.getElementById('modal').inert = !ui.modalOpen;
    document.body.classList.toggle('has-overlay', drawerOpen || ui.modalOpen);
    document.body.classList.toggle('has-modal', ui.modalOpen);
  }

  // ---- Ficha de prospecto ----
  function openProspectDrawer(id, goSeg) {
    if (!ui.drawerProspectId) ui.drawerOpener = focusKey(document.activeElement);
    ui.drawerProspectId = id;
    renderDrawerContent();
    if (!ui.drawerProspectId) return;
    showLayer('drawer');
    syncLayers();
    document.getElementById('drawer-title').focus({ preventScroll: true });
    const body = document.getElementById('drawer-body');
    body.scrollTop = 0;
    if (goSeg) body.scrollTop = document.getElementById('drawer-seg').offsetTop - body.offsetTop - 16;
  }

  function closeDrawer() {
    if (!ui.drawerProspectId) return;
    ui.drawerProspectId = null;
    hideLayer('drawer');
    syncLayers();
    focusByKey(ui.drawerOpener);
  }

  // Los campos de fecha solo aceptan AAAA-MM-DD y AAAA-MM-DDTHH:MM
  const toDateInput = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
  function toDateTimeInput(v) {
    const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/);
    return m ? `${m[1]}T${m[2].padStart(2, '0')}:${m[3]}` : '';
  }

  function renderDrawerContent() {
    if (!ui.drawerProspectId) return;
    const p = S.getState().data.prospectos.find((x) => x.id === ui.drawerProspectId);
    if (!p || !S.canSee(p)) { closeDrawer(); return; }
    keepFocus(document.getElementById('drawer'), () => paintDrawer(p));
  }

  function paintDrawer(p) {
    const st = S.getState();
    const dev = getDev(p.desarrollo_id);
    const coord = getCoordDe(p);
    const asesor = getUser(p.asesor_id);
    const segs = st.data.seguimientos.filter((s) => s.prospecto_id === p.id);
    const canCrit = S.canEditCriticalStage();
    const criticas = S.getCatalogo('etapas_criticas');
    const etapas = withCurrent(S.getCatalogo('etapas'), p.etapa);
    const isLocked = (et) => !canCrit && criticas.includes(et) && et !== p.etapa;

    document.getElementById('drawer-kicker').textContent = [p.id, dev?.nombre].filter(Boolean).join(' · ');
    document.getElementById('drawer-title').textContent = p.nombre;

    const stagePills = etapas.map((et) => {
      const selected = p.etapa === et;
      return `<button type="button" class="choice-pill${selected ? ' is-selected' : ''}" data-stage-pick="${esc(et)}" aria-pressed="${selected}" ${isLocked(et) ? 'disabled' : ''}>${esc(et)}</button>`;
    }).join('');
    const segStageOpts = etapas.map((et) =>
      `<option value="${esc(et)}"${et === p.etapa ? ' selected' : ''}${isLocked(et) ? ' disabled' : ''}>${esc(et)}</option>`).join('');
    const kv = (label, val, cls) => `<div><div class="detail-kv-label">${label}</div><div class="detail-kv-val ${cls || ''}">${val}</div></div>`;

    const citaIni = toDateTimeInput(p.cita_fecha);
    const estatusCita = S.getCatalogo('estatus_cita').filter((x) => x !== 'Sin cita');
    const citaEst = p.cita_estatus && p.cita_estatus !== 'Sin cita' ? p.cita_estatus : 'Agendada';
    const precal = { 'Sí': 'Precalificado', 'No': 'Sin precalificar', 'No sabe': 'No sabe' }[p.nss_capturado] || p.nss_capturado || 'Sin confirmar';
    const saludo = `Hola ${String(p.nombre).split(' ')[0]}, te saludo de ${dev ? dev.nombre : 'Esphabit'} para dar seguimiento a tu interés en vivienda.`;

    const body = document.getElementById('drawer-body');
    body.innerHTML = `
      ${p.apoyo_solicitado ? `
        <div class="apoyo-box">
          <div class="apoyo-box-title">Apoyo solicitado: ${esc(p.apoyo_solicitado)}</div>
          ${p.apoyo_nota ? `<div>${esc(p.apoyo_nota)}</div>` : ''}
          ${S.canManageVentas()
            ? '<button type="button" class="btn btn-primary btn-sm" id="btn-drawer-atender-apoyo">Atender apoyo</button>'
            : '<div class="cell-secondary">Tu coordinador ya puede ver esta solicitud.</div>'}
        </div>` : ''}

      <div class="quick-contact-bar">
        ${contactButtons(p.telefono, saludo)}
        <button type="button" class="btn btn-secondary btn-sm" id="btn-drawer-edit">Editar ficha</button>
        ${S.isAsesor() && !p.apoyo_solicitado ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-drawer-pedir-apoyo">Pedir apoyo</button>' : ''}
        ${S.canManageVentas() ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-drawer-venta">${S.getVisibleVentas(true).some((v) => v.prospecto_id === p.id) ? 'Ver venta' : 'Registrar venta'}</button>` : ''}
      </div>

      <section class="detail-section">
        <h3 class="detail-section-title">Etapa</h3>
        <div class="choice-pills">${stagePills}</div>
        ${!canCrit ? '<p class="field-help">Las etapas en gris las cambia tu coordinador. Usa «Pedir apoyo» para avanzar.</p>' : ''}
      </section>

      <section class="detail-section">
        <h3 class="detail-section-title">Datos</h3>
        <div class="detail-grid">
          ${kv('Teléfono', esc(p.telefono || '—'), 'tabular')}
          ${kv('Origen', esc(p.origen || '—'))}
          ${kv('Coordinador', esc(coord ? coord.nombre : 'Sin asignar'))}
          ${kv('Asesor', esc(asesor ? asesor.nombre : 'Sin asignar'))}
          ${kv('Crédito', creditoText(p), 'tabular')}
          ${kv('Precalificación', esc(precal))}
          ${kv('Vivienda', esc([p.prototipo_interes, p.unidad_interes].filter(Boolean).join(' · ') || '—'))}
          ${kv('Empresa', esc(p.empresa_trabajo || '—'))}
          ${kv('Interés', esc(normalizeInterestValue(p.calificacion) || 'Sin definir'))}
          ${kv('Cita', p.cita_fecha ? `${esc(fmtDateShort(p.cita_fecha))} · ${esc(p.cita_estatus || 'Agendada')}` : 'Sin cita')}
        </div>
        ${p.notas ? `<div class="role-notice">${esc(p.notas)}</div>` : ''}
      </section>

      <section class="detail-section" id="drawer-seg">
        <h3 class="detail-section-title">Registrar seguimiento</h3>
        <form id="form-quick-seg" class="form-stack">
          <div class="field">
            <label for="seg-resumen">Qué pasó o qué acordaron</label>
            <textarea id="seg-resumen" placeholder="Ej. Confirmó interés en planta baja; mañana manda su INE." required></textarea>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="seg-tipo">Tipo de contacto</label>
              <select id="seg-tipo">${optionsHtml(S.TIPOS_SEGUIMIENTO, 'WhatsApp')}</select>
            </div>
            <div class="field">
              <label for="seg-etapa">Etapa</label>
              <select id="seg-etapa">${segStageOpts}</select>
            </div>
          </div>
          <div class="field">
            <label for="seg-prox">Próximo contacto</label>
            <input type="date" id="seg-prox" value="${esc(toDateInput(p.proximo_contacto))}">
            <div class="pm-proto-chips">
              ${[[1, 'Mañana'], [3, 'En 3 días'], [7, 'En 1 semana']].map(([d, l]) => `<button type="button" class="pm-proto-chip" data-seg-dias="${d}">${l}</button>`).join('')}
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="seg-cita-fecha">Cita (opcional)</label>
              <input type="datetime-local" id="seg-cita-fecha" value="${esc(citaIni)}">
            </div>
            <div class="field" id="seg-cita-est-wrap">
              <label for="seg-cita-est">Estatus de la cita</label>
              <select id="seg-cita-est">${optionsHtml(withCurrent(estatusCita, 'Agendada'), citaEst)}</select>
            </div>
          </div>
          <button type="submit" class="btn btn-primary" id="btn-save-seg">Guardar seguimiento</button>
        </form>
      </section>

      <section class="detail-section">
        <h3 class="detail-section-title">Historial <span class="count-pill">${segs.length}</span></h3>
        ${segs.length ? `
          <ol class="timeline">
            ${segs.map((s) => `
              <li class="timeline-item">
                <div class="timeline-head"><strong>${esc(s.tipo)}</strong><span class="tabular">${esc(fmtDateShort(s.fecha_hora))}</span></div>
                <div>${esc(s.resumen)}</div>
                <div class="cell-secondary">${esc(s.usuario_nombre)}${s.etapa_anterior && s.etapa_nueva && s.etapa_anterior !== s.etapa_nueva ? ` · ${esc(s.etapa_anterior)} → ${esc(s.etapa_nueva)}` : ''}</div>
              </li>`).join('')}
          </ol>
        ` : '<p class="cell-secondary">Aún no hay seguimientos.</p>'}
      </section>
    `;

    // Lo escrito a medias se conserva aunque la ficha se vuelva a dibujar o se cierre
    const form = body.querySelector('#form-quick-seg');
    const el = (id) => body.querySelector('#' + id);
    const draft = ui.segDrafts[p.id] || {};
    Object.keys(draft).forEach((id) => {
      const f = el(id);
      if (!f) return;
      const before = f.value;
      f.value = draft[id];
      if (f.tagName === 'SELECT' && f.selectedIndex < 0) f.value = before;
    });
    const remember = (id) => { (ui.segDrafts[p.id] = ui.segDrafts[p.id] || {})[id] = el(id).value; };
    const syncCita = () => { el('seg-cita-est-wrap').hidden = !el('seg-cita-fecha').value && !(p.cita_fecha && !citaIni); };
    syncCita();
    form.addEventListener('input', (e) => { if (e.target.id) remember(e.target.id); });
    el('seg-cita-fecha').addEventListener('change', () => {
      // Una fecha nueva es una cita nueva: vuelve a «Agendada» salvo que se elija otro estatus
      el('seg-cita-est').value = el('seg-cita-fecha').value === citaIni ? citaEst : 'Agendada';
      remember('seg-cita-fecha');
      remember('seg-cita-est');
      syncCita();
    });
    body.querySelectorAll('[data-seg-dias]').forEach((b) => b.addEventListener('click', () => {
      el('seg-prox').value = dateOffsetISO(Number(b.getAttribute('data-seg-dias')));
      remember('seg-prox');
    }));

    body.querySelectorAll('[data-stage-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextStage = btn.getAttribute('data-stage-pick');
        if (nextStage === p.etapa || ui.stageBusy) return;
        const prevStage = p.etapa;
        ui.stageBusy = true;
        btn.classList.add('is-pending');
        try {
          await S.saveProspecto({ id: p.id, etapa: nextStage }, `Cambio rápido de etapa a ${nextStage}`);
          renderDrawerContent();
          showToast(`Etapa: ${nextStage}.`, {
            undoFn: async () => {
              await S.saveProspecto({ id: p.id, etapa: prevStage }, `Revertido a ${prevStage}`);
              renderDrawerContent();
            }
          });
        } catch (err) {
          btn.classList.remove('is-pending');
          showToast(err.message || 'No se pudo actualizar la etapa.', { isError: true });
        } finally {
          ui.stageBusy = false;
        }
      });
    });

    el('btn-drawer-edit')?.addEventListener('click', () => openProspectModal(p));
    el('btn-drawer-pedir-apoyo')?.addEventListener('click', () => openSolicitarApoyoModal(p));
    el('btn-drawer-atender-apoyo')?.addEventListener('click', () => openAtenderApoyoModal(p.id));
    el('btn-drawer-venta')?.addEventListener('click', () => {
      const existingVenta = S.getVisibleVentas(true).find((v) => v.prospecto_id === p.id);
      openVentaModal(existingVenta || null, p);
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const resumen = el('seg-resumen').value.trim();
      if (!resumen) { el('seg-resumen').focus(); return; }
      const citaRaw = el('seg-cita-fecha').value;
      const proxRaw = el('seg-prox').value;
      const quitarCita = !citaRaw && !!citaIni;
      const payload = {
        prospecto_id: p.id,
        tipo: el('seg-tipo').value,
        etapa_nueva: el('seg-etapa').value,
        resumen,
        proximo_contacto: proxRaw === toDateInput(p.proximo_contacto) ? (p.proximo_contacto || '') : proxRaw,
        cita_fecha: quitarCita ? '' : (citaRaw && citaRaw !== citaIni ? citaRaw.replace('T', ' ') : (p.cita_fecha || '')),
        cita_estatus: quitarCita ? 'Sin cita' : (citaRaw || p.cita_fecha ? el('seg-cita-est').value : (p.cita_estatus || 'Sin cita'))
      };
      runBusy(el('btn-save-seg'), 'Guardando…', async () => {
        await S.addSeguimiento(payload);
        delete ui.segDrafts[p.id];
        renderDrawerContent();
        showToast('Seguimiento guardado.');
      }, 'Error al guardar seguimiento.');
    });
  }

  // ---- Ventanas ----
  function openModal(title, htmlContent, opts) {
    const modal = document.getElementById('modal');
    const body = document.getElementById('modal-body');
    if (!ui.modalOpen) ui.modalOpener = focusKey(document.activeElement);
    ui.modalOpen = true;
    ui.modalDirty = false;
    ui.modalKeepsDraft = !!(opts && opts.keepsDraft);
    ui.modalId = (ui.modalId || 0) + 1;
    modal.classList.remove('modal-prospect');
    if (opts && opts.modalClass) modal.classList.add(opts.modalClass);
    modal.style.removeProperty('--y');
    document.getElementById('modal-title').textContent = title;
    body.innerHTML = htmlContent;
    body.scrollTop = 0;
    showLayer('modal');
    syncLayers();
    document.getElementById('modal-title').focus({ preventScroll: true });
    document.getElementById('btn-cancel-modal')?.addEventListener('click', () => closeModal());
    return ui.modalId;
  }

  // Con un número de ventana solo cierra esa: un guardado lento no cierra otra que se abrió después
  function closeModal(id) {
    if (!ui.modalOpen || (id && id !== ui.modalId)) return;
    ui.modalOpen = false;
    hideLayer('modal');
    syncLayers();
    focusByKey(ui.modalOpener);
  }

  // Cerrar por fuera (fondo, Escape, ✕ o arrastre) no debe tirar lo que se escribió
  function requestCloseModal() {
    if (!ui.modalOpen) return true;
    if (ui.modalDirty && !ui.modalKeepsDraft) {
      showToast('Tienes cambios sin guardar.', { action: { label: 'Descartar', fn: () => closeModal() } });
      return false;
    }
    closeModal();
    return true;
  }

  // En el celular la ventana es una hoja: se baja con el dedo desde el encabezado
  function bindSheetDrag() {
    const modal = document.getElementById('modal');
    const header = document.getElementById('modal-header');
    let y0 = null, dy = 0, t0 = 0;
    header.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.target.closest('button') || !matchMedia('(max-width: 860px)').matches) return;
      y0 = e.clientY; dy = 0; t0 = e.timeStamp;
      header.setPointerCapture(e.pointerId);
      modal.classList.add('is-dragging');
    });
    header.addEventListener('pointermove', (e) => {
      if (y0 === null) return;
      dy = Math.max(0, e.clientY - y0);
      modal.style.setProperty('--y', dy + 'px');
    });
    const end = (e) => {
      if (y0 === null) return;
      y0 = null;
      modal.classList.remove('is-dragging');
      const rapido = dy > 40 && dy / Math.max(1, e.timeStamp - t0) > 0.6;
      const cierra = e.type === 'pointerup' && (dy > modal.offsetHeight * 0.3 || rapido);
      if (!cierra || !requestCloseModal()) modal.style.setProperty('--y', '0px');
    };
    header.addEventListener('pointerup', end);
    header.addEventListener('pointercancel', end);
  }

  function openSolicitarApoyoModal(p) {
    const m = openModal('Pedir apoyo', `
      <form id="form-pedir-apoyo" class="form-stack">
        <p class="page-subtitle">Para ${esc(p.nombre)}</p>
        <div class="field">
          <label for="ap-motivo">Qué necesitas</label>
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
    document.getElementById('form-pedir-apoyo').addEventListener('submit', (e) => {
      e.preventDefault();
      runBusy(document.getElementById('btn-send-apoyo'), 'Enviando…', async () => {
        await S.solicitarApoyo(p.id, document.getElementById('ap-motivo').value, document.getElementById('ap-nota').value.trim());
        closeModal(m);
        showToast('Solicitud enviada a tu coordinador.');
        renderDrawerContent();
      }, 'No se pudo enviar.');
    });
  }

  function openAtenderApoyoModal(prospectoId) {
    const p = S.getState().data.prospectos.find((x) => x.id === prospectoId);
    if (!p) return;
    const etapas = S.getCatalogo('etapas');
    const m = openModal('Atender apoyo', `
      <form id="form-atender-apoyo" class="form-stack">
        <p class="page-subtitle">Para ${esc(p.nombre)}</p>
        <div class="role-notice"><strong>${esc(p.apoyo_solicitado)}</strong>${p.apoyo_nota ? `<br>${esc(p.apoyo_nota)}` : ''}</div>
        <div class="field">
          <label for="at-etapa">Nueva etapa del prospecto</label>
          <select id="at-etapa">
            ${optionsHtml(etapas, p.etapa)}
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
    document.getElementById('form-atender-apoyo').addEventListener('submit', (e) => {
      e.preventDefault();
      runBusy(document.getElementById('btn-done-apoyo'), 'Guardando…', async () => {
        await S.atenderApoyo(p.id, document.getElementById('at-resp').value.trim(), document.getElementById('at-etapa').value);
        closeModal(m);
        showToast('Apoyo atendido. Quedó en el historial.');
        renderDrawerContent();
      });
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
    const digits = parseMoneyDigits(raw);
    if (!digits) return '';
    return '$' + Number(digits).toLocaleString('es-MX');
  }

  function parseMoneyDigits(raw) {
    // La hoja puede traer «$740,000.00»: los centavos se quitan, no se pegan al monto
    return String(raw || '').replace(/\.\d{0,2}\s*$/, '').replace(/\D/g, '');
  }

  function bindMoney(input) {
    input.addEventListener('input', () => {
      const formatted = formatMoneyInput(input.value);
      if (input.value !== formatted) input.value = formatted;
    });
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
    }, existing || {}, existing ? { coordinador_id: S.coordIdDe(existing) } : {}, savedDraft || {});

    const devs = S.getVisibleDesarrollos();
    const coords = st.data.equipo.filter((u) => S.isCoord(u) && String(u.activo).toLowerCase() !== 'no');
    const asesores = S.isCoord() ? S.getMyAsesores() : st.data.equipo.filter((u) => S.isAsesor(u) && String(u.activo).toLowerCase() !== 'no');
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

    const m = openModal(existing ? 'Editar prospecto' : 'Nuevo prospecto', `
      <p class="pm-subtitle">${existing ? 'Actualiza solo los datos que necesites.' : 'Con nombre y teléfono puedes guardar.'}</p>
      <form id="form-prospect" class="pm-form" novalidate>
        <div class="pm-scroll">
          ${savedDraft ? `
            <div class="draft-banner">
              <span>Sigues donde te quedaste.</span>
              <button type="button" class="btn btn-ghost btn-sm" id="btn-clear-draft">Empezar de cero</button>
            </div>
          ` : ''}

          <div class="field pm-field-main" id="f-nombre">
            <label for="p-nombre">Nombre completo</label>
            <div class="pm-input-icon-wrap">
              <svg class="pm-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <input type="text" id="p-nombre" name="nombre" value="${esc(data.nombre)}" required autocomplete="off" autocapitalize="words" placeholder="Ej. Ana López">
            </div>
            <span class="field-error" hidden>Escribe el nombre del prospecto.</span>
          </div>

          <div class="field pm-field-main" id="f-telefono">
            <label for="p-telefono">Teléfono / WhatsApp</label>
            <div class="pm-input-icon-wrap">
              <svg class="pm-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              <input type="tel" id="p-telefono" name="telefono" inputmode="tel" autocomplete="off" value="${esc(formatPhoneMX(data.telefono))}" required placeholder="10 dígitos">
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
                    ${devOptions(devs, data.desarrollo_id)}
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
                  <span class="field-label">¿Con qué va a comprar?</span>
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
                    ${optionsHtml(otherCreditOptions.filter((c) => c !== 'Otro'), activeCreditBtn === 'Otro' && data.tipo_credito !== 'Otro' ? data.tipo_credito : '')}
                  </select>
                </div>

                <div id="pm-credit-financials" class="form-stack" hidden>
                  <div class="field">
                    <label for="p-monto">¿Cuánto crédito tiene?</label>
                    <input type="text" inputmode="numeric" id="p-monto" name="monto_credito" value="${esc(formatMoneyInput(data.monto_credito))}" placeholder="Ej. $730,000">
                  </div>

                  <div class="field" id="pm-empresa-wrap">
                    <label for="p-empresa">Empresa donde labora</label>
                    <input type="text" id="p-empresa" name="empresa_trabajo" value="${esc(data.empresa_trabajo)}" placeholder="Opcional">
                  </div>

                  <div class="field">
                    <span class="field-label">¿Tiene precalificación?</span>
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
                    ${optionsHtml(origenes, data.origen)}
                  </select>
                </div>

                <div class="field">
                  <span class="field-label">¿Qué tan interesado está?</span>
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
                    ${withCurrent(etapas, data.etapa).map((et) => {
                      const locked = !canCrit && criticas.includes(et) && et !== (existing?.etapa || 'Nuevo');
                      return `<option value="${esc(et)}"${et === data.etapa ? ' selected' : ''}${locked ? ' disabled' : ''}>${esc(et)}${locked ? ' (solo Coord./Dir.)' : ''}</option>`;
                    }).join('')}
                  </select>
                </div>

                <div class="field" id="pm-motivo-wrap" ${isLostStage(data.etapa) ? '' : 'hidden'}>
                  <label for="p-motivo">Motivo de pérdida</label>
                  <select id="p-motivo" name="motivo_perdida">
                    <option value="">Selecciona un motivo</option>
                    ${optionsHtml(motivos, data.motivo_perdida)}
                  </select>
                </div>

                ${!S.isAsesor() ? `
                  ${S.isAdmin() ? `
                    <div class="field">
                      <label for="p-coord">Coordinador</label>
                      <select id="p-coord" name="coordinador_id">
                        <option value="">Sin asignar (por turno)</option>
                        ${peopleOptions(coords, data.coordinador_id)}
                      </select>
                    </div>
                  ` : ''}
                  <div class="field">
                    <label for="p-asesor">${S.isCoord() ? 'Asignar a asesor de mi equipo' : 'Asesor asignado (opcional)'}</label>
                    <select id="p-asesor" name="asesor_id">
                      <option value="">Atiende coordinador directamente</option>
                      ${peopleOptions(asesores, data.asesor_id)}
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
                  <span class="field-label">¿Cuándo lo contactas de nuevo?</span>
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
                  <div id="pm-otra-fecha-wrap" ${initialFollowMode === 'otra' ? '' : 'hidden'}>
                    <input type="date" id="p-prox" name="proximo_contacto" value="${esc(toDateInput(data.proximo_contacto))}" aria-label="Fecha del próximo contacto">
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

        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-submit-prospect">${existing ? 'Guardar cambios' : 'Guardar prospecto'}</button>
        </div>
      </form>
    `, { modalClass: 'modal-prospect', keepsDraft: true });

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

    // Coordinador y asesor siempre del mismo equipo
    const coordSel = document.getElementById('p-coord');
    const asesorSel = document.getElementById('p-asesor');
    if (coordSel && asesorSel) {
      asesorSel.addEventListener('change', () => {
        const suCoord = getUser(asesorSel.value)?.coordinador_id;
        if (suCoord) coordSel.value = suCoord;
      });
      coordSel.addEventListener('change', () => {
        const suCoord = getUser(asesorSel.value)?.coordinador_id;
        if (suCoord && suCoord !== coordSel.value) asesorSel.value = '';
      });
    }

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
      const match = S.getVisibleProspectos(true).find((p) => {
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
        closeModal(m);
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
    bindMoney(montoInput);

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
    const syncPressed = () => form.querySelectorAll('.pm-choice-btn, .pm-proto-chip').forEach((b) => b.setAttribute('aria-pressed', String(b.classList.contains('is-selected'))));
    form.addEventListener('click', syncPressed);
    syncPressed();
    form.addEventListener('input', persistDraft);
    form.addEventListener('change', persistDraft);
    document.getElementById('btn-clear-draft')?.addEventListener('click', () => { S.clearDraft(draftKey); openProspectModal(existing); });

    const validateField = (inputId, wrapId) => {
      const inp = document.getElementById(inputId);
      const wrap = document.getElementById(wrapId);
      const err = wrap.querySelector('.field-error');
      const ok = inp.value.trim().length > 0;
      wrap.classList.toggle('has-error', !ok);
      err.hidden = ok;
      return ok;
    };
    // Al salir del campo solo se quita el error; marcarlo espera a «Guardar»
    const clearError = (inp, wrapId) => { if (inp.value.trim()) validateField(inp.id, wrapId); };
    document.getElementById('p-nombre').addEventListener('input', (e) => clearError(e.target, 'f-nombre'));
    telInput.addEventListener('input', () => clearError(telInput, 'f-telefono'));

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
      runBusy(document.getElementById('btn-submit-prospect'), 'Guardando…', async () => {
        const saved = await S.saveProspecto(collect());
        S.clearDraft(draftKey);
        closeModal(m);
        renderDrawerContent();
        showToast(existing ? 'Cambios guardados.' : `${saved.nombre} quedó registrado.`,
          existing ? {} : { action: { label: 'Ver ficha', fn: () => openProspectDrawer(saved.id) } });
      });
    });
  }

  function openVentaModal(existing, fromProspect) {
    const st = S.getState();
    const devs = S.getVisibleDesarrollos();
    const coords = st.data.equipo.filter((u) => S.isCoord(u) && String(u.activo).toLowerCase() !== 'no');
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
    data.coordinador_id = S.coordIdDe(data);
    const coordFijo = !!getUser(data.asesor_id)?.coordinador_id;

    const m = openModal(existing ? 'Editar venta' : 'Registrar venta', `
      <form id="form-venta" class="form-stack">
        <div class="form-row">
          <div class="field"><label for="v-cliente">Nombre del cliente</label><input type="text" id="v-cliente" name="cliente" value="${esc(data.cliente)}" required></div>
          <div class="field"><label for="v-tel">Teléfono</label><input type="tel" id="v-tel" name="telefono" inputmode="tel" value="${esc(data.telefono)}"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="v-dev">Desarrollo</label>
            <select id="v-dev" name="desarrollo_id">${devOptions(devs, data.desarrollo_id)}</select>
          </div>
          <div class="field">
            <label for="v-estatus">Estatus de la venta</label>
            <select id="v-estatus" name="estatus_venta">${optionsHtml(estatusVenta, data.estatus_venta)}</select>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label for="v-proto">Prototipo</label><input type="text" id="v-proto" name="prototipo" value="${esc(data.prototipo)}"></div>
          <div class="field"><label for="v-unidad">Unidad</label><input type="text" id="v-unidad" name="unidad" value="${esc(data.unidad)}"></div>
        </div>
        <div class="form-row">
          <div class="field"><label for="v-precio">Precio de venta</label><input type="text" inputmode="numeric" id="v-precio" name="precio_venta" value="${esc(formatMoneyInput(data.precio_venta))}"></div>
          <div class="field"><label for="v-apart">Monto de apartado</label><input type="text" inputmode="numeric" id="v-apart" name="monto_apartado" value="${esc(formatMoneyInput(data.monto_apartado))}"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="v-credito">Tipo de crédito</label>
            <select id="v-credito" name="tipo_credito">${optionsHtml(creditos, data.tipo_credito)}</select>
          </div>
          <div class="field"${S.isCoord() ? ' hidden' : ''}>
            <label for="v-coord">Coordinador</label>
            <select id="v-coord" name="coordinador_id"${coordFijo || S.isCoord() ? ' disabled' : ''}>
              <option value="">Sin especificar</option>
              ${peopleOptions(coords, data.coordinador_id)}
            </select>
            ${coordFijo ? `<span class="field-help">Es el de ${esc(getUser(data.asesor_id).nombre)}.</span>` : ''}
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label for="v-f-apart">Fecha de apartado</label><input type="date" id="v-f-apart" name="fecha_apartado" value="${esc(toDateInput(data.fecha_apartado))}"></div>
          <div class="field"><label for="v-f-esc">Fecha de escrituración</label><input type="date" id="v-f-esc" name="fecha_escritura" value="${esc(toDateInput(data.fecha_escritura))}"></div>
        </div>
        <div class="field"><label for="v-notas">Notas</label><textarea id="v-notas" name="notas">${esc(data.notas)}</textarea></div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-save-venta">${existing ? 'Guardar cambios' : 'Registrar venta'}</button>
        </div>
      </form>
    `);

    bindMoney(document.getElementById('v-precio'));
    bindMoney(document.getElementById('v-apart'));
    document.getElementById('form-venta').addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = { prospecto_id: data.prospecto_id, origen: data.origen, asesor_id: data.asesor_id };
      new FormData(e.target).forEach((v, k) => { payload[k] = String(v).trim(); });
      payload.precio_venta = parseMoneyDigits(payload.precio_venta);
      payload.monto_apartado = parseMoneyDigits(payload.monto_apartado);
      if (existing) payload.id = existing.id;
      runBusy(document.getElementById('btn-save-venta'), 'Guardando…', async () => {
        await S.saveVenta(payload);
        closeModal(m);
        showToast(existing ? 'Venta actualizada.' : 'Venta registrada.');
        renderDrawerContent();
      });
    });
  }

  function openDevModal(existing) {
    const d = Object.assign({
      nombre: '', ubicacion: '', tipo: 'Departamentos',
      precio_desde: '730000', prototipos: '', color_acento: '#B68E50', estatus: 'Activo', notas: ''
    }, existing || {});
    const m = openModal(existing ? 'Editar desarrollo' : 'Agregar desarrollo', `
      <form id="form-dev" class="form-stack">
        <div class="form-row">
          <div class="field"><label for="d-nombre">Nombre del desarrollo</label><input type="text" id="d-nombre" name="nombre" value="${esc(d.nombre)}" required></div>
          <div class="field"><label for="d-tipo">Tipo</label><select id="d-tipo" name="tipo">${optionsHtml(['Departamentos', 'Casas', 'Terrenos', 'Mixto'], d.tipo)}</select></div>
        </div>
        <div class="field"><label for="d-ubic">Ubicación</label><input type="text" id="d-ubic" name="ubicacion" value="${esc(d.ubicacion)}"></div>
        <div class="form-row">
          <div class="field"><label for="d-precio">Precio desde</label><input type="text" inputmode="numeric" id="d-precio" name="precio_desde" value="${esc(formatMoneyInput(d.precio_desde))}"></div>
          <div class="field"><label for="d-estatus">Estatus</label><select id="d-estatus" name="estatus">${optionsHtml(['Activo', 'Preventa', 'Próximamente', 'Cerrado'], d.estatus)}</select></div>
        </div>
        <div class="form-row">
          <div class="field"><label for="d-protos">Prototipos</label><input type="text" id="d-protos" name="prototipos" value="${esc(d.prototipos)}" placeholder="47 m² | 54 m²"><span class="field-help">Sepáralos con una barra: |</span></div>
          <div class="field"><label for="d-color">Color identificador</label><input type="color" id="d-color" name="color_acento" value="${esc(d.color_acento || '#B68E50')}"></div>
        </div>
        <div class="field"><label for="d-notas">Notas</label><textarea id="d-notas" name="notas">${esc(d.notas)}</textarea></div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-save-dev">${existing ? 'Guardar cambios' : 'Agregar desarrollo'}</button>
        </div>
      </form>
    `);
    bindMoney(document.getElementById('d-precio'));
    document.getElementById('form-dev').addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = {};
      new FormData(e.target).forEach((v, k) => { payload[k] = String(v).trim(); });
      payload.precio_desde = parseMoneyDigits(payload.precio_desde);
      if (existing) payload.id = existing.id;
      runBusy(document.getElementById('btn-save-dev'), 'Guardando…', async () => {
        await S.saveDesarrollo(payload);
        closeModal(m);
        showToast(existing ? 'Desarrollo actualizado.' : 'Desarrollo agregado.');
      });
    });
  }

  function openUserModal(existing) {
    const st = S.getState();
    const u = Object.assign({
      nombre: '', rol: 'Asesor', coordinador_id: '', telefono: '', correo: '',
      desarrollos: 'DES-01', activo: 'Sí', pin_acceso: '', notas: ''
    }, existing || {});
    const coords = st.data.equipo.filter((c) => S.isCoord(c));
    const m = openModal(existing ? 'Editar miembro' : 'Agregar miembro', `
      <form id="form-user" class="form-stack">
        <div class="form-row">
          <div class="field"><label for="u-nombre">Nombre completo</label><input type="text" id="u-nombre" name="nombre" value="${esc(u.nombre)}" required></div>
          <div class="field"><label for="u-rol">Rol de acceso</label><select id="u-rol" name="rol">${optionsHtml(['Dirección / Admin', 'Coordinador', 'Asesor'], u.rol)}</select></div>
        </div>
        <p class="field-help" id="u-rol-help"></p>
        <div class="form-row">
          <div class="field" id="u-coord-wrap">
            <label for="u-coord">Coordinador a cargo</label>
            <select id="u-coord" name="coordinador_id">
              <option value="">Ninguno</option>
              ${peopleOptions(coords, u.coordinador_id)}
            </select>
            <span class="field-help">Solo ese coordinador verá sus prospectos.</span>
          </div>
          <div class="field">
            <label for="u-activo">Estatus</label>
            <select id="u-activo" name="activo">
              <option value="Sí"${isMiembroActivo(u) ? ' selected' : ''}>Activo</option>
              <option value="No"${isMiembroActivo(u) ? '' : ' selected'}>Inactivo</option>
            </select>
          </div>
        </div>
        <div class="field">
          <span class="field-label" id="u-devs-lbl">Desarrollos que puede ver</span>
          <input type="hidden" id="u-devs" name="desarrollos" value="${esc(u.desarrollos || 'Todos')}">
          <div class="choice-pills" id="u-devs-pills" role="group" aria-labelledby="u-devs-lbl"></div>
        </div>
        <div class="form-row">
          <div class="field"><label for="u-tel">Teléfono</label><input type="tel" id="u-tel" name="telefono" inputmode="tel" value="${esc(u.telefono)}"></div>
          <div class="field"><label for="u-pin">PIN de acceso</label><input type="text" inputmode="numeric" id="u-pin" name="pin_acceso" value="${esc(u.pin_acceso || '')}" placeholder="4 dígitos" autocomplete="off" ${!existing && st.mode === 'sheets' ? 'required' : ''}></div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary" id="btn-save-user">${existing ? 'Guardar cambios' : 'Agregar miembro'}</button>
        </div>
      </form>
    `);
    const rolSel = document.getElementById('u-rol');
    const syncRol = () => {
      const r = { rol: rolSel.value };
      document.getElementById('u-coord-wrap').hidden = !S.isAsesor(r);
      document.getElementById('u-rol-help').textContent = S.isAdmin(r)
        ? 'Ve y edita todo: coordinadores, asesores, prospectos y ventas.'
        : (S.isCoord(r) ? 'Ve solo a sus asesores, con sus prospectos y ventas.' : 'Ve solo los prospectos que tiene asignados.');
    };
    rolSel.addEventListener('change', syncRol);
    syncRol();
    // Desarrollos: se eligen por nombre; en la hoja se guardan igual que antes («Todos» o IDs con coma)
    const devsHidden = document.getElementById('u-devs');
    const pills = document.getElementById('u-devs-pills');
    const paintDevs = () => {
      const all = devsHidden.value === 'Todos';
      const ids = all ? [] : devsHidden.value.split(',').map((x) => x.trim()).filter(Boolean);
      const pill = (val, label, on) => `<button type="button" class="choice-pill${on ? ' is-selected' : ''}" data-dev-pick="${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`;
      pills.innerHTML = pill('Todos', 'Todos', all) + st.data.desarrollos.map((d) => pill(d.id, d.nombre, ids.includes(d.id))).join('');
      pills.querySelectorAll('[data-dev-pick]').forEach((b) => b.addEventListener('click', () => {
        const v = b.getAttribute('data-dev-pick');
        const next = v === 'Todos' ? [] : (ids.includes(v) ? ids.filter((x) => x !== v) : ids.concat([v]));
        devsHidden.value = next.length ? next.join(',') : 'Todos';
        ui.modalDirty = true;
        paintDevs();
        pills.querySelector(`[data-dev-pick="${CSS.escape(v)}"]`)?.focus();
      }));
    };
    paintDevs();

    document.getElementById('form-user').addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = {};
      new FormData(e.target).forEach((v, k) => { payload[k] = String(v).trim(); });
      if (existing) payload.id = existing.id;
      if (!payload.pin_acceso && !existing) delete payload.pin_acceso;
      runBusy(document.getElementById('btn-save-user'), 'Guardando…', async () => {
        // Dos personas con el mismo PIN entrarían al mismo perfil
        const dup = payload.pin_acceso && S.getState().data.equipo.find((x) => x.id !== payload.id && String(x.pin_acceso || '').trim() === payload.pin_acceso);
        if (dup) throw new Error(`Ese PIN ya lo usa ${dup.nombre}. Elige otro.`);
        await S.saveUsuario(payload);
        closeModal(m);
        showToast(existing ? 'Miembro actualizado.' : 'Miembro agregado.');
      });
    });
  }

  function openProfileModal() {
    const st = S.getState();
    if (st.mode === 'demo') {
      const items = st.data.equipo.map((u) => {
        const active = st.currentUser && st.currentUser.id === u.id;
        return `
          <button type="button" class="profile-option${active ? ' is-active' : ''}" aria-pressed="${!!active}" data-pick-demo-user="${esc(u.id)}">
            <span class="user-avatar" aria-hidden="true">${esc(initials(u.nombre))}</span>
            <span class="profile-option-text">
              <span class="cell-primary">${esc(u.nombre)}</span>
              <span class="cell-secondary">${esc(u.rol)}${getUser(u.coordinador_id) ? ' · reporta a ' + esc(getUser(u.coordinador_id).nombre) : ''}</span>
            </span>
            ${active ? '<span class="cell-secondary">En uso</span>' : ''}
          </button>
        `;
      }).join('');
      openModal('Cambiar perfil', `
        <p class="page-subtitle">Datos de ejemplo. Elige a quién quieres ver.</p>
        <div class="profile-list">${items}</div>
      `);
      document.querySelectorAll('[data-pick-demo-user]').forEach((btn) => {
        btn.addEventListener('click', () => {
          S.setDemoUser(btn.getAttribute('data-pick-demo-user'));
          closeModal();
          showToast(`Ahora ves la app como ${S.getState().currentUser.nombre}.`);
        });
      });
    } else {
      const m = openModal('Cambiar usuario', `
        <form id="form-switch-pin" class="form-stack">
          <div class="field">
            <label for="switch-pin-input">Tu PIN</label>
            <input type="password" inputmode="numeric" id="switch-pin-input" required placeholder="4 dígitos">
            <span class="field-help">Verás las pantallas de tu rol.</span>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="btn-switch-pin">Entrar</button>
          </div>
        </form>
      `);
        document.getElementById('form-switch-pin').addEventListener('submit', (e) => {
        e.preventDefault();
        runBusy(document.getElementById('btn-switch-pin'), 'Entrando…', async () => {
          await S.connectSheets(S.getState().sheetsUrl, document.getElementById('switch-pin-input').value.trim());
          closeModal(m);
          showToast(`Hola, ${S.getState().currentUser.nombre}.`);
        }, 'PIN incorrecto.');
      });
    }
  }

  // ---- Acciones globales ----
  function handleRepartirTurno(e) {
    return runBusy(e.currentTarget, 'Repartiendo…', async () => {
      const n = await S.repartirPorTurno();
      showToast(n === 0 ? 'Todos los prospectos ya tienen coordinador.' : `Se ${n === 1 ? 'repartió' : 'repartieron'} ${plural(n, 'prospecto', 'prospectos')} por turno.`);
    }, 'No se pudo repartir.');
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

  // Sin datos todavía: avisa que está cargando o qué falló, en vez de mostrar ceros
  function renderSinDatos(root) {
    const st = S.getState();
    if (st.syncing) {
      root.innerHTML = `
        <div role="status"><span class="sr-only">Cargando datos de Google Sheets</span>
          <div class="skeleton skeleton-title"></div>
          <div class="kpi-grid">${'<div class="skeleton skeleton-kpi"></div>'.repeat(4)}</div>
          ${'<div class="skeleton skeleton-row"></div>'.repeat(4)}
        </div>`;
      return;
    }
    root.innerHTML = emptyState('No se pudieron cargar tus datos', st.syncError || 'Revisa tu conexión a internet.', `
      <button type="button" class="btn btn-primary" id="btn-retry-sync">Reintentar</button>
      <button type="button" class="btn btn-secondary" id="btn-ir-conexion">Revisar conexión</button>`);
    root.querySelector('#btn-retry-sync').addEventListener('click', () => S.syncFromSheets());
    root.querySelector('#btn-ir-conexion').addEventListener('click', () => { ui.ajustesTab = 'conexion'; navigate('ajustes'); });
  }

  function renderActiveView() {
    const root = document.getElementById('contenido-principal');
    if (!root) return;
    const boardX = ui.paintedView === ui.view ? (root.querySelector('.board-scroll')?.scrollLeft || 0) : 0;
    // Un asesor no tiene tablero general ni pantalla de ventas
    if (S.getState().currentUser && S.isAsesor() && ['resumen', 'ventas'].includes(ui.view)) ui.view = 'agenda';
    keepFocus(root, () => {
      if (!S.getState().currentUser && ui.view !== 'ajustes') renderSinDatos(root);
      else if (ui.view === 'resumen') renderResumen(root);
      else if (ui.view === 'prospectos') renderProspectos(root);
      else if (ui.view === 'agenda') renderAgenda(root);
      else if (ui.view === 'ventas') renderVentas(root);
      else if (ui.view === 'ajustes') renderAjustes(root);
    });
    const board = root.querySelector('.board-scroll');
    if (board) board.scrollLeft = boardX;
    ui.paintedView = ui.view;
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
    document.getElementById('global-alert-close').addEventListener('click', () => { ui.dismissedError = S.getState().syncError || ''; renderGlobalAlert(); });
    document.getElementById('drawer-close').addEventListener('click', closeDrawer);
    document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
    document.getElementById('modal-close').addEventListener('click', requestCloseModal);
    document.getElementById('modal-backdrop').addEventListener('click', requestCloseModal);
    document.getElementById('modal-body').addEventListener('input', () => { ui.modalDirty = true; });
    bindSheetDrag();
    syncLayers();
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (ui.modalOpen) requestCloseModal();
        else closeDrawer();
      }
    });

    S.subscribe(() => {
      renderChrome();
      renderActiveView();
      renderDrawerContent();
    });

    await S.init();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
