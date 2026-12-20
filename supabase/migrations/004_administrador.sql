-- Administrador de usuarios: solo él autoriza correos y gestiona cuentas.
alter table public.perfiles add column if not exists admin boolean not null default false;
alter table public.usuarios_autorizados add column if not exists admin boolean not null default false;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and admin and rol = 'ot')
$$;
revoke execute on function public.es_admin() from public, anon;
grant execute on function public.es_admin() to authenticated;

-- Alta de perfil: solo correos autorizados obtienen rol (se elimina la regla "el primero queda como OT")
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.usuarios_autorizados%rowtype;
begin
  select * into a from public.usuarios_autorizados where email = lower(new.email);
  insert into public.perfiles (id, email, nombre, empresa, rol, admin)
  values (new.id, lower(new.email), a.nombre, a.empresa, a.rol, coalesce(a.admin, false))
  on conflict (id) do nothing;
  return new;
end $$;

create or replace function public.sync_autorizado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update perfiles set rol = null, admin = false where email = old.email;
    return old;
  end if;
  update perfiles set rol = new.rol, admin = new.admin and new.rol = 'ot',
    nombre = coalesce(new.nombre, nombre), empresa = coalesce(new.empresa, empresa)
  where email = new.email;
  return new;
end $$;

-- Solo el administrador gestiona autorizaciones y perfiles
drop policy if exists aut_all on public.usuarios_autorizados;
create policy aut_admin on public.usuarios_autorizados for all to authenticated
  using (es_admin()) with check (es_admin());
create policy aut_ot_read on public.usuarios_autorizados for select to authenticated using (es_ot());
drop policy if exists perfiles_upd on public.perfiles;
create policy perfiles_upd on public.perfiles for update to authenticated
  using (es_admin()) with check (es_admin());

-- El administrador no puede quitarse a sí mismo el acceso por error
create or replace function public.proteger_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.email = (select email from perfiles where id = auth.uid())
     and (tg_op = 'DELETE' or new.rol <> 'ot' or not new.admin) then
    raise exception 'No puedes quitarte tu propio acceso de administrador';
  end if;
  return coalesce(new, old);
end $$;
create trigger trg_proteger_admin before update or delete on public.usuarios_autorizados
for each row execute function public.proteger_admin();
revoke execute on function public.proteger_admin() from public, anon, authenticated;

-- Administrador inicial
insert into public.usuarios_autorizados (email, rol, nombre, empresa, admin)
values ('lraggi@promet.cl', 'ot', 'Lorenzo Raggi', 'Promet', true)
on conflict (email) do update set rol = 'ot', admin = true;
update public.perfiles set rol = 'ot', admin = true where email = 'lraggi@promet.cl';
