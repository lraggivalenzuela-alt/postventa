-- Montos con formato chileno ($150.000) en el historial y folio reiniciado tras las pruebas
create or replace function public.clp(n numeric) returns text
language sql immutable set search_path = public as $$
  select '$' || replace(to_char(round(n), 'FM999,999,999,990'), ',', '.')
$$;

create or replace function public.pv_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare acc text; det text;
begin
  if new.estado is distinct from old.estado then
    det := null;
    if new.estado = 'cotizacion' then return new;
    elsif new.estado = 'aprobada' then acc := 'Postventa adjudicada';
      det := (select coalesce(empresa, nombre, email) from perfiles where id = new.subcontrato_id) || ' · ' || clp(new.monto_aprobado);
    elsif new.estado = 'rechazada' then acc := 'Todas las cotizaciones rechazadas · se puede volver a cotizar';
    elsif new.estado = 'ejecucion' and old.estado = 'recepcion' then acc := 'Recepción observada · vuelve a ejecución'; det := new.recepcion_obs;
    elsif new.estado = 'ejecucion' then acc := 'Inicio de ejecución'; det := to_char(new.fecha_inicio, 'DD-MM-YYYY');
    elsif new.estado = 'recepcion' then acc := 'Término informado';
      det := to_char(new.fecha_termino, 'DD-MM-YYYY') || ' · costo real ' || clp(new.costo_real);
    elsif new.estado = 'cerrada' then acc := 'Recepción conforme · postventa cerrada'; det := new.recepcion_obs;
    elsif new.estado = 'anulada' then acc := 'Postventa anulada';
    else acc := 'Cambio de estado: ' || old.estado || ' → ' || new.estado;
    end if;
    insert into historial (postventa_id, usuario_id, accion, detalle) values (new.id, auth.uid(), acc, det);
  elsif (new.proyecto, new.obra, new.modulo, new.categoria, new.prioridad, new.descripcion, new.plazo)
        is distinct from (old.proyecto, old.obra, old.modulo, old.categoria, old.prioridad, old.descripcion, old.plazo) then
    insert into historial (postventa_id, usuario_id, accion) values (new.id, auth.uid(), 'Datos del requerimiento editados');
  end if;
  return new;
end $$;

create or replace function public.cot_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
  values (new.postventa_id, auth.uid(), 'Cotización registrada',
    (select coalesce(empresa, nombre, email) from perfiles where id = new.subcontrato_id) || ' · ' || clp(new.monto),
    new.subcontrato_id);
  update postventas set estado = 'cotizacion' where id = new.postventa_id and estado in ('nuevo','rechazada');
  return new;
end $$;

alter sequence public.folio_seq restart with 1;
