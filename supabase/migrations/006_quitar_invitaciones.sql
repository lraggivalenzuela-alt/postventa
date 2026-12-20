-- Desde 005 los subcontratistas ven todas las postventas abiertas: las invitaciones ya no se usan.
-- Se eliminan la tabla, su trigger de historial y la función invitado().
drop table if exists public.invitaciones cascade;   -- arrastra trg_inv_after_insert y sus políticas
drop function if exists public.inv_after_insert();
drop function if exists public.invitado(uuid);
