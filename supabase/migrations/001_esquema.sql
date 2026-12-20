-- Postventa: esquema, permisos por rol (RLS) y flujo de aprobación
-- Roles: 'ot' = oficina técnica (control total), 'sub' = subcontrato (solo postventas a las que fue invitado)

create extension if not exists pgcrypto;

-- ============ Usuarios ============
create table public.perfiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null unique,
  nombre text,
  empresa text,
  rol text check (rol in ('ot','sub')),          -- null = cuenta sin habilitar
  creado_at timestamptz not null default now()
);

create table public.usuarios_autorizados (
  email text primary key check (email = lower(email)),
  rol text not null check (rol in ('ot','sub')),
  nombre text,
  empresa text,
  autorizado_por uuid references public.perfiles(id) default auth.uid(),
  creado_at timestamptz not null default now()
);

create or replace function public.es_ot() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and rol = 'ot')
$$;

create or replace function public.es_sub() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and rol = 'sub')
$$;

-- Alta automática del perfil al primer ingreso. El primer usuario del sistema queda como oficina técnica.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.usuarios_autorizados%rowtype; r text;
begin
  select * into a from public.usuarios_autorizados where email = lower(new.email);
  if found then r := a.rol;
  elsif not exists (select 1 from public.perfiles where rol = 'ot') then r := 'ot';
  else r := null;
  end if;
  insert into public.perfiles (id, email, nombre, empresa, rol)
  values (new.id, lower(new.email), a.nombre, a.empresa, r)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Si se autoriza (o cambia) un correo que ya tiene cuenta, se actualiza su perfil
create or replace function public.sync_autorizado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update perfiles set rol = null where email = old.email;
    return old;
  end if;
  update perfiles set rol = new.rol,
    nombre = coalesce(new.nombre, nombre),
    empresa = coalesce(new.empresa, empresa)
  where email = new.email;
  return new;
end $$;

create trigger trg_sync_autorizado after insert or update or delete on public.usuarios_autorizados
for each row execute function public.sync_autorizado();

-- ============ Postventas ============
create sequence public.folio_seq;

create table public.postventas (
  id uuid primary key default gen_random_uuid(),
  folio text unique,
  proyecto text not null,
  obra text,
  modulo text not null,
  categoria text,
  prioridad text not null default 'Media' check (prioridad in ('Alta','Media','Baja')),
  reportado_por text,
  fecha_reporte date not null default (now() at time zone 'America/Santiago')::date,
  plazo date,
  descripcion text not null,
  estado text not null default 'nuevo'
    check (estado in ('nuevo','cotizacion','rechazada','aprobada','ejecucion','recepcion','cerrada','anulada')),
  subcontrato_id uuid references public.perfiles(id),
  cotizacion_aprobada uuid,
  monto_aprobado numeric,
  aprobado_por uuid references public.perfiles(id),
  fecha_aprobacion timestamptz,
  fecha_inicio date,
  fecha_termino date,
  costo_real numeric,
  informe text,
  recepcion_por uuid references public.perfiles(id),
  fecha_cierre timestamptz,
  recepcion_obs text,
  creado_por uuid references public.perfiles(id) default auth.uid(),
  creado_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now()
);
create index on public.postventas (estado);
create index on public.postventas (subcontrato_id);

create table public.invitaciones (
  postventa_id uuid references public.postventas on delete cascade,
  subcontrato_id uuid references public.perfiles on delete cascade,
  invitado_por uuid references public.perfiles(id) default auth.uid(),
  creado_at timestamptz not null default now(),
  primary key (postventa_id, subcontrato_id)
);
create index on public.invitaciones (subcontrato_id);

create table public.cotizaciones (
  id uuid primary key default gen_random_uuid(),
  postventa_id uuid not null references public.postventas on delete cascade,
  subcontrato_id uuid not null references public.perfiles(id) default auth.uid(),
  monto numeric not null check (monto >= 0),
  plazo_dias int check (plazo_dias >= 0),
  detalle text,
  estado text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada')),
  decision_por uuid references public.perfiles(id),
  decision_at timestamptz,
  decision_obs text,
  creado_por uuid references public.perfiles(id) default auth.uid(),
  creado_at timestamptz not null default now()
);
create index on public.cotizaciones (postventa_id);
create index on public.cotizaciones (subcontrato_id);

create table public.archivos (
  id uuid primary key default gen_random_uuid(),
  postventa_id uuid not null references public.postventas on delete cascade,
  cotizacion_id uuid references public.cotizaciones on delete cascade,
  tipo text not null check (tipo in ('requerimiento','cotizacion','ejecucion')),
  path text not null unique,
  nombre text,
  mime text,
  subido_por uuid references public.perfiles(id) default auth.uid(),
  creado_at timestamptz not null default now()
);
create index on public.archivos (postventa_id);

create table public.historial (
  id bigint generated always as identity primary key,
  postventa_id uuid not null references public.postventas on delete cascade,
  usuario_id uuid references public.perfiles(id) default auth.uid(),
  accion text not null,
  detalle text,
  visible_para uuid references public.perfiles(id),  -- null: todos los participantes; si no, solo OT y ese usuario
  t timestamptz not null default now()
);
create index on public.historial (postventa_id);

-- ============ Funciones de acceso ============
create or replace function public.invitado(pv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from invitaciones where postventa_id = pv and subcontrato_id = auth.uid())
$$;

-- Un subcontrato ve la postventa si fue invitado y no se adjudicó a otro
create or replace function public.puede_ver_pv(pv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select es_ot() or exists (
    select 1 from postventas p
    join invitaciones i on i.postventa_id = p.id and i.subcontrato_id = auth.uid()
    where p.id = pv and (p.subcontrato_id is null or p.subcontrato_id = auth.uid()))
$$;

create or replace function public.adjudicado(pv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from postventas where id = pv and subcontrato_id = auth.uid())
$$;

create or replace function public.puede_ver_archivo(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from archivos a where a.path = p and (
    es_ot() or a.subido_por = auth.uid()
    or (a.tipo in ('requerimiento','ejecucion') and puede_ver_pv(a.postventa_id))
    or (a.tipo = 'cotizacion' and exists (select 1 from cotizaciones c where c.id = a.cotizacion_id and c.subcontrato_id = auth.uid()))))
$$;

create or replace function public.puede_subir(p text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare pv uuid;
begin
  begin pv := split_part(p, '/', 1)::uuid; exception when others then return false; end;
  return puede_ver_pv(pv);
end $$;

-- ============ Folio y trazabilidad automática ============
create or replace function public.pv_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.folio := 'PV-' || to_char(now() at time zone 'America/Santiago', 'YYYY') || '-' || lpad(nextval('folio_seq')::text, 4, '0');
  new.estado := 'nuevo';
  new.creado_por := auth.uid();
  new.creado_at := now();
  return new;
end $$;
create trigger trg_pv_before_insert before insert on public.postventas
for each row execute function public.pv_before_insert();

create or replace function public.pv_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into historial (postventa_id, usuario_id, accion, detalle)
  values (new.id, auth.uid(), 'Requerimiento creado', new.folio);
  return new;
end $$;
create trigger trg_pv_after_insert after insert on public.postventas
for each row execute function public.pv_after_insert();

create or replace function public.pv_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare acc text; det text;
begin
  if new.estado is distinct from old.estado then
    det := null;
    if new.estado = 'cotizacion' then return new;  -- ya queda registrado al cargar la cotización
    elsif new.estado = 'aprobada' then acc := 'Postventa adjudicada';
      det := (select coalesce(empresa, nombre, email) from perfiles where id = new.subcontrato_id) || ' · $' || to_char(new.monto_aprobado, 'FM999G999G999');
    elsif new.estado = 'rechazada' then acc := 'Todas las cotizaciones rechazadas · se puede volver a cotizar';
    elsif new.estado = 'ejecucion' and old.estado = 'recepcion' then acc := 'Recepción observada · vuelve a ejecución'; det := new.recepcion_obs;
    elsif new.estado = 'ejecucion' then acc := 'Inicio de ejecución'; det := to_char(new.fecha_inicio, 'DD-MM-YYYY');
    elsif new.estado = 'recepcion' then acc := 'Término informado';
      det := to_char(new.fecha_termino, 'DD-MM-YYYY') || ' · costo real $' || to_char(new.costo_real, 'FM999G999G999');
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
create trigger trg_pv_after_update after update on public.postventas
for each row execute function public.pv_after_update();

create or replace function public.pv_touch() returns trigger language plpgsql as $$
begin new.actualizado_at := now(); return new; end $$;
create trigger trg_pv_touch before update on public.postventas
for each row execute function public.pv_touch();

create or replace function public.cot_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
  values (new.postventa_id, auth.uid(), 'Cotización registrada',
    (select coalesce(empresa, nombre, email) from perfiles where id = new.subcontrato_id) || ' · $' || to_char(new.monto, 'FM999G999G999'),
    new.subcontrato_id);
  update postventas set estado = 'cotizacion' where id = new.postventa_id and estado in ('nuevo','rechazada');
  return new;
end $$;
create trigger trg_cot_after_insert after insert on public.cotizaciones
for each row execute function public.cot_after_insert();

create or replace function public.inv_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
  values (new.postventa_id, auth.uid(), 'Invitado a cotizar',
    (select coalesce(empresa, nombre, email) from perfiles where id = new.subcontrato_id), new.subcontrato_id);
  return new;
end $$;
create trigger trg_inv_after_insert after insert on public.invitaciones
for each row execute function public.inv_after_insert();

create or replace function public.arch_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare vis uuid;
begin
  if new.tipo = 'cotizacion' then select subcontrato_id into vis from cotizaciones where id = new.cotizacion_id; end if;
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
  values (new.postventa_id, auth.uid(),
    case new.tipo when 'requerimiento' then 'Respaldo del requerimiento adjuntado' when 'cotizacion' then 'Respaldo de cotización adjuntado' else 'Respaldo de ejecución adjuntado' end,
    new.nombre, vis);
  return new;
end $$;
create trigger trg_arch_after_insert after insert on public.archivos
for each row execute function public.arch_after_insert();

-- ============ Acciones del flujo (validan rol y estado en el servidor) ============
create or replace function public.aprobar_cotizacion(p_cot uuid, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c cotizaciones%rowtype; pv postventas%rowtype;
begin
  if not es_ot() then raise exception 'Solo oficina técnica puede aprobar'; end if;
  select * into c from cotizaciones where id = p_cot for update;
  if not found or c.estado <> 'pendiente' then raise exception 'La cotización no está pendiente'; end if;
  select * into pv from postventas where id = c.postventa_id for update;
  if pv.estado not in ('nuevo','cotizacion','rechazada') then raise exception 'La postventa ya fue adjudicada'; end if;
  update cotizaciones set estado = 'aprobada', decision_por = auth.uid(), decision_at = now(), decision_obs = nullif(trim(p_obs), '') where id = p_cot;
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
    values (c.postventa_id, auth.uid(), 'Cotización aprobada', nullif(trim(p_obs), ''), c.subcontrato_id);
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
    select c.postventa_id, auth.uid(), 'Cotización no adjudicada', 'Se adjudicó a otra cotización', o.subcontrato_id
    from cotizaciones o where o.postventa_id = c.postventa_id and o.estado = 'pendiente' and o.id <> p_cot;
  update cotizaciones set estado = 'rechazada', decision_por = auth.uid(), decision_at = now(), decision_obs = 'Se adjudicó a otra cotización'
    where postventa_id = c.postventa_id and estado = 'pendiente' and id <> p_cot;
  update postventas set estado = 'aprobada', subcontrato_id = c.subcontrato_id, cotizacion_aprobada = c.id,
    monto_aprobado = c.monto, aprobado_por = auth.uid(), fecha_aprobacion = now() where id = c.postventa_id;
end $$;

create or replace function public.rechazar_cotizacion(p_cot uuid, p_obs text) returns void
language plpgsql security definer set search_path = public as $$
declare c cotizaciones%rowtype;
begin
  if not es_ot() then raise exception 'Solo oficina técnica puede rechazar'; end if;
  if coalesce(trim(p_obs), '') = '' then raise exception 'Indica el motivo del rechazo'; end if;
  select * into c from cotizaciones where id = p_cot for update;
  if not found or c.estado <> 'pendiente' then raise exception 'La cotización no está pendiente'; end if;
  update cotizaciones set estado = 'rechazada', decision_por = auth.uid(), decision_at = now(), decision_obs = trim(p_obs) where id = p_cot;
  insert into historial (postventa_id, usuario_id, accion, detalle, visible_para)
    values (c.postventa_id, auth.uid(), 'Cotización rechazada', trim(p_obs), c.subcontrato_id);
  if not exists (select 1 from cotizaciones where postventa_id = c.postventa_id and estado = 'pendiente') then
    update postventas set estado = 'rechazada' where id = c.postventa_id and estado in ('nuevo','cotizacion');
  end if;
end $$;

create or replace function public.iniciar_ejecucion(p_pv uuid, p_fecha date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (es_ot() or adjudicado(p_pv)) then raise exception 'Sin permiso'; end if;
  update postventas set estado = 'ejecucion', fecha_inicio = coalesce(p_fecha, (now() at time zone 'America/Santiago')::date)
  where id = p_pv and estado = 'aprobada';
  if not found then raise exception 'La postventa no está aprobada'; end if;
end $$;

create or replace function public.informar_termino(p_pv uuid, p_fecha date, p_costo numeric, p_informe text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (es_ot() or adjudicado(p_pv)) then raise exception 'Sin permiso'; end if;
  if coalesce(trim(p_informe), '') = '' then raise exception 'Escribe el informe de lo ejecutado'; end if;
  if p_fecha is null then raise exception 'Indica la fecha de término'; end if;
  update postventas set estado = 'recepcion', fecha_termino = p_fecha, informe = trim(p_informe),
    costo_real = coalesce(p_costo, monto_aprobado)
  where id = p_pv and estado = 'ejecucion';
  if not found then raise exception 'La postventa no está en ejecución'; end if;
end $$;

create or replace function public.recepcionar(p_pv uuid, p_conforme boolean, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_ot() then raise exception 'Solo oficina técnica puede recepcionar'; end if;
  if not p_conforme and coalesce(trim(p_obs), '') = '' then raise exception 'Escribe la observación'; end if;
  update postventas set
    estado = case when p_conforme then 'cerrada' else 'ejecucion' end,
    recepcion_obs = nullif(trim(p_obs), ''),
    recepcion_por = case when p_conforme then auth.uid() end,
    fecha_cierre = case when p_conforme then now() end
  where id = p_pv and estado = 'recepcion';
  if not found then raise exception 'La postventa no está por recepcionar'; end if;
end $$;

-- Cotizaciones del subcontrato con datos de la postventa (aunque se haya adjudicado a otro)
create or replace function public.mis_cotizaciones()
returns table (id uuid, postventa_id uuid, folio text, proyecto text, modulo text, monto numeric, plazo_dias int,
               estado text, decision_obs text, creado_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.postventa_id, p.folio, p.proyecto, p.modulo, c.monto, c.plazo_dias, c.estado, c.decision_obs, c.creado_at
  from cotizaciones c join postventas p on p.id = c.postventa_id
  where c.subcontrato_id = auth.uid() order by c.creado_at desc
$$;

-- ============ RLS ============
alter table public.perfiles enable row level security;
alter table public.usuarios_autorizados enable row level security;
alter table public.postventas enable row level security;
alter table public.invitaciones enable row level security;
alter table public.cotizaciones enable row level security;
alter table public.archivos enable row level security;
alter table public.historial enable row level security;

create policy perfiles_sel on public.perfiles for select to authenticated
  using (id = auth.uid() or es_ot() or rol = 'ot');
create policy perfiles_upd on public.perfiles for update to authenticated
  using (es_ot()) with check (es_ot());

create policy aut_all on public.usuarios_autorizados for all to authenticated
  using (es_ot()) with check (es_ot());

create policy pv_sel on public.postventas for select to authenticated using (puede_ver_pv(id));
create policy pv_ins on public.postventas for insert to authenticated with check (es_ot());
create policy pv_upd on public.postventas for update to authenticated using (es_ot()) with check (es_ot());

create policy inv_sel on public.invitaciones for select to authenticated using (es_ot() or subcontrato_id = auth.uid());
create policy inv_ins on public.invitaciones for insert to authenticated with check (es_ot());
create policy inv_del on public.invitaciones for delete to authenticated using (es_ot());

create policy cot_sel on public.cotizaciones for select to authenticated using (es_ot() or subcontrato_id = auth.uid());
create policy cot_ins on public.cotizaciones for insert to authenticated with check (
  estado = 'pendiente' and decision_por is null and decision_at is null
  and exists (select 1 from postventas p where p.id = postventa_id and p.estado in ('nuevo','cotizacion','rechazada'))
  and (
    (es_ot() and exists (select 1 from perfiles s where s.id = subcontrato_id and s.rol = 'sub'))
    or (subcontrato_id = auth.uid() and es_sub() and invitado(postventa_id))
  ));

create policy arch_sel on public.archivos for select to authenticated using (puede_ver_archivo(path));
create policy arch_ins on public.archivos for insert to authenticated with check (
  subido_por = auth.uid() and split_part(path, '/', 1) = postventa_id::text and (
    (es_ot() and puede_ver_pv(postventa_id))
    or (tipo = 'cotizacion' and exists (select 1 from cotizaciones c where c.id = cotizacion_id and c.postventa_id = archivos.postventa_id and c.subcontrato_id = auth.uid()))
    or (tipo = 'ejecucion' and adjudicado(postventa_id))
  ));

create policy hist_sel on public.historial for select to authenticated using (
  es_ot() or (puede_ver_pv(postventa_id) and (visible_para is null or visible_para = auth.uid())));
create policy hist_ins on public.historial for insert to authenticated with check (
  usuario_id = auth.uid() and accion = 'Nota' and puede_ver_pv(postventa_id)
  and (es_ot() or visible_para = auth.uid()));

-- Funciones: solo usuarios con sesión
revoke execute on function public.aprobar_cotizacion(uuid, text), public.rechazar_cotizacion(uuid, text),
  public.iniciar_ejecucion(uuid, date), public.informar_termino(uuid, date, numeric, text),
  public.recepcionar(uuid, boolean, text), public.mis_cotizaciones() from public, anon;
grant execute on function public.aprobar_cotizacion(uuid, text), public.rechazar_cotizacion(uuid, text),
  public.iniciar_ejecucion(uuid, date), public.informar_termino(uuid, date, numeric, text),
  public.recepcionar(uuid, boolean, text), public.mis_cotizaciones() to authenticated;
revoke execute on function public.handle_new_user(), public.sync_autorizado(), public.pv_before_insert(),
  public.pv_after_insert(), public.pv_after_update(), public.cot_after_insert(), public.inv_after_insert(),
  public.arch_after_insert() from public, anon, authenticated;

-- ============ Almacenamiento de archivos ============
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('archivos', 'archivos', false, 26214400, array['image/jpeg','image/png','image/webp','image/gif','image/heic','application/pdf'])
on conflict (id) do nothing;

create policy arch_obj_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'archivos' and public.puede_subir(name));
create policy arch_obj_sel on storage.objects for select to authenticated
  using (bucket_id = 'archivos' and (public.puede_ver_archivo(name) or owner_id = auth.uid()::text));
