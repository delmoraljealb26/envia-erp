/* =========================================================================
   ENVIA ERP · modules/treasury.js
   Interfaz de Tesorería y Bancos: dashboard, bandeja de apps, Kardex
   inmutable, operaciones, conciliaciones, reportes y mantenimientos.
   ========================================================================= */
(function () {
  'use strict';
  const NS = (window.ENVIA = window.ENVIA || {});
  NS.modules = NS.modules || {};
  const $ = (s, r) => NS.ui.$(s, r);
  const esc = (v) => NS.ui.esc(v);
  const T = () => NS.treasury;
  const ui = () => NS.ui;

  const TABS = [
    { id: 'resumen', label: 'Resumen de Tesorería', icon: 'bank', sub: 'treasury-summary' },
    { id: 'bandeja', label: 'Bandeja Apps', icon: 'activity', sub: 'treasury-queue' },
    { id: 'kardex', label: 'Kardex Bancario', icon: 'book', sub: 'treasury-kardex' },
    { id: 'reportes', label: 'Reportes', icon: 'chart', sub: 'treasury-reports' },
    { id: 'mantenimiento', label: 'Mantenimientos', icon: 'settings', sub: 'treasury-master' }
  ];
  const STATUS_TONE = { CONFIRMADO: 'success', CONCILIADO: 'info', BORRADOR: 'warning', ANULADO: 'danger', PENDIENTE: 'warning', APROBADO: 'success', RECHAZADO: 'danger', CERRADA: 'success', ABIERTA: 'warning' };
  const state = { tab: 'resumen', account: '', kmonth: '', ktipo: '', korigen: '', kestado: '', kq: '', qtype: '', qstatus: '', report: 'summary', rfrom: '', rto: '', rmonth: '', master: 'banks', masterSection: 'catalogs' };

  function can(action) { return NS.app.canAction('treasury', action); }
  function money(v, currency) {
    const n = Number(v) || 0;
    if (String(currency || '').toUpperCase() === 'VES') return ui().bs(n);
    return ui().usd(n);
  }
  function field(label, html, cls) { return `<label class="field ${cls || ''}"><span>${esc(label)}</span>${html}</label>`; }
  function opts(list, value, label, selected) {
    return list.map((x) => {
      const v = typeof value === 'function' ? value(x) : x[value];
      const l = typeof label === 'function' ? label(x) : (label ? x[label] : x);
      return `<option value="${esc(v)}" ${String(v) === String(selected || '') ? 'selected' : ''}>${esc(l)}</option>`;
    }).join('');
  }
  function tone(t) { return STATUS_TONE[t] || ui().toneFor(t); }
  function activeAccounts() { return NS.store.db.bankAccounts.filter((a) => a.activo); }
  function activeBanks() { return NS.store.db.banks.filter((b) => b.activo); }
  function activeConcepts() { return NS.store.db.treasuryConcepts.filter((c) => c.activo); }
  function activeMethods() { return NS.store.db.paymentMethods.filter((m) => m.activo); }
  function defaultAccount() { return (activeAccounts()[0] || {}).id || ''; }
  function conceptName(id) { const c = T().concept(id); return c ? c.nombre : '—'; }
  function methodName(id) { const m = T().method(id); return m ? m.nombre : '—'; }
  function bankName(id) { const b = T().bank(id); return b ? b.nombre : '—'; }
  function accountName(id) { const a = T().account(id); return a ? a.alias : '—'; }
  function periodLabel() { return 'Tasa BCV ' + ui().bs(ui().rate()) + ' / USD'; }
  // Solo se permiten enlaces http(s) en el comprobante (evita javascript:).
  function safeUrl(u) { const s = String(u || '').trim(); return /^https?:\/\//i.test(s) ? s : ''; }

  function render(view) {
    const allowed = TABS.filter((t) => NS.app.canTab('treasury', t.id));
    if (!allowed.length) {
      view.innerHTML = `<div class="card">${ui().empty('lock', 'Sin opciones de tesorería asignadas', 'Tu rol no tiene pestañas habilitadas dentro de Tesorería y Bancos.')}</div>`;
      return;
    }
    const sub = (NS.router.getSubroute() || {}).sub || '';
    const bySub = TABS.find((t) => t.sub === sub);
    if (bySub && allowed.some((t) => t.id === bySub.id)) state.tab = bySub.id;
    if (!allowed.some((t) => t.id === state.tab)) state.tab = allowed[0].id;

    view.innerHTML = `
      <div class="page-head">
        <div>
          <span class="eyebrow">Finanzas · Kardex inmutable y conciliación</span>
          <h2 class="page-title">Tesorería y Bancos</h2>
          <p class="page-sub">Control multimoneda de bancos, caja y wallets; bandeja de apps; transferencias, reversos y reportes de disponibilidad real.</p>
        </div>
        <div class="page-actions">
          ${can('crear') ? `<button class="btn btn-ghost" id="trx-transfer">${ui().icon('refresh', 16)} Transferir / cambiar divisas</button>
          <button class="btn btn-primary" id="trx-new">${ui().icon('plus', 16)} Nueva entrada / salida</button>` : ''}
        </div>
      </div>
      <div class="tabs-scroll"><div class="tabs">${allowed.map((t) => `<button class="tab ${state.tab === t.id ? 'active' : ''}" data-tab="${t.id}">${ui().icon(t.icon, 15)} ${t.label}</button>`).join('')}</div></div>
      <div id="treasury-content"></div>`;

    view.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      state.tab = b.dataset.tab;
      NS.router.setSubroute('treasury', (TABS.find((t) => t.id === state.tab) || {}).sub || '');
      render(view);
    }));
    const nw = $('#trx-new');
    if (nw) nw.addEventListener('click', () => openMovementModal('ENTRADA', view));
    const tr = $('#trx-transfer');
    if (tr) tr.addEventListener('click', () => openTransferModal(view));

    const content = $('#treasury-content');
    if (state.tab === 'resumen') renderSummary(content, view);
    else if (state.tab === 'bandeja') renderQueue(content, view);
    else if (state.tab === 'kardex') renderKardex(content, view);
    else if (state.tab === 'reportes') renderReports(content, view);
    else renderMaster(content, view);
  }

  function reload(view) {
    try { NS.ui.closeAllModals(); } catch (e) { /* sin modales abiertos */ }
    NS.router.renderRoute(true);
  }

  /* ============================== RESUMEN ================================ */
  function renderSummary(content, view) {
    const s = T().summary();
    const cf = T().cashflow('', '');
    const methods = T().methodSummary();
    const recent = T().movements({}).slice(-6).reverse();
    content.innerHTML = `
      <div class="treasury-kpis">
        <article class="treasury-kpi treasury-kpi-ves">
          <span class="treasury-kpi-label">${ui().icon('bank', 15)} Saldo VES</span>
          <strong>${ui().bs(s.byCurrency.VES)}</strong>
          <small>${activeAccounts().filter((a) => a.moneda === 'VES').length} cuenta(s)</small>
        </article>
        <article class="treasury-kpi treasury-kpi-usd">
          <span class="treasury-kpi-label">${ui().icon('wallet', 15)} Saldo USD</span>
          <strong>${ui().usd(s.byCurrency.USD)}</strong>
          <small>${activeAccounts().filter((a) => a.moneda === 'USD').length} cuenta(s)</small>
        </article>
        <article class="treasury-kpi treasury-kpi-total">
          <span class="treasury-kpi-label">${ui().icon('chart', 15)} Equivalente total</span>
          <strong>${ui().bs(s.totalVes)}</strong>
          <small>${periodLabel()}</small>
        </article>
        <article class="treasury-kpi treasury-kpi-liab">
          <span class="treasury-kpi-label">${ui().icon('users', 15)} Pasivo de terceros</span>
          <strong>${ui().bs(s.thirdParty)}</strong>
          <small>Clientes ${ui().bs(s.clientLiability)} · Conductores ${ui().bs(s.driverLiability)}</small>
        </article>
        <article class="treasury-kpi treasury-kpi-net">
          <span class="treasury-kpi-label">${ui().icon('shield', 15)} Disponibilidad neta real</span>
          <strong>${ui().bs(s.net)}</strong>
          <small>Bancos − fondos de terceros</small>
        </article>
      </div>

      <div class="dash-grid">
        <section class="card">
          <div class="card-head"><div><h3>Posición por cuenta</h3><p>Saldo contable a la fecha · multimoneda</p></div><span class="chip chip-navy">${activeAccounts().length} cuentas</span></div>
          <div class="table-wrap">
            <table class="data-table treasury-table">
              <thead><tr><th>Cuenta</th><th>Banco</th><th>Moneda</th><th class="num">Saldo</th><th class="num">Equivalente VES</th><th></th></tr></thead>
              <tbody>${T().position().map((a) => `<tr>
                <td><strong>${esc(a.alias)}</strong><small class="block mono">${esc(a.numero_cuenta || '—')}</small></td>
                <td>${esc(a.banco)}<small class="block muted">${esc(a.tipo)}</small></td>
                <td>${ui().badge(a.moneda, 'info')}</td>
                <td class="num"><strong>${money(a.saldo_actual, a.moneda)}</strong></td>
                <td class="num">${ui().bs(a.equivalente_ves)}</td>
                <td class="actions-col"><button class="icon-btn" data-open-kardex="${esc(a.id)}" title="Abrir Kardex">${ui().icon('arrowRight', 15)}</button></td>
              </tr>`).join('') || `<tr><td colspan="6">${ui().empty('bank', 'Sin cuentas', 'Crea una cuenta bancaria en Mantenimientos.')}</td></tr>`}</tbody>
            </table>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><h3>Resumen de Tesorería</h3><p>Todos los métodos de pago · histórico completo, sin hover</p></div></div>
          <div class="table-wrap">
            <table class="data-table treasury-table">
              <thead><tr><th>Método</th><th class="num">Operaciones</th><th class="num">Entradas VES</th><th class="num">Salidas VES</th><th class="num">Neto VES</th></tr></thead>
              <tbody>${methods.map((m) => `<tr>
                <td><strong>${esc(m.metodo)}</strong></td>
                <td class="num">${m.operaciones}</td>
                <td class="num pos">${ui().bs(m.entradas)}</td>
                <td class="num neg">${ui().bs(m.salidas)}</td>
                <td class="num"><strong>${ui().bs(m.neto)}</strong></td>
              </tr>`).join('') || `<tr><td colspan="5">${ui().empty('wallet', 'Sin movimientos', 'Registra operaciones para ver el resumen.')}</td></tr>`}</tbody>
            </table>
          </div>
        </section>
      </div>

      <div class="dash-grid">
        <section class="card">
          <div class="card-head"><div><h3>Flujo de caja · histórico</h3><p>Por categoría Operativo / Inversión / Financiamiento</p></div><button class="btn btn-ghost btn-sm" data-report="cashflow">${ui().icon('chart', 14)} Ver reporte</button></div>
          ${cf.length ? ui().bars(cf.map((c) => ({ label: c.categoria, value: c.entradas, sub: 'Salidas ' + ui().bs(c.salidas) })), { format: ui().bs }) : ui().empty('chart', 'Sin flujo', 'No hay movimientos confirmados en el período.')}
        </section>
        <section class="card">
          <div class="card-head"><div><h3>Últimos movimientos</h3><p>Kardex consolidado</p></div><button class="btn btn-ghost btn-sm" data-open-kardex="">${ui().icon('book', 14)} Kardex</button></div>
          <div class="treasury-mini-list">${recent.map((m) => `<button class="treasury-mini" data-movement="${esc(m.id)}">
            <span class="treasury-mini-ico ${m.tipo === 'ENTRADA' ? 'in' : 'out'}">${ui().icon(m.tipo === 'ENTRADA' ? 'download' : 'upload', 14)}</span>
            <span class="treasury-mini-main"><strong>${esc(m.descripcion || conceptName(m.concept_id))}</strong><small>${ui().date(m.fecha_operacion)} · ${esc(accountName(m.bank_account_id))} · ${esc(m.referencia || 'sin ref.')}</small></span>
            <span class="treasury-mini-amt ${m.tipo === 'ENTRADA' ? 'in' : 'out'}">${m.tipo === 'ENTRADA' ? '+' : '−'}${money(m.monto_original, m.moneda)}</span>
          </button>`).join('') || ui().empty('book', 'Sin movimientos', 'Registra la primera entrada o salida.')}</div>
        </section>
      </div>`;
    content.querySelectorAll('[data-open-kardex]').forEach((b) => b.addEventListener('click', () => {
      state.tab = 'kardex'; state.account = b.dataset.openKardex || state.account || defaultAccount();
      NS.router.setSubroute('treasury', 'treasury-kardex'); render(view);
    }));
    content.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', () => {
      state.tab = 'reportes'; state.report = b.dataset.report; NS.router.setSubroute('treasury', 'treasury-reports'); render(view);
    }));
    content.querySelectorAll('[data-movement]').forEach((b) => b.addEventListener('click', () => openMovementDetail(b.dataset.movement, view)));
  }

  /* ============================== BANDEJA ================================ */
  function renderQueue(content, view) {
    const rows = NS.store.db.treasuryQueue
      .filter((q) => !state.qtype || q.tipo_solicitud === state.qtype)
      .filter((q) => !state.qstatus || q.estado === state.qstatus)
      .slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const pending = NS.store.db.treasuryQueue.filter((q) => q.estado === 'PENDIENTE').length;
    content.innerHTML = `
      <section class="card card-flush">
        <div class="card-head card-head-pad">
          <div><h3>Bandeja pre-tesorería</h3><p>Pagos de clientes, comisiones en efectivo y retiros/liquidaciones de conductores</p></div>
          <div class="treasury-toolbar">
            <span class="chip ${pending ? 'chip-orange' : 'chip-navy'}">${pending} pendientes</span>
            ${can('aprobar') ? `<button class="btn btn-ghost btn-sm" id="queue-sim">${ui().icon('refresh', 14)} Simular reporte</button>` : ''}
          </div>
        </div>
        <div class="treasury-filters">
          <label class="field"><span>Tipo</span><select id="q-type"><option value="">Todos</option>${opts([{ v: 'PAGO_CLIENTE', l: 'Pago cliente' }, { v: 'RETIRO_CONDUCTOR', l: 'Retiro conductor' }, { v: 'COMISION_EFECTIVO_CONDUCTOR', l: 'Comisión efectivo' }], 'v', 'l', state.qtype)}</select></label>
          <label class="field"><span>Estado</span><select id="q-status"><option value="">Todos</option>${opts(['PENDIENTE', 'APROBADO', 'RECHAZADO'], (x) => x, (x) => x, state.qstatus)}</select></label>
        </div>
        <div class="table-wrap">
          <table class="data-table treasury-table">
            <thead><tr><th>Solicitud</th><th>Tercero</th><th class="num">Monto</th><th>Método / Ref.</th><th>Cuenta</th><th>Comprobante</th><th>Estado</th><th class="actions-col"></th></tr></thead>
            <tbody>${rows.map((q) => `<tr>
              <td><strong>${esc(String(q.tipo_solicitud).replace(/_/g, ' '))}</strong><small class="block muted">${ui().dateTime(q.created_at)}</small></td>
              <td><strong>${esc(q.tercero_nombre || q.tercero_id)}</strong><small class="block mono">${esc(q.tercero_id)}</small></td>
              <td class="num"><strong>${money(q.monto, q.moneda)}</strong><small class="block muted">Tasa ${ui().bs(q.tasa_bcv)}</small></td>
              <td>${esc(methodName(q.payment_method_id))}<small class="block mono">${esc(q.referencia || '—')}</small></td>
              <td>${esc(accountName(q.bank_account_id))}</td>
              <td>${q.comprobante_url ? `<button class="icon-btn" data-preview="${esc(q.comprobante_url)}" data-label="Comprobante ${esc(q.referencia || '')}" title="Ver comprobante">${ui().icon('eye', 15)}</button>` : '<span class="muted">—</span>'}</td>
              <td>${ui().badge(q.estado, tone(q.estado))}${q.motivo_rechazo ? `<small class="block muted">${esc(q.motivo_rechazo)}</small>` : ''}</td>
              <td class="actions-col">${q.estado === 'PENDIENTE' && can('aprobar') ? `
                <button class="icon-btn success" data-approve="${esc(q.id)}" title="Aprobar e ingresar al Kardex">${ui().icon('check', 15)}</button>
                <button class="icon-btn danger" data-reject="${esc(q.id)}" title="Rechazar con motivo">${ui().icon('x', 15)}</button>` : ''}</td>
            </tr>`).join('') || `<tr><td colspan="8">${ui().empty('activity', 'Bandeja vacía', 'No hay solicitudes con esos filtros.')}</td></tr>`}</tbody>
          </table>
        </div>
      </section>`;
    $('#q-type').addEventListener('change', (e) => { state.qtype = e.target.value; renderQueue(content, view); });
    $('#q-status').addEventListener('change', (e) => { state.qstatus = e.target.value; renderQueue(content, view); });
    const sim = $('#queue-sim');
    if (sim) sim.addEventListener('click', () => {
      try { T().simulateQueue(); ui().toast('Solicitud de prueba creada en la bandeja.', 'success'); reload(view); }
      catch (e) { ui().toast(e.message, 'error'); }
    });
    content.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', () => openQueueApprove(b.dataset.approve, view)));
    content.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', async () => {
      const reason = await ui().prompt('Rechazar solicitud', 'Indica el motivo del rechazo (mínimo 4 caracteres).', '');
      if (reason == null) return;
      try {
        await T().processQueue(b.dataset.reject, 'RECHAZADO', reason);
        ui().toast('Solicitud rechazada con motivo registrado.', 'success');
        reload(view);
      } catch (e) { ui().toast(e.message, 'error'); }
    }));
  }

  function openQueueApprove(id, view) {
    const q = NS.store.db.treasuryQueue.find((x) => x.id === id);
    if (!q) return;
    const o = ui().modal({
      title: 'Aprobar solicitud de app',
      subtitle: `${String(q.tipo_solicitud).replace(/_/g, ' ')} · ${q.tercero_nombre || q.tercero_id}`,
      size: 'sm',
      body: `<div class="trx-summary">
        <div><span>Tercero</span><strong>${esc(q.tercero_nombre || q.tercero_id)}</strong></div>
        <div><span>Monto reportado</span><strong>${money(q.monto, q.moneda)}</strong></div>
        <div><span>Referencia</span><strong class="mono">${esc(q.referencia || '—')}</strong></div>
      </div>
      <form id="q-form" class="form-grid form-grid-tight">
        ${field('Cuenta bancaria destino', `<select name="bank_account_id" required>${opts(activeAccounts(), 'id', (a) => `${a.alias} · ${a.moneda}`, q.bank_account_id)}</select>`, 'field-full')}
        ${field('Método de pago', `<select name="payment_method_id">${opts(activeMethods(), 'id', (m) => `${m.nombre} · ${m.moneda_permitida}`, q.payment_method_id)}</select>`, 'field-full')}
        <p class="form-note field-full">${ui().icon('info', 14)} Al aprobar se registra el movimiento en el Kardex y se actualiza el saldo de la cuenta. La operación es irreversible: para corregir usa anulación con reverso espejo.</p>
      </form>`,
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-primary" id="q-ok">${ui().icon('check', 15)} Aprobar e ingresar</button>`
    });
    o.querySelector('#q-ok').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const f = o.querySelector('#q-form');
      if (!f.reportValidity()) return;
      ui().setBusy(btn, true, 'Procesando...');
      try {
        await T().processQueue(q.id, 'APROBADO', '', {
          bank_account_id: f.elements.bank_account_id.value,
          payment_method_id: f.elements.payment_method_id.value
        });
        ui().toast('Solicitud aprobada y registrada en el Kardex.', 'success');
        reload(view);
      } catch (err) {
        ui().setBusy(btn, false);
        ui().toast(err.message, 'error');
      }
    });
  }

  /* =============================== KARDEX =============================== */
  function renderKardex(content, view) {
    if (!state.account) state.account = defaultAccount();
    if (!state.kmonth) state.kmonth = NS.store.today().slice(0, 7);
    const acc = T().account(state.account);
    const mes = T().accountMonth(state.account, state.kmonth);
    const rows = T().movements({ accountId: state.account, from: mes.from, to: mes.to, tipo: state.ktipo, origen: state.korigen, estado: state.kestado, q: state.kq });
    const entradas = mes.entradas;
    const salidas = mes.salidas;
    const cerrado = T().closedPeriods().find((r) => r.bank_account_id === state.account && String(r.fecha_corte) >= mes.to);
    content.innerHTML = `
      <section class="card card-flush">
        <div class="card-head card-head-pad">
          <div><h3>Kardex Bancario</h3><p>Saldo inicial + entradas − salidas = saldo final del mes · saldos calculados por el motor contable</p></div>
          <div class="treasury-toolbar">
            ${can('editar') ? `<button class="btn btn-ghost btn-sm" id="kx-demo">${ui().icon('plus', 14)} Cargar datos de prueba</button>` : ''}
            <button class="btn btn-ghost btn-sm" id="kx-reconcile" ${can('conciliar') ? '' : 'disabled'}>${ui().icon('shield', 14)} Conciliar / cerrar mes</button>
            ${can('crear') ? `<button class="btn btn-primary btn-sm" id="kx-new">${ui().icon('plus', 14)} Movimiento</button>` : ''}
          </div>
        </div>
        <div class="treasury-filters">
          <label class="field"><span>Banco / Caja</span><select id="kx-account">${opts(activeAccounts(), 'id', (a) => `${a.alias} · ${a.moneda}`, state.account)}</select></label>
          <label class="field"><span>Mes</span><input type="month" id="kx-month" value="${esc(state.kmonth)}"></label>
          <label class="field"><span>Tipo</span><select id="kx-type"><option value="">Todos</option>${opts(['ENTRADA', 'SALIDA'], (x) => x, (x) => x, state.ktipo)}</select></label>
          <label class="field"><span>Origen</span><select id="kx-origin"><option value="">Todos</option>${opts(['APP_CLIENTE', 'APP_CONDUCTOR', 'MANUAL', 'TRANSFERENCIA_INTERNA', 'AJUSTE', 'REVERSO'], (x) => x, (x) => x, state.korigen)}</select></label>
          <label class="field"><span>Estado</span><select id="kx-status"><option value="">Todos</option>${opts(['CONFIRMADO', 'CONCILIADO', 'BORRADOR', 'ANULADO'], (x) => x, (x) => x, state.kestado)}</select></label>
          <label class="field field-grow"><span>Buscar</span><input id="kx-q" placeholder="Referencia, descripción o tercero" value="${esc(state.kq)}"></label>
        </div>
        <div class="treasury-account-bar">
          <span>${ui().icon('bank', 15)} <strong>${esc(acc ? acc.alias : 'Sin cuenta')}</strong> · ${acc ? esc(bankName(acc.bank_id)) : '—'}${cerrado ? ' ' + ui().badge('Mes cerrado', 'warning') : ''}</span>
          <span>Saldo inicial <strong>${money(mes.saldoInicial, mes.moneda)}</strong></span>
          <span>Entradas <strong class="pos">${money(entradas, mes.moneda)}</strong></span>
          <span>Salidas <strong class="neg">${money(salidas, mes.moneda)}</strong></span>
          <span>Saldo final <strong>${money(mes.saldoFinal, mes.moneda)}</strong></span>
        </div>
        <div class="table-wrap">
          <table class="data-table treasury-kardex">
            <thead><tr><th>Fecha</th><th>Referencia / Documento</th><th>Tercero</th><th>Origen</th><th>Concepto / Descripción</th><th>Método</th><th class="num">Tasa BCV</th><th class="num">Débito / Entrada</th><th class="num">Crédito / Salida</th><th class="num">Saldo anterior</th><th class="num">Saldo posterior</th><th>Estado</th><th class="actions-col"></th></tr></thead>
            <tbody>${rows.map((m) => `<tr class="${m.estado === 'ANULADO' ? 'is-void' : ''}">
              <td><strong>${ui().date(m.fecha_operacion)}</strong><small class="block muted">Valor ${ui().date(m.fecha_valor)}</small></td>
              <td class="mono">${esc(m.referencia || '—')}${m.documento_origen_id ? `<small class="block muted">Doc. ${esc(m.documento_origen_id)}</small>` : ''}${safeUrl(m.comprobante_url) ? `<small class="block"><a href="${esc(safeUrl(m.comprobante_url))}" target="_blank" rel="noopener">Ver comprobante</a></small>` : ''}</td>
              <td>${m.tercero_tipo && m.tercero_tipo !== 'INTERNO' ? `${ui().badge(m.tercero_tipo, 'info')}<small class="block mono">${esc(m.tercero_id || '')}</small>` : '<span class="muted">—</span>'}</td>
              <td>${ui().badge(m.origen, m.origen === 'REVERSO' ? 'danger' : (m.origen === 'MANUAL' ? 'neutral' : 'info'))}</td>
              <td><strong>${esc(conceptName(m.concept_id))}</strong><small class="block muted">${esc(m.descripcion || '—')}</small>${m.observaciones ? `<small class="block muted" title="Observaciones">Obs: ${esc(m.observaciones)}</small>` : ''}</td>
              <td>${esc(methodName(m.payment_method_id))}</td>
              <td class="num">${ui().bs(m.tasa_bcv_aplicada)}</td>
              <td class="num pos">${m.tipo === 'ENTRADA' ? money(m.monto_original, m.moneda) : '—'}<small class="block muted">${m.tipo === 'ENTRADA' ? ui().bs(m.monto_equivalente_ves) : ''}</small></td>
              <td class="num neg">${m.tipo === 'SALIDA' ? money(m.monto_original, m.moneda) : '—'}<small class="block muted">${m.tipo === 'SALIDA' ? ui().bs(m.monto_equivalente_ves) : ''}</small></td>
              <td class="num">${money(m.saldo_anterior, acc ? acc.moneda : m.moneda)}</td>
              <td class="num"><strong>${money(m.saldo_posterior, acc ? acc.moneda : m.moneda)}</strong></td>
              <td>${ui().badge(m.estado, tone(m.estado))}${m.motivo_anulacion ? `<small class="block muted">${esc(m.motivo_anulacion)}</small>` : ''}</td>
              <td class="actions-col"><button class="icon-btn" data-movement="${esc(m.id)}" title="Ver detalle">${ui().icon('eye', 15)}</button>
                ${can('anular') && ['CONFIRMADO', 'CONCILIADO'].includes(m.estado) ? `<button class="icon-btn danger" data-void="${esc(m.id)}" title="Anular con reverso espejo">${ui().icon('trash', 15)}</button>` : ''}</td>
            </tr>`).join('') || `<tr><td colspan="13">${ui().empty('book', 'Sin movimientos', 'Ajusta los filtros o registra una operación.')}</td></tr>`}</tbody>
          </table>
        </div>
      </section>`;
    const bind = (id, key) => { const el = $('#' + id); if (el) el.addEventListener('change', () => { state[key] = el.value; renderKardex(content, view); }); };
    bind('kx-account', 'account'); bind('kx-month', 'kmonth'); bind('kx-type', 'ktipo');
    bind('kx-origin', 'korigen'); bind('kx-status', 'kestado');
    const q = $('#kx-q');
    if (q) q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.kq = q.value; renderKardex(content, view); } });
    const nw = $('#kx-new'); if (nw) nw.addEventListener('click', () => openMovementModal('ENTRADA', view));
    const rec = $('#kx-reconcile'); if (rec) rec.addEventListener('click', () => openReconcileModal(state.account, view));
    const demo = $('#kx-demo');
    if (demo) demo.addEventListener('click', async () => {
      const ok = await ui().confirm({ title: 'Cargar datos de prueba', message: 'Se crearán movimientos ficticios en una cuenta VES y una USD para los últimos 3 meses. No afecta cuentas reales que ya tengan movimientos en esas fechas.', confirmText: 'Cargar' });
      if (!ok) return;
      try {
        const n = T().loadDemoData();
        const test = NS.store.db.bankAccounts.find((a) => a.alias === 'Banco Prueba VES' || a.alias === 'Banco Prueba USD');
        if (test) { state.account = test.id; state.kmonth = NS.store.today().slice(0, 7); }
        ui().toast(n ? (n + ' movimiento(s) de prueba creados en «Banco Prueba».') : 'Las cuentas de prueba ya tienen movimientos.', n ? 'success' : 'info');
        reload(view);
      } catch (err) { ui().toast(err.message, 'error'); }
    });
    content.querySelectorAll('[data-movement]').forEach((b) => b.addEventListener('click', () => openMovementDetail(b.dataset.movement, view)));
    content.querySelectorAll('[data-void]').forEach((b) => b.addEventListener('click', () => openVoidModal(b.dataset.void, view)));
  }

  /* ============================ OPERACIONES ============================= */
  function amountPreview(form, account) {
    const el = form.querySelector('#trx-preview');
    if (!el) return;
    const monto = Number(form.elements.monto_original.value) || 0;
    const rate = Number(form.elements.tasa_bcv_aplicada.value) || ui().rate() || 1;
    const com = Number(form.elements.comision_bancaria.value) || 0;
    const igtf = Number(form.elements.monto_igtf.value) || 0;
    const cur = account ? account.moneda : form.elements.moneda.value;
    const usd = cur === 'VES' ? monto / rate : monto;
    const ves = cur === 'VES' ? monto : monto * rate;
    const tipo = form.elements.tipo.value;
    const net = tipo === 'ENTRADA' ? monto - com - igtf : monto + com + igtf;
    el.innerHTML = `<div><span>Equivalente USD</span><strong>${ui().usd(usd)}</strong></div><div><span>Equivalente VES</span><strong>${ui().bs(ves)}</strong></div><div class="calc-total"><span>Efecto en cuenta</span><strong>${tipo === 'ENTRADA' ? '+' : '−'}${money(Math.abs(net), cur)}</strong><small>Saldo posterior ${money((Number(account ? account.saldo_actual : 0) || 0) + (tipo === 'ENTRADA' ? net : -net), cur)}</small></div>`;
  }

  function movementForm(type, preset) {
    const p = preset || {};
    const accId = p.bank_account_id || state.account || defaultAccount();
    const acc = T().account(accId) || activeAccounts()[0] || { moneda: 'VES', saldo_actual: 0 };
    return `<form id="trx-form" class="form-grid form-grid-tight">
      <label class="field"><span>Operación</span><select name="tipo">${opts(['ENTRADA', 'SALIDA'], (x) => x, (x) => x === 'ENTRADA' ? 'Entrada / ingreso' : 'Salida / egreso', type)}</select></label>
      <label class="field"><span>Cuenta bancaria *</span><select name="bank_account_id" required>${opts(activeAccounts(), 'id', (a) => `${a.alias} · ${a.moneda}`, accId)}</select></label>
      <label class="field"><span>Concepto *</span><select name="concept_id" required>${opts(activeConcepts().filter((c) => c.tipo === 'AMBOS' || c.tipo === type), 'id', (c) => c.nombre, p.concept_id || '')}</select></label>
      <label class="field"><span>Método de pago</span><select name="payment_method_id">${opts(activeMethods(), 'id', (m) => `${m.nombre} · ${m.moneda_permitida}`, p.payment_method_id || '')}</select></label>
      <label class="field"><span>Fecha operación *</span><input type="date" name="fecha_operacion" value="${esc(p.fecha_operacion || NS.store.today())}" required></label>
      <label class="field"><span>Fecha valor</span><input type="date" name="fecha_valor" value="${esc(p.fecha_valor || NS.store.today())}"></label>
      <label class="field"><span>Monto *</span><input type="number" name="monto_original" min="0.01" step="0.01" value="${esc(p.monto_original || '')}" required></label>
      <label class="field"><span>Moneda</span><input name="moneda" value="${esc(acc.moneda)}" readonly></label>
      <label class="field"><span>Tasa BCV aplicada *</span><input type="number" name="tasa_bcv_aplicada" min="0.0001" step="0.0001" value="${esc(p.tasa_bcv_aplicada || ui().rate())}" required></label>
      <label class="field"><span>Comisión bancaria</span><input type="number" name="comision_bancaria" min="0" step="0.01" value="${esc(p.comision_bancaria || 0)}"></label>
      <label class="field"><span>IGTF 3%</span><input type="number" name="monto_igtf" min="0" step="0.01" value="${esc(p.monto_igtf || 0)}"></label>
      <label class="field"><span>Referencia</span><input name="referencia" value="${esc(p.referencia || '')}" placeholder="N° pago móvil, Zelle, transferencia"></label>
      <label class="field"><span>N° documento / comprobante</span><input name="documento_origen_id" value="${esc(p.documento_origen_id || '')}" placeholder="Factura, recibo, nota de entrega"></label>
      <label class="field"><span>Tercero</span><select name="tercero_tipo">${opts(['CLIENTE', 'CONDUCTOR', 'PROVEEDOR', 'INTERNO'], (x) => x, (x) => x, p.tercero_tipo || 'INTERNO')}</select></label>
      <label class="field"><span>Cédula / RIF / ID tercero</span><input name="tercero_id" value="${esc(p.tercero_id || '')}" placeholder="V-12345678"></label>
      <label class="field field-full"><span>Descripción</span><input name="descripcion" value="${esc(p.descripcion || '')}" placeholder="Motivo de la operación"></label>
      <label class="field field-full"><span>Observaciones</span><input name="observaciones" value="${esc(p.observaciones || '')}" placeholder="Detalle adicional que debe verse en el Kardex"></label>
      <label class="field field-full"><span>Enlace del comprobante (URL)</span><input name="comprobante_url" value="${esc(p.comprobante_url || '')}" placeholder="https://... (opcional)"></label>
      <div class="calc-result calc-grid field-full" id="trx-preview"></div>
      <p class="form-note field-full">${ui().icon('shield', 14)} El saldo se calcula solo en el motor de tesorería. La referencia de una entrada no puede repetirse en la misma cuenta (antiduplicados).</p>
    </form>`;
  }

  function openMovementModal(type, view, preset) {
    if (!can('crear')) return ui().toast('Tu rol es de solo lectura en Tesorería.', 'warning');
    const o = ui().modal({
      title: type === 'ENTRADA' ? 'Nueva entrada manual' : 'Nueva salida manual',
      subtitle: 'Kardex bancario · asiento contable automático',
      size: 'lg',
      body: movementForm(type, preset),
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-primary" id="trx-save">${ui().icon('check', 15)} Registrar movimiento</button>`
    });
    const form = o.querySelector('#trx-form');
    const acc = () => T().account(form.elements.bank_account_id.value);
    const syncAccount = () => {
      const a = acc();
      if (!a) return;
      form.elements.moneda.value = a.moneda;
      form.elements.tasa_bcv_aplicada.value = T().rateFor(form.elements.fecha_operacion.value) || ui().rate();
      const m = T().method(form.elements.payment_method_id.value);
      const monto = Number(form.elements.monto_original.value) || 0;
      if (m && m.porcentaje_comision) form.elements.comision_bancaria.value = (monto * m.porcentaje_comision / 100).toFixed(2);
      if (m && m.aplica_igtf) {
        const iva = Number(NS.store.db.taxParams.ivaGeneral) || 0;
        form.elements.monto_igtf.value = (monto * (1 + iva / 100) * (Number(NS.store.db.taxParams.igtf) || 0) / 100).toFixed(2);
      }
      amountPreview(form, a);
    };
    ['bank_account_id', 'monto_original', 'tasa_bcv_aplicada', 'comision_bancaria', 'monto_igtf', 'tipo', 'payment_method_id', 'fecha_operacion'].forEach((k) => {
      form.elements[k].addEventListener('input', syncAccount);
      form.elements[k].addEventListener('change', syncAccount);
    });
    form.elements.tipo.addEventListener('change', () => {
      const sel = form.elements.concept_id;
      const options = activeConcepts().filter((c) => c.tipo === 'AMBOS' || c.tipo === form.elements.tipo.value);
      sel.innerHTML = opts(options, 'id', (c) => c.nombre, sel.value);
    });
    syncAccount();
    o.querySelector('#trx-save').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!form.reportValidity()) return;
      ui().setBusy(btn, true, 'Registrando...');
      try {
        const a = acc();
        const out = await T().registerMovement({
          bank_account_id: form.elements.bank_account_id.value,
          fecha_operacion: form.elements.fecha_operacion.value,
          fecha_valor: form.elements.fecha_valor.value,
          referencia: form.elements.referencia.value,
          tipo: form.elements.tipo.value,
          origen: 'MANUAL',
          concept_id: form.elements.concept_id.value,
          payment_method_id: form.elements.payment_method_id.value,
          tercero_tipo: form.elements.tercero_tipo.value,
          tercero_id: form.elements.tercero_id.value,
          descripcion: form.elements.descripcion.value,
          observaciones: form.elements.observaciones.value,
          documento_origen_id: form.elements.documento_origen_id.value,
          comprobante_url: form.elements.comprobante_url.value,
          monto_original: Number(form.elements.monto_original.value),
          moneda: a.moneda,
          tasa_bcv_aplicada: Number(form.elements.tasa_bcv_aplicada.value),
          comision_bancaria: Number(form.elements.comision_bancaria.value),
          monto_igtf: Number(form.elements.monto_igtf.value),
          estado: 'CONFIRMADO'
        });
        const warning = out && out.result && out.result.warning;
        if (warning) ui().toast(warning, 'warning');
        ui().toast('Movimiento registrado en el Kardex.', 'success');
        reload(view);
      } catch (err) {
        ui().setBusy(btn, false);
        ui().toast(err.message, 'error');
      }
    });
  }

  function openTransferModal(view) {
    if (!can('crear')) return ui().toast('Tu rol es de solo lectura en Tesorería.', 'warning');
    const accounts = activeAccounts();
    if (accounts.length < 2) return ui().toast('Necesitas al menos dos cuentas bancarias activas.', 'warning');
    const o = ui().modal({
      title: 'Transferencia / cambio de divisas',
      subtitle: 'Salida y entrada atómicas vinculadas por grupo · diferencial cambiario automático',
      size: 'lg',
      body: `<form id="trf-form" class="form-grid form-grid-tight">
        ${field('Cuenta origen *', `<select name="origen_id" required>${opts(accounts, 'id', (a) => `${a.alias} · ${a.moneda}`, accounts[0].id)}</select>`)}
        ${field('Cuenta destino *', `<select name="destino_id" required>${opts(accounts, 'id', (a) => `${a.alias} · ${a.moneda}`, accounts[1].id)}</select>`)}
        ${field('Fecha *', `<input type="date" name="fecha" value="${NS.store.today()}" required>`)}
        ${field('Tasa BCV *', `<input type="number" name="tasa_bcv_aplicada" min="0.0001" step="0.0001" value="${ui().rate()}" required>`)}
        ${field('Monto a debitar (origen) *', '<input type="number" name="monto" min="0.01" step="0.01" required>')}
        ${field('Monto a acreditar (destino)', '<input type="number" name="monto_destino" min="0.01" step="0.01" placeholder="Se calcula automáticamente">')}
        ${field('Comisión origen', '<input type="number" name="comision_origen" min="0" step="0.01" value="0">')}
        ${field('Comisión destino', '<input type="number" name="comision_destino" min="0" step="0.01" value="0">')}
        ${field('Referencia', '<input name="referencia" placeholder="N° operación (opcional)">', 'field-full')}
        ${field('Descripción', '<input name="descripcion" placeholder="Motivo del cambio o traslado">', 'field-full')}
        <div class="calc-result calc-grid field-full" id="trf-preview"></div>
        <p class="form-note field-full">${ui().icon('info', 14)} Si las monedas difieren, el sistema registra el diferencial cambiario en la cuenta contable correspondiente.</p>
      </form>`,
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-primary" id="trf-save">${ui().icon('refresh', 15)} Ejecutar transferencia</button>`
    });
    const f = o.querySelector('#trf-form');
    const sync = () => {
      const from = T().account(f.elements.origen_id.value);
      const to = T().account(f.elements.destino_id.value);
      if (!from || !to) return;
      const rate = Number(f.elements.tasa_bcv_aplicada.value) || 1;
      const amount = Number(f.elements.monto.value) || 0;
      if (!f.elements.monto_destino.dataset.manual) f.elements.monto_destino.value = T().convert(amount, from.moneda, to.moneda, rate);
      const dest = Number(f.elements.monto_destino.value) || 0;
      const diff = T().convert(dest, to.moneda, 'VES', rate) - T().convert(amount, from.moneda, 'VES', rate);
      const el = o.querySelector('#trf-preview');
      el.innerHTML = `<div><span>Origen</span><strong>${esc(from.alias)} · ${money(amount, from.moneda)}</strong></div><div><span>Destino</span><strong>${esc(to.alias)} · ${money(dest, to.moneda)}</strong></div><div class="calc-total"><span>Diferencial cambiario</span><strong class="${diff >= 0 ? 'pos' : 'neg'}">${ui().bs(Math.abs(diff))} ${diff >= 0 ? 'ganancia' : 'pérdida'}</strong></div>`;
    };
    ['origen_id', 'destino_id', 'monto', 'monto_destino', 'tasa_bcv_aplicada'].forEach((k) => f.elements[k].addEventListener('input', sync));
    f.elements.monto_destino.addEventListener('input', () => { f.elements.monto_destino.dataset.manual = '1'; });
    sync();
    o.querySelector('#trf-save').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!f.reportValidity()) return;
      ui().setBusy(btn, true, 'Ejecutando...');
      try {
        await T().transfer({
          origen_id: f.elements.origen_id.value, destino_id: f.elements.destino_id.value,
          monto: Number(f.elements.monto.value), monto_destino: Number(f.elements.monto_destino.value),
          fecha: f.elements.fecha.value, tasa_bcv_aplicada: Number(f.elements.tasa_bcv_aplicada.value),
          comision_origen: Number(f.elements.comision_origen.value), comision_destino: Number(f.elements.comision_destino.value),
          referencia: f.elements.referencia.value, descripcion: f.elements.descripcion.value
        });
        ui().toast('Transferencia registrada con su asiento contable.', 'success');
        reload(view);
      } catch (err) { ui().setBusy(btn, false); ui().toast(err.message, 'error'); }
    });
  }

  function openReconcileModal(accountId, view) {
    if (!can('conciliar')) return ui().toast('Tu rol no puede conciliar períodos.', 'warning');
    const acc = T().account(accountId) || activeAccounts()[0];
    if (!acc) return ui().toast('No hay cuentas bancarias.', 'warning');
    const o = ui().modal({
      title: 'Conciliación bancaria',
      subtitle: acc.alias + ' · corte de período',
      size: 'sm',
      body: `<form id="rec-form" class="form-grid form-grid-tight">
        ${field('Cuenta', `<input value="${esc(acc.alias)}" readonly>`)}
        ${field('Fecha de corte *', `<input type="date" name="fecha_corte" value="${NS.store.today()}" required>`)}
        ${field('Saldo según libros', `<input value="${ui().bs(acc.saldo_actual)}" readonly>`)}
        ${field('Saldo según estado de cuenta *', `<input type="number" name="saldo_estado_cuenta" step="0.01" value="${acc.saldo_actual}" required>`)}
        ${field('Estado', `<select name="estado">${opts(['ABIERTA', 'CERRADA'], (x) => x, (x) => x, 'ABIERTA')}</select>`)}
        ${field('Observaciones', '<input name="observaciones" placeholder="Notas de conciliación">', 'field-full')}
        <div class="calc-result calc-grid field-full" id="rec-preview"></div>
        <p class="form-note field-full">${ui().icon('lock', 14)} Al cerrar el período, los movimientos con fecha igual o anterior al corte quedarán bloqueados para registro y anulación.</p>
      </form>`,
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-ghost" id="rec-adjust">${ui().icon('plus', 15)} Ajuste por diferencia</button><button class="btn btn-primary" id="rec-save">${ui().icon('check', 15)} Guardar conciliación</button>`
    });
    const f = o.querySelector('#rec-form');
    const diff = () => Number(f.elements.saldo_estado_cuenta.value || 0) - Number(acc.saldo_actual || 0);
    const sync = () => {
      const d = diff();
      o.querySelector('#rec-preview').innerHTML = `<div><span>Diferencia</span><strong class="${Math.abs(d) < 0.01 ? 'pos' : 'neg'}">${ui().bs(Math.abs(d))}</strong></div><div class="calc-total"><span>Resultado</span><strong>${Math.abs(d) < 0.01 ? 'Conciliado' : (d > 0 ? 'Falta registrar ingreso' : 'Falta registrar egreso')}</strong></div>`;
    };
    f.elements.saldo_estado_cuenta.addEventListener('input', sync);
    sync();
    o.querySelector('#rec-adjust').addEventListener('click', () => {
      const d = diff();
      if (Math.abs(d) < 0.01) return ui().toast('No hay diferencia que ajustar.', 'info');
      const tipo = d > 0 ? 'ENTRADA' : 'SALIDA';
      ui().closeModal(o);
      openMovementModal(tipo, view, {
        bank_account_id: acc.id, monto_original: Math.abs(d), moneda: acc.moneda,
        tasa_bcv_aplicada: T().rateFor(f.elements.fecha_corte.value),
        concept_id: (NS.store.db.treasuryConcepts.find((c) => c.codigo === 'AJUSTE_CONCILIACION') || {}).id,
        descripcion: 'Ajuste conciliación bancaria', referencia: 'AJ-' + acc.numero_cuenta.slice(-4) + '-' + f.elements.fecha_corte.value.replace(/-/g, '')
      });
    });
    o.querySelector('#rec-save').addEventListener('click', async (e) => {
      if (!f.reportValidity()) return;
      const btn = e.currentTarget;
      ui().setBusy(btn, true, 'Guardando...');
      try {
        await T().reconcile(acc.id, {
          fecha_corte: f.elements.fecha_corte.value,
          saldo_estado_cuenta: Number(f.elements.saldo_estado_cuenta.value),
          estado: f.elements.estado.value,
          observaciones: f.elements.observaciones.value
        });
        ui().toast('Conciliación guardada.', 'success');
        reload(view);
      } catch (err) { ui().setBusy(btn, false); ui().toast(err.message, 'error'); }
    });
  }

  function openVoidModal(id, view) {
    const m = NS.store.db.bankMovements.find((x) => x.id === id);
    if (!m) return;
    const o = ui().modal({
      title: 'Anular movimiento con reverso espejo',
      subtitle: 'No se elimina historial · se crea el movimiento contrario',
      size: 'sm',
      body: `<div class="trx-summary">
        <div><span>Movimiento</span><strong>${esc(conceptName(m.concept_id))}</strong></div>
        <div><span>Tipo</span><strong>${esc(m.tipo)}</strong></div>
        <div><span>Monto</span><strong>${money(m.monto_original, m.moneda)}</strong></div>
        <div><span>Referencia</span><strong class="mono">${esc(m.referencia || '—')}</strong></div>
      </div>
      <label class="field"><span>Motivo de la anulación *</span><textarea name="motivo" id="void-reason" rows="3" style="width:100%" placeholder="Explica el error u operación duplicada"></textarea></label>
      <p class="form-note">${ui().icon('alert', 14)} El original quedará en estado ANULADO y se creará un movimiento REVERSO con la fecha de hoy. No se permite en períodos cerrados.</p>`,
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-danger" id="void-ok">${ui().icon('trash', 15)} Anular y reversar</button>`
    });
    o.querySelector('#void-ok').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const reason = o.querySelector('#void-reason').value.trim();
      if (reason.length < 4) return ui().toast('Indica el motivo (mínimo 4 caracteres).', 'error');
      ui().setBusy(btn, true, 'Anulando...');
      try {
        await T().reverse(id, reason);
        ui().toast('Movimiento anulado y reverso registrado.', 'success');
        reload(view);
      } catch (err) { ui().setBusy(btn, false); ui().toast(err.message, 'error'); }
    });
  }

  function openMovementDetail(id, view) {
    const m = NS.store.db.bankMovements.find((x) => x.id === id);
    if (!m) return;
    const acc = T().account(m.bank_account_id);
    ui().modal({
      title: 'Detalle del movimiento',
      subtitle: conceptName(m.concept_id) + ' · ' + bankName(acc ? acc.bank_id : ''),
      size: 'lg',
      body: `<div class="detail-grid treasury-detail">
        <div><span>Fecha operación</span><strong>${ui().date(m.fecha_operacion)}</strong></div>
        <div><span>Fecha valor</span><strong>${ui().date(m.fecha_valor)}</strong></div>
        <div><span>Cuenta</span><strong>${esc(accountName(m.bank_account_id))} · ${esc(m.moneda)}</strong></div>
        <div><span>Referencia</span><strong class="mono">${esc(m.referencia || '—')}</strong></div>
        <div><span>Tipo / Origen</span><strong>${esc(m.tipo)} · ${esc(m.origen)}</strong></div>
        <div><span>Método</span><strong>${esc(methodName(m.payment_method_id))}</strong></div>
        <div><span>Tercero</span><strong>${esc(m.tercero_tipo)} ${esc(m.tercero_id || '')}</strong></div>
        <div><span>Tasa BCV congelada</span><strong>${ui().bs(m.tasa_bcv_aplicada)}</strong></div>
        <div><span>Monto original</span><strong>${money(m.monto_original, m.moneda)}</strong></div>
        <div><span>Equivalente USD / VES</span><strong>${ui().usd(m.monto_equivalente_usd)} · ${ui().bs(m.monto_equivalente_ves)}</strong></div>
        <div><span>Comisión / IGTF</span><strong>${money(m.comision_bancaria, m.moneda)} · ${money(m.monto_igtf, m.moneda)}</strong></div>
        <div><span>Saldo anterior / posterior</span><strong>${money(m.saldo_anterior, acc.moneda)} · ${money(m.saldo_posterior, acc.moneda)}</strong></div>
        <div><span>Estado</span><strong>${ui().badge(m.estado, tone(m.estado))}</strong></div>
        <div><span>Asiento contable</span><strong class="mono">${esc(m.entry_id || 'No generado')}</strong></div>
        <div class="field-full"><span>Descripción</span><strong>${esc(m.descripcion || '—')}</strong></div>
        ${m.observaciones ? `<div class="field-full"><span>Observaciones</span><strong>${esc(m.observaciones)}</strong></div>` : ''}
        ${m.documento_origen_id ? `<div><span>N° documento / comprobante</span><strong class="mono">${esc(m.documento_origen_id)}</strong></div>` : ''}
        ${safeUrl(m.comprobante_url) ? `<div><span>Comprobante</span><strong><a href="${esc(safeUrl(m.comprobante_url))}" target="_blank" rel="noopener">Abrir enlace</a></strong></div>` : ''}
        ${m.motivo_anulacion ? `<div class="field-full"><span>Motivo de anulación</span><strong>${esc(m.motivo_anulacion)}</strong></div>` : ''}
      </div>`,
      footer: `<button class="btn btn-primary" data-close-modal>Cerrar</button>`
    });
  }

  /* ============================== REPORTES ============================== */
  const REPORTS = [
    { id: 'summary', label: 'Resumen de Tesorería', icon: 'wallet' },
    { id: 'account', label: 'Estado de cuenta / Kardex', icon: 'book' },
    { id: 'position', label: 'Posición consolidada', icon: 'bank' },
    { id: 'availability', label: 'Disponibilidad vs. terceros', icon: 'shield' },
    { id: 'cashflow', label: 'Flujo de caja', icon: 'chart' },
    { id: 'reconciliation', label: 'Conciliación bancaria', icon: 'check' },
    { id: 'cost', label: 'Costo financiero e impositivo', icon: 'percent' },
    { id: 'fx', label: 'Exposición cambiaria', icon: 'refresh' },
    { id: 'settlement', label: 'Liquidación a conductores', icon: 'clock' }
  ];

  function renderReports(content, view) {
    if (!state.account) state.account = defaultAccount();
    if (!state.rfrom) state.rfrom = NS.store.iso(30);
    if (!state.rto) state.rto = NS.store.today();
    if (!state.rmonth) state.rmonth = NS.store.today().slice(0, 7);
    const report = buildReport();
    content.innerHTML = `
      <section class="card">
        <div class="card-head"><div><h3>Centro de reportes de tesorería</h3><p>Financieros y estadísticos · exportación CSV/Excel e impresión PDF</p></div><span class="chip chip-navy">${periodLabel()}</span></div>
        <div class="treasury-report-grid">${REPORTS.map((r) => `<button class="treasury-report-card ${state.report === r.id ? 'active' : ''}" data-report="${r.id}">${ui().icon(r.icon, 18)}<span>${r.label}</span></button>`).join('')}</div>
        <div class="treasury-filters">
          <label class="field"><span>Cuenta (estado de cuenta)</span><select id="rp-account">${opts(activeAccounts(), 'id', (a) => a.alias, state.account)}</select></label>
          ${state.report === 'account'
            ? `<label class="field"><span>Mes</span><input type="month" id="rp-month" value="${esc(state.rmonth)}"></label>`
            : `<label class="field"><span>Desde</span><input type="date" id="rp-from" value="${esc(state.rfrom)}"></label>
               <label class="field"><span>Hasta</span><input type="date" id="rp-to" value="${esc(state.rto)}"></label>`}
          <div class="field field-grow treasury-report-actions">
            <button class="btn btn-ghost btn-sm" id="rp-csv">${ui().icon('download', 14)} CSV</button>
            <button class="btn btn-ghost btn-sm" id="rp-excel">${ui().icon('file', 14)} Excel</button>
            <button class="btn btn-ghost btn-sm" id="rp-print">${ui().icon('print', 14)} Imprimir / PDF</button>
          </div>
        </div>
      </section>
      <section class="card card-flush">
        <div class="card-head card-head-pad"><div><h3>${esc(report.title)}</h3><p>${esc(report.subtitle)}</p></div><span class="chip chip-orange">${report.rows.length} fila(s)</span></div>
        <div class="table-wrap"><table class="data-table"><thead><tr>${report.columns.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
          <tbody>${report.rows.map((r) => `<tr>${report.columns.map((c) => `<td class="${c.num ? 'num' : ''}">${c.html ? r[c.key] : esc(r[c.key])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${report.columns.length}">${ui().empty('chart', 'Sin datos', 'El período seleccionado no tiene información.')}</td></tr>`}</tbody>
          ${report.totals ? `<tfoot><tr>${report.columns.map((c, i) => `<td class="${c.num ? 'num' : ''}">${i === 0 ? 'TOTALES' : (c.num ? ui().bs(report.totals[c.key] || 0) : '')}</td>`).join('')}</tr></tfoot>` : ''}
        </table></div>
      </section>`;
    content.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', () => { state.report = b.dataset.report; renderReports(content, view); }));
    $('#rp-account').addEventListener('change', (e) => { state.account = e.target.value; renderReports(content, view); });
    const rpMonth = $('#rp-month');
    if (rpMonth) rpMonth.addEventListener('change', (e) => { state.rmonth = e.target.value; renderReports(content, view); });
    const rpFrom = $('#rp-from');
    if (rpFrom) rpFrom.addEventListener('change', (e) => { state.rfrom = e.target.value; renderReports(content, view); });
    const rpTo = $('#rp-to');
    if (rpTo) rpTo.addEventListener('change', (e) => { state.rto = e.target.value; renderReports(content, view); });
    $('#rp-csv').addEventListener('click', () => exportReport(report, 'csv'));
    $('#rp-excel').addEventListener('click', () => exportReport(report, 'excel'));
    $('#rp-print').addEventListener('click', () => printReport(report));
  }

  function buildReport() {
    let from = state.rfrom; let to = state.rto;
    if (state.report === 'account') {
      const mr = T().monthRange(state.rmonth || NS.store.today().slice(0, 7));
      from = mr.from; to = mr.to;
    }
    if (state.report === 'account') {
      const acc = T().account(state.account) || {};
      const rows = T().movements({ accountId: state.account, from, to }).map((m) => ({
        fecha: ui().date(m.fecha_operacion), referencia: m.referencia || '—', tipo: m.tipo,
        concepto: conceptName(m.concept_id), descripcion: m.descripcion || '—',
        debe: m.tipo === 'ENTRADA' ? m.monto_equivalente_ves : 0,
        haber: m.tipo === 'SALIDA' ? m.monto_equivalente_ves : 0,
        saldo: m.saldo_posterior, estado: m.estado
      }));
      return {
        title: 'Estado de cuenta · ' + (acc.alias || 'Cuenta'), subtitle: 'Kardex del ' + ui().date(from) + ' al ' + ui().date(to) + ' · ' + (acc.moneda || ''),
        columns: [{ key: 'fecha', label: 'Fecha' }, { key: 'referencia', label: 'Referencia' }, { key: 'tipo', label: 'Tipo' }, { key: 'concepto', label: 'Concepto' }, { key: 'descripcion', label: 'Descripción' }, { key: 'debe', label: 'Entrada VES', num: true }, { key: 'haber', label: 'Salida VES', num: true }, { key: 'saldo', label: 'Saldo', num: true }, { key: 'estado', label: 'Estado' }],
        rows, totals: { debe: round(rows.reduce((s, r) => s + r.debe, 0)), haber: round(rows.reduce((s, r) => s + r.haber, 0)), saldo: acc.saldo_actual || 0 }
      };
    }
    if (state.report === 'position') {
      const rows = T().position().map((a) => ({ cuenta: a.alias, banco: a.banco, moneda: a.moneda, tipo: a.tipo, saldo: a.saldo_actual, equivalente: a.equivalente_ves }));
      return { title: 'Posición consolidada multimoneda', subtitle: 'Saldos contables por cuenta · ' + periodLabel(), columns: [{ key: 'cuenta', label: 'Cuenta' }, { key: 'banco', label: 'Banco' }, { key: 'moneda', label: 'Moneda' }, { key: 'tipo', label: 'Tipo' }, { key: 'saldo', label: 'Saldo', num: true }, { key: 'equivalente', label: 'Equivalente VES', num: true }], rows, totals: { saldo: 0, equivalente: rows.reduce((s, r) => s + r.equivalente, 0) } };
    }
    if (state.report === 'availability') {
      const s = T().summary();
      const rows = [
        { concepto: 'Saldo contable total de bancos', monto: s.totalVes },
        { concepto: 'Fondos de clientes (wallet)', monto: s.clientLiability },
        { concepto: 'Fondos de conductores por liquidar', monto: s.driverLiability },
        { concepto: 'Total fondos de terceros', monto: s.thirdParty },
        { concepto: 'Disponibilidad neta real ENVIA', monto: s.net }
      ];
      return { title: 'Disponibilidad real vs. fondos de terceros', subtitle: periodLabel(), columns: [{ key: 'concepto', label: 'Concepto' }, { key: 'monto', label: 'Monto VES', num: true }], rows };
    }
    if (state.report === 'cashflow') {
      const rows = T().cashflow(from, to).map((c) => ({ categoria: c.categoria, entradas: c.entradas, salidas: c.salidas, neto: c.neto }));
      return { title: 'Flujo de caja por categoría', subtitle: ui().date(from) + ' al ' + ui().date(to), columns: [{ key: 'categoria', label: 'Categoría' }, { key: 'entradas', label: 'Entradas VES', num: true }, { key: 'salidas', label: 'Salidas VES', num: true }, { key: 'neto', label: 'Neto VES', num: true }], rows, totals: { entradas: rows.reduce((s, r) => s + r.entradas, 0), salidas: rows.reduce((s, r) => s + r.salidas, 0), neto: rows.reduce((s, r) => s + r.neto, 0) } };
    }
    if (state.report === 'reconciliation') {
      const rows = NS.store.db.bankReconciliations.filter((r) => (!from || r.fecha_corte >= from) && (!to || r.fecha_corte <= to)).map((r) => ({ cuenta: accountName(r.bank_account_id), corte: ui().date(r.fecha_corte), libro: r.saldo_libro, banco: r.saldo_estado_cuenta, diferencia: r.diferencia, estado: r.estado, observaciones: r.observaciones || '—' }));
      return { title: 'Reporte de conciliación bancaria', subtitle: ui().date(from) + ' al ' + ui().date(to), columns: [{ key: 'cuenta', label: 'Cuenta' }, { key: 'corte', label: 'Fecha corte' }, { key: 'libro', label: 'Saldo libro', num: true }, { key: 'banco', label: 'Saldo banco', num: true }, { key: 'diferencia', label: 'Diferencia', num: true }, { key: 'estado', label: 'Estado' }, { key: 'observaciones', label: 'Observaciones' }], rows };
    }
    if (state.report === 'summary') {
      const rows = T().methodSummary();
      return {
        title: 'Resumen de Tesorería',
        subtitle: 'Histórico completo por método de pago · ' + periodLabel(),
        columns: [
          { key: 'metodo', label: 'Método' },
          { key: 'operaciones', label: 'Operaciones', num: true },
          { key: 'entradas', label: 'Entradas VES', num: true },
          { key: 'salidas', label: 'Salidas VES', num: true },
          { key: 'neto', label: 'Neto VES', num: true }
        ],
        rows,
        totals: {
          operaciones: rows.reduce((s, r) => s + r.operaciones, 0),
          entradas: rows.reduce((s, r) => s + r.entradas, 0),
          salidas: rows.reduce((s, r) => s + r.salidas, 0),
          neto: rows.reduce((s, r) => s + r.neto, 0)
        }
      };
    }
    if (state.report === 'cost') {
      const c = T().costSummary(from, to);
      return { title: 'Costo financiero e impositivo', subtitle: ui().date(from) + ' al ' + ui().date(to), columns: [{ key: 'concepto', label: 'Concepto' }, { key: 'monto', label: 'Monto VES', num: true }], rows: [{ concepto: 'Comisiones bancarias', monto: c.comisiones }, { concepto: 'IGTF 3%', monto: c.igtf }, { concepto: 'Total costo financiero', monto: c.total }] };
    }
    if (state.report === 'fx') {
      const fx = T().fxExposure();
      return { title: 'Exposición / diferencial cambiario', subtitle: 'Transferencias internas y cambios de divisa', columns: [{ key: 'grupo', label: 'Grupo' }, { key: 'fecha', label: 'Fecha' }, { key: 'movimientos', label: 'Movimientos', num: true }, { key: 'diferencial', label: 'Diferencial VES', num: true }], rows: fx.rows, totals: { diferencial: fx.total } };
    }
    const st = T().settlementStats();
    return { title: 'Tiempo promedio de liquidación a conductores', subtitle: 'Solicitudes aprobadas', columns: [{ key: 'concepto', label: 'Indicador' }, { key: 'valor', label: 'Valor' }], rows: [{ concepto: 'Liquidaciones aprobadas', valor: String(st.count) }, { concepto: 'Tiempo promedio (horas)', valor: String(st.avgHours) }] };
  }

  function round(n) { return Math.round((Number(n) || 0) * 100) / 100; }

  function reportCsv(report) {
    const rows = [report.columns.map((c) => c.label)];
    report.rows.forEach((r) => rows.push(report.columns.map((c) => r[c.key])));
    if (report.totals) rows.push(report.columns.map((c, i) => i === 0 ? 'TOTALES' : (c.num ? report.totals[c.key] || 0 : '')));
    return ui().csv(rows);
  }

  function exportReport(report, kind) {
    const base = 'ENVIA_Tesoreria_' + report.title.replace(/[^\wáéíóúñ]+/gi, '_').replace(/^_+|_+$/g, '');
    if (kind === 'csv') {
      ui().downloadFile(base + '_' + NS.store.today() + '.csv', reportCsv(report));
    } else {
      const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><style>body{font-family:Arial;font-size:11px}h1{font-size:16px;color:#0F1E36}h2{font-size:10px;color:#5B6B82;font-weight:normal}table{border-collapse:collapse;width:100%}th{background:#0F1E36;color:#fff;padding:7px;border:1px solid #0F1E36;text-align:left}td{padding:6px;border:1px solid #D7E1EF}tr:nth-child(even) td{background:#F7F9FC}.num{text-align:right}</style></head><body><h1>ENVIA ERP · ${esc(report.title)}</h1><h2>${esc(report.subtitle)} · ${new Date().toLocaleString('es-VE')}</h2><table><thead><tr>${report.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${report.rows.map((r) => `<tr>${report.columns.map((c) => `<td>${esc(r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`;
      ui().downloadFile(base + '_' + NS.store.today() + '.xls', html, 'application/vnd.ms-excel;charset=utf-8');
    }
    ui().toast('Reporte exportado.', 'success');
  }

  function printReport(report) {
    const body = `<h2>${esc(report.subtitle)}</h2><table><thead><tr>${report.columns.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${report.rows.map((r) => `<tr>${report.columns.map((c) => `<td class="${c.num ? 'num' : ''}">${esc(c.num ? ui().bs(r[c.key]) : r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody>${report.totals ? `<tfoot><tr>${report.columns.map((c, i) => `<td class="${c.num ? 'num' : ''}">${i === 0 ? 'TOTALES' : (c.num ? ui().bs(report.totals[c.key] || 0) : '')}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
    ui().printHTML(report.title, body, { title: report.title, subtitle: report.subtitle, meta: periodLabel() + '<br>Usuario: ' + esc(NS.app.session.usuario) });
  }

  /* ============================ MANTENIMIENTOS ========================== */
  const MASTER_TABS = [
    { id: 'banks', label: 'Bancos' },
    { id: 'accounts', label: 'Cuentas bancarias' },
    { id: 'methods', label: 'Métodos de pago' },
    { id: 'concepts', label: 'Conceptos' },
    { id: 'rates', label: 'Tasas de cambio' },
    { id: 'periods', label: 'Períodos cerrados' }
  ];

  function renderMaster(content, view) {
    content.innerHTML = `
      <section class="card card-flush">
        <div class="card-head card-head-pad">
          <div><h3>Mantenimientos de tesorería</h3><p>Borrado lógico: los registros se activan o inactivan, nunca se eliminan si tienen historial</p></div>
          <div class="treasury-toolbar">
            ${NS.supabase.isConfigured() ? `<button class="btn btn-ghost btn-sm" id="tr-push">${ui().icon('cloud', 14)} Publicar catálogos a Supabase</button>` : `<span class="chip chip-navy">Modo local</span>`}
            ${state.master === 'periods' ? '' : `<button class="btn btn-primary btn-sm" id="tr-new">${ui().icon('plus', 14)} Nuevo registro</button>`}
          </div>
        </div>
        <div class="treasury-subtabs">${MASTER_TABS.map((t) => `<button class="tab ${state.master === t.id ? 'active' : ''}" data-master="${t.id}">${t.label}</button>`).join('')}</div>
        <div id="master-body"></div>
      </section>`;
    content.querySelectorAll('[data-master]').forEach((b) => b.addEventListener('click', () => { state.master = b.dataset.master; renderMaster(content, view); }));
    const push = $('#tr-push');
    if (push) push.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      ui().setBusy(btn, true, 'Publicando...');
      try {
        const n = await T().pushCatalogs();
        ui().setBusy(btn, false);
        ui().toast(n + ' registros publicados en Supabase.', 'success');
      } catch (err) { ui().setBusy(btn, false); ui().toast(err.message, 'error'); }
    });
    const newBtn = $('#tr-new');
    if (newBtn) newBtn.addEventListener('click', () => openMasterForm(state.master, null, view));
    renderMasterTable($('#master-body'), view);
  }

  function renderMasterTable(content, view) {
    const db = NS.store.db;
    const toggleBtn = (coll, id, active) => can('editar') ? `<button class="icon-btn ${active ? 'danger' : 'success'}" data-toggle="${coll}" data-id="${esc(id)}" title="${active ? 'Inactivar' : 'Activar'}">${ui().icon(active ? 'x' : 'check', 15)}</button>` : '';
    const editBtn = (coll, id) => can('editar') ? `<button class="icon-btn" data-edit="${coll}" data-id="${esc(id)}" title="Editar">${ui().icon('edit', 15)}</button>` : '';
    if (state.master === 'banks') {
      content.innerHTML = tableWrap(['Banco', 'Código Sudeban', 'País', 'Estado'], db.banks.map((b) => [
        `<strong>${esc(b.nombre)}</strong>`, `<span class="mono">${esc(b.codigo_sudeban)}</span>`, esc(b.pais), ui().badge(b.activo ? 'Activo' : 'Inactivo', b.activo ? 'success' : 'danger')
      ].concat([[editBtn('banks', b.id) + toggleBtn('banks', b.id, b.activo)]])));
    } else if (state.master === 'accounts') {
      content.innerHTML = tableWrap(['Cuenta', 'Banco', 'Moneda / Tipo', 'Saldo inicial', 'Saldo actual', 'Cuenta contable', 'Estado'], db.bankAccounts.map((a) => [
        `<strong>${esc(a.alias)}</strong><small class="block mono">${esc(a.numero_cuenta || '—')}</small>`,
        esc(bankName(a.bank_id)), `${ui().badge(a.moneda, 'info')} <small class="block muted">${esc(a.tipo)}</small>`,
        money(a.saldo_inicial, a.moneda), `<strong>${money(a.saldo_actual, a.moneda)}</strong>`,
        `<span class="mono">${esc(a.cuenta_contable_id || 'Sin asignar')}</span>`,
        ui().badge(a.activo ? 'Activa' : 'Inactiva', a.activo ? 'success' : 'danger')
      ].concat([[editBtn('accounts', a.id) + toggleBtn('accounts', a.id, a.activo)]])));
    } else if (state.master === 'periods') {
      const periods = T().closedPeriods();
      const superAdmin = !!(NS.session && NS.session.isAdmin && NS.session.isAdmin());
      content.innerHTML = periods.length
        ? tableWrap(['Cuenta', 'Fecha de corte', 'Saldo libro', 'Saldo banco', 'Diferencia', 'Cerrado por', 'Acción'], periods.map((r) => [
          `<strong>${esc(accountName(r.bank_account_id))}</strong>`,
          ui().date(r.fecha_corte),
          money(r.saldo_libro, (T().account(r.bank_account_id) || {}).moneda),
          money(r.saldo_estado_cuenta, (T().account(r.bank_account_id) || {}).moneda),
          money(r.diferencia, (T().account(r.bank_account_id) || {}).moneda),
          `${esc(r.closed_by || '—')}<small class="block muted">${r.closed_at ? ui().dateTime(r.closed_at) : ''}</small>`,
          superAdmin ? `<button class="btn btn-ghost btn-sm" data-reopen="${esc(r.id)}">${ui().icon('refresh', 14)} Reabrir</button>` : `<span class="muted">Solo SuperAdmin</span>`
        ]))
        : ui().empty('lock', 'Sin períodos cerrados', 'Cierra un mes desde Kardex Bancario → «Conciliar / cerrar mes». Aquí podrás reabrirlo si quedó un movimiento por fuera.');
      content.querySelectorAll('[data-reopen]').forEach((b) => b.addEventListener('click', () => openReopenModal(b.dataset.reopen, view)));
    } else if (state.master === 'methods') {
      content.innerHTML = tableWrap(['Método', 'Moneda', 'Comisión', 'IGTF', 'Requisitos', 'Estado'], db.paymentMethods.map((m) => [
        `<strong>${esc(m.nombre)}</strong>`, ui().badge(m.moneda_permitida, 'info'), ui().num(m.porcentaje_comision, 2) + '%',
        m.aplica_igtf ? ui().badge('3%', 'warning') : '—',
        [m.requiere_referencia ? 'Referencia' : '', m.requiere_capture ? 'Comprobante' : ''].filter(Boolean).join(' · ') || '—',
        ui().badge(m.activo ? 'Activo' : 'Inactivo', m.activo ? 'success' : 'danger')
      ].concat([[editBtn('methods', m.id) + toggleBtn('methods', m.id, m.activo)]])));
    } else if (state.master === 'concepts') {
      content.innerHTML = tableWrap(['Concepto', 'Código', 'Tipo', 'Categoría', 'Cuenta contable', 'Aprobación', 'Estado'], db.treasuryConcepts.map((c) => [
        `<strong>${esc(c.nombre)}</strong>`, `<span class="mono">${esc(c.codigo)}</span>`, ui().badge(c.tipo, 'info'), esc(c.categoria_flujo),
        `<span class="mono">${esc(c.cuenta_contable_id || 'Sin asignar')}</span>`, c.requiere_aprobacion ? 'Sí' : 'No',
        ui().badge(c.activo ? 'Activo' : 'Inactivo', c.activo ? 'success' : 'danger')
      ].concat([[editBtn('concepts', c.id) + toggleBtn('concepts', c.id, c.activo)]])));
    } else {
      const rows = db.exchangeRates.slice().sort((a, b) => b.fecha.localeCompare(a.fecha)).map((r) => [
        ui().date(r.fecha), ui().badge(r.fuente, r.fuente === 'BCV' ? 'success' : 'purple'),
        ui().bs(r.tasa_usd_ves), ui().bs(r.tasa_eur_ves), `<span class="muted">${ui().dateTime(r.created_at)}</span>`, ''
      ]);
      content.innerHTML = `<div class="treasury-toolbar treasury-toolbar-pad">
        <button class="btn btn-primary btn-sm" id="fx-live">${ui().icon('refresh', 14)} Capturar tasa BCV en vivo</button>
        <button class="btn btn-ghost btn-sm" id="fx-manual">${ui().icon('plus', 14)} Registrar tasa manual</button>
      </div>` + tableWrap(['Fecha', 'Fuente', 'USD / VES', 'EUR / VES', 'Registrada', ''], rows);
      $('#fx-live').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        ui().setBusy(btn, true, 'Consultando...');
        try {
          const res = await T().refreshBcvRate();
          ui().setBusy(btn, false);
          ui().toast('Tasa BCV capturada: ' + ui().bs(res.rate), 'success');
          renderMaster(content.closest('#treasury-content') || content, view);
        } catch (err) { ui().setBusy(btn, false); ui().toast(err.message, 'error'); }
      });
      $('#fx-manual').addEventListener('click', () => openMasterForm('rates', null, view));
    }
    content.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openMasterForm(b.dataset.edit, b.dataset.id, view)));
    content.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await ui().confirm({ title: 'Cambiar estado', message: 'El registro cambiará de activo a inactivo o viceversa. No se elimina historial.', confirmText: 'Continuar' });
      if (!ok) return;
      try { T().toggle(b.dataset.toggle, b.dataset.id); ui().toast('Estado actualizado.', 'success'); reload(view); }
      catch (e) { ui().toast(e.message, 'error'); }
    }));
  }

  function tableWrap(headers, rows) {
    return `<div class="table-wrap"><table class="data-table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">${ui().empty('database', 'Sin registros', 'Crea el primer registro con el botón Nuevo.')}</td></tr>`}</tbody></table></div>`;
  }

  /* Reapertura de un mes cerrado (solo SuperAdmin) con motivo y auditoría. */
  function openReopenModal(reconciliationId, view) {
    const superAdmin = !!(NS.session && NS.session.isAdmin && NS.session.isAdmin());
    if (!superAdmin) return ui().toast('Solo el SuperAdmin puede reabrir períodos.', 'warning');
    const rec = T().closedPeriods().find((r) => r.id === reconciliationId);
    if (!rec) return ui().toast('No se encontró el cierre seleccionado.', 'warning');
    const o = ui().modal({
      title: 'Reabrir período cerrado',
      subtitle: accountName(rec.bank_account_id) + ' · corte ' + ui().date(rec.fecha_corte),
      size: 'sm',
      body: `<form id="reopen-form" class="form-grid form-grid-tight">
        ${field('Motivo de la reapertura *', '<input name="motivo" required placeholder="Movimiento omitido, ajuste, corrección...">', 'field-full')}
        <p class="form-note field-full">${ui().icon('alert', 14)} Se reabrirán también los cierres posteriores de esta cuenta. Los movimientos conciliados vuelven a CONFIRMADO y la acción queda registrada en la bitácora con usuario, fecha y motivo.</p>
      </form>`,
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-primary" id="reopen-save">${ui().icon('refresh', 15)} Reabrir período</button>`
    });
    const f = o.querySelector('#reopen-form');
    o.querySelector('#reopen-save').addEventListener('click', () => {
      if (!f.reportValidity()) return;
      try {
        const res = T().reopenPeriod(reconciliationId, NS.ui.val(f, 'motivo'));
        ui().closeModal(o);
        ui().toast('Período reabierto · ' + res.reopened + ' cierre(s).', 'success');
        reload(view);
      } catch (e) { ui().toast(e.message, 'error'); }
    });
  }

  function openMasterForm(kind, id, view) {
    if (kind === 'periods') return ui().toast('Los períodos se reabren desde su propia acción.', 'info');
    if (!can('editar')) return ui().toast('Tu rol no puede editar mantenimientos.', 'warning');
    const db = NS.store.db;
    const collections = { banks: 'banks', accounts: 'bankAccounts', methods: 'paymentMethods', concepts: 'treasuryConcepts', rates: 'exchangeRates' };
    const coll = collections[kind];
    const rec = id ? db[coll].find((x) => x.id === id) : {};
    const accounts = db.accounts.filter((a) => a.nivel === 'Cuenta de Movimiento' && a.estado !== 'Inactiva').sort((a, b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));
    const accountOpts = `<option value="">— Sin asignar (alerta no bloqueante) —</option>` + opts(accounts, 'codigo', (a) => `${a.codigo} · ${a.nombre}`, rec.cuenta_contable_id || '');
    let body = '';
    if (kind === 'banks') {
      body = field('Nombre *', `<input name="nombre" value="${esc(rec.nombre || '')}" required>`) + field('Código Sudeban *', `<input name="codigo_sudeban" value="${esc(rec.codigo_sudeban || '')}" required placeholder="0102, ZELLE, CAJA">`) + field('País', `<input name="pais" value="${esc(rec.pais || 'Venezuela')}">`) + field('Estado', `<select name="activo">${opts([{ v: '1', l: 'Activo' }, { v: '0', l: 'Inactivo' }], 'v', 'l', rec.activo === false ? '0' : '1')}</select>`);
    } else if (kind === 'accounts') {
      body = field('Alias *', `<input name="alias" value="${esc(rec.alias || '')}" required>`) + field('Banco *', `<select name="bank_id" required>${opts(db.banks, 'id', 'nombre', rec.bank_id || '')}</select>`) + field('Número de cuenta', `<input name="numero_cuenta" value="${esc(rec.numero_cuenta || '')}">`) + field('Titular', `<input name="titular" value="${esc(rec.titular || 'ENVIA Technology C.A.')}">`) + field('RIF / Cédula', `<input name="rif_cedula" value="${esc(rec.rif_cedula || 'J-41000000-0')}">`) + field('Moneda *', `<select name="moneda">${opts(['VES', 'USD'], (x) => x, (x) => x, rec.moneda || 'VES')}</select>`) + field('Tipo *', `<select name="tipo">${opts(['CORRIENTE', 'AHORRO', 'WALLET', 'CAJA'], (x) => x, (x) => x, rec.tipo || 'CORRIENTE')}</select>`) + field('Saldo inicial', `<input type="number" name="saldo_inicial" step="0.01" value="${esc(rec.saldo_inicial == null ? 0 : rec.saldo_inicial)}" ${rec.id ? 'disabled' : ''}>`) + field('Cuenta contable', `<select name="cuenta_contable_id">${accountOpts}</select>`, 'field-full') + field('Visible en la app', `<select name="visible_en_app">${opts([{ v: '1', l: 'Sí' }, { v: '0', l: 'No' }], 'v', 'l', rec.visible_en_app === false ? '0' : '1')}</select>`) + field('Estado', `<select name="activo">${opts([{ v: '1', l: 'Activa' }, { v: '0', l: 'Inactiva' }], 'v', 'l', rec.activo === false ? '0' : '1')}</select>`) + `<p class="form-note field-full">${ui().icon('info', 14)} El saldo inicial no genera asiento automático: regístralo como apertura en Contabilidad. Una vez la cuenta tiene Kardex, el saldo solo lo calcula el motor.</p>`;
    } else if (kind === 'methods') {
      body = field('Nombre *', `<input name="nombre" value="${esc(rec.nombre || '')}" required>`) + field('Moneda permitida *', `<select name="moneda_permitida">${opts(['VES', 'USD', 'TODAS'], (x) => x, (x) => x, rec.moneda_permitida || 'VES')}</select>`) + field('Comisión (%)', `<input type="number" name="porcentaje_comision" min="0" step="0.01" value="${esc(rec.porcentaje_comision || 0)}">`) + field('¿Aplica IGTF?', `<select name="aplica_igtf">${opts([{ v: '1', l: 'Sí' }, { v: '0', l: 'No' }], 'v', 'l', rec.aplica_igtf ? '1' : '0')}</select>`) + field('¿Requiere referencia?', `<select name="requiere_referencia">${opts([{ v: '1', l: 'Sí' }, { v: '0', l: 'No' }], 'v', 'l', rec.requiere_referencia ? '1' : '0')}</select>`) + field('¿Requiere comprobante?', `<select name="requiere_capture">${opts([{ v: '1', l: 'Sí' }, { v: '0', l: 'No' }], 'v', 'l', rec.requiere_capture ? '1' : '0')}</select>`) + field('Estado', `<select name="activo">${opts([{ v: '1', l: 'Activo' }, { v: '0', l: 'Inactivo' }], 'v', 'l', rec.activo === false ? '0' : '1')}</select>`);
    } else if (kind === 'concepts') {
      body = field('Código *', `<input name="codigo" value="${esc(rec.codigo || '')}" required placeholder="COBRO_APP_CLIENTE">`) + field('Nombre *', `<input name="nombre" value="${esc(rec.nombre || '')}" required>`) + field('Tipo *', `<select name="tipo">${opts(['ENTRADA', 'SALIDA', 'AMBOS'], (x) => x, (x) => x, rec.tipo || 'ENTRADA')}</select>`) + field('Categoría de flujo *', `<select name="categoria_flujo">${opts(['OPERATIVO', 'INVERSION', 'FINANCIAMIENTO'], (x) => x, (x) => x, rec.categoria_flujo || 'OPERATIVO')}</select>`) + field('Cuenta contable', `<select name="cuenta_contable_id">${accountOpts}</select>`, 'field-full') + field('¿Requiere aprobación?', `<select name="requiere_aprobacion">${opts([{ v: '1', l: 'Sí' }, { v: '0', l: 'No' }], 'v', 'l', rec.requiere_aprobacion ? '1' : '0')}</select>`) + field('Estado', `<select name="activo">${opts([{ v: '1', l: 'Activo' }, { v: '0', l: 'Inactivo' }], 'v', 'l', rec.activo === false ? '0' : '1')}</select>`);
    } else {
      body = field('Fecha *', `<input type="date" name="fecha" value="${esc(rec.fecha || NS.store.today())}" required>`) + field('Fuente *', `<select name="fuente">${opts(['BCV', 'OPERATIVA'], (x) => x, (x) => x, rec.fuente || 'BCV')}</select>`) + field('Tasa USD / VES *', `<input type="number" name="tasa_usd_ves" min="0.0001" step="0.0001" value="${esc(rec.tasa_usd_ves || ui().rate())}" required>`) + field('Tasa EUR / VES', `<input type="number" name="tasa_eur_ves" min="0.0001" step="0.0001" value="${esc(rec.tasa_eur_ves || '')}">`);
    }
    const o = ui().modal({
      title: (id ? 'Editar' : 'Nuevo') + ' · ' + (MASTER_TABS.find((t) => t.id === kind) || {}).label,
      size: 'lg',
      body: `<form id="master-form" class="form-grid form-grid-tight">${body}</form>`,
      footer: `<button class="btn btn-ghost" data-close-modal>Cancelar</button><button class="btn btn-primary" id="master-save">${ui().icon('check', 15)} Guardar</button>`
    });
    const f = o.querySelector('#master-form');
    o.querySelector('#master-save').addEventListener('click', () => {
      if (!f.reportValidity()) return;
      try {
        const v = (n) => NS.ui.val(f, n);
        if (kind === 'banks') T().upsert('banks', { id: rec.id, nombre: v('nombre'), codigo_sudeban: v('codigo_sudeban').toUpperCase(), pais: v('pais'), activo: v('activo') === '1' }, ['codigo_sudeban']);
        else if (kind === 'accounts') T().upsert('bankAccounts', { id: rec.id, alias: v('alias'), bank_id: v('bank_id'), numero_cuenta: v('numero_cuenta'), titular: v('titular'), rif_cedula: v('rif_cedula').toUpperCase(), moneda: v('moneda'), tipo: v('tipo'), saldo_inicial: Number(v('saldo_inicial')) || 0, cuenta_contable_id: v('cuenta_contable_id'), visible_en_app: v('visible_en_app') === '1', activo: v('activo') === '1' }, ['alias']);
        else if (kind === 'methods') T().upsert('paymentMethods', { id: rec.id, nombre: v('nombre'), moneda_permitida: v('moneda_permitida'), porcentaje_comision: Number(v('porcentaje_comision')) || 0, aplica_igtf: v('aplica_igtf') === '1', requiere_referencia: v('requiere_referencia') === '1', requiere_capture: v('requiere_capture') === '1', activo: v('activo') === '1' }, ['nombre']);
        else if (kind === 'concepts') T().upsert('treasuryConcepts', { id: rec.id, codigo: v('codigo').toUpperCase(), nombre: v('nombre'), tipo: v('tipo'), categoria_flujo: v('categoria_flujo'), cuenta_contable_id: v('cuenta_contable_id'), requiere_aprobacion: v('requiere_aprobacion') === '1', activo: v('activo') === '1' }, ['codigo']);
        else T().saveRate({ fecha: v('fecha'), fuente: v('fuente'), tasa_usd_ves: Number(v('tasa_usd_ves')), tasa_eur_ves: Number(v('tasa_eur_ves')) });
        ui().toast('Registro guardado.', 'success');
        reload(view);
      } catch (err) { ui().toast(err.message, 'error'); }
    });
  }

  NS.modules.treasury = { render };
})();
