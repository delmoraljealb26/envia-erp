-- ============================================================================
-- ENVIA ERP Â· TESORERÃA Y BANCOS
-- MigraciÃ³n idempotente para Supabase / PostgreSQL.
--
-- Requisitos: haber aplicado antes `sql/supabase_schema.sql` (plan de cuentas,
-- tax_parameters, accounting_entries, accounting_entry_lines y set_updated_at).
--
-- Principios que implementa:
--   1. Kardex inmutable: los movimientos no se editan ni se eliminan. Las
--      correcciones se hacen con anulaciÃ³n + reverso espejo.
--   2. Saldos calculados Ãºnicamente aquÃ­ (PostgreSQL) y bloqueados por fila
--      con SELECT ... FOR UPDATE. La aplicaciÃ³n nunca escribe saldos a mano.
--   3. PerÃ­odos cerrados: una conciliaciÃ³n CERRADA bloquea movimientos con
--      fecha igual o anterior al corte.
--   4. Referencia antiduplicados: una ENTRADA confirmada no puede repetir la
--      misma referencia en la misma cuenta.
--   5. Todo movimiento confirmado genera su asiento contable (origen
--      'treasury') con partida doble exacta y tasa BCV congelada.
--
-- RPC expuestas a la aplicaciÃ³n:
--   rpc_register_bank_movement
--   rpc_transfer_between_accounts
--   rpc_reverse_bank_movement
--   rpc_process_app_queue_item
--   rpc_reconcile_bank_account
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Cuentas contables de tesorerÃ­a
-- ----------------------------------------------------------------------------
insert into public.chart_of_accounts (codigo, id, nombre, nivel, naturaleza, moneda, estado)
values
  ('1.1.1.05', 'cta_1_1_1_05', 'Banco Binance Â· Wallet USDT',      'Cuenta de Movimiento', 'Deudora',   'USD', 'Activa'),
  ('1.1.1.06', 'cta_1_1_1_06', 'Caja Efectivo USD',                'Cuenta de Movimiento', 'Deudora',   'USD', 'Activa'),
  ('1.1.1.07', 'cta_1_1_1_07', 'Banco Banesco Â· Cta. Corriente VES','Cuenta de Movimiento', 'Deudora',   'VES', 'Activa'),
  ('4.2.1.04', 'cta_4_2_1_04', 'Diferencial Cambiario (Ganancia)', 'Cuenta de Movimiento', 'Acreedora', 'VES', 'Activa'),
  ('4.2.1.05', 'cta_4_2_1_05', 'Otros Ingresos y Ajustes',         'Cuenta de Movimiento', 'Acreedora', 'VES', 'Activa'),
  ('6.1.2.07', 'cta_6_1_2_07', 'Diferencial Cambiario (PÃ©rdida)',  'Cuenta de Movimiento', 'Deudora',   'VES', 'Activa'),
  ('6.1.2.08', 'cta_6_1_2_08', 'Gastos Operativos Diversos',       'Cuenta de Movimiento', 'Deudora',   'VES', 'Activa')
on conflict (codigo) do nothing;

-- Habilita el origen 'treasury' en los asientos contables.
do $$
declare c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.accounting_entries'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%origen%'
  loop
    execute format('alter table public.accounting_entries drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.accounting_entries
  add constraint accounting_entries_origen_check
  check (origen in ('manual','apertura','servicio','liquidacion','compra','pago','wallet','gasto','tienda','treasury'));

-- ----------------------------------------------------------------------------
-- 1. CatÃ¡logos
-- ----------------------------------------------------------------------------
create table if not exists public.banks (
  id               text primary key,
  codigo_sudeban   text not null unique,
  nombre           text not null,
  pais             text not null default 'Venezuela',
  activo           boolean not null default true,
  created_at       timestamptz not null default timezone('utc', now()),
  updated_at       timestamptz not null default timezone('utc', now())
);

create table if not exists public.payment_methods (
  id                   text primary key,
  nombre               text not null unique,
  moneda_permitida     text not null default 'VES'
                         check (moneda_permitida in ('VES','USD','USDT','TODAS')),
  requiere_referencia  boolean not null default true,
  requiere_capture     boolean not null default false,
  porcentaje_comision  numeric(6,3) not null default 0 check (porcentaje_comision >= 0),
  aplica_igtf          boolean not null default false,
  activo               boolean not null default true,
  created_at           timestamptz not null default timezone('utc', now()),
  updated_at           timestamptz not null default timezone('utc', now())
);

create table if not exists public.treasury_concepts (
  id                   text primary key,
  codigo               text not null unique,
  nombre               text not null,
  tipo                 text not null check (tipo in ('ENTRADA','SALIDA','AMBOS')),
  categoria_flujo      text not null default 'OPERATIVO'
                         check (categoria_flujo in ('OPERATIVO','INVERSION','FINANCIAMIENTO')),
  cuenta_contable_id   text references public.chart_of_accounts(codigo)
                         on update cascade on delete restrict,
  requiere_aprobacion  boolean not null default false,
  activo               boolean not null default true,
  created_at           timestamptz not null default timezone('utc', now()),
  updated_at           timestamptz not null default timezone('utc', now())
);

create table if not exists public.bank_accounts (
  id                 text primary key,
  bank_id            text not null references public.banks(id)
                       on update cascade on delete restrict,
  alias              text not null unique,
  numero_cuenta      text,
  titular            text,
  rif_cedula         text,
  moneda             text not null default 'VES' check (moneda in ('VES','USD','USDT')),
  tipo               text not null default 'CORRIENTE'
                       check (tipo in ('CORRIENTE','AHORRO','WALLET','CAJA')),
  saldo_inicial      numeric(16,2) not null default 0,
  saldo_actual       numeric(16,2) not null default 0,
  cuenta_contable_id text references public.chart_of_accounts(codigo)
                       on update cascade on delete restrict,
  visible_en_app     boolean not null default true,
  activo             boolean not null default true,
  created_at         timestamptz not null default timezone('utc', now()),
  updated_at         timestamptz not null default timezone('utc', now())
);

create table if not exists public.exchange_rates (
  id            text primary key,
  fecha         date not null default current_date,
  fuente        text not null default 'BCV' check (fuente in ('BCV','OPERATIVA')),
  tasa_usd_ves  numeric(14,4) not null check (tasa_usd_ves > 0),
  tasa_eur_ves  numeric(14,4) not null default 0,
  created_at    timestamptz not null default timezone('utc', now()),
  unique (fecha, fuente)
);

-- ----------------------------------------------------------------------------
-- 2. Movimientos (Kardex inmutable)
-- ----------------------------------------------------------------------------
create table if not exists public.bank_movements (
  id                     text primary key,
  bank_account_id        text not null references public.bank_accounts(id)
                           on update cascade on delete restrict,
  fecha_operacion        date not null default current_date,
  fecha_valor            date not null default current_date,
  referencia             text,
  tipo                   text not null check (tipo in ('ENTRADA','SALIDA')),
  origen                 text not null default 'MANUAL'
                           check (origen in ('APP_CLIENTE','APP_CONDUCTOR','MANUAL','TRANSFERENCIA_INTERNA','AJUSTE','REVERSO')),
  concept_id             text not null references public.treasury_concepts(id)
                           on update cascade on delete restrict,
  payment_method_id      text references public.payment_methods(id)
                           on update cascade on delete restrict,
  documento_origen_id    text,
  tercero_tipo           text not null default 'INTERNO'
                           check (tercero_tipo in ('CLIENTE','CONDUCTOR','PROVEEDOR','INTERNO')),
  tercero_id             text,
  descripcion            text,
  monto_original         numeric(16,2) not null check (monto_original > 0),
  moneda                 text not null default 'VES' check (moneda in ('VES','USD','USDT')),
  tasa_bcv_aplicada      numeric(14,4) not null check (tasa_bcv_aplicada > 0),
  monto_equivalente_usd  numeric(16,2) not null default 0,
  monto_equivalente_ves  numeric(16,2) not null default 0,
  comision_bancaria      numeric(16,2) not null default 0 check (comision_bancaria >= 0),
  monto_igtf             numeric(16,2) not null default 0 check (monto_igtf >= 0),
  saldo_anterior         numeric(16,2) not null default 0,
  saldo_posterior        numeric(16,2) not null default 0,
  estado                 text not null default 'CONFIRMADO'
                           check (estado in ('CONFIRMADO','CONCILIADO','BORRADOR','ANULADO')),
  transfer_group_id      text,
  parent_movement_id     text references public.bank_movements(id)
                           on update cascade on delete restrict,
  motivo_anulacion       text,
  reconciliation_id      text,
  comprobante_url        text,
  created_by             text,
  approved_by            text,
  anulado_por            text,
  anulado_at             timestamptz,
  entry_id               text references public.accounting_entries(id)
                           on update cascade on delete restrict,
  created_at             timestamptz not null default timezone('utc', now())
);

create index if not exists idx_bank_movements_account  on public.bank_movements(bank_account_id);
create index if not exists idx_bank_movements_fecha    on public.bank_movements(fecha_operacion);
create index if not exists idx_bank_movements_estado   on public.bank_movements(estado);
create index if not exists idx_bank_movements_origen   on public.bank_movements(origen);
create index if not exists idx_bank_movements_ref      on public.bank_movements(referencia);
create index if not exists idx_bank_movements_group    on public.bank_movements(transfer_group_id);

-- Antiduplicados: una ENTRADA confirmada no repite referencia en la cuenta.
create unique index if not exists uq_bank_movements_entry_ref
  on public.bank_movements(bank_account_id, referencia)
  where tipo = 'ENTRADA'
    and estado in ('CONFIRMADO','CONCILIADO')
    and referencia is not null
    and btrim(referencia) <> '';

-- Inmutabilidad: no DELETE y solo se permiten cambios de estado/anulaciÃ³n.
create or replace function public.treasury_block_movement_mutation()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'El Kardex es inmutable: anula con reverso espejo en lugar de eliminar.';
  end if;

  if old.estado = 'ANULADO' and new.estado <> 'ANULADO' then
    raise exception 'Un movimiento anulado no puede reactivarse. Registra uno nuevo.';
  end if;

  if (to_jsonb(new) - 'estado' - 'motivo_anulacion' - 'anulado_por' - 'anulado_at'
        - 'reconciliation_id' - 'entry_id' - 'approved_by')
     <> (to_jsonb(old) - 'estado' - 'motivo_anulacion' - 'anulado_por' - 'anulado_at'
        - 'reconciliation_id' - 'entry_id' - 'approved_by')
  then
    raise exception 'El Kardex es inmutable: solo se permite conciliar o anular con reverso.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_bank_movements_immutable on public.bank_movements;
create trigger trg_bank_movements_immutable
  before update or delete on public.bank_movements
  for each row execute function public.treasury_block_movement_mutation();

-- ----------------------------------------------------------------------------
-- 3. Bandeja de apps y conciliaciones
-- ----------------------------------------------------------------------------
create table if not exists public.treasury_app_queue (
  id                  text primary key,
  tipo_solicitud      text not null
                        check (tipo_solicitud in ('PAGO_CLIENTE','RETIRO_CONDUCTOR','COMISION_EFECTIVO_CONDUCTOR','LIQUIDACION_CONDUCTOR')),
  tercero_tipo        text not null default 'CLIENTE' check (tercero_tipo in ('CLIENTE','CONDUCTOR','PROVEEDOR','INTERNO')),
  tercero_id          text,
  tercero_nombre      text,
  bank_account_id     text references public.bank_accounts(id)
                        on update cascade on delete restrict,
  payment_method_id   text references public.payment_methods(id)
                        on update cascade on delete restrict,
  referencia          text,
  comprobante_url     text,
  monto               numeric(16,2) not null check (monto > 0),
  moneda              text not null default 'VES' check (moneda in ('VES','USD','USDT')),
  tasa_bcv            numeric(14,4) not null default 0,
  estado              text not null default 'PENDIENTE'
                        check (estado in ('PENDIENTE','APROBADO','RECHAZADO')),
  motivo_rechazo      text,
  bank_movement_id    text references public.bank_movements(id)
                        on update cascade on delete restrict,
  created_at          timestamptz not null default timezone('utc', now()),
  processed_at        timestamptz,
  processed_by        text
);

create index if not exists idx_treasury_queue_estado on public.treasury_app_queue(estado);
create index if not exists idx_treasury_queue_tipo   on public.treasury_app_queue(tipo_solicitud);

create table if not exists public.bank_reconciliations (
  id                   text primary key,
  bank_account_id      text not null references public.bank_accounts(id)
                         on update cascade on delete restrict,
  fecha_corte          date not null,
  saldo_libro          numeric(16,2) not null default 0,
  saldo_estado_cuenta  numeric(16,2) not null default 0,
  diferencia           numeric(16,2) not null default 0,
  observaciones        text,
  estado               text not null default 'ABIERTA' check (estado in ('ABIERTA','CERRADA')),
  closed_by            text,
  closed_at            timestamptz,
  created_at           timestamptz not null default timezone('utc', now()),
  unique (bank_account_id, fecha_corte, estado)
);

create index if not exists idx_bank_reconciliations_account on public.bank_reconciliations(bank_account_id);

create table if not exists public.treasury_audit_logs (
  id             text primary key,
  tabla          text not null,
  registro_id    text,
  accion         text not null,
  datos_antes    jsonb,
  datos_despues  jsonb,
  usuario        text,
  created_at     timestamptz not null default timezone('utc', now())
);

create index if not exists idx_treasury_audit_registro on public.treasury_audit_logs(tabla, registro_id);
create index if not exists idx_treasury_audit_fecha    on public.treasury_audit_logs(created_at);

-- ----------------------------------------------------------------------------
-- 4. Triggers updated_at
-- ----------------------------------------------------------------------------
drop trigger if exists trg_banks_updated_at on public.banks;
create trigger trg_banks_updated_at
  before update on public.banks
  for each row execute function public.set_updated_at();

drop trigger if exists trg_payment_methods_updated_at on public.payment_methods;
create trigger trg_payment_methods_updated_at
  before update on public.payment_methods
  for each row execute function public.set_updated_at();

drop trigger if exists trg_treasury_concepts_updated_at on public.treasury_concepts;
create trigger trg_treasury_concepts_updated_at
  before update on public.treasury_concepts
  for each row execute function public.set_updated_at();

drop trigger if exists trg_bank_accounts_updated_at on public.bank_accounts;
create trigger trg_bank_accounts_updated_at
  before update on public.bank_accounts
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Semillas de catÃ¡logos y cuentas
-- ----------------------------------------------------------------------------
insert into public.banks (id, codigo_sudeban, nombre, pais) values
  ('00000000-0000-0000-0000-000000000102', '0102', 'Banco de Venezuela', 'Venezuela'),
  ('00000000-0000-0000-0000-000000000105', '0105', 'Mercantil', 'Venezuela'),
  ('00000000-0000-0000-0000-000000000108', '0108', 'BBVA Provincial', 'Venezuela'),
  ('00000000-0000-0000-0000-000000000134', '0134', 'Banesco', 'Venezuela'),
  ('00000000-0000-0000-0000-000000000172', '0172', 'Bancamiga', 'Venezuela'),
  ('00000000-0000-0000-0000-000000000191', '0191', 'Banco Nacional de CrÃ©dito', 'Venezuela'),
  ('00000000-0000-0000-0000-000000009001', 'ZELLE', 'Zelle', 'Estados Unidos'),
  ('00000000-0000-0000-0000-000000009002', 'USDT', 'Binance / USDT', 'Global'),
  ('00000000-0000-0000-0000-000000009003', 'CAJA', 'Caja Efectivo', 'Venezuela')
on conflict do nothing;

insert into public.payment_methods
  (id, nombre, moneda_permitida, requiere_referencia, requiere_capture, porcentaje_comision, aplica_igtf)
values
  ('20000000-0000-0000-0000-000000000001', 'Pago MÃ³vil', 'VES', true, false, 0, false),
  ('20000000-0000-0000-0000-000000000002', 'Transferencia', 'TODAS', true, true, 0, false),
  ('20000000-0000-0000-0000-000000000003', 'Zelle', 'USD', true, true, 0.5, false),
  ('20000000-0000-0000-0000-000000000004', 'Binance Pay', 'USDT', true, true, 0.2, false),
  ('20000000-0000-0000-0000-000000000005', 'Efectivo USD', 'USD', false, false, 0, true),
  ('20000000-0000-0000-0000-000000000006', 'Efectivo VES', 'VES', false, false, 0, false),
  ('20000000-0000-0000-0000-000000000007', 'Punto de Venta', 'VES', true, false, 1.5, false)
on conflict do nothing;

insert into public.treasury_concepts
  (id, codigo, nombre, tipo, categoria_flujo, cuenta_contable_id, requiere_aprobacion)
values
  ('30000000-0000-0000-0000-000000000001', 'COBRO_APP_CLIENTE', 'Cobro App Cliente', 'ENTRADA', 'OPERATIVO', '4.1.1.01', false),
  ('30000000-0000-0000-0000-000000000002', 'LIQUIDACION_CONDUCTOR', 'LiquidaciÃ³n Conductor', 'SALIDA', 'OPERATIVO', '2.1.1.02', true),
  ('30000000-0000-0000-0000-000000000003', 'PAGO_COMISION_EFECTIVO', 'Cobro de comisiÃ³n en efectivo', 'ENTRADA', 'OPERATIVO', '4.1.3.01', true),
  ('30000000-0000-0000-0000-000000000004', 'GASTO_OPERATIVO', 'Gasto Operativo', 'SALIDA', 'OPERATIVO', '6.1.2.08', false),
  ('30000000-0000-0000-0000-000000000005', 'NOMINA', 'NÃ³mina', 'SALIDA', 'OPERATIVO', '6.1.1.01', true),
  ('30000000-0000-0000-0000-000000000006', 'COMISION_BANCARIA', 'ComisiÃ³n Bancaria', 'SALIDA', 'OPERATIVO', '6.1.2.05', false),
  ('30000000-0000-0000-0000-000000000007', 'IGTF_3', 'IGTF 3%', 'SALIDA', 'OPERATIVO', '2.1.2.02', false),
  ('30000000-0000-0000-0000-000000000008', 'TRANSFERENCIA_INTERNA', 'Transferencia Interna', 'AMBOS', 'FINANCIAMIENTO', null, false),
  ('30000000-0000-0000-0000-000000000009', 'DIFERENCIAL_CAMBIARIO', 'Diferencial Cambiario', 'AMBOS', 'FINANCIAMIENTO', '4.2.1.04', false),
  ('30000000-0000-0000-0000-000000000010', 'AJUSTE_CONCILIACION', 'Ajuste ConciliaciÃ³n', 'AMBOS', 'OPERATIVO', '4.2.1.05', true),
  ('30000000-0000-0000-0000-000000000011', 'PAGO_PROVEEDOR', 'Pago Proveedor', 'SALIDA', 'OPERATIVO', '2.1.1.01', true)
on conflict do nothing;

insert into public.bank_accounts
  (id, bank_id, alias, numero_cuenta, titular, rif_cedula, moneda, tipo,
   saldo_inicial, saldo_actual, cuenta_contable_id, visible_en_app)
values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000105', 'Mercantil VES', '0105-0000-00-0000000000', 'ENVIA Technology C.A.', 'J-41000000-0', 'VES', 'CORRIENTE', 180000, 180000, '1.1.1.02', true),
  ('40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000134', 'Banesco USD', '0134-0000-00-0000000001', 'ENVIA Technology C.A.', 'J-41000000-0', 'USD', 'CORRIENTE', 2400, 2400, '1.1.1.03', true),
  ('40000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000009003', 'Caja Efectivo VES', 'CAJA-VES', 'ENVIA Technology C.A.', 'J-41000000-0', 'VES', 'CAJA', 45000, 45000, '1.1.1.01', true),
  ('40000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000134', 'Banesco VES', '0134-0000-00-0000000002', 'ENVIA Technology C.A.', 'J-41000000-0', 'VES', 'CORRIENTE', 95000, 95000, '1.1.1.07', true),
  ('40000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000009002', 'Binance USDT', 'USDT-WALLET-001', 'ENVIA Technology C.A.', 'J-41000000-0', 'USDT', 'WALLET', 1200, 1200, '1.1.1.05', true),
  ('40000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000009003', 'Caja Efectivo USD', 'CAJA-USD', 'ENVIA Technology C.A.', 'J-41000000-0', 'USD', 'CAJA', 800, 800, '1.1.1.06', true)
on conflict do nothing;

insert into public.exchange_rates (id, fecha, fuente, tasa_usd_ves, tasa_eur_ves)
select 'fx_bcv_' || to_char(current_date, 'YYYYMMDD'), current_date, 'BCV',
       coalesce((select bcv_rate from public.tax_parameters where id = 1), 1),
       round(coalesce((select bcv_rate from public.tax_parameters where id = 1), 1) * 1.09, 4)
on conflict do nothing;

insert into public.treasury_app_queue
  (id, tipo_solicitud, tercero_tipo, tercero_id, tercero_nombre, bank_account_id,
   payment_method_id, referencia, monto, moneda, tasa_bcv, estado)
select
  'q_demo_0001', 'PAGO_CLIENTE', 'CLIENTE', 'V-19654872', 'JesÃºs Alberto Mendoza',
  '40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
  'PM-883721', 4500, 'VES', coalesce((select bcv_rate from public.tax_parameters where id = 1), 1), 'PENDIENTE'
on conflict do nothing;

insert into public.treasury_app_queue
  (id, tipo_solicitud, tercero_tipo, tercero_id, tercero_nombre, bank_account_id,
   payment_method_id, referencia, monto, moneda, tasa_bcv, estado)
select
  'q_demo_0002', 'RETIRO_CONDUCTOR', 'CONDUCTOR', 'V-16874321', 'Carlos Eduardo PÃ©rez',
  '40000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003',
  'ZL-773190', 120, 'USD', coalesce((select bcv_rate from public.tax_parameters where id = 1), 1), 'PENDIENTE'
on conflict do nothing;

insert into public.treasury_app_queue
  (id, tipo_solicitud, tercero_tipo, tercero_id, tercero_nombre, bank_account_id,
   payment_method_id, referencia, monto, moneda, tasa_bcv, estado)
select
  'q_demo_0003', 'COMISION_EFECTIVO_CONDUCTOR', 'CONDUCTOR', 'V-22109876', 'Luis Fernando GÃ³mez',
  '40000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000006',
  'CJ-4451', 1176.75, 'VES', coalesce((select bcv_rate from public.tax_parameters where id = 1), 1), 'PENDIENTE'
on conflict do nothing;

-- ----------------------------------------------------------------------------
-- 6. Funciones internas
-- ----------------------------------------------------------------------------
create sequence if not exists public.treasury_entry_seq start 1;

create or replace function public.treasury_convert(
  p_amount numeric,
  p_from   text,
  p_to     text,
  p_rate   numeric
) returns numeric
language plpgsql
immutable
as $$
declare
  v numeric;
  f text := upper(coalesce(p_from, 'VES'));
  t text := upper(coalesce(p_to, 'VES'));
begin
  if coalesce(p_rate, 0) <= 0 then
    raise exception 'La tasa BCV debe ser mayor a cero.';
  end if;
  if f = t then
    return round(coalesce(p_amount, 0), 4);
  end if;
  v := case when f = 'VES' then coalesce(p_amount, 0) / p_rate else coalesce(p_amount, 0) end;
  if t = 'VES' then
    v := v * p_rate;
  end if;
  return round(v, 4);
end;
$$;

-- Inserta un asiento con sus lÃ­neas y devuelve el id.
create or replace function public.treasury_insert_entry(
  p_fecha        date,
  p_rate         numeric,
  p_descripcion  text,
  p_referencia   text,
  p_lines        jsonb,
  p_usuario      text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id     text;
  v_numero text;
  v_year   text := to_char(coalesce(p_fecha, current_date), 'YYYY');
  v_debe   numeric(16,2);
  v_haber  numeric(16,2);
  v_count  integer;
begin
  select coalesce(sum(round(coalesce((l->>'debe')::numeric, 0), 2)), 0),
         coalesce(sum(round(coalesce((l->>'haber')::numeric, 0), 2)), 0),
         count(*)
    into v_debe, v_haber, v_count
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
   where coalesce((l->>'debe')::numeric, 0) > 0
      or coalesce((l->>'haber')::numeric, 0) > 0;

  if v_count < 2 then
    raise exception 'El asiento debe contener al menos dos lÃ­neas con movimiento.';
  end if;
  if abs(v_debe - v_haber) > 0.01 then
    raise exception 'Partida doble: el asiento no cuadra (DEBE %, HABER %).', v_debe, v_haber;
  end if;

  v_id := 'as_' || replace(gen_random_uuid()::text, '-', '');
  v_numero := 'AS-T' || v_year || '-' || lpad(nextval('public.treasury_entry_seq')::text, 5, '0');

  insert into public.accounting_entries
    (id, numero, fecha, descripcion, referencia, origen, tasa_bcv)
  values
    (v_id, v_numero, coalesce(p_fecha, current_date), coalesce(p_descripcion, 'Asiento de tesorerÃ­a'),
     p_referencia, 'treasury', round(coalesce(p_rate, 0), 4));

  insert into public.accounting_entry_lines
    (id, entry_id, cuenta, debe, haber, orden)
  select
    'ael_' || replace(gen_random_uuid()::text, '-', ''),
    v_id,
    l->>'cuenta',
    round(coalesce((l->>'debe')::numeric, 0), 2),
    round(coalesce((l->>'haber')::numeric, 0), 2),
    (row_number() over ())::integer - 1
  from jsonb_array_elements(p_lines) l
  where coalesce((l->>'debe')::numeric, 0) > 0
     or coalesce((l->>'haber')::numeric, 0) > 0;

  insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
  values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'accounting_entries', v_id,
          'crear', jsonb_build_object('numero', v_numero, 'referencia', p_referencia), p_usuario);

  return v_id;
end;
$$;

-- Genera el asiento estÃ¡ndar de un movimiento de tesorerÃ­a.
create or replace function public.treasury_post_movement_entry(
  p_referencia    text,
  p_fecha         date,
  p_rate          numeric,
  p_tipo          text,
  p_bank_code     text,
  p_concept_code  text,
  p_concept_name  text,
  p_is_transfer   boolean,
  p_gross         numeric,
  p_comision      numeric,
  p_igtf          numeric,
  p_descripcion   text,
  p_usuario       text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_gross numeric(16,2) := round(coalesce(p_gross, 0), 2);
  v_com   numeric(16,2) := round(coalesce(p_comision, 0), 2);
  v_igtf  numeric(16,2) := round(coalesce(p_igtf, 0), 2);
  v_net   numeric(16,2);
  v_lines jsonb := '[]'::jsonb;
begin
  if coalesce(p_is_transfer, false) then
    return null;
  end if;
  if p_bank_code is null or p_concept_code is null then
    return null;
  end if;
  if not exists (select 1 from public.chart_of_accounts where codigo = p_bank_code)
     or not exists (select 1 from public.chart_of_accounts where codigo = p_concept_code) then
    return null;
  end if;

  if p_tipo = 'ENTRADA' then
    v_net := round(v_gross - v_com - v_igtf, 2);
    if v_net < 0 then
      raise exception 'La comisiÃ³n y el IGTF superan el monto del ingreso.';
    end if;
    if v_net > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', p_bank_code, 'debe', v_net, 'haber', 0));
    end if;
    if v_com > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '6.1.2.05', 'debe', v_com, 'haber', 0));
    end if;
    if v_igtf > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '1.1.5.01', 'debe', v_igtf, 'haber', 0));
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', p_concept_code, 'debe', 0, 'haber', v_gross));
  else
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', p_concept_code, 'debe', v_gross, 'haber', 0));
    if v_com > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '6.1.2.05', 'debe', v_com, 'haber', 0));
    end if;
    if v_igtf > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '1.1.5.01', 'debe', v_igtf, 'haber', 0));
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', p_bank_code, 'debe', 0, 'haber', round(v_gross + v_com + v_igtf, 2)));
  end if;

  return public.treasury_insert_entry(
    p_fecha, p_rate,
    'TesorerÃ­a Â· ' || coalesce(p_concept_name, 'Movimiento') || ' Â· ' || coalesce(p_descripcion, p_referencia, ''),
    p_referencia, v_lines, p_usuario
  );
end;
$$;

-- NÃºcleo atÃ³mico de registro. Bloquea la cuenta, calcula el saldo y postea.
create or replace function public.treasury_register_movement(
  p_bank_account_id  text,
  p_fecha_operacion  date,
  p_fecha_valor      date,
  p_referencia       text,
  p_tipo             text,
  p_origen           text,
  p_concept_id       text,
  p_payment_method_id text,
  p_tercero_tipo     text,
  p_tercero_id       text,
  p_descripcion      text,
  p_monto_original   numeric,
  p_moneda           text,
  p_tasa_bcv         numeric,
  p_comision_bancaria numeric,
  p_monto_igtf       numeric,
  p_comprobante_url  text,
  p_usuario          text,
  p_transfer_group_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_acc     public.bank_accounts%rowtype;
  v_con     public.treasury_concepts%rowtype;
  v_rate    numeric;
  v_moneda  text;
  v_fecha   date := coalesce(p_fecha_operacion, current_date);
  v_tipo    text := upper(coalesce(p_tipo, ''));
  v_origen  text := upper(coalesce(p_origen, 'MANUAL'));
  v_ref     text := btrim(coalesce(p_referencia, ''));
  v_gross   numeric(16,2);
  v_com     numeric(16,2);
  v_igtf    numeric(16,2);
  v_before  numeric(16,2);
  v_after   numeric(16,2);
  v_delta   numeric(16,2);
  v_id      text;
  v_entry   text;
  v_warning text := '';
  v_usd     numeric(16,2);
  v_ves     numeric(16,2);
  v_com_usd numeric(16,2);
  v_igtf_usd numeric(16,2);
begin
  if v_tipo not in ('ENTRADA', 'SALIDA') then
    raise exception 'Tipo de movimiento invÃ¡lido.';
  end if;
  if v_origen not in ('APP_CLIENTE','APP_CONDUCTOR','MANUAL','TRANSFERENCIA_INTERNA','AJUSTE','REVERSO') then
    raise exception 'Origen de movimiento invÃ¡lido.';
  end if;

  select * into v_acc from public.bank_accounts where id = p_bank_account_id for update;
  if not found then
    raise exception 'Selecciona una cuenta bancaria vÃ¡lida.';
  end if;
  if not v_acc.activo then
    raise exception 'La cuenta bancaria estÃ¡ inactiva.';
  end if;

  if coalesce(p_monto_original, 0) <= 0 then
    raise exception 'El monto debe ser mayor a cero.';
  end if;

  v_rate := coalesce(nullif(p_tasa_bcv, 0),
                     (select bcv_rate from public.tax_parameters where id = 1), 0);
  if coalesce(v_rate, 0) <= 0 then
    raise exception 'La tasa BCV debe ser mayor a cero.';
  end if;

  if exists (
    select 1 from public.bank_reconciliations r
     where r.bank_account_id = v_acc.id
       and r.estado = 'CERRADA'
       and r.fecha_corte >= v_fecha
  ) then
    raise exception 'El perÃ­odo contable estÃ¡ cerrado para esa fecha. Usa una fecha posterior al corte.';
  end if;

  if exists (
    select 1 from public.bank_movements m
     where m.bank_account_id = v_acc.id
       and m.estado in ('CONFIRMADO','CONCILIADO')
       and m.fecha_operacion > v_fecha
  ) then
    raise exception 'La fecha no puede ser anterior al Ãºltimo movimiento de la cuenta. Registra primero las operaciones pendientes.';
  end if;

  select * into v_con from public.treasury_concepts where id = p_concept_id;
  if not found then
    raise exception 'Selecciona un concepto de tesorerÃ­a.';
  end if;
  if not v_con.activo then
    raise exception 'El concepto de tesorerÃ­a estÃ¡ inactivo.';
  end if;
  if v_con.tipo <> 'AMBOS' and v_con.tipo <> v_tipo then
    raise exception 'El concepto % no aplica a movimientos de tipo %.', v_con.codigo, v_tipo;
  end if;

  v_moneda := upper(coalesce(nullif(p_moneda, ''), v_acc.moneda, 'VES'));

  if v_tipo = 'ENTRADA' and v_ref <> '' and v_origen <> 'REVERSO' then
    if exists (
      select 1 from public.bank_movements m
       where m.bank_account_id = v_acc.id
         and m.referencia = v_ref
         and m.tipo = 'ENTRADA'
         and m.estado in ('CONFIRMADO','CONCILIADO')
    ) then
      raise exception 'Pago duplicado: la referencia % ya existe en esta cuenta.', v_ref;
    end if;
  end if;

  v_gross := round(public.treasury_convert(p_monto_original, v_moneda, v_acc.moneda, v_rate), 2);
  v_com   := round(public.treasury_convert(coalesce(p_comision_bancaria, 0), v_moneda, v_acc.moneda, v_rate), 2);
  v_igtf  := round(public.treasury_convert(coalesce(p_monto_igtf, 0), v_moneda, v_acc.moneda, v_rate), 2);

  v_delta := case when v_tipo = 'ENTRADA'
                  then round(v_gross - v_com - v_igtf, 2)
                  else round(-(v_gross + v_com + v_igtf), 2) end;

  v_before := round(coalesce(v_acc.saldo_actual, 0), 2);
  v_after  := round(v_before + v_delta, 2);

  v_usd      := case when v_moneda = 'VES' then round(p_monto_original / v_rate, 2) else round(p_monto_original, 2) end;
  v_ves      := round((case when v_moneda = 'VES' then p_monto_original / v_rate else p_monto_original end) * v_rate, 2);
  v_com_usd  := case when v_moneda = 'VES' then round(coalesce(p_comision_bancaria, 0) / v_rate, 2) else round(coalesce(p_comision_bancaria, 0), 2) end;
  v_igtf_usd := case when v_moneda = 'VES' then round(coalesce(p_monto_igtf, 0) / v_rate, 2) else round(coalesce(p_monto_igtf, 0), 2) end;

  v_id := 'bmv_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.bank_movements (
    id, bank_account_id, fecha_operacion, fecha_valor, referencia, tipo, origen,
    concept_id, payment_method_id, tercero_tipo, tercero_id, descripcion,
    monto_original, moneda, tasa_bcv_aplicada, monto_equivalente_usd, monto_equivalente_ves,
    comision_bancaria, monto_igtf, saldo_anterior, saldo_posterior, estado,
    transfer_group_id, comprobante_url, created_by, approved_by
  ) values (
    v_id, v_acc.id, v_fecha, coalesce(p_fecha_valor, v_fecha), v_ref, v_tipo, v_origen,
    v_con.id, p_payment_method_id, upper(coalesce(p_tercero_tipo, 'INTERNO')), coalesce(p_tercero_id, ''),
    btrim(coalesce(p_descripcion, '')), round(p_monto_original, 2), v_moneda, round(v_rate, 4),
    v_usd, v_ves, v_com, v_igtf, v_before, v_after, 'CONFIRMADO',
    p_transfer_group_id, p_comprobante_url, p_usuario, p_usuario
  );

  update public.bank_accounts
     set saldo_actual = v_after,
         updated_at   = timezone('utc', now())
   where id = v_acc.id;

  v_entry := public.treasury_post_movement_entry(
    v_id, v_fecha, v_rate, v_tipo, v_acc.cuenta_contable_id, v_con.cuenta_contable_id,
    v_con.nombre, (v_con.codigo = 'TRANSFERENCIA_INTERNA'), v_gross, v_com, v_igtf,
    p_descripcion, p_usuario
  );

  if v_entry is not null then
    update public.bank_movements set entry_id = v_entry where id = v_id;
  elsif v_con.codigo <> 'TRANSFERENCIA_INTERNA' then
    v_warning := 'Asiento no generado: asigna cuenta contable al banco y al concepto.';
  end if;

  insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
  values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'bank_movements', v_id, 'crear',
          jsonb_build_object('tipo', v_tipo, 'monto', p_monto_original, 'moneda', v_moneda,
                             'cuenta', v_acc.alias, 'concepto', v_con.codigo), p_usuario);

  return jsonb_build_object(
    'ok', true,
    'movement_id', v_id,
    'entry_id', v_entry,
    'saldo_actual', v_after,
    'warning', v_warning
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC pÃºblicas
-- ----------------------------------------------------------------------------
create or replace function public.rpc_register_bank_movement(
  p_bank_account_id   text,
  p_fecha_operacion   date,
  p_fecha_valor       date,
  p_referencia        text,
  p_tipo              text,
  p_origen            text,
  p_concept_id        text,
  p_payment_method_id text,
  p_tercero_tipo      text,
  p_tercero_id        text,
  p_descripcion       text,
  p_monto_original    numeric,
  p_moneda            text,
  p_tasa_bcv          numeric,
  p_comision_bancaria numeric,
  p_monto_igtf        numeric,
  p_comprobante_url   text,
  p_usuario           text
) returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select public.treasury_register_movement(
    p_bank_account_id, p_fecha_operacion, p_fecha_valor, p_referencia, p_tipo, p_origen,
    p_concept_id, p_payment_method_id, p_tercero_tipo, p_tercero_id, p_descripcion,
    p_monto_original, p_moneda, p_tasa_bcv, p_comision_bancaria, p_monto_igtf,
    p_comprobante_url, p_usuario
  );
$$;

create or replace function public.rpc_transfer_between_accounts(
  p_origen_id        text,
  p_destino_id       text,
  p_monto            numeric,
  p_monto_destino    numeric,
  p_fecha            date,
  p_tasa_bcv         numeric,
  p_referencia       text,
  p_descripcion      text,
  p_comision_origen  numeric,
  p_comision_destino numeric,
  p_usuario          text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_origen   public.bank_accounts%rowtype;
  v_destino  public.bank_accounts%rowtype;
  v_fecha    date := coalesce(p_fecha, current_date);
  v_rate     numeric := coalesce(nullif(p_tasa_bcv, 0), (select bcv_rate from public.tax_parameters where id = 1), 0);
  v_group    text := 'trf_' || replace(gen_random_uuid()::text, '-', '');
  v_concept  text;
  v_amount_d numeric(16,2);
  v_out      jsonb;
  v_in       jsonb;
  v_origin_ves numeric(16,2);
  v_dest_ves   numeric(16,2);
  v_com_ves    numeric(16,2);
  v_diff       numeric(16,2);
  v_entry      text := null;
  v_lines      jsonb;
begin
  if p_origen_id = p_destino_id then
    raise exception 'Las cuentas de origen y destino deben ser diferentes.';
  end if;
  if coalesce(p_monto, 0) <= 0 then
    raise exception 'El monto de la transferencia debe ser mayor a cero.';
  end if;
  if v_rate <= 0 then
    raise exception 'La tasa BCV debe ser mayor a cero.';
  end if;

  perform 1 from public.bank_accounts where id in (p_origen_id, p_destino_id) order by id for update;

  select * into v_origen from public.bank_accounts where id = p_origen_id;
  if not found then raise exception 'La cuenta de origen no existe.'; end if;
  select * into v_destino from public.bank_accounts where id = p_destino_id;
  if not found then raise exception 'La cuenta de destino no existe.'; end if;
  if not v_origen.activo or not v_destino.activo then
    raise exception 'Las cuentas de la transferencia deben estar activas.';
  end if;

  select id into v_concept from public.treasury_concepts
   where codigo = 'TRANSFERENCIA_INTERNA' and activo limit 1;
  if v_concept is null then
    raise exception 'Falta el concepto TRANSFERENCIA_INTERNA.';
  end if;

  v_amount_d := case when coalesce(p_monto_destino, 0) > 0
                     then round(p_monto_destino, 2)
                     else round(public.treasury_convert(p_monto, v_origen.moneda, v_destino.moneda, v_rate), 2) end;

  if coalesce(p_comision_origen, 0) >= p_monto then
    raise exception 'La comisiÃ³n de origen debe ser menor al monto transferido.';
  end if;
  if coalesce(p_comision_destino, 0) >= v_amount_d then
    raise exception 'La comisiÃ³n de destino debe ser menor al monto acreditado.';
  end if;

  v_out := public.treasury_register_movement(
    v_origen.id, v_fecha, v_fecha, coalesce(nullif(p_referencia, ''), v_group), 'SALIDA',
    'TRANSFERENCIA_INTERNA', v_concept, null, 'INTERNO', v_destino.id,
    coalesce(p_descripcion, 'Transferencia a ' || v_destino.alias), p_monto, v_origen.moneda,
    v_rate, coalesce(p_comision_origen, 0), 0, null, p_usuario, v_group
  );

  v_in := public.treasury_register_movement(
    v_destino.id, v_fecha, v_fecha, coalesce(nullif(p_referencia, ''), v_group), 'ENTRADA',
    'TRANSFERENCIA_INTERNA', v_concept, null, 'INTERNO', v_origen.id,
    coalesce(p_descripcion, 'Transferencia desde ' || v_origen.alias), v_amount_d, v_destino.moneda,
    v_rate, coalesce(p_comision_destino, 0), 0, null, p_usuario, v_group
  );

  v_origin_ves := round(public.treasury_convert(p_monto, v_origen.moneda, 'VES', v_rate), 2);
  v_dest_ves   := round(public.treasury_convert(v_amount_d, v_destino.moneda, 'VES', v_rate), 2);
  v_com_ves    := round(
    public.treasury_convert(coalesce(p_comision_origen, 0), v_origen.moneda, 'VES', v_rate)
    + public.treasury_convert(coalesce(p_comision_destino, 0), v_destino.moneda, 'VES', v_rate), 2);
  v_diff       := round(v_dest_ves - v_origin_ves, 2);

  if v_origen.cuenta_contable_id is not null
     and v_destino.cuenta_contable_id is not null then
    v_lines := jsonb_build_array(
      jsonb_build_object('cuenta', v_destino.cuenta_contable_id, 'debe', round(v_dest_ves - public.treasury_convert(coalesce(p_comision_destino, 0), v_destino.moneda, 'VES', v_rate), 2), 'haber', 0)
    );
    if v_com_ves > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '6.1.2.05', 'debe', v_com_ves, 'haber', 0));
    end if;
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('cuenta', v_origen.cuenta_contable_id, 'debe', 0,
                         'haber', round(v_origin_ves + public.treasury_convert(coalesce(p_comision_origen, 0), v_origen.moneda, 'VES', v_rate), 2))
    );
    if abs(v_diff) >= 0.01 then
      if v_diff > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '4.2.1.04', 'debe', 0, 'haber', v_diff));
      else
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('cuenta', '6.1.2.07', 'debe', abs(v_diff), 'haber', 0));
      end if;
    end if;
    v_entry := public.treasury_insert_entry(
      v_fecha, v_rate,
      'Transferencia interna ' || v_origen.alias || ' â†’ ' || v_destino.alias,
      v_group, v_lines, p_usuario
    );
  end if;

  insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
  values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'bank_movements', v_group, 'transferir',
          jsonb_build_object('origen', v_out->>'movement_id', 'destino', v_in->>'movement_id',
                             'diferencial', v_diff), p_usuario);

  return jsonb_build_object(
    'ok', true,
    'group_id', v_group,
    'origen_id', v_out->>'movement_id',
    'destino_id', v_in->>'movement_id',
    'entry_id', v_entry,
    'diferencial', v_diff,
    'warning', ''
  );
end;
$$;

create or replace function public.rpc_reverse_bank_movement(
  p_movement_id text,
  p_motivo      text,
  p_usuario     text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_orig    public.bank_movements%rowtype;
  v_acc     public.bank_accounts%rowtype;
  v_mirror  text;
  v_rate    numeric;
  v_gross   numeric(16,2);
  v_com     numeric(16,2);
  v_igtf    numeric(16,2);
  v_delta   numeric(16,2);
  v_before  numeric(16,2);
  v_after   numeric(16,2);
  v_entry   text := null;
  v_lines   jsonb;
  v_reason  text := btrim(coalesce(p_motivo, ''));
begin
  select * into v_orig from public.bank_movements where id = p_movement_id for update;
  if not found then
    raise exception 'Movimiento no encontrado.';
  end if;
  if v_orig.estado = 'ANULADO' then
    raise exception 'El movimiento ya fue anulado.';
  end if;
  if v_orig.estado not in ('CONFIRMADO','CONCILIADO') then
    raise exception 'Solo se anulan movimientos confirmados o conciliados.';
  end if;
  if length(v_reason) < 4 then
    raise exception 'Indica el motivo de la anulaciÃ³n (mÃ­nimo 4 caracteres).';
  end if;
  if exists (
    select 1 from public.bank_reconciliations r
     where r.bank_account_id = v_orig.bank_account_id
       and r.estado = 'CERRADA'
       and r.fecha_corte >= current_date
  ) then
    raise exception 'El perÃ­odo estÃ¡ cerrado: no se puede anular. Reabre la conciliaciÃ³n.';
  end if;

  select * into v_acc from public.bank_accounts where id = v_orig.bank_account_id for update;
  if not found then
    raise exception 'Cuenta bancaria del movimiento no encontrada.';
  end if;

  v_rate := coalesce(v_orig.tasa_bcv_aplicada,
                     (select bcv_rate from public.tax_parameters where id = 1), 0);
  if v_rate <= 0 then
    raise exception 'La tasa BCV del movimiento no es vÃ¡lida.';
  end if;

  update public.bank_movements
     set estado = 'ANULADO',
         motivo_anulacion = v_reason,
         anulado_por = p_usuario,
         anulado_at = timezone('utc', now())
   where id = v_orig.id;

  v_gross := round(public.treasury_convert(v_orig.monto_original, v_orig.moneda, v_acc.moneda, v_rate), 2);
  v_com   := round(public.treasury_convert(v_orig.comision_bancaria, v_orig.moneda, v_acc.moneda, v_rate), 2);
  v_igtf  := round(public.treasury_convert(v_orig.monto_igtf, v_orig.moneda, v_acc.moneda, v_rate), 2);
  v_delta := case when v_orig.tipo = 'ENTRADA'
                  then round(-(v_gross - v_com - v_igtf), 2)
                  else round(v_gross + v_com + v_igtf, 2) end;
  v_before := round(coalesce(v_acc.saldo_actual, 0), 2);
  v_after  := round(v_before + v_delta, 2);

  v_mirror := 'bmv_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.bank_movements (
    id, bank_account_id, fecha_operacion, fecha_valor, referencia, tipo, origen,
    concept_id, payment_method_id, tercero_tipo, tercero_id, descripcion,
    monto_original, moneda, tasa_bcv_aplicada, monto_equivalente_usd, monto_equivalente_ves,
    comision_bancaria, monto_igtf, saldo_anterior, saldo_posterior, estado,
    parent_movement_id, created_by, approved_by
  ) values (
    v_mirror, v_acc.id, current_date, current_date,
    'REV-' || coalesce(nullif(v_orig.referencia, ''), right(v_orig.id, 6)),
    case when v_orig.tipo = 'ENTRADA' then 'SALIDA' else 'ENTRADA' end,
    'REVERSO', v_orig.concept_id, v_orig.payment_method_id, v_orig.tercero_tipo,
    v_orig.tercero_id, 'Reverso: ' || coalesce(v_orig.descripcion, ''),
    v_orig.monto_original, v_orig.moneda, v_rate,
    v_orig.monto_equivalente_usd, v_orig.monto_equivalente_ves,
    v_orig.comision_bancaria, v_orig.monto_igtf, v_before, v_after, 'CONFIRMADO',
    v_orig.id, p_usuario, p_usuario
  );

  update public.bank_accounts
     set saldo_actual = v_after,
         updated_at = timezone('utc', now())
   where id = v_acc.id;

  if v_orig.entry_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('cuenta', l.cuenta, 'debe', l.haber, 'haber', l.debe)), '[]'::jsonb)
      into v_lines
      from public.accounting_entry_lines l
     where l.entry_id = v_orig.entry_id;
    if jsonb_array_length(v_lines) >= 2 then
      v_entry := public.treasury_insert_entry(
        current_date, v_rate, 'Reverso tesorerÃ­a Â· ' || v_orig.id, v_mirror, v_lines, p_usuario
      );
      update public.bank_movements set entry_id = v_entry where id = v_mirror;
    end if;
  end if;

  insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
  values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'bank_movements', v_orig.id, 'anular',
          jsonb_build_object('motivo', v_reason, 'reverso', v_mirror), p_usuario);

  return jsonb_build_object(
    'ok', true,
    'mirror_id', v_mirror,
    'entry_id', v_entry,
    'saldo_actual', v_after,
    'warning', ''
  );
end;
$$;

create or replace function public.rpc_process_app_queue_item(
  p_queue_id          text,
  p_decision          text,
  p_motivo            text,
  p_bank_account_id   text,
  p_payment_method_id text,
  p_usuario           text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_q        public.treasury_app_queue%rowtype;
  v_decision text := upper(coalesce(p_decision, ''));
  v_bank     text;
  v_method   text;
  v_concept  text;
  v_mov_tipo text;
  v_origen   text;
  v_com      numeric(16,2) := 0;
  v_igtf     numeric(16,2) := 0;
  v_pct      numeric;
  v_iva      numeric;
  v_igtf_pct numeric;
  v_aplica   boolean := false;
  v_concept_code text;
  v_out      jsonb;
  v_monto_usd numeric(16,2);
begin
  select * into v_q from public.treasury_app_queue where id = p_queue_id for update;
  if not found then
    raise exception 'Solicitud no encontrada.';
  end if;
  if v_q.estado <> 'PENDIENTE' then
    raise exception 'La solicitud ya fue procesada.';
  end if;

  if v_decision = 'RECHAZADO' then
    if length(btrim(coalesce(p_motivo, ''))) < 4 then
      raise exception 'Indica el motivo del rechazo (mÃ­nimo 4 caracteres).';
    end if;
    update public.treasury_app_queue
       set estado = 'RECHAZADO',
           motivo_rechazo = btrim(p_motivo),
           processed_at = timezone('utc', now()),
           processed_by = p_usuario
     where id = v_q.id;

    insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
    values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'treasury_app_queue', v_q.id, 'rechazar',
            jsonb_build_object('motivo', p_motivo), p_usuario);

    return jsonb_build_object('ok', true, 'estado', 'RECHAZADO', 'entry_id', null);
  end if;

  if v_decision <> 'APROBADO' then
    raise exception 'DecisiÃ³n invÃ¡lida. Usa APROBADO o RECHAZADO.';
  end if;

  v_bank   := coalesce(nullif(p_bank_account_id, ''), v_q.bank_account_id);
  v_method := coalesce(nullif(p_payment_method_id, ''), v_q.payment_method_id);

  if v_bank is null then
    raise exception 'La solicitud no tiene cuenta bancaria destino.';
  end if;

  if v_q.tipo_solicitud = 'PAGO_CLIENTE' then
    v_mov_tipo := 'ENTRADA'; v_origen := 'APP_CLIENTE'; v_concept_code := 'COBRO_APP_CLIENTE';
  elsif v_q.tipo_solicitud = 'COMISION_EFECTIVO_CONDUCTOR' then
    v_mov_tipo := 'ENTRADA'; v_origen := 'APP_CONDUCTOR'; v_concept_code := 'PAGO_COMISION_EFECTIVO';
  else
    v_mov_tipo := 'SALIDA'; v_origen := 'APP_CONDUCTOR'; v_concept_code := 'LIQUIDACION_CONDUCTOR';
  end if;

  select c.id into strict v_concept
    from public.treasury_concepts c
   where c.codigo = v_concept_code and c.activo;

  if v_method is not null then
    select porcentaje_comision, aplica_igtf into v_pct, v_aplica
      from public.payment_methods where id = v_method;
    if coalesce(v_pct, 0) > 0 then
      v_com := round(v_q.monto * v_pct / 100, 2);
    end if;
    if coalesce(v_aplica, false) then
      select coalesce(iva_general, 16), coalesce(igtf, 3)
        into v_iva, v_igtf_pct
        from public.tax_parameters where id = 1;
      v_igtf := round(v_q.monto * (1 + coalesce(v_iva, 16) / 100) * coalesce(v_igtf_pct, 3) / 100, 2);
    end if;
  end if;

  if v_q.tipo_solicitud = 'COMISION_EFECTIVO_CONDUCTOR' then
    v_com := 0; v_igtf := 0;
  elsif v_q.tipo_solicitud = 'RETIRO_CONDUCTOR' then
    v_igtf := 0;
  end if;

  v_out := public.treasury_register_movement(
    v_bank, current_date, current_date, v_q.referencia, v_mov_tipo, v_origen, v_concept,
    v_method, case when v_q.tipo_solicitud = 'PAGO_CLIENTE' then 'CLIENTE' else 'CONDUCTOR' end,
    v_q.tercero_id,
    case
      when v_q.tipo_solicitud = 'PAGO_CLIENTE' then 'Pago reportado por ' || coalesce(v_q.tercero_nombre, 'cliente')
      when v_q.tipo_solicitud = 'COMISION_EFECTIVO_CONDUCTOR' then 'ComisiÃ³n en efectivo de ' || coalesce(v_q.tercero_nombre, 'conductor')
      else 'LiquidaciÃ³n a ' || coalesce(v_q.tercero_nombre, 'conductor')
    end,
    v_q.monto, v_q.moneda,
    coalesce(nullif(v_q.tasa_bcv, 0), (select bcv_rate from public.tax_parameters where id = 1)),
    v_com, case when v_q.tipo_solicitud = 'PAGO_CLIENTE' then v_igtf else 0 end,
    v_q.comprobante_url, p_usuario
  );

  update public.treasury_app_queue
     set estado = 'APROBADO',
         bank_account_id = v_bank,
         payment_method_id = v_method,
         bank_movement_id = v_out->>'movement_id',
         processed_at = timezone('utc', now()),
         processed_by = p_usuario
   where id = v_q.id;

  if v_q.tipo_solicitud in ('RETIRO_CONDUCTOR','LIQUIDACION_CONDUCTOR') then
    v_monto_usd := case when upper(v_q.moneda) = 'VES'
                        then round(v_q.monto / greatest(v_q.tasa_bcv, 0.0001), 2)
                        else round(v_q.monto, 2) end;
    update public.drivers
       set saldo_por_liquidar_usd = greatest(0, round(coalesce(saldo_por_liquidar_usd, 0) - v_monto_usd, 2)),
           updated_at = timezone('utc', now())
     where cedula_rif = v_q.tercero_id;
  end if;

  insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
  values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'treasury_app_queue', v_q.id, 'aprobar',
          jsonb_build_object('movimiento', v_out->>'movement_id', 'cuenta', v_bank), p_usuario);

  return jsonb_build_object(
    'ok', true,
    'estado', 'APROBADO',
    'movement_id', v_out->>'movement_id',
    'entry_id', v_out->>'entry_id',
    'warning', coalesce(v_out->>'warning', '')
  );
end;
$$;

create or replace function public.rpc_reconcile_bank_account(
  p_bank_account_id     text,
  p_fecha_corte         date,
  p_saldo_estado_cuenta numeric,
  p_estado              text,
  p_observaciones       text,
  p_usuario             text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_acc    public.bank_accounts%rowtype;
  v_fecha  date := coalesce(p_fecha_corte, current_date);
  v_estado text := upper(coalesce(p_estado, 'ABIERTA'));
  v_id     text;
  v_libro  numeric(16,2);
  v_banco  numeric(16,2);
begin
  if v_estado not in ('ABIERTA','CERRADA') then
    raise exception 'Estado de conciliaciÃ³n invÃ¡lido.';
  end if;

  select * into v_acc from public.bank_accounts where id = p_bank_account_id for update;
  if not found then
    raise exception 'Cuenta bancaria no vÃ¡lida.';
  end if;

  if exists (
    select 1 from public.bank_reconciliations r
     where r.bank_account_id = v_acc.id and r.fecha_corte = v_fecha and r.estado = v_estado
  ) then
    raise exception 'Ya existe una conciliaciÃ³n % para esa cuenta y fecha de corte.', lower(v_estado);
  end if;

  if v_estado = 'CERRADA' and exists (
    select 1 from public.bank_reconciliations r
     where r.bank_account_id = v_acc.id and r.estado = 'CERRADA' and r.fecha_corte > v_fecha
  ) then
    raise exception 'No puedes cerrar un perÃ­odo anterior a un cierre ya existente.';
  end if;

  v_libro := round(coalesce(v_acc.saldo_actual, 0), 2);
  v_banco := round(coalesce(p_saldo_estado_cuenta, 0), 2);
  v_id := 'recon_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.bank_reconciliations
    (id, bank_account_id, fecha_corte, saldo_libro, saldo_estado_cuenta, diferencia,
     observaciones, estado, closed_by, closed_at)
  values
    (v_id, v_acc.id, v_fecha, v_libro, v_banco, round(v_banco - v_libro, 2),
     btrim(coalesce(p_observaciones, '')), v_estado,
     case when v_estado = 'CERRADA' then p_usuario else null end,
     case when v_estado = 'CERRADA' then timezone('utc', now()) else null end);

  if v_estado = 'CERRADA' then
    update public.bank_movements
       set estado = 'CONCILIADO',
           reconciliation_id = v_id
     where bank_account_id = v_acc.id
       and fecha_operacion <= v_fecha
       and estado = 'CONFIRMADO';
  end if;

  insert into public.treasury_audit_logs (id, tabla, registro_id, accion, datos_despues, usuario)
  values ('taud_' || replace(gen_random_uuid()::text, '-', ''), 'bank_reconciliations', v_id, 'conciliar',
          jsonb_build_object('estado', v_estado, 'fecha_corte', v_fecha, 'diferencia', v_banco - v_libro),
          p_usuario);

  return jsonb_build_object('ok', true, 'reconciliation_id', v_id, 'estado', v_estado);
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Seguridad (RLS de demostraciÃ³n, igual patrÃ³n que el resto del esquema)
-- ----------------------------------------------------------------------------
alter table public.banks                 enable row level security;
alter table public.payment_methods       enable row level security;
alter table public.treasury_concepts     enable row level security;
alter table public.bank_accounts         enable row level security;
alter table public.exchange_rates        enable row level security;
alter table public.bank_movements        enable row level security;
alter table public.treasury_app_queue    enable row level security;
alter table public.bank_reconciliations  enable row level security;
alter table public.treasury_audit_logs   enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array[
    'banks','payment_methods','treasury_concepts','bank_accounts','exchange_rates',
    'bank_movements','treasury_app_queue','bank_reconciliations','treasury_audit_logs'
  ]
  loop
    execute format('drop policy if exists envia_demo_all on public.%I', t);
    execute format(
      'create policy envia_demo_all on public.%I for all to anon, authenticated using (true) with check (true)',
      t
    );
  end loop;
end $$;

grant select, insert, update on
  public.banks, public.payment_methods, public.treasury_concepts, public.bank_accounts,
  public.exchange_rates, public.bank_movements, public.treasury_app_queue,
  public.bank_reconciliations, public.treasury_audit_logs
to anon, authenticated;

grant execute on function
  public.rpc_register_bank_movement(text, date, date, text, text, text, text, text, text, text, text, numeric, text, numeric, numeric, numeric, text, text),
  public.rpc_transfer_between_accounts(text, text, numeric, numeric, date, numeric, text, text, numeric, numeric, text),
  public.rpc_reverse_bank_movement(text, text, text),
  public.rpc_process_app_queue_item(text, text, text, text, text, text),
  public.rpc_reconcile_bank_account(text, date, numeric, text, text, text)
to anon, authenticated;

-- La tabla de movimientos no otorga DELETE: el Kardex es inmutable.
revoke delete on public.bank_movements from anon, authenticated;

comment on table public.bank_movements is
  'Kardex bancario inmutable. Sin DELETE; correcciones por anulaciÃ³n + reverso espejo.';
comment on table public.bank_accounts is
  'Cuentas bancarias, caja y wallets. saldo_actual solo lo modifican las RPC de tesorerÃ­a.';
comment on table public.treasury_app_queue is
  'Bandeja pre-tesorerÃ­a: pagos de clientes, comisiones y retiros/liquidaciones de conductores.';
