/* =========================================================================
   ENVIA ERP · services/treasuryService.js
   Motor de Tesorería y Bancos: catálogos, Kardex inmutable, bandeja de
   apps, transferencias, reversos espejo, conciliaciones y reportes.

   Modo de operación:
   - Con Supabase configurado y el script `supabase/migrations/treasury_module.sql`
     aplicado, las operaciones se ejecutan con las RPC atómicas (saldos y
     bloqueos calculados en PostgreSQL). Después de cada RPC se refresca la
     caché local para que la interfaz muestre el estado real.
   - Sin Supabase (file://), se usa el mismo motor local con idénticas reglas:
     sin DELETE, saldos secuenciales, bloqueo de períodos cerrados, índice
     antiduplicados y asiento contable automático.
   ========================================================================= */
(function () {
  'use strict';

  const NS = (window.ENVIA = window.ENVIA || {});
  const round = (n, d) => Number((Number(n) || 0).toFixed(d == null ? 2 : d));
  const stamp = () => new Date().toISOString();
  const today = () => new Date().toISOString().slice(0, 10);
  const uid = (p) => NS.store.uid(p || 'trs');
  const user = () => (NS.store.getCurrentUser() || { usuario: 'sistema', nombre: 'Sistema' });

  // Solo VES y USD: la operación no admite criptomonedas (sin Binance/USDT).
  const U = {
    ZELLE: '00000000-0000-0000-0000-000000009001',
    CAJA: '00000000-0000-0000-0000-000000009003'
  };
  const BANKS = [
    ['00000000-0000-0000-0000-000000000102', '0102', 'Banco de Venezuela', 'Venezuela'],
    ['00000000-0000-0000-0000-000000000105', '0105', 'Mercantil', 'Venezuela'],
    ['00000000-0000-0000-0000-000000000108', '0108', 'BBVA Provincial', 'Venezuela'],
    ['00000000-0000-0000-0000-000000000134', '0134', 'Banesco', 'Venezuela'],
    ['00000000-0000-0000-0000-000000000172', '0172', 'Bancamiga', 'Venezuela'],
    ['00000000-0000-0000-0000-000000000191', '0191', 'Banco Nacional de Crédito', 'Venezuela'],
    [U.ZELLE, 'ZELLE', 'Zelle', 'Estados Unidos'],
    [U.CAJA, 'CAJA', 'Caja Efectivo', 'Venezuela']
  ];
  const METHODS = [
    ['20000000-0000-0000-0000-000000000001', 'Pago Móvil', 'VES', true, false, 0, false],
    ['20000000-0000-0000-0000-000000000002', 'Transferencia', 'TODAS', true, true, 0, false],
    ['20000000-0000-0000-0000-000000000003', 'Zelle', 'USD', true, true, 0.5, false],
    ['20000000-0000-0000-0000-000000000005', 'Efectivo USD', 'USD', false, false, 0, true],
    ['20000000-0000-0000-0000-000000000006', 'Efectivo VES', 'VES', false, false, 0, false],
    ['20000000-0000-0000-0000-000000000007', 'Punto de Venta', 'VES', true, false, 1.5, false]
  ];
  const CONCEPTS = [
    ['30000000-0000-0000-0000-000000000001', 'COBRO_APP_CLIENTE', 'Cobro App Cliente', 'ENTRADA', 'OPERATIVO', '4.1.1.01', false],
    ['30000000-0000-0000-0000-000000000002', 'LIQUIDACION_CONDUCTOR', 'Liquidación Conductor', 'SALIDA', 'OPERATIVO', '2.1.1.02', true],
    ['30000000-0000-0000-0000-000000000003', 'PAGO_COMISION_EFECTIVO', 'Cobro de comisión en efectivo', 'ENTRADA', 'OPERATIVO', '4.1.3.01', true],
    ['30000000-0000-0000-0000-000000000004', 'GASTO_OPERATIVO', 'Gasto Operativo', 'SALIDA', 'OPERATIVO', '6.1.2.08', false],
    ['30000000-0000-0000-0000-000000000005', 'NOMINA', 'Nómina', 'SALIDA', 'OPERATIVO', '6.1.1.01', true],
    ['30000000-0000-0000-0000-000000000006', 'COMISION_BANCARIA', 'Comisión Bancaria', 'SALIDA', 'OPERATIVO', '6.1.2.05', false],
    ['30000000-0000-0000-0000-000000000007', 'IGTF_3', 'IGTF 3%', 'SALIDA', 'OPERATIVO', '2.1.2.02', false],
    ['30000000-0000-0000-0000-000000000008', 'TRANSFERENCIA_INTERNA', 'Transferencia Interna', 'AMBOS', 'FINANCIAMIENTO', '', false],
    ['30000000-0000-0000-0000-000000000009', 'DIFERENCIAL_CAMBIARIO', 'Diferencial Cambiario', 'AMBOS', 'FINANCIAMIENTO', '4.2.1.04', false],
    ['30000000-0000-0000-0000-000000000010', 'AJUSTE_CONCILIACION', 'Ajuste Conciliación', 'AMBOS', 'OPERATIVO', '4.2.1.05', true],
    ['30000000-0000-0000-0000-000000000011', 'PAGO_PROVEEDOR', 'Pago Proveedor', 'SALIDA', 'OPERATIVO', '2.1.1.01', true]
  ];
  const ACCOUNTS = [
    ['40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000105', 'Mercantil VES', '0105-0000-00-0000000000', 'ENVIA Technology C.A.', 'J-41000000-0', 'VES', 'CORRIENTE', 180000, '1.1.1.02'],
    ['40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000134', 'Banesco USD', '0134-0000-00-0000000001', 'ENVIA Technology C.A.', 'J-41000000-0', 'USD', 'CORRIENTE', 2400, '1.1.1.03'],
    ['40000000-0000-0000-0000-000000000003', U.CAJA, 'Caja Efectivo VES', 'CAJA-VES', 'ENVIA Technology C.A.', 'J-41000000-0', 'VES', 'CAJA', 45000, '1.1.1.01'],
    ['40000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000134', 'Banesco VES', '0134-0000-00-0000000002', 'ENVIA Technology C.A.', 'J-41000000-0', 'VES', 'CORRIENTE', 95000, '1.1.1.07'],
    ['40000000-0000-0000-0000-000000000006', U.CAJA, 'Caja Efectivo USD', 'CAJA-USD', 'ENVIA Technology C.A.', 'J-41000000-0', 'USD', 'CAJA', 800, '1.1.1.06']
  ];
  const DEMO_MOVES = [
    ['40000000-0000-0000-0000-000000000001', 3, 'ENTRADA', 'APP_CLIENTE', 'COBRO_APP_CLIENTE', 'PM-771204', 'Pago app cliente · carrera', 12000, 'VES', 'CLIENTE', 'V-19654872'],
    ['40000000-0000-0000-0000-000000000001', 1, 'SALIDA', 'MANUAL', 'GASTO_OPERATIVO', 'TRF-004512', 'Alquiler de oficina', 4500, 'VES', 'INTERNO', ''],
    ['40000000-0000-0000-0000-000000000002', 5, 'ENTRADA', 'APP_CLIENTE', 'COBRO_APP_CLIENTE', 'ZL-902311', 'Pago Zelle cliente corporativo', 350, 'USD', 'CLIENTE', 'J-401234567'],
    ['40000000-0000-0000-0000-000000000002', 2, 'SALIDA', 'APP_CONDUCTOR', 'LIQUIDACION_CONDUCTOR', 'ZL-902455', 'Liquidación semanal conductor', 120, 'USD', 'CONDUCTOR', 'V-16874321'],
    ['40000000-0000-0000-0000-000000000003', 1, 'SALIDA', 'MANUAL', 'GASTO_OPERATIVO', 'CJ-000031', 'Combustible y mantenimiento', 800, 'VES', 'INTERNO', ''],
    ['40000000-0000-0000-0000-000000000004', 4, 'ENTRADA', 'APP_CLIENTE', 'COBRO_APP_CLIENTE', 'PM-771988', 'Cobro Pago Móvil clientes', 25000, 'VES', 'CLIENTE', 'V-15876543'],
    ['40000000-0000-0000-0000-000000000006', 2, 'SALIDA', 'MANUAL', 'COMISION_BANCARIA', 'CJ-USD-014', 'Comisión bancaria caja USD', 60, 'USD', 'INTERNO', '']
  ];

  function db() { return NS.store.db; }
  function arr(key) { if (!Array.isArray(db()[key])) db()[key] = []; return db()[key]; }
  function persist() { NS.store.save(); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  /* --------------------- Reparación de textos (mojibake) -------------------- */
  // Datos guardados antes de corregir la codificación pueden contener
  // secuencias como "Pago MÃ³vil" en lugar de "Pago Móvil". Se reparan al
  // arrancar para que también sanen las descripciones de los asientos.
  function fixText(value) {
    let s = String(value == null ? '' : value);
    for (let i = 0; i < 4; i++) {
      const before = s;
      s = s.replace(/\u00C2([\u00A0-\u00BF])/g, '$1');
      s = s.replace(/\u00C3([\u0080-\u00BF])/g, (m, c) => String.fromCharCode(0xC0 + (c.charCodeAt(0) & 0x3F)));
      if (s === before) break;
    }
    // Correcciones puntuales que el patrón genérico no cubre.
    s = s.replace(/Pago M[\u00B3\u00BA]vil/gi, 'Pago Móvil')
      .replace(/M[\u00B3]vil/g, 'Móvil')
      .replace(/\u00C2/g, '');
    return s;
  }

  function repairDeep(node, seen) {
    if (node == null) return node;
    if (typeof node === 'string') return fixText(node);
    if (typeof node !== 'object') return node;
    if (seen.has(node)) return node;
    seen.add(node);
    if (Array.isArray(node)) { node.forEach((v, i) => { node[i] = repairDeep(v, seen); }); return node; }
    Object.keys(node).forEach((k) => { node[k] = repairDeep(node[k], seen); });
    return node;
  }

  function isCrypto(value) { return /USDT|BINANCE|CRIPTO|CRYPTO/i.test(String(value || '')); }

  /* Elimina cualquier rastro de criptomonedas (Binance/USDT) del catálogo y
     del Kardex, y repara textos con codificación dañada. Idempotente. */
  function sanitizeLegacy(d) {
    let changed = false;
    const version = 2;

    const cryptoAccountIds = (d.bankAccounts || [])
      .filter((a) => isCrypto(a.alias) || isCrypto(a.moneda) || isCrypto((bankOf(d, a.bank_id) || {}).nombre) || isCrypto((bankOf(d, a.bank_id) || {}).codigo_sudeban))
      .map((a) => a.id);
    if (cryptoAccountIds.length) {
      d.bankMovements = (d.bankMovements || []).filter((m) => cryptoAccountIds.indexOf(m.bank_account_id) === -1);
      d.treasuryQueue = (d.treasuryQueue || []).filter((q) => cryptoAccountIds.indexOf(q.bank_account_id) === -1);
      d.bankReconciliations = (d.bankReconciliations || []).filter((r) => cryptoAccountIds.indexOf(r.bank_account_id) === -1);
      d.bankAccounts = (d.bankAccounts || []).filter((a) => cryptoAccountIds.indexOf(a.id) === -1);
      changed = true;
    }
    const beforeMethods = (d.paymentMethods || []).length;
    d.paymentMethods = (d.paymentMethods || []).filter((m) => !isCrypto(m.nombre) && !isCrypto(m.moneda_permitida));
    if ((d.paymentMethods || []).length !== beforeMethods) changed = true;

    const beforeBanks = (d.banks || []).length;
    d.banks = (d.banks || []).filter((b) => !isCrypto(b.nombre) && !isCrypto(b.codigo_sudeban));
    if ((d.banks || []).length !== beforeBanks) changed = true;

    // La moneda permitida solo puede ser VES, USD o TODAS.
    (d.paymentMethods || []).forEach((m) => {
      const cur = String(m.moneda_permitida || '').toUpperCase();
      if (!['VES', 'USD', 'TODAS'].includes(cur)) { m.moneda_permitida = 'VES'; changed = true; }
    });

    // El plan de cuentas puede conservar nombres con cripto de versiones previas.
    (d.accounts || []).forEach((a) => {
      if (/binance|usdt/i.test(String(a.nombre || ''))) {
        a.nombre = 'Banco / Billetera USD';
        changed = true;
      }
    });

    repairDeep(d, new Set());
    d.meta = d.meta || {};
    d.meta.treasurySanitize = version;
    // Se persiste para que los textos reparados queden guardados.
    return true;
  }

  function bankOf(d, id) { return (d.banks || []).find((b) => b.id === id); }

  function ensureSeed() {
    const d = db();
    ['banks', 'bankAccounts', 'paymentMethods', 'treasuryConcepts', 'exchangeRates', 'bankMovements', 'treasuryQueue', 'bankReconciliations', 'treasuryAuditLogs'].forEach(arr);
    let changed = sanitizeLegacy(d);
    if (!d.banks.length) {
      BANKS.forEach(([id, codigo, nombre, pais]) => d.banks.push({ id, codigo_sudeban: codigo, nombre, pais, activo: true, created_at: stamp(), updated_at: stamp() }));
      changed = true;
    }
    if (!d.paymentMethods.length) {
      METHODS.forEach(([id, nombre, moneda, ref, cap, com, igtf]) => d.paymentMethods.push({
        id, nombre, moneda_permitida: moneda, requiere_referencia: ref, requiere_capture: cap,
        porcentaje_comision: com, aplica_igtf: igtf, activo: true, created_at: stamp(), updated_at: stamp()
      }));
      changed = true;
    }
    if (!d.treasuryConcepts.length) {
      CONCEPTS.forEach(([id, codigo, nombre, tipo, cat, cta, aprob]) => d.treasuryConcepts.push({
        id, codigo, nombre, tipo, categoria_flujo: cat, cuenta_contable_id: cta,
        requiere_aprobacion: aprob, activo: true, created_at: stamp(), updated_at: stamp()
      }));
      changed = true;
    }
    if (!d.bankAccounts.length) {
      ACCOUNTS.forEach(([id, bank, alias, num, titular, rif, moneda, tipo, saldo, cta]) => d.bankAccounts.push({
        id, bank_id: bank, alias, numero_cuenta: num, titular, rif_cedula: rif, moneda, tipo,
        saldo_inicial: saldo, saldo_actual: saldo, cuenta_contable_id: cta,
        visible_en_app: true, activo: true, created_at: stamp(), updated_at: stamp()
      }));
      changed = true;
    }
    if (!d.exchangeRates.length) {
      const rate = Number(d.taxParams.bcvRate) || 1;
      for (let i = 0; i < 7; i++) d.exchangeRates.push({
        id: uid('fx'), fecha: NS.store.iso(i), fuente: 'BCV', tasa_usd_ves: rate, tasa_eur_ves: round(rate * 1.09, 4), created_at: stamp()
      });
      changed = true;
    }
    if (!d.bankMovements.length && !d.meta.treasurySeeded) {
      d.meta.treasurySeeded = true;
      DEMO_MOVES.forEach(([account, days, tipo, origen, concept, ref, desc, monto, moneda, terceroTipo, tercero]) => {
        try {
          registerLocal({
            bank_account_id: account, fecha_operacion: NS.store.iso(days), referencia: ref,
            tipo, origen, concept_id: conceptId(concept), payment_method_id: methodFor(moneda),
            tercero_tipo: terceroTipo, tercero_id: tercero, descripcion: desc,
            monto_original: monto, moneda, estado: 'CONFIRMADO', role: 'seed'
          });
        } catch (e) { /* datos demo: un movimiento inválido no bloquea el arranque */ }
      });
      changed = true;
    }
    if (!d.treasuryQueue.length && !d.meta.treasuryQueueSeeded) {
      [
        ['PAGO_CLIENTE', 'CLIENTE', 'V-19654872', 'Jesús Alberto Mendoza', '40000000-0000-0000-0000-000000000001', 'Pago Móvil', 'PM-883721', 4500, 'VES', 'PENDIENTE'],
        ['RETIRO_CONDUCTOR', 'CONDUCTOR', 'V-16874321', 'Carlos Eduardo Pérez', '40000000-0000-0000-0000-000000000002', 'Zelle', 'ZL-773190', 120, 'USD', 'PENDIENTE'],
        ['COMISION_EFECTIVO_CONDUCTOR', 'CONDUCTOR', 'V-22109876', 'Luis Fernando Gómez', '40000000-0000-0000-0000-000000000003', 'Efectivo VES', 'CJ-4451', 1176.75, 'VES', 'PENDIENTE']
      ].forEach(([tipo, tt, tid, nombre, acc, met, ref, monto, moneda, estado]) => d.treasuryQueue.push({
        id: uid('q'), tipo_solicitud: tipo, tercero_tipo: tt, tercero_id: tid, tercero_nombre: nombre,
        bank_account_id: acc, payment_method_id: methodId(met), referencia: ref, comprobante_url: '',
        monto, moneda, tasa_bcv: rateFor(today()), estado, motivo_rechazo: '', bank_movement_id: '',
        created_at: stamp(), processed_at: null, processed_by: null
      }));
      d.meta.treasuryQueueSeeded = true;
      changed = true;
    }
    if (changed) persist();
  }

  function bank(id) { return arr('banks').find((b) => b.id === id); }
  function account(id) { return arr('bankAccounts').find((a) => a.id === id); }
  function method(id) { return arr('paymentMethods').find((m) => m.id === id); }
  function concept(id) { return arr('treasuryConcepts').find((c) => c.id === id); }
  function methodId(name) { const m = arr('paymentMethods').find((x) => x.nombre === name); return m ? m.id : ''; }
  function methodFor(currency) {
    const m = arr('paymentMethods').find((x) => x.moneda_permitida === currency && x.activo);
    return m ? m.id : (arr('paymentMethods')[0] || {}).id || '';
  }
  function conceptId(code) { const c = arr('treasuryConcepts').find((x) => x.codigo === code); return c ? c.id : ''; }

  function rateFor(date) {
    const d = String(date || today()).slice(0, 10);
    const rows = arr('exchangeRates').filter((r) => r.fecha <= d).sort((a, b) => b.fecha.localeCompare(a.fecha));
    if (rows.length) return Number(rows[0].tasa_usd_ves) || 0;
    return Number(db().taxParams.bcvRate) || Number((NS.exchangeRate && NS.exchangeRate.getActiveRate()) || 0);
  }

  function isClosed(accountId, fecha) {
    return arr('bankReconciliations').some((r) => r.bank_account_id === accountId && r.estado === 'CERRADA' && String(r.fecha_corte) >= String(fecha));
  }

  // Solo se admiten VES y USD; cualquier otro valor cae a VES.
  function normalizeCurrency(c) { return String(c || 'VES').toUpperCase() === 'USD' ? 'USD' : 'VES'; }

  function convert(amount, from, to, rate) {
    const a = Number(amount) || 0;
    const f = normalizeCurrency(from);
    const t = normalizeCurrency(to);
    if (f === t) return round(a, 4);
    const usd = f === 'VES' ? a / rate : a;
    const out = t === 'VES' ? usd * rate : usd;
    return round(out, 4);
  }

  function equivalents(monto, moneda, rate, comision, igtf) {
    const grossUsd = normalizeCurrency(moneda) === 'VES' ? monto / rate : monto;
    const comUsd = normalizeCurrency(moneda) === 'VES' ? comision / rate : comision;
    const igtfUsd = normalizeCurrency(moneda) === 'VES' ? igtf / rate : igtf;
    return {
      monto_equivalente_usd: round(grossUsd, 2),
      monto_equivalente_ves: round(grossUsd * rate, 2),
      comision_usd: round(comUsd, 2),
      igtf_usd: round(igtfUsd, 2)
    };
  }

  function audit(tabla, registroId, accion, antes, despues) {
    const u = user();
    arr('treasuryAuditLogs').unshift({
      id: uid('taud'), tabla, registro_id: registroId, accion,
      datos_antes: antes || null, datos_despues: despues || null,
      usuario: u.usuario, created_at: stamp()
    });
    if (arr('treasuryAuditLogs').length > 2000) arr('treasuryAuditLogs').length = 2000;
  }

  /* ----------------------- Asiento contable automático ---------------------- */
  function postEntry(m) {
    const acc = account(m.bank_account_id);
    const con = concept(m.concept_id);
    if (!acc || !con) return { ok: false, warning: 'Movimiento sin cuenta bancaria o concepto.' };
    if (con.codigo === 'TRANSFERENCIA_INTERNA') return { ok: false, warning: '' };
    const bankCode = acc.cuenta_contable_id;
    const conceptCode = con.cuenta_contable_id;
    if (!bankCode || !conceptCode) {
      return { ok: false, warning: `Asiento no generado: asigna cuenta contable al ${!bankCode ? 'banco' : 'concepto'} «${!bankCode ? acc.alias : con.nombre}».` };
    }
    const rate = Number(m.tasa_bcv_aplicada) || rateFor(m.fecha_operacion);
    const gross = round(Number(m.monto_equivalente_ves) || 0, 2);
    const com = round(convert(Number(m.comision_bancaria) || 0, m.moneda, 'VES', rate), 2);
    const igtf = round(convert(Number(m.monto_igtf) || 0, m.moneda, 'VES', rate), 2);
    const lines = [];
    if (m.tipo === 'ENTRADA') {
      const net = round(gross - com - igtf, 2);
      if (net < 0) return { ok: false, warning: 'Asiento no generado: comisión e IGTF superan el monto del ingreso.' };
      if (net > 0) lines.push({ cuenta: bankCode, debe: net, haber: 0 });
      if (com > 0) lines.push({ cuenta: '6.1.2.05', debe: com, haber: 0 });
      if (igtf > 0) lines.push({ cuenta: '1.1.5.01', debe: igtf, haber: 0 });
      lines.push({ cuenta: conceptCode, debe: 0, haber: gross });
    } else {
      lines.push({ cuenta: conceptCode, debe: gross, haber: 0 });
      if (com > 0) lines.push({ cuenta: '6.1.2.05', debe: com, haber: 0 });
      if (igtf > 0) lines.push({ cuenta: '1.1.5.01', debe: igtf, haber: 0 });
      lines.push({ cuenta: bankCode, debe: 0, haber: round(gross + com + igtf, 2) });
    }
    try {
      const entry = NS.store.postEntry({
        fecha: m.fecha_operacion, descripcion: `Tesorería · ${con.nombre} · ${m.descripcion || m.referencia || ''}`.trim(),
        referencia: m.id, origen: 'treasury', tasa_bcv: rate, lines
      });
      m.entry_id = entry.id;
      return { ok: true, warning: '' };
    } catch (e) {
      return { ok: false, warning: 'Asiento no generado: ' + e.message };
    }
  }

  function reverseEntry(m, mirror) {
    if (!m.entry_id) return { ok: false, warning: '' };
    const original = (db().entries || []).find((e) => e.id === m.entry_id);
    if (!original) return { ok: false, warning: '' };
    try {
      const entry = NS.store.postEntry({
        fecha: mirror.fecha_operacion,
        descripcion: `Reverso tesorería · ${original.descripcion}`,
        referencia: mirror.id, origen: 'treasury', tasa_bcv: mirror.tasa_bcv_aplicada,
        lines: original.lines.map((l) => ({ cuenta: l.cuenta, debe: l.haber, haber: l.debe }))
      });
      mirror.entry_id = entry.id;
      return { ok: true, warning: '' };
    } catch (e) {
      return { ok: false, warning: 'Reverso contable no generado: ' + e.message };
    }
  }

  /* ------------------------------ Motor local ------------------------------- */
  function applyDelta(acc, type, grossAcc, comAcc, igtfAcc) {
    const delta = type === 'ENTRADA'
      ? round(grossAcc - comAcc - igtfAcc, 2)
      : round(-(grossAcc + comAcc + igtfAcc), 2);
    const before = round(Number(acc.saldo_actual) || 0, 2);
    return { before, after: round(before + delta, 2) };
  }

  function registerLocal(data, opts) {
    const acc = account(data.bank_account_id);
    if (!acc) throw new Error('Selecciona una cuenta bancaria válida.');
    if (!acc.activo) throw new Error('La cuenta bancaria está inactiva.');
    const monto = round(Number(data.monto_original) || 0, 2);
    if (monto <= 0) throw new Error('El monto debe ser mayor a cero.');
    const rate = round(Number(data.tasa_bcv_aplicada) || rateFor(data.fecha_operacion), 4);
    if (rate <= 0) throw new Error('La tasa BCV debe ser mayor a cero.');
    const fecha = String(data.fecha_operacion || today()).slice(0, 10);
    if (isClosed(acc.id, fecha)) throw new Error('El período contable está cerrado para esa fecha. Usa una fecha posterior al corte.');
    const lastDate = arr('bankMovements')
      .filter((m) => m.bank_account_id === acc.id && m.estado !== 'ANULADO' && m.estado !== 'BORRADOR')
      .reduce((max, m) => (m.fecha_operacion > max ? m.fecha_operacion : max), '');
    if (lastDate && fecha < lastDate) {
      throw new Error(`La fecha no puede ser anterior al último movimiento de la cuenta (${lastDate}). Registra primero las operaciones pendientes.`);
    }
    const tipo = data.tipo === 'SALIDA' ? 'SALIDA' : 'ENTRADA';
    const origen = data.origen || 'MANUAL';
    const ref = String(data.referencia || '').trim();
    if (tipo === 'ENTRADA' && ref && origen !== 'REVERSO') {
      const dup = arr('bankMovements').find((m) => m.bank_account_id === acc.id && m.referencia === ref && m.tipo === 'ENTRADA' && ['CONFIRMADO', 'CONCILIADO'].includes(m.estado));
      if (dup) throw new Error(`Pago duplicado: la referencia ${ref} ya existe en esta cuenta.`);
    }
    const moneda = normalizeCurrency(data.moneda || acc.moneda);
    const comision = round(Number(data.comision_bancaria) || 0, 2);
    const igtf = round(Number(data.monto_igtf) || 0, 2);
    const grossAcc = convert(monto, moneda, acc.moneda, rate);
    const comAcc = convert(comision, moneda, acc.moneda, rate);
    const igtfAcc = convert(igtf, moneda, acc.moneda, rate);
    const eq = equivalents(monto, moneda, rate, comision, igtf);
    const estado = data.estado || 'CONFIRMADO';
    const bal = estado === 'BORRADOR' || estado === 'ANULADO' ? { before: acc.saldo_actual, after: acc.saldo_actual } : applyDelta(acc, tipo, grossAcc, comAcc, igtfAcc);
    const movement = {
      id: uid('bmv'), bank_account_id: acc.id, fecha_operacion: fecha, fecha_valor: String(data.fecha_valor || fecha).slice(0, 10),
      referencia: ref, tipo, origen, concept_id: data.concept_id || '', payment_method_id: data.payment_method_id || '',
      documento_origen_id: String(data.documento_origen_id || '').trim(), tercero_tipo: data.tercero_tipo || 'INTERNO',
      tercero_id: data.tercero_id || '', descripcion: String(data.descripcion || '').trim(),
      observaciones: String(data.observaciones || '').trim(),
      monto_original: monto, moneda, tasa_bcv_aplicada: rate,
      monto_equivalente_usd: eq.monto_equivalente_usd, monto_equivalente_ves: eq.monto_equivalente_ves,
      comision_bancaria: comision, monto_igtf: igtf,
      saldo_anterior: round(bal.before, 2), saldo_posterior: round(bal.after, 2),
      estado, transfer_group_id: data.transfer_group_id || '', parent_movement_id: data.parent_movement_id || '',
      motivo_anulacion: '', reconciliation_id: data.reconciliation_id || '', comprobante_url: data.comprobante_url || '',
      created_by: user().usuario, approved_by: user().usuario, created_at: stamp(),
      entry_id: ''
    };
    if (!movement.concept_id) throw new Error('Selecciona un concepto de tesorería.');
    const conceptRef = concept(movement.concept_id);
    if (!conceptRef || !conceptRef.activo) throw new Error('El concepto de tesorería seleccionado no existe o está inactivo.');
    if (estado === 'CONFIRMADO' || estado === 'CONCILIADO') acc.saldo_actual = round(bal.after, 2);
    arr('bankMovements').push(movement);
    let result = { movement, warning: '' };
    if (estado === 'CONFIRMADO' || estado === 'CONCILIADO') {
      const posted = opts && opts.skipEntry ? { warning: '' } : postEntry(movement);
      if (posted.warning) result.warning = posted.warning;
    }
    if (!opts || !opts.silent) {
      audit('bank_movements', movement.id, 'crear', null, clone(movement));
      NS.store.addAuditLog('crear', 'treasury', `${tipo} ${acc.alias} · ${movement.descripcion || ref}`, movement.id);
      persist();
    }
    return result;
  }

  /* ---------------------- Capa remota (RPC atómicas) ----------------------- */
  let remoteState = 'unknown';

  async function remoteReady() {
    if (!NS.supabase.isConfigured()) return false;
    if (remoteState !== 'unknown') return remoteState === 'ready';
    try {
      await NS.supabase.select('banks', 'select=id&limit=1');
      remoteState = 'ready';
      return true;
    } catch (e) {
      remoteState = 'local';
      return false;
    }
  }

  async function pullRemote() {
    const [accs, moves, queue, recs, banks, methods, concepts] = await Promise.all([
      NS.supabase.select('bank_accounts', 'select=*&order=alias'),
      NS.supabase.select('bank_movements', 'select=*&order=fecha_operacion.desc&limit=1000'),
      NS.supabase.select('treasury_app_queue', 'select=*&order=created_at.desc&limit=300'),
      NS.supabase.select('bank_reconciliations', 'select=*&order=fecha_corte.desc&limit=200'),
      NS.supabase.select('banks', 'select=*&order=nombre'),
      NS.supabase.select('payment_methods', 'select=*&order=nombre'),
      NS.supabase.select('treasury_concepts', 'select=*&order=codigo')
    ]);
    if (Array.isArray(accs)) db().bankAccounts = accs;
    if (Array.isArray(moves)) db().bankMovements = moves.reverse();
    if (Array.isArray(queue)) db().treasuryQueue = queue;
    if (Array.isArray(recs)) db().bankReconciliations = recs;
    if (Array.isArray(banks) && banks.length) db().banks = banks;
    if (Array.isArray(methods) && methods.length) db().paymentMethods = methods;
    if (Array.isArray(concepts) && concepts.length) db().treasuryConcepts = concepts;
    // La nube puede conservar catálogos antiguos: se vuelve a sanear.
    sanitizeLegacy(db());
    persist();
  }

  async function pullEntry(entryId) {
    if (!entryId) return;
    try {
      const rows = await NS.supabase.select('accounting_entries', 'select=*&id=eq.' + encodeURIComponent(entryId));
      if (!Array.isArray(rows) || !rows.length) return;
      const lines = await NS.supabase.select('accounting_entry_lines', 'select=*&entry_id=eq.' + encodeURIComponent(entryId) + '&order=orden');
      const entry = {
        ...rows[0],
        lines: (lines || []).map((l) => ({ cuenta: l.cuenta, debe: Number(l.debe) || 0, haber: Number(l.haber) || 0 }))
      };
      const list = arr('entries');
      const idx = list.findIndex((e) => e.id === entry.id);
      if (idx >= 0) list[idx] = entry; else list.push(entry);
      persist();
    } catch (e) { /* la caché contable se refrescará en la próxima sincronización */ }
  }

  async function remoteOrLocal(fn, args, localFn, entryOf) {
    if (await remoteReady()) {
      try {
        const out = await NS.supabase.rpc(fn, args);
        await pullRemote();
        if (entryOf) await pullEntry(entryOf(out));
        return { remote: true, result: out, warning: '' };
      } catch (e) {
        NS.ui.toast('Supabase rechazó la operación: ' + e.message + '. Se registró localmente.', 'warning');
      }
    }
    return { remote: false, result: localFn(), warning: '' };
  }

  /* ------------------------------- API pública ------------------------------ */
  async function registerMovement(data) {
    const base = {
      p_bank_account_id: data.bank_account_id, p_fecha_operacion: data.fecha_operacion || today(),
      p_fecha_valor: data.fecha_valor || data.fecha_operacion || today(), p_referencia: data.referencia || '',
      p_tipo: data.tipo, p_origen: data.origen || 'MANUAL', p_concept_id: data.concept_id || null,
      p_payment_method_id: data.payment_method_id || null, p_tercero_tipo: data.tercero_tipo || 'INTERNO',
      p_tercero_id: data.tercero_id || '', p_descripcion: data.descripcion || '',
      p_monto_original: Number(data.monto_original) || 0, p_moneda: data.moneda,
      p_tasa_bcv: Number(data.tasa_bcv_aplicada) || rateFor(data.fecha_operacion),
      p_comision_bancaria: Number(data.comision_bancaria) || 0, p_monto_igtf: Number(data.monto_igtf) || 0,
      p_comprobante_url: data.comprobante_url || '', p_usuario: user().usuario
    };
    const extra = {
      p_documento_origen_id: String(data.documento_origen_id || '').trim(),
      p_observaciones: String(data.observaciones || '').trim()
    };
    if (await remoteReady()) {
      try {
        const out = await NS.supabase.rpc('rpc_register_bank_movement_v2', { ...base, ...extra });
        await pullRemote();
        await pullEntry(out && out.entry_id);
        return { remote: true, result: out, warning: '' };
      } catch (e) {
        const msg = String((e && e.message) || '');
        const missingRpc = /could not find|does not exist|schema cache|PGRST202|404/i.test(msg);
        if (!missingRpc) throw e;
        // Migración de detalle aún no aplicada: se usa la RPC original.
        const out = await NS.supabase.rpc('rpc_register_bank_movement', base);
        await pullRemote();
        await pullEntry(out && out.entry_id);
        return { remote: true, result: out, warning: 'Observaciones y N° documento no se guardaron en el servidor: falta aplicar la migración de detalle.' };
      }
    }
    return { remote: false, result: registerLocal(data), warning: '' };
  }

  async function transfer(data) {
    const origin = account(data.origen_id);
    const dest = account(data.destino_id);
    if (!origin || !dest) throw new Error('Selecciona las cuentas de origen y destino.');
    if (origin.id === dest.id) throw new Error('Las cuentas de origen y destino deben ser diferentes.');
    const group = uid('trf');
    const rate = Number(data.tasa_bcv_aplicada) || rateFor(data.fecha);
    const amountOrigin = round(Number(data.monto) || 0, 2);
    if (amountOrigin <= 0) throw new Error('El monto de la transferencia debe ser mayor a cero.');
    const amountDest = round(Number(data.monto_destino) || convert(amountOrigin, origin.moneda, dest.moneda, rate), 2);
    if (round(Number(data.comision_origen) || 0, 2) >= amountOrigin) throw new Error('La comisión de origen debe ser menor al monto transferido.');
    if (round(Number(data.comision_destino) || 0, 2) >= amountDest) throw new Error('La comisión de destino debe ser menor al monto acreditado.');
    const runLocal = () => {
      const outM = registerLocal({
        bank_account_id: origin.id, fecha_operacion: data.fecha || today(), referencia: data.referencia || group,
        tipo: 'SALIDA', origen: 'TRANSFERENCIA_INTERNA', concept_id: conceptId('TRANSFERENCIA_INTERNA'),
        payment_method_id: origin.payment_method_id || methodFor(origin.moneda), tercero_tipo: 'INTERNO', tercero_id: dest.id,
        descripcion: `Transferencia a ${dest.alias}`, monto_original: amountOrigin, moneda: origin.moneda,
        tasa_bcv_aplicada: rate, comision_bancaria: Number(data.comision_origen) || 0, monto_igtf: 0,
        transfer_group_id: group, estado: 'CONFIRMADO'
      }, { silent: true, skipEntry: true });
      const inM = registerLocal({
        bank_account_id: dest.id, fecha_operacion: data.fecha || today(), referencia: data.referencia || group,
        tipo: 'ENTRADA', origen: 'TRANSFERENCIA_INTERNA', concept_id: conceptId('TRANSFERENCIA_INTERNA'),
        payment_method_id: dest.payment_method_id || methodFor(dest.moneda), tercero_tipo: 'INTERNO', tercero_id: origin.id,
        descripcion: `Transferencia desde ${origin.alias}`, monto_original: amountDest, moneda: dest.moneda,
        tasa_bcv_aplicada: rate, comision_bancaria: Number(data.comision_destino) || 0, monto_igtf: 0,
        transfer_group_id: group, estado: 'CONFIRMADO'
      }, { silent: true, skipEntry: true });
      const originsVes = convert(amountOrigin, origin.moneda, 'VES', rate);
      const destVes = convert(amountDest, dest.moneda, 'VES', rate);
      const comOVes = convert(Number(data.comision_origen) || 0, origin.moneda, 'VES', rate);
      const comDVes = convert(Number(data.comision_destino) || 0, dest.moneda, 'VES', rate);
      const comVes = round(comOVes + comDVes, 2);
      const diff = round(destVes - originsVes, 2);
      const bankO = origin.cuenta_contable_id;
      const bankD = dest.cuenta_contable_id;
      let warning = '';
      if (bankO && bankD) {
        const lines = [{ cuenta: bankD, debe: round(destVes - comDVes, 2), haber: 0 }];
        if (comVes > 0) lines.push({ cuenta: '6.1.2.05', debe: comVes, haber: 0 });
        lines.push({ cuenta: bankO, debe: 0, haber: round(originsVes + comOVes, 2) });
        if (Math.abs(diff) >= 0.01) {
          if (diff > 0) lines.push({ cuenta: '4.2.1.04', debe: 0, haber: diff });
          else lines.push({ cuenta: '6.1.2.07', debe: Math.abs(diff), haber: 0 });
        }
        try {
          NS.store.postEntry({ fecha: data.fecha || today(), descripcion: `Transferencia interna ${origin.alias} → ${dest.alias}`, referencia: group, origen: 'treasury', tasa_bcv: rate, lines });
        } catch (e) { warning = 'Asiento de transferencia no generado: ' + e.message; }
      } else {
        warning = 'Asiento de transferencia no generado: falta cuenta contable en el banco.';
      }
      audit('bank_movements', group, 'transferir', null, { origen: outM.movement.id, destino: inM.movement.id, diff });
      NS.store.addAuditLog('transferir', 'treasury', `Transferencia ${origin.alias} → ${dest.alias}`, group);
      persist();
      return { group, origen: outM.movement, destino: inM.movement, diferencial: diff, warning };
    };
    if (await remoteReady()) {
      try {
        const out = await NS.supabase.rpc('rpc_transfer_between_accounts', {
          p_origen_id: origin.id, p_destino_id: dest.id, p_monto: amountOrigin,
          p_monto_destino: amountDest, p_fecha: data.fecha || today(), p_tasa_bcv: rate,
          p_referencia: data.referencia || group, p_descripcion: data.descripcion || '',
          p_comision_origen: Number(data.comision_origen) || 0, p_comision_destino: Number(data.comision_destino) || 0,
          p_usuario: user().usuario
        });
        await pullRemote();
        await pullEntry(out && out.entry_id);
        return { remote: true, result: out, warning: '' };
      } catch (e) {
        NS.ui.toast('Supabase rechazó la transferencia: ' + e.message + '. Se registró localmente.', 'warning');
      }
    }
    return { remote: false, result: runLocal(), warning: '' };
  }

  function reverseLocal(id, motivo) {
    const original = arr('bankMovements').find((m) => m.id === id);
    if (!original) throw new Error('Movimiento no encontrado.');
    if (original.estado === 'ANULADO') throw new Error('El movimiento ya fue anulado.');
    if (!['CONFIRMADO', 'CONCILIADO'].includes(original.estado)) throw new Error('Solo se anulan movimientos confirmados o conciliados.');
    if (isClosed(original.bank_account_id, today())) throw new Error('El período está cerrado: no se puede anular. Reabre la conciliación.');
    const reason = String(motivo || '').trim();
    if (reason.length < 4) throw new Error('Indica el motivo de la anulación (mínimo 4 caracteres).');
    const before = clone(original);
    original.estado = 'ANULADO';
    original.motivo_anulacion = reason;
    original.anulado_por = user().usuario;
    original.anulado_at = stamp();
    const mirror = {
      ...before,
      id: uid('bmv'), fecha_operacion: today(), fecha_valor: today(),
      tipo: original.tipo === 'ENTRADA' ? 'SALIDA' : 'ENTRADA', origen: 'REVERSO',
      referencia: 'REV-' + (original.referencia || original.id.slice(-6)),
      parent_movement_id: original.id, motivo_anulacion: '', transfer_group_id: '',
      estado: 'CONFIRMADO', created_by: user().usuario, approved_by: user().usuario,
      created_at: stamp(), entry_id: ''
    };
    const acc = account(original.bank_account_id);
    const rate = Number(mirror.tasa_bcv_aplicada) || rateFor(today());
    const grossAcc = convert(mirror.monto_original, mirror.moneda, acc.moneda, rate);
    const comAcc = convert(mirror.comision_bancaria, mirror.moneda, acc.moneda, rate);
    const igtfAcc = convert(mirror.monto_igtf, mirror.moneda, acc.moneda, rate);
    const bal = applyDelta(acc, mirror.tipo, grossAcc, comAcc, igtfAcc);
    mirror.saldo_anterior = round(bal.before, 2);
    mirror.saldo_posterior = round(bal.after, 2);
    acc.saldo_actual = round(bal.after, 2);
    arr('bankMovements').push(mirror);
    const rev = reverseEntry(original, mirror);
    audit('bank_movements', original.id, 'anular', before, { motivo: reason, reverso: mirror.id });
    audit('bank_movements', mirror.id, 'reverso', null, clone(mirror));
    NS.store.addAuditLog('anular', 'treasury', `Anulación con reverso espejo · ${reason}`, original.id);
    persist();
    return { original, mirror, warning: rev.warning };
  }

  async function reverse(id, motivo) {
    if (await remoteReady()) {
      try {
        const out = await NS.supabase.rpc('rpc_reverse_bank_movement', { p_movement_id: id, p_motivo: motivo, p_usuario: user().usuario });
        await pullRemote();
        await pullEntry(out && out.entry_id);
        return { remote: true, result: out, warning: '' };
      } catch (e) {
        NS.ui.toast('Supabase rechazó la anulación: ' + e.message + '. Se registró localmente.', 'warning');
      }
    }
    return { remote: false, result: reverseLocal(id, motivo), warning: '' };
  }

  function queueMovement(item, overrides) {
    const acc = account((overrides && overrides.bank_account_id) || item.bank_account_id);
    if (!acc) throw new Error('La solicitud no tiene cuenta bancaria destino.');
    const metodo = method((overrides && overrides.payment_method_id) || item.payment_method_id);
    const monto = round(Number(item.monto) || 0, 2);
    const tasa = round(Number(item.tasa_bcv) || rateFor(today()), 4);
    const comision = metodo && metodo.porcentaje_comision ? round(monto * metodo.porcentaje_comision / 100, 2) : 0;
    const igtf = metodo && metodo.aplica_igtf ? round((monto + (monto * (Number(db().taxParams.ivaGeneral) || 0) / 100)) * (Number(db().taxParams.igtf) || 0) / 100, 2) : 0;
    if (item.tipo_solicitud === 'PAGO_CLIENTE') {
      return registerLocal({
        bank_account_id: acc.id, fecha_operacion: today(), referencia: item.referencia,
        tipo: 'ENTRADA', origen: 'APP_CLIENTE', concept_id: conceptId('COBRO_APP_CLIENTE'),
        payment_method_id: item.payment_method_id, tercero_tipo: 'CLIENTE', tercero_id: item.tercero_id,
        descripcion: `Pago reportado por ${item.tercero_nombre || 'cliente'}`, monto_original: monto,
        moneda: item.moneda, tasa_bcv_aplicada: tasa, comision_bancaria: comision, monto_igtf: igtf,
        comprobante_url: item.comprobante_url, estado: 'CONFIRMADO'
      });
    }
    if (item.tipo_solicitud === 'COMISION_EFECTIVO_CONDUCTOR') {
      return registerLocal({
        bank_account_id: acc.id, fecha_operacion: today(), referencia: item.referencia,
        tipo: 'ENTRADA', origen: 'APP_CONDUCTOR', concept_id: conceptId('PAGO_COMISION_EFECTIVO'),
        payment_method_id: item.payment_method_id, tercero_tipo: 'CONDUCTOR', tercero_id: item.tercero_id,
        descripcion: `Comisión en efectivo de ${item.tercero_nombre || 'conductor'}`, monto_original: monto,
        moneda: item.moneda, tasa_bcv_aplicada: tasa, comision_bancaria: 0, monto_igtf: 0,
        comprobante_url: item.comprobante_url, estado: 'CONFIRMADO'
      });
    }
    return registerLocal({
      bank_account_id: acc.id, fecha_operacion: today(), referencia: item.referencia,
      tipo: 'SALIDA', origen: 'APP_CONDUCTOR', concept_id: conceptId('LIQUIDACION_CONDUCTOR'),
      payment_method_id: item.payment_method_id, tercero_tipo: 'CONDUCTOR', tercero_id: item.tercero_id,
      descripcion: `Liquidación a ${item.tercero_nombre || 'conductor'}`, monto_original: monto,
      moneda: item.moneda, tasa_bcv_aplicada: tasa, comision_bancaria: comision, monto_igtf: 0,
      comprobante_url: item.comprobante_url, estado: 'CONFIRMADO'
    });
  }

  function settleDriver(item, montoUsd) {
    if (!['RETIRO_CONDUCTOR', 'LIQUIDACION_CONDUCTOR', 'COMISION_EFECTIVO_CONDUCTOR'].includes(item.tipo_solicitud)) return;
    const driver = (db().drivers || []).find((d) => d.cedula_rif === item.tercero_id);
    if (!driver) return;
    if (item.tipo_solicitud === 'RETIRO_CONDUCTOR' || item.tipo_solicitud === 'LIQUIDACION_CONDUCTOR') {
      driver.saldo_por_liquidar_usd = round(Math.max(0, (Number(driver.saldo_por_liquidar_usd) || 0) - montoUsd), 2);
    }
    driver.updated_at = stamp();
  }

  function processQueueLocal(id, decision, motivo, overrides) {
    const item = arr('treasuryQueue').find((q) => q.id === id);
    if (!item) throw new Error('Solicitud no encontrada.');
    if (item.estado !== 'PENDIENTE') throw new Error('La solicitud ya fue procesada.');
    if (decision === 'RECHAZADO') {
      const reason = String(motivo || '').trim();
      if (reason.length < 4) throw new Error('Indica el motivo del rechazo (mínimo 4 caracteres).');
      item.estado = 'RECHAZADO';
      item.motivo_rechazo = reason;
      item.processed_at = stamp();
      item.processed_by = user().usuario;
      audit('treasury_app_queue', item.id, 'rechazar', null, clone(item));
      NS.store.addAuditLog('rechazar', 'treasury', `Solicitud rechazada · ${reason}`, item.id);
      persist();
      return { item };
    }
    const out = queueMovement(item, overrides);
    item.estado = 'APROBADO';
    item.bank_movement_id = out.movement.id;
    item.processed_at = stamp();
    item.processed_by = user().usuario;
    if (overrides && overrides.bank_account_id) item.bank_account_id = overrides.bank_account_id;
    if (overrides && overrides.payment_method_id) item.payment_method_id = overrides.payment_method_id;
    const rate = Number(item.tasa_bcv) || rateFor(today());
    settleDriver(item, normalizeCurrency(item.moneda) === 'VES' ? item.monto / rate : item.monto);
    audit('treasury_app_queue', item.id, 'aprobar', null, { item: clone(item), movimiento: out.movement.id });
    NS.store.addAuditLog('aprobar', 'treasury', `Solicitud aprobada · ${item.tercero_nombre}`, item.id);
    persist();
    return { item, movement: out.movement, warning: out.warning };
  }

  async function processQueue(id, decision, motivo, overrides) {
    if (await remoteReady()) {
      try {
        const out = await NS.supabase.rpc('rpc_process_app_queue_item', {
          p_queue_id: id, p_decision: decision, p_motivo: motivo || '',
          p_bank_account_id: (overrides && overrides.bank_account_id) || null,
          p_payment_method_id: (overrides && overrides.payment_method_id) || null,
          p_usuario: user().usuario
        });
        await pullRemote();
        await pullEntry(out && out.entry_id);
        return { remote: true, result: out, warning: '' };
      } catch (e) {
        NS.ui.toast('Supabase rechazó la solicitud: ' + e.message + '. Se procesó localmente.', 'warning');
      }
    }
    return { remote: false, result: processQueueLocal(id, decision, motivo, overrides), warning: '' };
  }

  /* ------------------------------ Conciliación ------------------------------ */
  function reconcileLocal(accountId, data) {
    const acc = account(accountId);
    if (!acc) throw new Error('Cuenta bancaria no válida.');
    const fecha = String(data.fecha_corte || today()).slice(0, 10);
    const estado = data.estado === 'CERRADA' ? 'CERRADA' : 'ABIERTA';
    const dup = arr('bankReconciliations').find((r) => r.bank_account_id === acc.id && r.fecha_corte === fecha && r.estado === estado);
    if (dup) throw new Error('Ya existe una conciliación ' + estado.toLowerCase() + ' para esa cuenta y fecha de corte.');
    if (estado === 'CERRADA' && arr('bankReconciliations').some((r) => r.bank_account_id === acc.id && r.estado === 'CERRADA' && r.fecha_corte > fecha)) {
      throw new Error('No puedes cerrar un período anterior a un cierre ya existente. Reabre primero el cierre más reciente.');
    }
    const libro = round(Number(acc.saldo_actual) || 0, 2);
    const banco = round(Number(data.saldo_estado_cuenta) || 0, 2);
    const rec = {
      id: uid('recon'), bank_account_id: acc.id, fecha_corte: fecha, saldo_libro: libro,
      saldo_estado_cuenta: banco, diferencia: round(banco - libro, 2),
      observaciones: String(data.observaciones || '').trim(), estado,
      closed_by: estado === 'CERRADA' ? user().usuario : null,
      closed_at: estado === 'CERRADA' ? stamp() : null, created_at: stamp()
    };
    arr('bankReconciliations').push(rec);
    if (estado === 'CERRADA') {
      arr('bankMovements').forEach((m) => {
        if (m.bank_account_id === acc.id && m.fecha_operacion <= fecha && m.estado === 'CONFIRMADO') {
          m.estado = 'CONCILIADO';
          m.reconciliation_id = rec.id;
        }
      });
    }
    audit('bank_reconciliations', rec.id, 'conciliar', null, clone(rec));
    NS.store.addAuditLog('conciliar', 'treasury', `Conciliación ${acc.alias} al ${fecha} · ${estado}`, rec.id);
    persist();
    return rec;
  }

  async function reconcile(accountId, data) {
    if (await remoteReady()) {
      try {
        const out = await NS.supabase.rpc('rpc_reconcile_bank_account', {
          p_bank_account_id: accountId,
          p_fecha_corte: data.fecha_corte || today(),
          p_saldo_estado_cuenta: Number(data.saldo_estado_cuenta) || 0,
          p_estado: data.estado || 'ABIERTA',
          p_observaciones: data.observaciones || '',
          p_usuario: user().usuario
        });
        await pullRemote();
        return { remote: true, result: out, warning: '' };
      } catch (e) {
        NS.ui.toast('Supabase rechazó la conciliación: ' + e.message + '. Se registró localmente.', 'warning');
      }
    }
    return { remote: false, result: reconcileLocal(accountId, data), warning: '' };
  }

  /* ------------------------------- Métricas -------------------------------- */
  function confirmed() {
    return arr('bankMovements').filter((m) => ['CONFIRMADO', 'CONCILIADO'].includes(m.estado));
  }

  function summary() {
    const rate = rateFor(today());
    const accounts = arr('bankAccounts').filter((a) => a.activo && a.visible_en_app);
    const byCurrency = { VES: 0, USD: 0 };
    accounts.forEach((a) => {
      const cur = normalizeCurrency(a.moneda);
      byCurrency[cur] = round((byCurrency[cur] || 0) + (Number(a.saldo_actual) || 0), 2);
    });
    const totalVes = round(byCurrency.VES + byCurrency.USD * rate, 2);
    const clientLiability = (db().clients || []).reduce((s, c) => s + (Number(c.saldo_wallet_usd) || 0) * rate + (Number(c.saldo_wallet_ves) || 0), 0);
    const driverLiability = (db().drivers || []).reduce((s, d) => s + (Number(d.saldo_por_liquidar_usd) || 0) * rate, 0);
    const thirdParty = round(clientLiability + driverLiability, 2);
    return {
      rate, accounts, byCurrency, totalVes, thirdParty,
      clientLiability: round(clientLiability, 2), driverLiability: round(driverLiability, 2),
      net: round(totalVes - thirdParty, 2),
      pendingQueue: arr('treasuryQueue').filter((q) => q.estado === 'PENDIENTE').length
    };
  }

  function movements(filter) {
    const f = filter || {};
    return arr('bankMovements')
      .filter((m) => !f.accountId || m.bank_account_id === f.accountId)
      .filter((m) => !f.from || m.fecha_operacion >= f.from)
      .filter((m) => !f.to || m.fecha_operacion <= f.to)
      .filter((m) => !f.tipo || m.tipo === f.tipo)
      .filter((m) => !f.origen || m.origen === f.origen)
      .filter((m) => !f.estado || m.estado === f.estado)
      .filter((m) => !f.concept || m.concept_id === f.concept)
      .filter((m) => !f.method || m.payment_method_id === f.method)
      .filter((m) => !f.q || [m.referencia, m.descripcion, m.tercero_id].join(' ').toLowerCase().includes(String(f.q).toLowerCase()))
      .sort((a, b) => (a.fecha_operacion + a.created_at).localeCompare(b.fecha_operacion + b.created_at));
  }

  function cashflow(from, to) {
    const rows = movements({ from, to }).filter((m) => m.estado !== 'ANULADO');
    const out = {};
    rows.forEach((m) => {
      const con = concept(m.concept_id) || { categoria_flujo: 'OPERATIVO', nombre: 'Sin concepto' };
      const key = con.categoria_flujo || 'OPERATIVO';
      if (!out[key]) out[key] = { categoria: key, entradas: 0, salidas: 0 };
      const ves = Number(m.monto_equivalente_ves) || 0;
      if (m.tipo === 'ENTRADA') out[key].entradas += ves; else out[key].salidas += ves;
    });
    return Object.values(out).map((r) => ({ ...r, neto: round(r.entradas - r.salidas, 2) }));
  }

  function methodMix(from, to) {
    const rows = movements({ from, to }).filter((m) => m.estado !== 'ANULADO');
    const map = {};
    rows.forEach((m) => {
      const name = (method(m.payment_method_id) || {}).nombre || 'Otro';
      if (!map[name]) map[name] = { metodo: name, operaciones: 0, volumen: 0 };
      map[name].operaciones++;
      map[name].volumen += Number(m.monto_equivalente_ves) || 0;
    });
    const total = Object.values(map).reduce((s, x) => s + x.volumen, 0);
    return Object.values(map).map((x) => ({ ...x, volumen: round(x.volumen, 2), pct: total ? round(x.volumen / total * 100, 2) : 0 })).sort((a, b) => b.volumen - a.volumen);
  }

  function costSummary(from, to) {
    const rows = movements({ from, to }).filter((m) => m.estado !== 'ANULADO');
    let com = 0; let igtf = 0;
    rows.forEach((m) => {
      com += convert(Number(m.comision_bancaria) || 0, m.moneda, 'VES', m.tasa_bcv_aplicada);
      igtf += convert(Number(m.monto_igtf) || 0, m.moneda, 'VES', m.tasa_bcv_aplicada);
    });
    return { comisiones: round(com, 2), igtf: round(igtf, 2), total: round(com + igtf, 2) };
  }

  function fxExposure() {
    const groups = {};
    arr('bankMovements').filter((m) => m.origen === 'TRANSFERENCIA_INTERNA' && m.transfer_group_id).forEach((m) => {
      if (!groups[m.transfer_group_id]) groups[m.transfer_group_id] = [];
      groups[m.transfer_group_id].push(m);
    });
    let total = 0;
    const rows = Object.keys(groups).map((id) => {
      const list = groups[id];
      const ves = list.reduce((s, m) => s + (Number(m.monto_equivalente_ves) || 0) * (m.tipo === 'ENTRADA' ? 1 : -1), 0);
      total += Math.abs(ves);
      return { grupo: id, movimientos: list.length, diferencial: round(ves, 2), fecha: list[0].fecha_operacion };
    }).sort((a, b) => b.fecha.localeCompare(a.fecha));
    return { rows, total: round(total, 2) };
  }

  function settlementStats() {
    const done = arr('treasuryQueue').filter((q) => q.tipo_solicitud === 'RETIRO_CONDUCTOR' && q.estado === 'APROBADO' && q.processed_at);
    if (!done.length) return { count: 0, avgHours: 0 };
    const hours = done.reduce((s, q) => s + Math.max(0, (new Date(q.processed_at) - new Date(q.created_at)) / 3600000), 0) / done.length;
    return { count: done.length, avgHours: round(hours, 1) };
  }

  function position() {
    const rate = rateFor(today());
    return arr('bankAccounts').filter((a) => a.activo).map((a) => ({
      ...a, banco: (bank(a.bank_id) || {}).nombre || '—',
      equivalente_ves: round((Number(a.saldo_actual) || 0) * (a.moneda === 'VES' ? 1 : rate), 2)
    }));
  }

  /* --------------------------------- CRUD ---------------------------------- */
  function upsert(collection, data, keys) {
    const list = arr(collection);
    const existing = data.id ? list.find((x) => x.id === data.id) : null;
    const keyField = keys && keys[0];
    if (!existing && keyField && data[keyField] && list.some((x) => String(x[keyField]).toLowerCase() === String(data[keyField]).toLowerCase())) {
      throw new Error('Ya existe un registro con ese ' + keyField.replace(/_/g, ' ') + '.');
    }
    if (collection === 'bankAccounts') {
      const hasMovements = existing && arr('bankMovements').some((m) => m.bank_account_id === existing.id);
      if (hasMovements) {
        // El saldo y el saldo inicial son inmutables cuando la cuenta ya tiene Kardex.
        data = { ...data, saldo_inicial: existing.saldo_inicial, saldo_actual: existing.saldo_actual };
      } else if (!existing) {
        data = { ...data, saldo_actual: Number(data.saldo_inicial) || 0 };
      }
    }
    const rec = {
      ...(existing || { id: uid(collection) }),
      ...data,
      activo: data.activo !== false,
      updated_at: stamp(),
      created_at: existing ? existing.created_at : stamp()
    };
    if (existing) Object.assign(existing, rec); else list.push(rec);
    audit(collection, rec.id, existing ? 'editar' : 'crear', existing ? clone(existing) : null, clone(rec));
    persist();
    return rec;
  }

  function toggle(collection, id) {
    const rec = arr(collection).find((x) => x.id === id);
    if (!rec) throw new Error('Registro no encontrado.');
    rec.activo = !rec.activo;
    rec.updated_at = stamp();
    audit(collection, id, rec.activo ? 'activar' : 'inactivar', null, { activo: rec.activo });
    persist();
    return rec;
  }

  function saveRate(data) {
    const fecha = String(data.fecha || today()).slice(0, 10);
    const rate = Number(data.tasa_usd_ves);
    if (!rate || rate <= 0) throw new Error('La tasa USD/VES debe ser mayor a cero.');
    const fuente = data.fuente === 'OPERATIVA' ? 'OPERATIVA' : 'BCV';
    const existing = arr('exchangeRates').find((r) => r.fecha === fecha && r.fuente === fuente);
    const rec = existing || { id: uid('fx'), fecha, fuente, created_at: stamp() };
    rec.tasa_usd_ves = round(rate, 4);
    rec.tasa_eur_ves = round(Number(data.tasa_eur_ves) || rate * 1.09, 4);
    if (!existing) arr('exchangeRates').push(rec);
    if (fuente === 'BCV' && fecha === today()) NS.store.setRate(rate, fecha, 'Tesorería');
    audit('exchange_rates', rec.id, existing ? 'editar' : 'crear', null, clone(rec));
    persist();
    return rec;
  }

  async function refreshBcvRate() {
    if (!NS.exchangeRate) throw new Error('Servicio de tasa BCV no disponible.');
    const res = await NS.exchangeRate.fetchBcvRate({ force: true });
    if (!res || !res.ok) throw new Error((res && res.error) || 'No se pudo consultar DolarVZLA.');
    saveRate({ fecha: res.fecha || today(), fuente: 'BCV', tasa_usd_ves: res.rate });
    return res;
  }

  async function pushCatalogs() {
    if (!NS.supabase.isConfigured()) throw new Error('Supabase no está configurado.');
    const tables = [
      ['banks', 'id', () => arr('banks')],
      ['payment_methods', 'id', () => arr('paymentMethods')],
      ['treasury_concepts', 'id', () => arr('treasuryConcepts')],
      ['bank_accounts', 'id', () => arr('bankAccounts').map((a) => ({
        id: a.id, bank_id: a.bank_id, alias: a.alias, numero_cuenta: a.numero_cuenta,
        titular: a.titular, rif_cedula: a.rif_cedula, moneda: a.moneda, tipo: a.tipo,
        saldo_inicial: a.saldo_inicial, cuenta_contable_id: a.cuenta_contable_id,
        visible_en_app: a.visible_en_app, activo: a.activo
      }))],
      ['exchange_rates', 'fecha,fuente', () => arr('exchangeRates').map((r) => ({
        id: r.id || uid('fx'), fecha: r.fecha, fuente: r.fuente,
        tasa_usd_ves: r.tasa_usd_ves, tasa_eur_ves: r.tasa_eur_ves
      }))]
    ];
    let count = 0;
    for (const [table, conflict, rowsOf] of tables) {
      const rows = rowsOf();
      if (!rows.length) continue;
      for (let i = 0; i < rows.length; i += 200) {
        await NS.supabase.rest(table + '?on_conflict=' + conflict, {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(rows.slice(i, i + 200))
        });
        count += Math.min(200, rows.length - i);
      }
    }
    return count;
  }

  function newQueueItem(data) {
    const monto = round(Number(data.monto) || 0, 2);
    if (monto <= 0) throw new Error('El monto de la solicitud debe ser mayor a cero.');
    const item = {
      id: uid('q'), tipo_solicitud: data.tipo_solicitud || 'PAGO_CLIENTE',
      tercero_tipo: data.tercero_tipo || 'CLIENTE', tercero_id: data.tercero_id || '',
      tercero_nombre: data.tercero_nombre || '', bank_account_id: data.bank_account_id || '',
      payment_method_id: data.payment_method_id || '', referencia: data.referencia || '',
      comprobante_url: data.comprobante_url || '', monto: round(Number(data.monto) || 0, 2),
      moneda: data.moneda || 'VES', tasa_bcv: Number(data.tasa_bcv) || rateFor(today()),
      estado: 'PENDIENTE', motivo_rechazo: '', bank_movement_id: '',
      created_at: stamp(), processed_at: null, processed_by: null
    };
    arr('treasuryQueue').unshift(item);
    audit('treasury_app_queue', item.id, 'crear', null, clone(item));
    persist();
    return item;
  }

  function simulateQueue() {
    const rate = rateFor(today());
    const clients = (db().clients || []).filter((c) => c.estatus !== 'Suspendido');
    const drivers = db().drivers || [];
    const client = clients[Math.floor(Math.random() * clients.length)] || { cedula_rif: 'V-00000000', nombres: 'Cliente', apellidos: 'Demo' };
    const driver = drivers[Math.floor(Math.random() * drivers.length)] || { cedula_rif: 'V-00000000', nombres: 'Conductor', apellidos: 'Demo' };
    const kind = ['PAGO_CLIENTE', 'RETIRO_CONDUCTOR', 'COMISION_EFECTIVO_CONDUCTOR'][Math.floor(Math.random() * 3)];
    const base = kind === 'PAGO_CLIENTE' ? round(30 + Math.random() * 120, 2) : round(10 + Math.random() * 60, 2);
    const item = kind === 'PAGO_CLIENTE'
      ? { tipo_solicitud: kind, tercero_tipo: 'CLIENTE', tercero_id: client.cedula_rif, tercero_nombre: `${client.nombres || ''} ${client.apellidos || ''}`.trim(), bank_account_id: '40000000-0000-0000-0000-000000000004', payment_method_id: methodId('Pago Móvil'), referencia: 'PM-' + Math.floor(100000 + Math.random() * 899999), monto: base, moneda: 'VES', tasa_bcv: rate }
      : { tipo_solicitud: kind, tercero_tipo: 'CONDUCTOR', tercero_id: driver.cedula_rif, tercero_nombre: `${driver.nombres || ''} ${driver.apellidos || ''}`.trim(), bank_account_id: kind === 'RETIRO_CONDUCTOR' ? '40000000-0000-0000-0000-000000000002' : '40000000-0000-0000-0000-000000000003', payment_method_id: kind === 'RETIRO_CONDUCTOR' ? methodId('Zelle') : methodId('Efectivo VES'), referencia: 'APP-' + Math.floor(100000 + Math.random() * 899999), monto: base, moneda: kind === 'RETIRO_CONDUCTOR' ? 'USD' : 'VES', tasa_bcv: rate };
    return newQueueItem(item);
  }

  /* ------------------------- Períodos mensuales ---------------------------- */
  function monthRange(month) {
    const m = String(month || today().slice(0, 7));
    const [y, mo] = m.split('-').map(Number);
    const last = new Date(y, mo, 0).getDate();
    return { month: m, from: m + '-01', to: m + '-' + String(last).padStart(2, '0') };
  }

  function lastMonths(count) {
    const out = [];
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - i);
      out.push(d.toISOString().slice(0, 7));
    }
    return out;
  }

  /* Saldo inicial del mes, entradas, salidas y saldo final de una cuenta.
     Los importes se toman de la variación de saldo de cada movimiento para
     respetar la moneda de la cuenta aunque el movimiento se capture en otra. */
  function accountMonth(accountId, month) {
    const acc = account(accountId);
    if (!acc) return null;
    const r = monthRange(month);
    const base = round(Number(acc.saldo_inicial) || 0, 2);
    const confirmados = arr('bankMovements').filter((m) => m.bank_account_id === accountId && ['CONFIRMADO', 'CONCILIADO'].includes(m.estado));
    const delta = (m) => round((Number(m.saldo_posterior) || 0) - (Number(m.saldo_anterior) || 0), 2);
    const anteriores = confirmados.filter((m) => m.fecha_operacion < r.from);
    const saldoInicial = round(base + anteriores.reduce((s, m) => s + delta(m), 0), 2);
    const rows = confirmados.filter((m) => m.fecha_operacion >= r.from && m.fecha_operacion <= r.to)
      .sort((a, b) => (a.fecha_operacion + a.created_at).localeCompare(b.fecha_operacion + b.created_at));
    const entradas = rows.filter((m) => m.tipo === 'ENTRADA').reduce((s, m) => s + Math.abs(delta(m)), 0);
    const salidas = rows.filter((m) => m.tipo === 'SALIDA').reduce((s, m) => s + Math.abs(delta(m)), 0);
    return {
      accountId, month: r.month, from: r.from, to: r.to, moneda: acc.moneda,
      saldoInicial, entradas: round(entradas, 2), salidas: round(salidas, 2),
      saldoFinal: round(saldoInicial + entradas - salidas, 2), rows
    };
  }

  /* Carga datos ficticios para una cuenta VES y una USD durante los últimos
     tres meses, para poder probar el Kardex mensual. */
  function loadDemoData() {
    // Se usan cuentas dedicadas de prueba: las cuentas reales tienen la regla
    // de fechas secuenciales y no admiten movimientos retroactivos.
    const specs = [
      { alias: 'Banco Prueba VES', bank: '00000000-0000-0000-0000-000000000134', moneda: 'VES', saldo: 120000, cta: '1.1.1.07' },
      { alias: 'Banco Prueba USD', bank: '00000000-0000-0000-0000-000000000134', moneda: 'USD', saldo: 2500, cta: '1.1.1.03' }
    ];
    const months = lastMonths(3);
    let created = 0;
    specs.forEach((spec) => {
      let acc = arr('bankAccounts').find((a) => a.alias === spec.alias);
      if (!acc) {
        acc = {
          id: uid('acc'), bank_id: spec.bank, alias: spec.alias,
          numero_cuenta: 'PRUEBA-' + spec.moneda, titular: 'ENVIA Technology C.A.',
          rif_cedula: 'J-41000000-0', moneda: spec.moneda, tipo: 'CORRIENTE',
          saldo_inicial: spec.saldo, saldo_actual: spec.saldo, cuenta_contable_id: spec.cta,
          visible_en_app: true, activo: true, created_at: stamp(), updated_at: stamp()
        };
        arr('bankAccounts').push(acc);
        audit('bank_accounts', acc.id, 'crear', null, clone(acc));
      }
      if (arr('bankMovements').some((m) => m.bank_account_id === acc.id)) return;
      const hoy = today();
      const mesActual = hoy.slice(0, 7);
      const diaActual = Number(hoy.slice(8, 10));
      // Cuatro movimientos distintos por mes: dos entradas y dos salidas.
      const plan = [
        { tipo: 'ENTRADA', concepto: 'COBRO_APP_CLIENTE', desc: 'Cobro app cliente · carrera', tercero: 'CLIENTE', ref: 'V-19654872' },
        { tipo: 'SALIDA', concepto: 'GASTO_OPERATIVO', desc: 'Gasto operativo · combustible', tercero: 'INTERNO', ref: '' },
        { tipo: 'SALIDA', concepto: 'COMISION_BANCARIA', desc: 'Comisión bancaria', tercero: 'INTERNO', ref: '' },
        { tipo: 'ENTRADA', concepto: 'PAGO_COMISION_EFECTIVO', desc: 'Cobro de comisión en efectivo', tercero: 'CONDUCTOR', ref: 'V-16874321' }
      ];
      let seq = 0;
      months.forEach((mo) => {
        const days = mo === mesActual
          ? [diaActual - 3, diaActual - 2, diaActual - 1, diaActual].filter((d) => d >= 1)
          : [5, 12, 19, 26];
        days.forEach((day) => {
          const date = mo + '-' + String(day).padStart(2, '0');
          if (date > hoy) return;
          const item = plan[seq % plan.length];
          const monto = spec.moneda === 'VES'
            ? round((item.tipo === 'ENTRADA' ? 8500 : 2400) + Math.random() * 4200, 2)
            : round((item.tipo === 'ENTRADA' ? 160 : 45) + Math.random() * 70, 2);
          try {
            registerLocal({
              bank_account_id: acc.id, fecha_operacion: date,
              referencia: 'DEMO-' + spec.moneda + '-' + mo.replace('-', '') + '-' + (seq + 1),
              tipo: item.tipo, origen: 'MANUAL', concept_id: conceptId(item.concepto),
              payment_method_id: spec.moneda === 'USD' ? methodId('Zelle') : methodId('Pago Móvil'),
              tercero_tipo: item.tercero, tercero_id: item.ref,
              descripcion: item.desc, observaciones: 'Dato de prueba del mes ' + mo,
              monto_original: monto, moneda: spec.moneda, estado: 'CONFIRMADO'
            });
            created += 1;
          } catch (e) { /* fecha fuera de orden o período cerrado: se omite */ }
          seq += 1;
        });
      });
    });
    persist();
    return created;
  }

  /* ----------------------- Reapertura de períodos -------------------------- */
  function closedPeriods() {
    return arr('bankReconciliations')
      .filter((r) => r.estado === 'CERRADA')
      .sort((a, b) => String(b.fecha_corte).localeCompare(String(a.fecha_corte)));
  }

  /* Reabre un período cerrado y, en cascada, todos los cierres posteriores de
     la misma cuenta: sin eso el bloqueo seguiría activo por el cierre más
     reciente. Deja auditoría de quién reabrió, cuándo y por qué. */
  function reopenPeriod(reconciliationId, motivo) {
    const rec = arr('bankReconciliations').find((r) => r.id === reconciliationId);
    if (!rec) throw new Error('No se encontró el cierre de período.');
    if (rec.estado !== 'CERRADA') throw new Error('Ese período ya está abierto.');
    const affected = arr('bankReconciliations')
      .filter((r) => r.bank_account_id === rec.bank_account_id && r.estado === 'CERRADA' && String(r.fecha_corte) >= String(rec.fecha_corte));
    const ids = affected.map((r) => r.id);
    affected.forEach((r) => {
      r.estado = 'REABIERTA';
      r.reopened_by = user().usuario;
      r.reopened_at = stamp();
      r.reopen_reason = String(motivo || '').trim();
    });
    arr('bankMovements').forEach((m) => {
      if (ids.indexOf(m.reconciliation_id) !== -1 && m.estado === 'CONCILIADO') {
        m.estado = 'CONFIRMADO';
        m.reconciliation_id = '';
      }
    });
    affected.forEach((r) => audit('bank_reconciliations', r.id, 'reabrir', { estado: 'CERRADA' }, { estado: 'REABIERTA', motivo: r.reopen_reason }));
    const acc = account(rec.bank_account_id) || {};
    NS.store.addAuditLog('reabrir', 'treasury', 'Reapertura de período ' + (acc.alias || '') + ' al ' + rec.fecha_corte + ' · ' + affected.length + ' cierre(s) reabiertos', rec.id);
    persist();
    return { reopened: affected.length, periods: affected.map((r) => r.fecha_corte) };
  }

  /* Resumen completo por método de pago (sin ventana de 30 días). */
  function methodSummary() {
    const rows = arr('bankMovements').filter((m) => m.estado !== 'ANULADO');
    const map = {};
    rows.forEach((m) => {
      const name = (method(m.payment_method_id) || {}).nombre || 'Otro';
      if (!map[name]) map[name] = { metodo: name, operaciones: 0, entradas: 0, salidas: 0 };
      map[name].operaciones += 1;
      const ves = Number(m.monto_equivalente_ves) || 0;
      if (m.tipo === 'ENTRADA') map[name].entradas += ves; else map[name].salidas += ves;
    });
    return Object.values(map)
      .map((x) => ({ ...x, entradas: round(x.entradas, 2), salidas: round(x.salidas, 2), neto: round(x.entradas - x.salidas, 2) }))
      .sort((a, b) => (b.entradas + b.salidas) - (a.entradas + a.salidas));
  }

  ensureSeed();
  // Intento silencioso de refrescar la caché cuando Supabase ya está operativo.
  setTimeout(() => { remoteReady().then((ok) => { if (ok) pullRemote().catch(() => {}); }); }, 1500);

  NS.treasury = {
    BANKS: BANKS.length,
    ensureSeed,
    bank, account, method, concept,
    rateFor, convert, normalizeCurrency,
    summary, movements, confirmed, cashflow, methodMix, methodSummary, costSummary, fxExposure, settlementStats, position,
    monthRange, lastMonths, accountMonth, loadDemoData,
    closedPeriods, reopenPeriod,
    registerMovement, transfer, reverse,
    processQueue, processQueueLocal, newQueueItem, simulateQueue,
    reconcile,
    upsert, toggle, saveRate, refreshBcvRate, pushCatalogs,
    auditLogs: () => arr('treasuryAuditLogs'),
    remoteReady,
    refresh: pullRemote,
    RPC: {
      register: 'rpc_register_bank_movement',
      transfer: 'rpc_transfer_between_accounts',
      reverse: 'rpc_reverse_bank_movement',
      queue: 'rpc_process_app_queue_item'
    }
  };
})();
