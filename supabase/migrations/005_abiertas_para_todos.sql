-- Los subcontratistas ven todas las postventas abiertas a cotización (sin invitación),
-- más las que se les adjudicaron. Las cotizaciones siguen siendo privadas de cada uno.
create or replace function public.puede_ver_pv(pv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select es_ot() or (es_sub() and exists (
    select 1 from postventas p
    where p.id = pv and (
      (p.estado in ('nuevo','cotizacion','rechazada') and p.subcontrato_id is null)
      or p.subcontrato_id = auth.uid())))
$$;

drop policy if exists cot_ins on public.cotizaciones;
create policy cot_ins on public.cotizaciones for insert to authenticated with check (
  estado = 'pendiente' and decision_por is null and decision_at is null
  and exists (select 1 from postventas p where p.id = postventa_id and p.estado in ('nuevo','cotizacion','rechazada'))
  and (
    (es_ot() and exists (select 1 from perfiles s where s.id = subcontrato_id and s.rol = 'sub'))
    or (subcontrato_id = auth.uid() and es_sub())
  ));
