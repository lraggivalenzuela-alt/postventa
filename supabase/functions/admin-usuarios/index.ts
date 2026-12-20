// Gestión de cuentas (solo administrador): listar, crear con contraseña, cambiar contraseña, desactivar y reactivar.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Quién llama: debe ser un usuario con sesión, de oficina técnica y administrador
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user }, error: ue } = await admin.auth.getUser(token);
    if (ue || !user) return json({ error: "Sesión inválida. Vuelve a ingresar." }, 401);
    const { data: me } = await admin.from("perfiles").select("rol,admin,email").eq("id", user.id).maybeSingle();
    if (!me || me.rol !== "ot" || !me.admin) return json({ error: "Solo el administrador puede gestionar cuentas." }, 403);

    const b = await req.json().catch(() => ({}));
    const accion = String(b.accion || "");

    if (accion === "listar") {
      const users = [];
      for (let page = 1; ; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw error;
        users.push(...data.users);
        if (data.users.length < 200) break;
      }
      const { data: perf } = await admin.from("perfiles").select("id,rol,admin,nombre,empresa");
      const pm = Object.fromEntries((perf || []).map((p) => [p.id, p]));
      return json({
        cuentas: users.map((u) => ({
          id: u.id, email: u.email, creado: u.created_at, ultimo_ingreso: u.last_sign_in_at,
          bloqueado: !!u.banned_until && new Date(u.banned_until) > new Date(),
          rol: pm[u.id]?.rol ?? null, admin: !!pm[u.id]?.admin, nombre: pm[u.id]?.nombre ?? null, empresa: pm[u.id]?.empresa ?? null,
        })),
      });
    }

    const email = String(b.email || "").trim().toLowerCase();
    if (!EMAIL.test(email)) return json({ error: "Correo inválido." }, 400);
    const propio = email === me.email;
    const pw = String(b.password || "");
    const idDe = async () => (await admin.from("perfiles").select("id,nombre,empresa").eq("email", email).maybeSingle()).data;

    if (accion === "crear") {
      if (propio) return json({ error: "Esa es tu propia cuenta." }, 400);
      if (pw.length < 8) return json({ error: "La contraseña debe tener al menos 8 caracteres." }, 400);
      const rol = b.rol === "ot" ? "ot" : "sub";
      const { error: ae } = await admin.from("usuarios_autorizados").upsert({
        email, rol, nombre: b.nombre || null, empresa: b.empresa || null, admin: false, autorizado_por: user.id,
      });
      if (ae) throw ae;
      const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true });
      if (error) {
        if (/already|registered|exists/i.test(error.message)) return json({ error: "Ya existe una cuenta con ese correo. Usa “Cambiar contraseña” en la lista." }, 409);
        throw error;
      }
      return json({ ok: true, id: data.user.id });
    }

    if (accion === "clave") {
      if (pw.length < 8) return json({ error: "La contraseña debe tener al menos 8 caracteres." }, 400);
      const p = await idDe(); if (!p) return json({ error: "No existe una cuenta con ese correo." }, 404);
      const { error } = await admin.auth.admin.updateUserById(p.id, { password: pw });
      if (error) throw error;
      return json({ ok: true });
    }

    if (accion === "desactivar") {
      if (propio) return json({ error: "No puedes desactivar tu propia cuenta." }, 400);
      const p = await idDe();
      await admin.from("usuarios_autorizados").delete().eq("email", email);
      if (p) {
        const { error } = await admin.auth.admin.updateUserById(p.id, { ban_duration: "876000h" });
        if (error) throw error;
      }
      return json({ ok: true });
    }

    if (accion === "reactivar") {
      const p = await idDe(); if (!p) return json({ error: "No existe una cuenta con ese correo." }, 404);
      const rol = b.rol === "ot" ? "ot" : "sub";
      const { error: ae } = await admin.from("usuarios_autorizados").upsert({
        email, rol, nombre: p.nombre, empresa: p.empresa, admin: false, autorizado_por: user.id,
      });
      if (ae) throw ae;
      const { error } = await admin.auth.admin.updateUserById(p.id, { ban_duration: "none" });
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ error: "Acción desconocida." }, 400);
  } catch (e) {
    return json({ error: (e as Error)?.message || String(e) }, 500);
  }
});
