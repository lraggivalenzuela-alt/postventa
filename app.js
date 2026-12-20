(() => {
'use strict';
const cfg = window.POSTVENTA_CONFIG;
const sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, detectSessionInUrl: true } });

// ---------- utilidades ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const clp = n => n == null || n === '' || isNaN(+n) ? '—' : fmt.format(+n);
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const fd = s => s && /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4) : '—';
const fdt = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }); };
const pdate = s => { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); };
const dias = r => { if (!r.fecha_reporte) return null; const end = r.fecha_termino ? pdate(r.fecha_termino) : pdate(today()); return Math.max(0, Math.round((end - pdate(r.fecha_reporte)) / 864e5)); };
const toast = m => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = m; document.body.append(t); setTimeout(() => t.remove(), 4200); };
const errMsg = e => e?.message || e?.error_description || String(e || 'error');

const ESTADOS = { nuevo: 'Requerimiento', cotizacion: 'En cotización', rechazada: 'Cotización rechazada', aprobada: 'Aprobada', ejecucion: 'En ejecución', recepcion: 'Por recepcionar', cerrada: 'Cerrada', anulada: 'Anulada' };
const STEPS = [['nuevo', 'Requerimiento'], ['cotizacion', 'Cotización'], ['aprobada', 'Aprobación'], ['ejecucion', 'Ejecución'], ['recepcion', 'Recepción'], ['cerrada', 'Cerrada']];
const CATS = ['Eléctrica', 'Sanitaria / gasfitería', 'Climatización', 'Estructura / anclajes', 'Revestimientos y terminaciones', 'Puertas y ventanas', 'Techumbre / filtraciones', 'Mobiliario / equipamiento', 'Otro'];
const ABIERTOS = ['nuevo', 'cotizacion', 'rechazada'];
const APP_URL = location.origin + location.pathname.replace(/index\.html$/, ''); // la dirección donde esté publicada
$('#nCat').innerHTML = CATS.map(c => `<option>${esc(c)}</option>`).join('');

const S = { uid: null, email: '', perfil: null, ot: false, pvs: [], cots: [], invs: [], arch: [], hist: [], perfiles: {}, mis: [], aut: [], sel: null, tab: 'pv', busy: false, urls: {}, booted: null };

// ---------- ingreso ----------
let pick = 'ot';
document.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => {
  pick = b.dataset.pick;
  document.querySelectorAll('[data-pick]').forEach(x => x.setAttribute('aria-pressed', x === b));
  try { localStorage.setItem('pv_pick', pick); } catch {}
}));
try { const p = localStorage.getItem('pv_pick'); if (p) document.querySelector(`[data-pick="${p}"]`)?.click(); } catch {}
// Enlaces directos: …/#promet y …/#subcontratista
const hashPick = { '#promet': 'ot', '#subcontratista': 'sub' }[location.hash.toLowerCase()];
if (hashPick) document.querySelector(`[data-pick="${hashPick}"]`)?.click();

$('#fLogin').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('#lEmail').value.trim().toLowerCase(), password = $('#lPass').value;
  if (!email || !password) return;
  $('#lSend').disabled = true; $('#lMsg').hidden = true;
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $('#lSend').disabled = false;
  if (error) {
    const m = $('#lMsg'); m.hidden = false;
    m.textContent = /invalid/i.test(error.message) ? 'Correo o contraseña incorrectos.' : /banned/i.test(error.message) ? 'Tu cuenta está desactivada. Habla con el administrador de Promet.' : 'No se pudo ingresar: ' + errMsg(error);
    $('#lPass').value = ''; $('#lPass').focus();
  }
});

// Cambiar mi contraseña
const dlgPw = $('#dlgPw');
$('#btnPw').addEventListener('click', () => { $('#fPw').reset(); dlgPw.showModal(); $('#pw1').focus(); });
$('#pwCancel').addEventListener('click', () => dlgPw.close());
$('#fPw').addEventListener('submit', async e => {
  e.preventDefault();
  const a = $('#pw1').value, b = $('#pw2').value;
  if (a.length < 8) return toast('Mínimo 8 caracteres.');
  if (a !== b) return toast('Las contraseñas no coinciden.');
  $('#pwSave').disabled = true;
  const { error } = await sb.auth.updateUser({ password: a });
  $('#pwSave').disabled = false;
  if (error) return toast('No se cambió: ' + errMsg(error));
  dlgPw.close(); toast('Contraseña actualizada ✓');
});
const salir = async () => { await sb.auth.signOut(); location.reload(); };
$('#btnOut').addEventListener('click', salir);
$('#pOut').addEventListener('click', salir);
$('#pRetry').addEventListener('click', () => location.reload());

const show = id => ['login', 'pending', 'app'].forEach(x => $('#' + x).hidden = x !== id);

sb.auth.onAuthStateChange((ev, session) => {
  if (session?.user) { if (S.booted !== session.user.id) { S.booted = session.user.id; setTimeout(() => boot(session.user), 0); } }
  else { S.booted = null; show('login'); }
});

async function boot(user) {
  S.uid = user.id; S.email = user.email;
  const { data: p, error } = await sb.from('perfiles').select('*').eq('id', S.uid).maybeSingle();
  if (error) { toast('Error al leer tu perfil: ' + errMsg(error)); }
  if (!p || !p.rol) { $('#pEmail').textContent = S.email; show('pending'); return; }
  S.perfil = p; S.ot = p.rol === 'ot';
  document.body.classList.toggle('sub', !S.ot);
  $('#whoName').textContent = (p.nombre || p.email) + (p.empresa ? ' · ' + p.empresa : '');
  $('#appTitle').textContent = S.ot ? 'Oficina técnica' : 'Portal subcontratistas';
  $('#appRole').textContent = S.ot ? (p.admin ? 'Promet · administrador' : 'Promet · oficina técnica') : 'Portal subcontratistas';
  $('#appSub').textContent = S.ot ? 'Requerimientos, cotizaciones, aprobación, ejecución y recepción. Ves todo el historial.' : `Requerimientos abiertos para cotizar y el estado de las cotizaciones de ${p.empresa || 'tu empresa'}. Solo tú y Promet ven tus montos.`;
  S.admin = S.ot && !!p.admin;
  $('#btnNew').hidden = !S.ot; $('#tabs').hidden = !S.admin; $('#csvWrap').hidden = !S.ot;
  if (!S.ot) $('#q').placeholder = 'Buscar folio, proyecto, módulo';
  show('app');
  await loadAll();
}

// ---------- datos ----------
async function loadAll() {
  const qs = [
    sb.from('postventas').select('*').order('creado_at', { ascending: false }),
    sb.from('cotizaciones').select('*').order('creado_at'),
    sb.from('archivos').select('*').order('creado_at'),
    sb.from('historial').select('*').order('t'),
    sb.from('perfiles').select('id,email,nombre,empresa,rol'),
    Promise.resolve({ data: [] }),
    S.admin ? sb.from('usuarios_autorizados').select('*').order('creado_at', { ascending: false }) : Promise.resolve({ data: [] }),
    S.ot ? Promise.resolve({ data: [] }) : sb.rpc('mis_cotizaciones')
  ];
  const r = await Promise.all(qs);
  const bad = r.find(x => x.error); if (bad) toast('Error al cargar datos: ' + errMsg(bad.error));
  [S.pvs, S.cots, S.arch, S.hist] = r.slice(0, 4).map(x => x.data || []);
  S.perfiles = Object.fromEntries((r[4].data || []).map(p => [p.id, p]));
  S.invs = r[5].data || []; S.aut = r[6].data || []; S.mis = r[7].data || [];
  if (S.admin && S.tab === 'users') await Promise.all([loadCuentas(), loadCorreos()]);
  if (S.sel && !S.pvs.some(p => p.id === S.sel)) S.sel = null;
  lastDetail = ''; render();
}
let lastLoad = Date.now();
addEventListener('focus', () => { if (S.perfil && Date.now() - lastLoad > 30000) { lastLoad = Date.now(); loadAll(); } });
$('#btnRefresh').addEventListener('click', () => { lastLoad = Date.now(); loadAll(); });

const who = id => { if (!id) return '—'; const p = S.perfiles[id]; if (p) return p.nombre || p.empresa || p.email; return id === S.uid ? 'Tú' : 'Usuario'; };
const empresa = id => { const p = S.perfiles[id]; return p ? (p.empresa || p.nombre || p.email) : 'Subcontrato'; };
const subs = () => Object.values(S.perfiles).filter(p => p.rol === 'sub').sort((a, b) => empresa(a.id).localeCompare(empresa(b.id)));

async function upload(files, pv, tipo, cotId) {
  let ok = 0;
  for (const f of files || []) {
    const path = `${pv}/${crypto.randomUUID()}-${f.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.\-]+/g, '_')}`;
    const up = await sb.storage.from('archivos').upload(path, f, { contentType: f.type || undefined });
    if (up.error) { toast(`No se pudo subir ${f.name}: ${errMsg(up.error)}`); continue; }
    const ins = await sb.from('archivos').insert({ postventa_id: pv, cotizacion_id: cotId || null, tipo, path, nombre: f.name, mime: f.type, subido_por: S.uid });
    if (ins.error) toast(`No se registró ${f.name}: ${errMsg(ins.error)}`); else ok++;
  }
  return ok;
}

async function run(fn, okMsg) {
  if (S.busy) return false;
  S.busy = true; document.querySelectorAll('#detail button,#viewUsers button').forEach(b => b.disabled = true);
  try { const r = await fn(); if (r?.error) throw r.error; if (okMsg) toast(okMsg + ' ✓'); await loadAll(); return true; }
  catch (e) { toast('No se guardó: ' + errMsg(e)); return false; }
  finally { S.busy = false; document.querySelectorAll('#detail button,#viewUsers button').forEach(b => b.disabled = false); }
}

// ---------- vistas ----------
const mineCot = pv => S.cots.filter(c => c.postventa_id === pv && c.subcontrato_id === S.uid);

function filtered() {
  const q = $('#q').value.trim().toLowerCase(), e = $('#fEstado').value;
  return S.pvs.filter(r => (!e || (e === 'abiertas' ? !['cerrada', 'anulada'].includes(r.estado) : r.estado === e)) &&
    (!q || [r.folio, r.proyecto, r.obra, r.modulo, r.categoria, r.descripcion, r.subcontrato_id && empresa(r.subcontrato_id)].join(' ').toLowerCase().includes(q)));
}

function renderKpis() {
  let k;
  if (S.ot) {
    const vivos = S.pvs.filter(r => r.estado !== 'anulada');
    const cer = vivos.filter(r => r.estado === 'cerrada');
    const prom = cer.length ? Math.round(cer.reduce((s, r) => s + (dias(r) || 0), 0) / cer.length) : null;
    const desv = cer.reduce((s, r) => s + ((+r.costo_real || 0) - (+r.monto_aprobado || 0)), 0);
    k = [[vivos.filter(r => r.estado !== 'cerrada').length, 'Abiertas', '--s-esp'],
      [S.cots.filter(c => c.estado === 'pendiente').length, 'Cotizaciones por aprobar', '--accent'],
      [vivos.filter(r => ['ejecucion', 'recepcion'].includes(r.estado)).length, 'En ejecución / recepción', '--s-mant'],
      [cer.length, 'Cerradas', '--s-disp'],
      [clp(vivos.reduce((s, r) => s + (+r.monto_aprobado || 0), 0)), 'Monto aprobado'],
      [prom == null ? '—' : prom + ' d', 'Días promedio al cierre'],
      [cer.length ? (desv > 0 ? '+' : '') + clp(desv) : '—', 'Costo real vs aprobado']];
  } else {
    const mias = S.pvs.filter(r => r.subcontrato_id === S.uid);
    k = [[S.pvs.filter(r => ABIERTOS.includes(r.estado) && !mineCot(r.id).length).length, 'Por cotizar', '--accent'],
      [S.mis.filter(c => c.estado === 'pendiente').length, 'Cotizaciones en revisión', '--s-res'],
      [mias.filter(r => ['aprobada', 'ejecucion', 'recepcion'].includes(r.estado)).length, 'Adjudicadas en curso', '--s-mant'],
      [mias.filter(r => r.estado === 'cerrada').length, 'Cerradas', '--s-disp'],
      [clp(mias.reduce((s, r) => s + (+r.monto_aprobado || 0), 0)), 'Monto adjudicado']];
  }
  $('#kpis').innerHTML = k.map(([v, l, c]) => `<div class="kpi"${c ? ` style="--c:var(${c})"` : ''}><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
}

function subEstado(r) {
  if (S.ot) return [r.estado, ESTADOS[r.estado] || r.estado];
  if (r.subcontrato_id === S.uid) return [r.estado, r.estado === 'aprobada' ? 'Adjudicada a ti' : ESTADOS[r.estado]];
  const m = mineCot(r.id);
  if (!m.length) return ['nuevo', 'Por cotizar'];
  if (m.some(c => c.estado === 'pendiente')) return ['pendiente', 'Cotización en revisión'];
  return ['rechazada', 'Cotización rechazada'];
}

function renderList() {
  const f = filtered();
  $('#count').textContent = `${f.length} de ${S.pvs.length} postventas`;
  $('#list').innerHTML = f.length ? f.map(r => {
    const d = dias(r), [cls, txt] = subEstado(r);
    return `<button class="item" type="button" data-id="${esc(r.id)}" aria-current="${r.id === S.sel}">
      <div class="r1"><span class="folio">${esc(r.folio)}</span><span>${r.prioridad === 'Alta' && !['cerrada', 'anulada'].includes(r.estado) ? '<span class="chip alta">Alta</span> ' : ''}<span class="chip ${esc(cls)}">${esc(txt)}</span></span></div>
      <div class="t">${esc(r.proyecto)} · ${esc(r.modulo)}</div>
      <div class="d">${esc(r.descripcion)}</div>
      <div class="meta"><span>${esc(r.categoria || '')}</span><span>${d == null ? '' : d + ' días' + (r.estado === 'cerrada' ? ' al cierre' : ' abierta')}</span>${S.ot && r.subcontrato_id ? `<span>${esc(empresa(r.subcontrato_id))}</span>` : ''}${r.monto_aprobado ? `<span>${esc(clp(r.monto_aprobado))}</span>` : ''}</div>
    </button>`;
  }).join('') : `<div class="empty">${S.pvs.length ? 'Ninguna postventa coincide con el filtro.' : S.ot ? 'Aún no hay postventas. Registra la primera con “Nuevo requerimiento”.' : 'No hay requerimientos abiertos para cotizar en este momento.'}</div>`;
  $('#dlProy').innerHTML = [...new Set(S.pvs.map(r => r.proyecto).filter(Boolean))].map(p => `<option value="${esc(p)}">`).join('');
  $('#misCots').innerHTML = !S.ot && S.mis.length ? `<h3>Mis cotizaciones <small>${S.mis.length}</small></h3><div style="overflow-x:auto"><table><thead><tr><th>Folio</th><th>Postventa</th><th>Monto</th><th>Estado</th></tr></thead><tbody>${S.mis.map(c => `<tr><td>${esc(c.folio)}</td><td>${esc(c.proyecto)} · ${esc(c.modulo)}</td><td>${esc(clp(c.monto))}</td><td><span class="chip ${esc(c.estado)}">${esc(c.estado === 'pendiente' ? 'En revisión' : c.estado === 'aprobada' ? 'Aprobada' : 'Rechazada')}</span>${c.decision_obs ? `<div class="hint">${esc(c.decision_obs)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '';
}

function fileBtns(list) {
  if (!list.length) return '';
  return `<div class="files">${list.map(a => {
    const img = /^image\//.test(a.mime || '') && !/heic/.test(a.mime);
    return `<button type="button" data-file="${esc(a.path)}" title="${esc(a.nombre)}">${img ? `<img data-thumb="${esc(a.path)}" alt="">` : `<span class="ic">${/pdf/.test(a.mime || '') ? 'PDF' : 'DOC'}</span>`}<span>${esc(a.nombre || 'archivo')}</span></button>`;
  }).join('')}</div>`;
}
async function fillThumbs() {
  const imgs = [...document.querySelectorAll('#detail img[data-thumb]')];
  const need = [...new Set(imgs.map(i => i.dataset.thumb).filter(p => !S.urls[p]))];
  if (need.length) {
    const { data } = await sb.storage.from('archivos').createSignedUrls(need, 3600);
    (data || []).forEach(d => { if (d.signedUrl) S.urls[d.path] = d.signedUrl; });
  }
  imgs.forEach(i => { if (S.urls[i.dataset.thumb]) i.src = S.urls[i.dataset.thumb]; });
}

function stepper(r) {
  const order = STEPS.map(s => s[0]); const cur = r.estado === 'rechazada' ? 1 : order.indexOf(r.estado);
  if (r.estado === 'anulada') return '<p class="hint" style="color:var(--red)">Postventa anulada.</p>';
  return `<div class="steps">${STEPS.map(([k, l], i) => { let c = i < cur ? 'done' : i === cur ? 'now' : ''; if (i === 1 && r.estado === 'rechazada') c = 'bad'; if (r.estado === 'cerrada') c = 'done'; return `<div class="${c}">${esc(i === 1 && r.estado === 'rechazada' ? 'Rechazada' : l)}</div>`; }).join('')}</div>`;
}

function quoteCard(c) {
  const files = S.arch.filter(a => a.cotizacion_id === c.id);
  const dec = c.decision_at ? `<p class="hint">${c.estado === 'aprobada' ? 'Aprobada' : 'Rechazada'} por ${esc(who(c.decision_por))} · ${esc(fdt(c.decision_at))}${c.decision_obs ? ' — ' + esc(c.decision_obs) : ''}</p>` : '';
  const act = c.estado === 'pendiente' && S.ot ? `<label>Observación / motivo<input id="obs-${esc(c.id)}" placeholder="Obligatorio para rechazar"></label><div class="acts"><button class="pri" data-act="approve" data-q="${esc(c.id)}" type="button">Aprobar</button><button class="danger" data-act="reject" data-q="${esc(c.id)}" type="button">Rechazar</button></div>` : c.estado === 'pendiente' ? '<p class="hint">En revisión por oficina técnica de Promet.</p>' : '';
  return `<div class="card ${c.estado === 'aprobada' ? 'ok' : c.estado === 'rechazada' ? 'no' : ''}">
    <div class="r1"><b>${esc(empresa(c.subcontrato_id))}</b><span class="chip ${esc(c.estado)}">${esc(c.estado === 'pendiente' ? 'Pendiente' : c.estado === 'aprobada' ? 'Aprobada' : 'Rechazada')}</span></div>
    <div class="r1"><span class="big">${esc(clp(c.monto))}</span><span class="hint">${c.plazo_dias != null ? esc(c.plazo_dias) + ' días de ejecución' : ''}</span></div>
    ${c.detalle ? `<p class="pre">${esc(c.detalle)}</p>` : ''}${fileBtns(files)}
    <p class="hint">Cargada por ${esc(who(c.creado_por))} · ${esc(fdt(c.creado_at))}</p>${dec}${act}</div>`;
}

let lastDetail = '';
function renderDetail() {
  const el = $('#detail'); const r = S.pvs.find(x => x.id === S.sel);
  const key = r ? r.id + r.actualizado_at + S.cots.length + S.arch.length + S.hist.length + S.invs.length : 'help';
  if (key === lastDetail) return; lastDetail = key;
  const keep = {}; el.querySelectorAll('input:not([type=file]):not([type=checkbox]),textarea,select').forEach(i => { if (i.id && i.value) keep[i.id] = i.value; });
  if (!r) { el.innerHTML = S.ot ? helpOT() : helpSub(); return; }
  const cots = S.cots.filter(c => c.postventa_id === r.id), abierta = ABIERTOS.includes(r.estado), mio = r.subcontrato_id === S.uid;
  const canExec = S.ot || mio;
  const [cls, txt] = subEstado(r);
  let h = `<div class="r1"><span><button class="link back" data-act="back" type="button">← Volver</button><span class="folio">${esc(r.folio)}</span></span><span class="chip ${esc(cls)}">${esc(txt)}</span></div>
  <h2>${esc(r.proyecto)} · ${esc(r.modulo)}</h2><p class="pre">${esc(r.descripcion)}</p>${stepper(r)}
  <dl class="f">${[['Cliente / obra', r.obra], ['Categoría', r.categoria], ['Prioridad', r.prioridad], ['Fecha de reporte', fd(r.fecha_reporte)], ['Plazo comprometido', fd(r.plazo)],
    ...(S.ot ? [['Reportado por', r.reportado_por], ['Registrado por', who(r.creado_por)], ['Días ' + (r.estado === 'cerrada' ? 'al cierre' : 'abierta'), dias(r)], ['Subcontrato', r.subcontrato_id ? empresa(r.subcontrato_id) : '']] : []),
    ['Monto aprobado', r.monto_aprobado ? clp(r.monto_aprobado) : ''], ['Costo real', r.costo_real != null ? clp(r.costo_real) : '']]
    .map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b === '' || b == null ? '—' : b)}</dd></div>`).join('')}</dl>
  <h3>Respaldo del requerimiento</h3>${fileBtns(S.arch.filter(a => a.postventa_id === r.id && a.tipo === 'requerimiento')) || '<p class="hint">Sin archivos adjuntos.</p>'}
  ${S.ot && !['cerrada', 'anulada'].includes(r.estado) ? `<div class="f2"><label>Agregar fotos / documentos<input id="addFiles" type="file" multiple accept="image/*,application/pdf"></label></div><button data-act="addfiles" type="button">Adjuntar</button>` : ''}`;

  if (S.ot && abierta) {
    const subsAct = subs();
    h += `<p class="hint" style="margin-top:14px">Abierta a cotización: la ven los ${subsAct.length} subcontratistas con cuenta activa. ${cots.length ? cots.length + ' ya cotizaron.' : 'Ninguno ha cotizado aún.'}</p>`;
  }

  h += `<h3>${S.ot ? 'Cotizaciones' : 'Mi cotización'} <small>${cots.length} ${S.ot ? 'recibida(s)' : ''}</small></h3>
  ${cots.length ? cots.map(quoteCard).join('') : `<p class="hint">${S.ot ? 'Aún no hay cotizaciones.' : 'Aún no cotizas esta postventa.'}</p>`}`;
  if (abierta && (S.ot ? subs().length : !cots.some(c => c.estado === 'pendiente'))) {
    h += `<div class="card"><b>${S.ot ? 'Registrar cotización a nombre de un subcontrato' : 'Enviar cotización'}</b><div class="f2" style="margin-top:8px">
    ${S.ot ? `<label>Subcontrato *<select id="qSubSel">${subs().map(s => `<option value="${esc(s.id)}">${esc(empresa(s.id))}</option>`).join('')}</select></label>` : ''}
    <label>Monto neto (CLP) *<input id="qMonto" type="number" min="0" step="1" inputmode="numeric"></label><label>Plazo de ejecución (días)<input id="qPlazo" type="number" min="0" inputmode="numeric"></label></div>
    <label>Alcance / detalle<textarea id="qDet"></textarea></label><div class="f2" style="margin-top:10px"><label>Respaldo (PDF o foto)<input id="qFile" type="file" multiple accept="image/*,application/pdf"></label></div>
    <button class="pri" data-act="quote" type="button">${S.ot ? 'Registrar cotización' : 'Enviar cotización'}</button>${S.ot ? '' : '<p class="hint">Solo oficina técnica de Promet ve tu cotización. Los demás subcontratos no la ven.</p>'}</div>`;
  }

  h += '<h3>Ejecución</h3>';
  const ejec = S.arch.filter(a => a.postventa_id === r.id && a.tipo === 'ejecucion');
  if (r.estado === 'aprobada') h += canExec ? `<div class="card"><p class="hint" style="margin-top:0">Adjudicada a ${esc(empresa(r.subcontrato_id))} por ${esc(clp(r.monto_aprobado))}.</p><div class="f2"><label>Fecha de inicio<input id="exIni" type="date" value="${today()}"></label></div><button class="pri" data-act="start" type="button">Iniciar ejecución</button></div>` : '<p class="hint">Aprobada, pendiente de inicio.</p>';
  else if (r.estado === 'ejecucion') h += `<p class="hint">Inicio: ${esc(fd(r.fecha_inicio))}${r.recepcion_obs ? ' · Última observación de recepción: ' + esc(r.recepcion_obs) : ''}</p>${fileBtns(ejec)}` + (canExec ? `<div class="card"><b>Informar trabajo terminado</b><div class="f2" style="margin-top:8px"><label>Fecha de término *<input id="exFin" type="date" value="${today()}"></label><label>Costo real (CLP)<input id="exCosto" type="number" min="0" inputmode="numeric" placeholder="${esc(r.monto_aprobado || '')}"></label></div>
    <label>Informe de lo ejecutado *<textarea id="exInf"></textarea></label><div class="f2" style="margin-top:10px"><label>Fotos del trabajo terminado<input id="exFotos" type="file" multiple accept="image/*,application/pdf"></label></div><button class="pri" data-act="finish" type="button">Informar término</button></div>` : '');
  else if (['recepcion', 'cerrada'].includes(r.estado)) {
    const dif = (+r.costo_real || 0) - (+r.monto_aprobado || 0);
    h += `<div class="card"><dl class="f">${[['Inicio', fd(r.fecha_inicio)], ['Término', fd(r.fecha_termino)], ['Costo real', clp(r.costo_real)], ['Diferencia vs aprobado', r.monto_aprobado ? (dif > 0 ? '+' : '') + clp(dif) : '—']].map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>
    <p class="pre" style="margin:10px 0 4px">${esc(r.informe)}</p>${fileBtns(ejec)}
    ${r.estado === 'cerrada' ? `<p class="hint">Recepción conforme por ${esc(who(r.recepcion_por))} · ${esc(fdt(r.fecha_cierre))}${r.recepcion_obs ? ' — ' + esc(r.recepcion_obs) : ''}</p>` : ''}
    ${r.estado === 'recepcion' && S.ot ? `<label>Observación de recepción<input id="recObs" placeholder="Obligatoria si se observa"></label><div class="acts"><button class="pri" data-act="accept" type="button">Recepción conforme y cerrar</button><button class="danger" data-act="observe" type="button">Observar y devolver</button></div>` : r.estado === 'recepcion' ? '<p class="hint">Esperando recepción de oficina técnica.</p>' : ''}</div>`;
  } else h += `<p class="hint">${r.estado === 'anulada' ? '—' : 'Se habilita cuando se aprueba una cotización.'}</p>`;

  const log = S.hist.filter(x => x.postventa_id === r.id).reverse();
  h += `<h3>Historial <small>${log.length} registro(s)</small></h3>
  <div class="f2" style="grid-template-columns:minmax(0,1fr) auto;align-items:end"><label>Agregar nota<input id="nota" placeholder="${S.ot ? 'Ej: se coordina visita el jueves con cliente' : 'Ej: se requiere acceso al módulo el lunes'}"></label><button data-act="note" type="button">Guardar nota</button></div>
  ${S.ot ? '<label class="chk"><input type="checkbox" id="notaInt">Nota interna (no la ven los subcontratos)</label>' : '<p class="hint">Tus notas las ve solo oficina técnica de Promet.</p>'}
  <ol class="log">${log.map(x => `<li class="${x.visible_para ? 'int' : ''}"><b>${esc(x.accion)}</b> <span class="w">· ${esc(who(x.usuario_id))} · ${esc(fdt(x.t))}${S.ot && x.visible_para ? ' · visible solo para ' + esc(S.perfiles[x.visible_para]?.rol === 'ot' ? 'Promet' : empresa(x.visible_para)) : ''}</span>${x.detalle ? `<div class="x">${esc(x.detalle)}</div>` : ''}</li>`).join('')}</ol>
  ${S.ot && !['cerrada', 'anulada'].includes(r.estado) ? `<details style="margin-top:20px"><summary class="hint" style="cursor:pointer">Anular postventa</summary><div class="f2" style="grid-template-columns:minmax(0,1fr) auto;align-items:end;margin-top:8px"><label>Motivo de anulación *<input id="anulaObs"></label><button class="danger" data-act="anular" type="button">Anular</button></div></details>` : ''}`;
  el.innerHTML = h;
  for (const [k, v] of Object.entries(keep)) { const i = document.getElementById(k); if (i && el.contains(i) && i.tagName !== 'SELECT') i.value = v; }
  fillThumbs();
}

function helpOT() {
  return `<h2>Cómo funciona</h2><ol class="hint" style="font-size:15px;color:var(--ink);padding-left:20px">
  <li><b>Usuarios:</b> el administrador crea la cuenta de cada subcontrato (correo y contraseña) en la pestaña Usuarios.</li>
  <li><b>Requerimiento:</b> registra la falla con fotos. Se asigna folio automático.</li>
  <li><b>Cotizaciones:</b> todos los subcontratistas con cuenta activa ven los requerimientos abiertos y envían su cotización. Ninguno ve los montos de otro.</li>
  <li><b>Aprobar:</b> compara cotizaciones y aprueba una o rechaza con motivo. Las demás quedan no adjudicadas.</li>
  <li><b>Ejecución y recepción:</b> el subcontrato informa el término con fotos; tú das la recepción conforme o la observas.</li></ol>
  <p class="hint">Todo queda en el historial con fecha y responsable, y no se puede borrar.</p>`;
}
function helpSub() {
  return `<h2>Bienvenido</h2><ol class="hint" style="font-size:15px;color:var(--ink);padding-left:20px">
  <li>Aquí aparecen todos los requerimientos de Promet abiertos a cotización.</li>
  <li>Abre una, revisa fotos y descripción, y envía tu cotización con su respaldo (PDF o foto).</li>
  <li>Si te la adjudican, registra el inicio y luego informa el término con fotos del trabajo terminado.</li>
  <li>Oficina técnica da la recepción conforme o te devuelve observaciones.</li></ol>
  <p class="hint">Tus cotizaciones las ve solo Promet. Los otros subcontratos no ven tus montos.</p>`;
}

async function fn(body) {
  const { data, error } = await sb.functions.invoke('admin-usuarios', { body });
  if (error) { let m = errMsg(error); try { const j = await error.context.json(); if (j?.error) m = j.error; } catch {} throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
S.cuentas = null;
async function loadCuentas() {
  try { S.cuentas = (await fn({ accion: 'listar' })).cuentas || []; }
  catch (e) { S.cuentas = []; toast('No se pudieron leer las cuentas: ' + errMsg(e)); }
}
S.resp = []; S.correos = []; S.notif = null;
async function loadCorreos() {
  const [r, c, n] = await Promise.all([
    sb.from('correos_respaldo').select('*').order('creado_at'),
    sb.from('correos').select('*').order('id', { ascending: false }).limit(30),
    sb.functions.invoke('notificar', { body: {} }).catch(e => ({ error: e }))
  ]);
  if (r.error || c.error) toast('No se pudieron leer los correos: ' + errMsg(r.error || c.error));
  S.resp = r.data || []; S.correos = c.data || []; S.notif = n.data || null;
}
const TIPO_CORREO = { requerimiento: 'Nuevo requerimiento', cotizacion: 'Cotización recibida', aprobacion: 'Aprobación', prueba: 'Prueba' };
const EST_CORREO = { pendiente: 'En cola', enviando: 'Enviando', enviado: 'Enviado', error: 'Error', sin_destinatarios: 'Sin destinatarios' };
function renderCorreos() {
  const pend = S.correos.filter(c => ['pendiente', 'error', 'enviando'].includes(c.estado)).length;
  const st = S.notif == null ? '<p class="hint">Revisando el servicio de envío…</p>'
    : S.notif.configurado ? `<div class="card ok"><b>Envío activo</b> <span class="hint">· ${esc(S.notif.proveedor === 'microsoft365' ? 'Microsoft 365' : 'cuenta SMTP')}</span></div>`
    : `<div class="card warn"><b>El envío de correos aún no está configurado.</b><p class="hint" style="margin-bottom:0">Los avisos se registran igual y quedan en cola${pend ? ` (${pend} pendiente${pend > 1 ? 's' : ''})` : ''}; se envían apenas se configure la cuenta de envío.</p></div>`;
  const folio = id => S.pvs.find(p => p.id === id)?.folio || '';
  return `<section class="sec"><h2>Correos automáticos</h2>
  <p class="hint" style="max-width:80ch">Se envía un aviso cuando se crea un requerimiento y cuando llega una cotización (a la lista de respaldo), y cuando se aprueba una cotización (al subcontratista, con copia oculta a la lista de respaldo).</p>${st}
  <div class="grid" style="padding:8px 0 0">
  <section><h3 style="margin-top:8px">Lista de respaldo <small>${S.resp.filter(x => x.activo).length} activo(s)</small></h3>
    <div class="card"><div class="f2"><label>Correo *<input id="rEmail" type="email" autocomplete="off" placeholder="nombre@promet.cl"></label><label>Nombre / cargo<input id="rNombre" autocomplete="off"></label></div><button class="pri" type="button" data-uact="resp-add">Agregar a la lista</button></div>
    ${S.resp.length ? `<div class="tw"><table><tbody>${S.resp.map(x => `<tr><td><b>${esc(x.email)}</b>${x.nombre ? `<div class="hint" style="margin:0">${esc(x.nombre)}</div>` : ''}</td><td>${x.activo ? '<span class="chip aprobada">Recibe</span>' : '<span class="chip cerrada">Pausado</span>'}</td><td style="text-align:right;white-space:nowrap"><button class="link" type="button" data-uact="resp-toggle" data-email="${esc(x.email)}" data-on="${x.activo ? 1 : 0}">${x.activo ? 'Pausar' : 'Activar'}</button><button class="link" type="button" data-uact="resp-del" data-email="${esc(x.email)}" style="color:var(--danger)">Quitar</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">Aún no hay correos en la lista. Mientras esté vacía, los avisos de requerimiento y cotización no tienen a quién llegar.</p>'}
    <div class="acts"><button type="button" data-uact="mail-test">Enviar correo de prueba</button><button type="button" data-uact="mail-retry">Reintentar pendientes</button></div>
  </section>
  <section><h3 style="margin-top:8px">Últimos avisos <small>${S.correos.length}</small></h3>
    ${S.correos.length ? `<div class="tw"><table><thead><tr><th>Fecha</th><th>Aviso</th><th>Para</th><th>Estado</th></tr></thead><tbody>${S.correos.map(c => `<tr><td style="white-space:nowrap">${esc(fdt(c.creado_at))}</td><td>${esc(TIPO_CORREO[c.tipo] || c.tipo)}${folio(c.postventa_id) ? ` <span class="folio">${esc(folio(c.postventa_id))}</span>` : ''}</td><td class="hint" style="margin:0;overflow-wrap:anywhere">${esc((c.para || []).map(x => x.replace(/^cco:/, 'cco ')).join(', ') || '—')}</td><td><span class="chip ${esc(c.estado)}">${esc(EST_CORREO[c.estado] || c.estado)}</span>${c.error ? `<div class="hint" style="color:var(--danger)">${esc(c.error)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">Aún no se ha generado ningún aviso.</p>'}
  </section></div></section>`;
}
const genPw = () => { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; const a = crypto.getRandomValues(new Uint32Array(10)); return [...a].map(n => c[n % c.length]).join(''); };

function renderUsers() {
  const el = $('#viewUsers');
  if (S.cuentas == null) { el.innerHTML = '<p class="empty">Cargando cuentas…</p>'; return; }
  const conCuenta = new Set(S.cuentas.map(c => c.email));
  const sinCuenta = S.aut.filter(a => !conCuenta.has(a.email));
  const cuentas = [...S.cuentas].sort((a, b) => (b.admin - a.admin) || ((a.rol || 'z').localeCompare(b.rol || 'z')) || (a.empresa || a.email).localeCompare(b.empresa || b.email));
  const estado = c => c.bloqueado ? '<span class="chip rechazada">Desactivada</span>' : !c.rol ? '<span class="chip">Sin acceso</span>' : '<span class="chip aprobada">Activa</span>';
  const rolTxt = c => c.admin ? 'Administrador' : c.rol === 'ot' ? 'Promet' : c.rol === 'sub' ? 'Subcontratista' : '—';
  el.innerHTML = `<div class="grid" style="padding:0">
  <section>${S.cred ? `<div class="card ok" style="margin-bottom:16px"><b>${S.cred.nuevo ? 'Cuenta creada' : 'Contraseña cambiada'}: entrega estos datos</b><p style="margin:6px 0">Correo: <b>${esc(S.cred.email)}</b><br>Contraseña: <b style="font-family:ui-monospace,monospace">${esc(S.cred.pw)}</b></p><p class="hint">No se vuelve a mostrar. Cópiala antes de cerrar.</p><div class="acts"><button class="pri" type="button" data-uact="copy">Copiar datos de ingreso</button><button type="button" data-uact="cred-ok">Listo</button></div></div>` : ''}<h2 style="margin:0 0 6px;font-size:26px">Crear cuenta</h2><p class="hint">Crea la cuenta y entrégale al usuario su correo y contraseña. Puede cambiarla después desde “Cambiar contraseña”.</p>
    <div class="card"><div class="f2"><label>Correo *<input id="uEmail" type="email" autocomplete="off"></label><label>Tipo de usuario<select id="uRol"><option value="sub">Subcontratista</option><option value="ot">Promet · oficina técnica</option></select></label>
    <label>Nombre de contacto<input id="uNombre" autocomplete="off"></label><label>Empresa<input id="uEmpresa" placeholder="Razón social o nombre de fantasía" autocomplete="off"></label></div>
    <label>Contraseña inicial * (mínimo 8)</label><div class="pwrow"><input id="uPass" type="text" autocomplete="off" spellcheck="false"><button type="button" data-uact="gen">Generar</button></div>
    <div class="acts"><button class="pri" data-uact="crear" type="button">Crear cuenta</button></div></div>
    ${sinCuenta.length ? `<h3>Autorizados sin cuenta <small>${sinCuenta.length}</small></h3>${sinCuenta.map(a => `<div class="card r1"><span>${esc(a.email)}<span class="hint"> · ${a.rol === 'ot' ? 'Promet' : 'Subcontratista'}${a.empresa ? ' · ' + esc(a.empresa) : ''}</span></span><button type="button" data-uact="prefill" data-email="${esc(a.email)}" data-rol="${esc(a.rol)}" data-nombre="${esc(a.nombre || '')}" data-empresa="${esc(a.empresa || '')}">Crear su cuenta</button></div>`).join('')}` : ''}
  </section>
  <section><h3 style="margin-top:0">Cuentas <small>${cuentas.length} · ${cuentas.filter(c => c.rol === 'sub' && !c.bloqueado).length} subcontratistas activos</small></h3>
    <div style="overflow-x:auto"><table><thead><tr><th>Usuario</th><th>Tipo</th><th>Último ingreso</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
    ${cuentas.map(c => `<tr><td><b>${esc(c.empresa || c.nombre || c.email)}</b><div class="hint">${esc(c.email)}${c.nombre && c.empresa ? ' · ' + esc(c.nombre) : ''}</div></td><td>${esc(rolTxt(c))}</td><td>${c.ultimo_ingreso ? esc(fdt(c.ultimo_ingreso)) : '<span class="hint">Nunca</span>'}</td><td>${estado(c)}</td>
      <td>${c.email === S.email ? '<span class="hint">Tu cuenta</span>' : `<div class="acts" style="margin:0"><button class="link" data-uact="clave" data-email="${esc(c.email)}" type="button">Cambiar contraseña</button>${c.bloqueado || !c.rol ? `<button class="link" data-uact="reactivar" data-email="${esc(c.email)}" data-rol="${esc(c.rol || 'sub')}" type="button">Reactivar</button>` : `<button class="link" data-uact="desactivar" data-email="${esc(c.email)}" type="button" style="color:var(--red)">Desactivar</button>`}</div>
      <div class="pwrow" data-pwfor="${esc(c.email)}" hidden style="margin-top:6px"><input type="text" placeholder="Nueva contraseña" autocomplete="off" spellcheck="false"><button type="button" data-uact="clave-ok" data-email="${esc(c.email)}">Guardar</button></div>`}</td></tr>`).join('') || '<tr><td colspan="5" class="hint">Sin cuentas.</td></tr>'}
    </tbody></table></div>
    <p class="hint">Desactivar bloquea el ingreso y quita el acceso a los datos; su historial se conserva.</p>
  </section></div>${renderCorreos()}`;
}

function render() {
  renderKpis();
  $('#viewPv').hidden = S.tab !== 'pv'; $('#viewUsers').hidden = S.tab !== 'users';
  if (S.tab === 'users') renderUsers(); else { renderList(); renderDetail(); }
}

// ---------- eventos ----------
$('#list').addEventListener('click', e => { const b = e.target.closest('.item'); if (!b) return; S.sel = b.dataset.id; lastDetail = ''; render(); if (matchMedia('(max-width:900px)').matches) $('#detail').scrollIntoView({ behavior: 'smooth' }); });
$('#q').addEventListener('input', renderList); $('#fEstado').addEventListener('change', renderList);
$('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; S.tab = b.dataset.tab; document.querySelectorAll('[data-tab]').forEach(x => x === b ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current')); lastDetail = ''; render(); if (S.tab === 'users') Promise.all([loadCuentas(), loadCorreos()]).then(render); });

const dlg = $('#dlgNew');
$('#btnNew').addEventListener('click', () => { if (!$('#nFecha').value) $('#nFecha').value = today(); dlg.showModal(); $('#nProyecto').focus(); });
$('#nCancel').addEventListener('click', () => dlg.close());
$('#fNew').addEventListener('submit', async e => {
  e.preventDefault(); if (S.busy) return;
  const v = id => $('#' + id).value.trim();
  if (!v('nProyecto') || !v('nModulo') || !v('nDesc')) { toast('Completa proyecto, módulo y descripción.'); return; }
  S.busy = true; $('#nSave').disabled = true;
  try {
    const { data, error } = await sb.from('postventas').insert({ proyecto: v('nProyecto'), obra: v('nObra') || null, modulo: v('nModulo'), categoria: $('#nCat').value, prioridad: $('#nPrio').value, reportado_por: v('nRep') || null, fecha_reporte: $('#nFecha').value || today(), plazo: $('#nPlazo').value || null, descripcion: v('nDesc') }).select().single();
    if (error) throw error;
    await upload($('#nFiles').files, data.id, 'requerimiento');
    $('#fNew').reset(); dlg.close(); S.sel = data.id; $('#fEstado').value = 'abiertas';
    toast(data.folio + ' registrado ✓'); await loadAll();
  } catch (err) { toast('No se guardó: ' + errMsg(err)); }
  finally { S.busy = false; $('#nSave').disabled = false; }
});

$('#detail').addEventListener('click', async e => {
  const fb = e.target.closest('[data-file]');
  if (fb) { const { data, error } = await sb.storage.from('archivos').createSignedUrl(fb.dataset.file, 600); if (error) toast('No se pudo abrir: ' + errMsg(error)); else window.open(data.signedUrl, '_blank', 'noopener'); return; }
  const b = e.target.closest('[data-act]'); if (!b || S.busy) return;
  const act = b.dataset.act, r = S.pvs.find(x => x.id === S.sel);
  if (act === 'back') { S.sel = null; lastDetail = ''; render(); $('#list').scrollIntoView({ behavior: 'smooth' }); return; }
  if (!r) return;
  const val = id => (document.getElementById(id)?.value || '').trim();
  const clear = (...ids) => ids.forEach(i => { const x = document.getElementById(i); if (x) x.value = ''; });
  const num = s => s === '' ? null : +s;

  if (act === 'addfiles') { const fl = $('#addFiles').files; if (!fl.length) return toast('Elige archivos primero.'); await run(() => upload(fl, r.id, 'requerimiento'), 'Archivos adjuntados'); }
  else if (act === 'quote') {
    const monto = val('qMonto'); if (monto === '' || isNaN(+monto)) return toast('Indica el monto.');
    const files = $('#qFile').files; const sub = S.ot ? val('qSubSel') : S.uid; if (!sub) return toast('Elige el subcontrato.');
    const ok = await run(async () => {
      const { data, error } = await sb.from('cotizaciones').insert({ postventa_id: r.id, subcontrato_id: sub, monto: +monto, plazo_dias: num(val('qPlazo')), detalle: val('qDet') || null }).select().single();
      if (error) return { error };
      await upload(files, r.id, 'cotizacion', data.id);
    }, S.ot ? 'Cotización registrada' : 'Cotización enviada');
    if (ok) clear('qMonto', 'qPlazo', 'qDet', 'qFile');
  }
  else if (act === 'approve') { const q = b.dataset.q; await run(() => sb.rpc('aprobar_cotizacion', { p_cot: q, p_obs: val('obs-' + q) || null }), 'Cotización aprobada'); }
  else if (act === 'reject') { const q = b.dataset.q, o = val('obs-' + q); if (!o) { toast('Escribe el motivo del rechazo.'); document.getElementById('obs-' + q)?.focus(); return; } await run(() => sb.rpc('rechazar_cotizacion', { p_cot: q, p_obs: o }), 'Cotización rechazada'); }
  else if (act === 'start') await run(() => sb.rpc('iniciar_ejecucion', { p_pv: r.id, p_fecha: val('exIni') || today() }), 'Inicio registrado');
  else if (act === 'finish') {
    const fin = val('exFin'), inf = val('exInf'); if (!fin || !inf) return toast('Indica fecha de término e informe.');
    const files = $('#exFotos').files;
    const ok = await run(async () => { const n = await upload(files, r.id, 'ejecucion'); return sb.rpc('informar_termino', { p_pv: r.id, p_fecha: fin, p_costo: num(val('exCosto')), p_informe: inf }); }, 'Término informado');
    if (ok) clear('exInf', 'exCosto', 'exFotos');
  }
  else if (act === 'accept') await run(() => sb.rpc('recepcionar', { p_pv: r.id, p_conforme: true, p_obs: val('recObs') || null }), 'Postventa cerrada');
  else if (act === 'observe') { const o = val('recObs'); if (!o) { toast('Escribe la observación.'); return; } await run(() => sb.rpc('recepcionar', { p_pv: r.id, p_conforme: false, p_obs: o }), 'Devuelta a ejecución'); }
  else if (act === 'note') {
    const t = val('nota'); if (!t) return;
    const vis = S.ot ? ($('#notaInt')?.checked ? S.uid : null) : S.uid;
    if (await run(() => sb.from('historial').insert({ postventa_id: r.id, usuario_id: S.uid, accion: 'Nota', detalle: t, visible_para: vis }), 'Nota guardada')) clear('nota');
  }
  else if (act === 'anular') {
    const o = val('anulaObs'); if (!o) return toast('Escribe el motivo de anulación.');
    await run(async () => { const a = await sb.from('historial').insert({ postventa_id: r.id, usuario_id: S.uid, accion: 'Nota', detalle: 'Motivo de anulación: ' + o, visible_para: null }); if (a.error) return a; return sb.from('postventas').update({ estado: 'anulada' }).eq('id', r.id); }, 'Postventa anulada');
  }
});

$('#viewUsers').addEventListener('click', async e => {
  const b = e.target.closest('[data-uact]'); if (!b || S.busy) return;
  const val = id => (document.getElementById(id)?.value || '').trim();
  const act = b.dataset.uact, email = b.dataset.email;
  const go = (body, ok) => run(() => fn(body), ok);
  if (act === 'gen') { $('#uPass').value = genPw(); return; }
  if (act === 'copy') { const t = `Postventa - Promet\nIngreso: ${APP_URL}${S.cred.rol === 'ot' ? '#promet' : '#subcontratista'}\nCorreo: ${S.cred.email}\nContraseña: ${S.cred.pw}`; try { await navigator.clipboard.writeText(t); toast('Copiado: pégalo en un correo o WhatsApp'); } catch { toast('No se pudo copiar'); } return; }
  if (act === 'cred-ok') { S.cred = null; render(); return; }
  if (act === 'prefill') { $('#uEmail').value = email; $('#uRol').value = b.dataset.rol; $('#uNombre').value = b.dataset.nombre; $('#uEmpresa').value = b.dataset.empresa; $('#uPass').value = genPw(); $('#uEmail').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  if (act === 'crear') {
    const em = val('uEmail').toLowerCase(), pw = val('uPass'), rol = val('uRol');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return toast('Correo inválido.');
    if (pw.length < 8) return toast('La contraseña debe tener al menos 8 caracteres.');
    if (await go({ accion: 'crear', email: em, password: pw, rol, nombre: val('uNombre'), empresa: val('uEmpresa') }, 'Cuenta creada')) {
      S.cred = { email: em, pw, nuevo: true, rol }; render();
      ['uEmail', 'uNombre', 'uEmpresa', 'uPass'].forEach(i => { const x = document.getElementById(i); if (x) x.value = ''; });
    }
  }
  else if (act === 'clave') { const row = document.querySelector(`[data-pwfor="${CSS.escape(email)}"]`); if (row) { row.hidden = !row.hidden; const i = row.querySelector('input'); if (!i.value) i.value = genPw(); i.focus(); } }
  else if (act === 'clave-ok') {
    const pw = document.querySelector(`[data-pwfor="${CSS.escape(email)}"] input`)?.value.trim() || '';
    if (pw.length < 8) return toast('Mínimo 8 caracteres.');
    if (await go({ accion: 'clave', email, password: pw }, 'Contraseña cambiada')) { S.cred = { email, pw, nuevo: false, rol: (S.cuentas || []).find(c => c.email === email)?.rol }; render(); }
  }
  else if (act === 'resp-add') {
    const em = val('rEmail').toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return toast('Correo inválido.');
    if (S.resp.some(x => x.email === em)) return toast('Ese correo ya está en la lista.');
    await run(() => sb.from('correos_respaldo').insert({ email: em, nombre: val('rNombre') || null }), 'Correo agregado');
  }
  else if (act === 'resp-toggle') await run(() => sb.from('correos_respaldo').update({ activo: b.dataset.on !== '1' }).eq('email', email), b.dataset.on === '1' ? 'Correo pausado' : 'Correo activado');
  else if (act === 'resp-del') { if (!confirm(`¿Quitar ${email} de la lista de respaldo?`)) return; await run(() => sb.from('correos_respaldo').delete().eq('email', email), 'Correo quitado'); }
  else if (act === 'mail-test') {
    if (!S.resp.some(x => x.activo)) return toast('Agrega al menos un correo a la lista primero.');
    if (await run(() => sb.rpc('correo_prueba'), 'Correo de prueba en cola')) setTimeout(() => loadCorreos().then(render), 5000);
  }
  else if (act === 'mail-retry') await run(() => sb.functions.invoke('notificar', { body: {} }), 'Cola procesada');
  else if (act === 'desactivar') await go({ accion: 'desactivar', email }, 'Cuenta desactivada');
  else if (act === 'reactivar') await go({ accion: 'reactivar', email, rol: b.dataset.rol }, 'Cuenta reactivada');
});

$('#copyCsv').addEventListener('click', async () => {
  const H = ['Folio', 'Proyecto', 'Obra', 'Módulo', 'Categoría', 'Prioridad', 'Estado', 'Fecha reporte', 'Plazo', 'Subcontrato', 'Monto aprobado', 'Costo real', 'Fecha término', 'Días'];
  const q = v => { v = String(v ?? ''); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const L = [H.join(';'), ...filtered().map(r => [r.folio, r.proyecto, r.obra, r.modulo, r.categoria, r.prioridad, ESTADOS[r.estado], fd(r.fecha_reporte), fd(r.plazo), r.subcontrato_id ? empresa(r.subcontrato_id) : '', r.monto_aprobado, r.costo_real, fd(r.fecha_termino), dias(r)].map(q).join(';'))];
  try { await navigator.clipboard.writeText(L.join('\n')); toast('Copiado: pégalo en Excel'); } catch { toast('El navegador no permitió copiar'); }
});
})();
