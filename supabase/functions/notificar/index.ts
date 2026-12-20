// Envía los avisos por correo que quedan en la tabla "correos" (nuevo requerimiento, cotización, aprobación, prueba).
// La llama la base de datos al encolar un aviso, y el administrador desde la app ("Reintentar pendientes").
// No recibe contenido: solo procesa la cola, así que llamarla de más no envía nada nuevo.
//
// Envío, según los secretos configurados en Supabase (Edge Functions → Secrets):
//  - Microsoft 365 (definitivo): MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MAIL_FROM (ej. lraggi@promet.cl)
//  - SMTP (provisorio, ej. Gmail con contraseña de aplicación): SMTP_USER, SMTP_PASS [, SMTP_HOST=smtp.gmail.com, SMTP_PORT=465]
//  Opcionales: REPLY_TO (a quién llegan las respuestas), APP_URL.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import nodemailer from "npm:nodemailer@6.9.16";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const env = (k: string) => (Deno.env.get(k) || "").trim();
const APP_URL = env("APP_URL") || "https://lraggivalenzuela-alt.github.io/postventa-promet/";
const NOMBRE = "Postventa - Promet";
const MAX_INTENTOS = 5;

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const clp = (n: unknown) => n == null || n === "" || isNaN(Number(n)) ? "—" : new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(Number(n));
const fd = (s?: string | null) => s && /^\d{4}-\d\d-\d\d/.test(s) ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : "—";

type Correo = { id: number; tipo: string; postventa_id: string | null; cotizacion_id: string | null; intentos: number; estado: string };
type Mensaje = { to: string[]; bcc: string[]; subject: string; html: string };

function proveedor() {
  if (env("MS_TENANT_ID") && env("MS_CLIENT_ID") && env("MS_CLIENT_SECRET") && env("MAIL_FROM")) return "microsoft365";
  if (env("SMTP_USER") && env("SMTP_PASS")) return "smtp";
  return null;
}

// ---------- plantilla ----------
function plantilla(titulo: string, intro: string, filas: [string, unknown][], cuerpo: string, boton: string, link: string) {
  const tabla = filas.filter(([, v]) => v != null && v !== "").map(([k, v]) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#5f6a66;font-size:13px;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;font-size:14px;color:#1b2220;font-weight:600">${esc(v)}</td></tr>`).join("");
  return `<!doctype html><html><body style="margin:0;background:#eef0ed;font-family:'IBM Plex Sans',Segoe UI,Arial,sans-serif;color:#1b2220">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0ed;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #d6dad5;border-radius:6px;overflow:hidden">
<tr><td style="background:#1e2a28;padding:16px 22px;border-bottom:3px solid #e08a1e">
  <div style="font-family:'Barlow Condensed','Arial Narrow',Arial,sans-serif;font-size:22px;font-weight:600;color:#e9efec">${NOMBRE}</div>
  <div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#9fb0aa;margin-top:2px">Trazabilidad de postventas</div>
</td></tr>
<tr><td style="padding:22px">
  <h1 style="margin:0 0 6px;font-family:'Barlow Condensed','Arial Narrow',Arial,sans-serif;font-size:26px;font-weight:600;line-height:1.1">${esc(titulo)}</h1>
  <p style="margin:0 0 16px;color:#5f6a66;font-size:14px">${intro}</p>
  <table role="presentation" cellpadding="0" cellspacing="0" style="border-top:1px solid #e6e9e5;border-bottom:1px solid #e6e9e5;width:100%;margin-bottom:16px">${tabla}</table>
  ${cuerpo}
  <p style="margin:20px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#e08a1e;color:#1b1206;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:6px">${esc(boton)}</a></p>
</td></tr>
<tr><td style="padding:12px 22px;background:#f5f6f4;color:#5f6a66;font-size:12px">Aviso automático de ${NOMBRE}. Queda registrado en el historial de la plataforma.</td></tr>
</table></td></tr></table></body></html>`;
}
const bloque = (titulo: string, texto?: string | null) => texto
  ? `<div style="background:#f5f6f4;border-left:3px solid #e08a1e;padding:10px 14px;margin:0 0 8px"><div style="font-size:12px;color:#5f6a66;margin-bottom:4px">${esc(titulo)}</div><div style="font-size:14px;white-space:pre-wrap">${esc(texto)}</div></div>`
  : "";

// ---------- armar cada aviso ----------
// deno-lint-ignore no-explicit-any
async function armar(db: any, c: Correo, respaldo: string[]): Promise<Mensaje | string> {
  const nombre = async (id?: string | null) => {
    if (!id) return { txt: "—", email: null as string | null };
    const { data } = await db.from("perfiles").select("nombre,empresa,email").eq("id", id).maybeSingle();
    return { txt: data ? (data.empresa ? `${data.empresa}${data.nombre ? " · " + data.nombre : ""}` : data.nombre || data.email) : "—", email: data?.email || null };
  };
  if (c.tipo === "prueba") {
    if (!respaldo.length) return "No hay correos de respaldo activos";
    return { to: respaldo, bcc: [], subject: `[${NOMBRE}] Correo de prueba`,
      html: plantilla("Correo de prueba", "Si lees esto, los avisos automáticos de la plataforma están funcionando.", [["Destinatarios", respaldo.join(", ")]], "", "Abrir la plataforma", APP_URL + "#promet") };
  }
  const { data: pv } = await db.from("postventas").select("*").eq("id", c.postventa_id).maybeSingle();
  if (!pv) return "La postventa ya no existe";
  const base: [string, unknown][] = [["Folio", pv.folio], ["Proyecto", pv.proyecto], ["Cliente / obra", pv.obra], ["Módulo / ubicación", pv.modulo]];

  if (c.tipo === "requerimiento") {
    if (!respaldo.length) return "No hay correos de respaldo activos";
    const quien = await nombre(pv.creado_por);
    return { to: respaldo, bcc: [], subject: `[${NOMBRE}] Nuevo requerimiento ${pv.folio} · ${pv.proyecto} · ${pv.modulo}`,
      html: plantilla(`Nuevo requerimiento ${pv.folio}`, `Registrado por <b>${esc(quien.txt)}</b>. Queda abierto a cotización para los subcontratistas.`,
        [...base, ["Categoría", pv.categoria], ["Prioridad", pv.prioridad], ["Reportado por", pv.reportado_por], ["Fecha de reporte", fd(pv.fecha_reporte)], ["Plazo comprometido", pv.plazo ? fd(pv.plazo) : ""]],
        bloque("Descripción de la falla", pv.descripcion) + `<p style="font-size:13px;color:#5f6a66;margin:8px 0 0">Las fotos y documentos adjuntos están en la plataforma.</p>`,
        "Ver requerimiento", APP_URL + "#promet") };
  }

  const { data: cot } = await db.from("cotizaciones").select("*").eq("id", c.cotizacion_id).maybeSingle();
  if (!cot) return "La cotización ya no existe";
  const sub = await nombre(cot.subcontrato_id);
  const filasCot: [string, unknown][] = [...base, ["Subcontratista", sub.txt], ["Monto neto", clp(cot.monto)], ["Plazo de ejecución", cot.plazo_dias != null ? `${cot.plazo_dias} días` : ""]];

  if (c.tipo === "cotizacion") {
    if (!respaldo.length) return "No hay correos de respaldo activos";
    return { to: respaldo, bcc: [], subject: `[${NOMBRE}] Cotización recibida ${pv.folio} · ${sub.txt} · ${clp(cot.monto)}`,
      html: plantilla(`Cotización recibida · ${pv.folio}`, `<b>${esc(sub.txt)}</b> envió una cotización. Queda pendiente de aprobación en la plataforma.`,
        filasCot, bloque("Alcance / detalle", cot.detalle) + bloque("Requerimiento", pv.descripcion), "Revisar y aprobar", APP_URL + "#promet") };
  }

  if (c.tipo === "aprobacion") {
    const aprobo = await nombre(cot.decision_por);
    const to = sub.email ? [sub.email] : respaldo;
    if (!to.length) return "Sin destinatarios";
    return { to, bcc: sub.email ? respaldo.filter((e) => e !== sub.email) : [], subject: `[${NOMBRE}] Cotización aprobada ${pv.folio} · ${clp(cot.monto)}`,
      html: plantilla(`Cotización aprobada · ${pv.folio}`, `Promet aprobó la cotización de <b>${esc(sub.txt)}</b>. Ya puede coordinar e iniciar la ejecución, y registrar el inicio en la plataforma.`,
        [...filasCot, ["Aprobada por", aprobo.txt]], bloque("Observación de la aprobación", cot.decision_obs) + bloque("Requerimiento", pv.descripcion),
        "Abrir la postventa", APP_URL + "#subcontratista") };
  }
  return "Tipo desconocido";
}

// ---------- enviar ----------
let msToken: { v: string; exp: number } | null = null;
async function enviar(m: Mensaje) {
  const replyTo = env("REPLY_TO");
  if (proveedor() === "microsoft365") {
    if (!msToken || msToken.exp < Date.now()) {
      const r = await fetch(`https://login.microsoftonline.com/${env("MS_TENANT_ID")}/oauth2/v2.0/token`, {
        method: "POST",
        body: new URLSearchParams({ client_id: env("MS_CLIENT_ID"), client_secret: env("MS_CLIENT_SECRET"), scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error("Microsoft 365: " + (j.error_description || j.error || r.status));
      msToken = { v: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
    }
    const rcp = (l: string[]) => l.map((a) => ({ emailAddress: { address: a } }));
    const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env("MAIL_FROM"))}/sendMail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${msToken.v}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { subject: m.subject, body: { contentType: "HTML", content: m.html }, toRecipients: rcp(m.to), bccRecipients: rcp(m.bcc), replyTo: replyTo ? rcp([replyTo]) : [] }, saveToSentItems: true }),
    });
    if (!r.ok) throw new Error("Microsoft 365: " + (await r.text()).slice(0, 300));
    return;
  }
  const port = Number(env("SMTP_PORT") || 465);
  const t = nodemailer.createTransport({ host: env("SMTP_HOST") || "smtp.gmail.com", port, secure: port === 465, auth: { user: env("SMTP_USER").toLowerCase(), pass: env("SMTP_PASS").replace(/\s+/g, "") } });
  try {
    await t.sendMail({ from: `"${NOMBRE}" <${env("SMTP_USER")}>`, to: m.to, bcc: m.bcc.length ? m.bcc : undefined, replyTo: replyTo || undefined, subject: m.subject, html: m.html });
  } catch (e) {
    // Diagnóstico sin revelar los secretos: solo dice si el formato es el esperado
    if (/535|Invalid login/i.test(String((e as Error)?.message))) {
      const u = env("SMTP_USER").toLowerCase(), p = env("SMTP_PASS").replace(/\s+/g, "");
      const avisos = [];
      if (!/^[^@\s]+@(gmail|googlemail)\.com$/.test(u)) avisos.push("SMTP_USER no es una dirección @gmail.com completa");
      if (!/^[a-z]{16}$/i.test(p)) avisos.push(`SMTP_PASS no tiene el formato de contraseña de aplicación (16 letras; la cargada tiene ${p.length} caracteres${/[^a-z]/i.test(p) ? " e incluye números o símbolos" : ""})`);
      throw new Error("Gmail rechazó el acceso. " + (avisos.length ? avisos.join(". ") + "." : "El formato está bien: la contraseña de aplicación no corresponde a esa cuenta, fue revocada, o falta la verificación en 2 pasos."));
    }
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });

  const atascado = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: cola, error } = await db.from("correos").select("id,tipo,postventa_id,cotizacion_id,intentos,estado")
    .or(`estado.eq.pendiente,and(estado.eq.error,intentos.lt.${MAX_INTENTOS}),and(estado.eq.enviando,creado_at.lt.${atascado})`)
    .order("id").limit(20);
  if (error) return json({ error: error.message }, 500);

  const prov = proveedor();
  if (!prov) return json({ configurado: false, pendientes: cola?.length || 0 });

  const { data: resp } = await db.from("correos_respaldo").select("email").eq("activo", true);
  const respaldo = (resp || []).map((r) => r.email);
  let enviados = 0, errores = 0;

  for (const c of (cola || []) as Correo[]) {
    // Tomar el correo (si otra llamada ya lo tomó, se salta)
    const { data: tomado } = await db.from("correos").update({ estado: "enviando", intentos: c.intentos + 1 })
      .eq("id", c.id).eq("intentos", c.intentos).eq("estado", c.estado).select("id");
    if (!tomado?.length) continue;
    try {
      const m = await armar(db, c, respaldo);
      if (typeof m === "string") {
        await db.from("correos").update({ estado: "sin_destinatarios", error: m }).eq("id", c.id);
        continue;
      }
      await enviar(m);
      await db.from("correos").update({ estado: "enviado", para: [...m.to, ...m.bcc.map((b) => "cco:" + b)], asunto: m.subject, error: null, enviado_at: new Date().toISOString() }).eq("id", c.id);
      enviados++;
    } catch (e) {
      errores++;
      await db.from("correos").update({ estado: "error", error: String((e as Error)?.message || e).slice(0, 500) }).eq("id", c.id);
    }
  }
  return json({ configurado: true, proveedor: prov, enviados, errores });
});
