-- ============================================================================
--  ENVIA ERP · Detalle adicional de los movimientos bancarios
--  Añade observaciones al Kardex y una RPC que conserva el N° de documento.
--  Se ejecuta después de 20261202000000_treasury_module.sql.
-- ============================================================================

alter table public.bank_movements
  add column if not exists observaciones text;

comment on column public.bank_movements.observaciones is
  'Detalle libre del movimiento; se muestra en el Kardex bancario.';

-- Envoltura de la RPC original: mantiene intacta su lógica y añade dos campos
-- de detalle (N° de documento y observaciones) sin cambiar la firma existente.
create or replace function public.rpc_register_bank_movement_v2(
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
  p_usuario           text,
  p_documento_origen_id text default null,
  p_observaciones       text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v    jsonb;
  v_id text;
begin
  v := public.rpc_register_bank_movement(
    p_bank_account_id, p_fecha_operacion, p_fecha_valor, p_referencia, p_tipo, p_origen,
    p_concept_id, p_payment_method_id, p_tercero_tipo, p_tercero_id, p_descripcion,
    p_monto_original, p_moneda, p_tasa_bcv, p_comision_bancaria, p_monto_igtf,
    p_comprobante_url, p_usuario
  );

  if coalesce((v ->> 'ok')::boolean, false) then
    v_id := v ->> 'movement_id';
    if v_id is not null then
      update public.bank_movements
         set documento_origen_id = coalesce(nullif(p_documento_origen_id, ''), documento_origen_id),
             observaciones       = coalesce(nullif(p_observaciones, ''), observaciones)
       where id = v_id;
    end if;
  end if;

  return v;
end;
$$;

comment on function public.rpc_register_bank_movement_v2 is
  'Registra un movimiento bancario y guarda N° de documento y observaciones.';

revoke all on function public.rpc_register_bank_movement_v2(
  text, date, date, text, text, text, text, text, text, text, text,
  numeric, text, numeric, numeric, numeric, text, text, text, text
) from public;

grant execute on function public.rpc_register_bank_movement_v2(
  text, date, date, text, text, text, text, text, text, text, text,
  numeric, text, numeric, numeric, numeric, text, text, text, text
) to anon, authenticated;
