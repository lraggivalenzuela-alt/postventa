-- Avisos por correo: nuevo requerimiento, cotización recibida y aprobación.
-- Cada aviso queda en la tabla "correos" (cola + registro). La función "notificar" los envía.
create extension if not exists pg_net with schema extensions;

-- Lista de respaldo (la mantiene el administrador desde la app)
create table public.correos_respaldo (
  email text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  nombre text,
  activo boolean not null default true,
  creado_at timestamptz not null default now()
);
alter table public.correos_respaldo enable row level security;
create policy resp_admin on public.correos_respaldo for all to authenticated using (es_admin()) with check (es_admin());

-- Cola y registro de envíos
create table public.correos (
  id bigserial primary key,
  tipo text not null check (tipo in ('requerimiento','cotizacion','aprobacion','prueba')),
  postventa_id uuid references public.postventas(id) on delete cascade,
  cotizacion_id uuid references public.cotizaciones(id) on delete cascade,
  estado text not null default 'pendiente' check (estado in ('pendiente','enviando','enviado','error','sin_destinatarios')),
  para text[],
  asunto text,
  error text,
  intentos int not null default 0,
  creado_por uuid default auth.uid(),
  creado_at timestamptz not null default now(),
  enviado_at timestamptz
);
create index on public.correos (estado);
alter table public.correos enable row level security;
create policy correos_admin_sel on public.correos for select to authenticated using (es_admin());

-- Al encolar un correo, se llama a la función de envío (pg_net lo hace al confirmar la transacción)
create or replace function public.correos_despachar() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(
    url := 'https://qqybngjhmepihgrhxakl.supabase.co/functions/v1/notificar',
    body := jsonb_build_object('id', new.id),
    headers := '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds := 20000);
  return new;
end $$;
create trigger trg_correos_despachar after insert on public.correos
  for each row execute function public.correos_despachar();

-- Disparadores de negocio
create or replace function public.aviso_requerimiento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into correos (tipo, postventa_id) values ('requerimiento', new.id);
  return new;
end $$;
create trigger trg_aviso_requerimiento after insert on public.postventas
  for each row execute function public.aviso_requerimiento();

create or replace function public.aviso_cotizacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into correos (tipo, postventa_id, cotizacion_id) values ('cotizacion', new.postventa_id, new.id);
  elsif new.estado = 'aprobada' and old.estado is distinct from 'aprobada' then
    insert into correos (tipo, postventa_id, cotizacion_id) values ('aprobacion', new.postventa_id, new.id);
  end if;
  return new;
end $$;
create trigger trg_aviso_cotizacion after insert or update of estado on public.cotizaciones
  for each row execute function public.aviso_cotizacion();

-- Correo de prueba (solo administrador)
create or replace function public.correo_prueba() returns bigint
language plpgsql security definer set search_path = public as $$
declare i bigint;
begin
  if not es_admin() then raise exception 'Solo el administrador'; end if;
  insert into correos (tipo) values ('prueba') returning id into i;
  return i;
end $$;

revoke execute on function public.correos_despachar(), public.aviso_requerimiento(), public.aviso_cotizacion(), public.correo_prueba() from public, anon;
grant execute on function public.correo_prueba() to authenticated;
