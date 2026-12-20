-- Funciones auxiliares de permisos: sin acceso para visitantes sin sesión
revoke execute on function public.es_ot(), public.es_sub(), public.invitado(uuid), public.puede_ver_pv(uuid),
  public.adjudicado(uuid), public.puede_ver_archivo(text), public.puede_subir(text) from public, anon;
grant execute on function public.es_ot(), public.es_sub(), public.invitado(uuid), public.puede_ver_pv(uuid),
  public.adjudicado(uuid), public.puede_ver_archivo(text), public.puede_subir(text) to authenticated;
