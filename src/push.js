// App de Endulcora (PWA): suscripciones a notificaciones push y envio
// automatico con la informacion del sitio (talleres, clases en vivo, eBooks
// y nurturing diario). Pedido por Manuel el 16 nov 2026: «quiero que tu hagas
// este envio de notificaciones de forma automatica segun la informacion de
// Endulcora, no que yo tenga que enviar estos mensajes».
//
// Las llaves VAPID se generan solas la primera vez y se guardan en la base
// (tabla push_config), asi no hace falta configurar nada en Railway. Si se
// definen VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en el entorno, mandan esas.
const { Pool } = require('pg');
const webpush = require('web-push');
const store = require('./store');

const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
const SITE = 'https://www.endulcora.com';
const MAX_AL_DIA = 2; // tope de avisos automaticos por dia (sin contar los de clase en vivo)
const HORA_INICIO = 9; // no se manda nada antes de las 9 ni despues de las 21 (CDMX)
const HORA_FIN = 21;
const NURTURING_HORAS = [11, 18];
const fs = require('fs');
const path = require('path');
// Nurturing programado (semana por semana) en config/nurturing-app.json.
function programados() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'nurturing-app.json'), 'utf8')).avisos || []; } catch (_) { return []; }
}

let llaves = null;

async function q(sql, params) {
  if (!pool) throw new Error('Sin base de datos');
  return pool.query(sql, params);
}

async function getConfig(clave) {
  const r = await q('SELECT valor FROM push_config WHERE clave = $1', [clave]);
  return r.rows[0] ? r.rows[0].valor : null;
}
async function setConfig(clave, valor) {
  await q('INSERT INTO push_config (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor', [clave, valor]);
}

async function init() {
  if (!pool) return;
  await q(`CREATE TABLE IF NOT EXISTS push_config (clave TEXT PRIMARY KEY, valor TEXT)`);
  await q(`CREATE TABLE IF NOT EXISTS push_subs (
    id SERIAL PRIMARY KEY, endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    user_id INTEGER, plataforma TEXT, creado_en TIMESTAMPTZ DEFAULT now(), activo BOOLEAN DEFAULT true)`);
  await q(`CREATE TABLE IF NOT EXISTS push_envios (
    id SERIAL PRIMARY KEY, clave TEXT UNIQUE NOT NULL, tipo TEXT, titulo TEXT, cuerpo TEXT, url TEXT, imagen TEXT,
    enviado_en TIMESTAMPTZ DEFAULT now(), total INTEGER DEFAULT 0, ok INTEGER DEFAULT 0, fallidos INTEGER DEFAULT 0, abiertas INTEGER DEFAULT 0)`);
  await q('ALTER TABLE push_subs ADD COLUMN IF NOT EXISTS bienvenida BOOLEAN DEFAULT false');
  await q('ALTER TABLE push_subs ADD COLUMN IF NOT EXISTS ultimo_error TEXT');
  await q('ALTER TABLE push_subs ADD COLUMN IF NOT EXISTS regalo_revista BOOLEAN DEFAULT false');
  let pub = process.env.VAPID_PUBLIC_KEY || (await getConfig('vapid_public'));
  let priv = process.env.VAPID_PRIVATE_KEY || (await getConfig('vapid_private'));
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    await setConfig('vapid_public', pub);
    await setConfig('vapid_private', priv);
  }
  llaves = { pub, priv };
  webpush.setVapidDetails('mailto:hola@endulcora.com', pub, priv);
}

function clavePublica() { return llaves ? llaves.pub : null; }

async function suscribir(sub, { userId, plataforma } = {}) {
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw new Error('Suscripcion invalida');
  if (!/^https:\/\//.test(sub.endpoint)) throw new Error('Suscripcion invalida');
  await q(`INSERT INTO push_subs (endpoint, p256dh, auth, user_id, plataforma) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, activo = true,
    user_id = COALESCE(EXCLUDED.user_id, push_subs.user_id), plataforma = COALESCE(EXCLUDED.plataforma, push_subs.plataforma)`,
    [sub.endpoint, sub.keys.p256dh, sub.keys.auth, userId || null, String(plataforma || '').slice(0, 40) || null]);
  setTimeout(() => mandarBienvenidas().catch(() => {}), 1500);
}

// Regalo (15 dic 2026): a cada telefono que activa los avisos le llega UNA
// notificacion con su link personal para descargar la Revista de Diciembre.
// Tambien a los que ya tenian la app. El link lleva la firma del dispositivo.
const crypto = require('crypto');
function firmaRevista(id) { return crypto.createHmac('sha256', String(llaves && llaves.priv)).update('revista:' + id).digest('hex').slice(0, 24); }
function revistaValida(id, firma) { return !!llaves && /^\d+$/.test(String(id)) && firma === firmaRevista(id); }
// Cuenta de descargas de la revista por origen (app, encuesta), por dia.
async function contarDescarga(origen) {
  if (!pool) return;
  await q(`CREATE TABLE IF NOT EXISTS revista_descargas (dia DATE, origen TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (dia, origen))`);
  await q(`INSERT INTO revista_descargas (dia, origen, n) VALUES ((now() - interval '6 hours')::date, $1, 1)
    ON CONFLICT (dia, origen) DO UPDATE SET n = revista_descargas.n + 1`, [String(origen).slice(0, 20)]);
}
async function descargasRevista() {
  if (!pool) return [];
  await q(`CREATE TABLE IF NOT EXISTS revista_descargas (dia DATE, origen TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (dia, origen))`);
  return (await q('SELECT origen, sum(n)::int AS total, sum(n) FILTER (WHERE dia = (now() - interval \'6 hours\')::date)::int AS hoy FROM revista_descargas GROUP BY origen')).rows;
}
// Uso de la app (31 dic 2026): «instalada» = el telefono aviso que se instalo
// (iPhone no avisa); «primera_apertura» = primera vez que ese telefono la abre
// como app; «apertura» = un telefono que la abrio ese dia. Solo sumas.
const TIPOS_APP = ['instalada', 'primera_apertura', 'apertura'];
const tablaApp = () => q('CREATE TABLE IF NOT EXISTS app_uso (dia DATE, tipo TEXT, plataforma TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (dia, tipo, plataforma))');
async function contarApp(tipo, plataforma) {
  if (!pool || !TIPOS_APP.includes(tipo)) return;
  await tablaApp();
  await q(`INSERT INTO app_uso (dia, tipo, plataforma, n) VALUES ((now() - interval '6 hours')::date, $1, $2, 1)
    ON CONFLICT (dia, tipo, plataforma) DO UPDATE SET n = app_uso.n + 1`, [tipo, ['ios', 'android'].includes(plataforma) ? plataforma : 'otro']);
}
async function usoApp() {
  await tablaApp();
  return (await q(`SELECT to_char(dia, 'YYYY-MM-DD') AS dia, tipo, plataforma, n FROM app_uso WHERE dia > (now() - interval '6 hours')::date - 60 ORDER BY dia DESC, tipo`)).rows;
}
async function mandarBienvenidas() {
  const subs = (await q('SELECT id, endpoint, p256dh, auth FROM push_subs WHERE activo AND NOT regalo_revista')).rows;
  for (const s of subs) {
    await q('UPDATE push_subs SET regalo_revista = true, bienvenida = true WHERE id = $1', [s.id]);
    await mandarA([s], { clave: 'regalo-revista', titulo: '🎁 ¡Aquí está tu revista de regalo!', cuerpo: 'Gracias por bajar la app de Endulcora. Toca, regístrate y descarga la Revista de Diciembre: recetas, costeo e ideas para vender esta Navidad.', url: `${SITE}/revista?modo=app&utm_source=app&utm_medium=push&utm_campaign=regalo-revista` });
  }
  return subs.length;
}

async function baja(endpoint) {
  await q('UPDATE push_subs SET activo = false WHERE endpoint = $1', [endpoint]);
}

async function marcarAbierta(envioId) {
  await q('UPDATE push_envios SET abiertas = abiertas + 1 WHERE id = $1', [Number(envioId) || 0]);
}

async function enPausa() { return (await getConfig('pausa')) === '1'; }
async function setPausa(v) { await setConfig('pausa', v ? '1' : '0'); }

async function mandarA(subs, payload) {
  let ok = 0, fallidos = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 12, urgency: 'high' });
      ok += 1;
      q('UPDATE push_subs SET ultimo_error = NULL WHERE endpoint = $1', [s.endpoint]).catch(() => {});
    } catch (e) {
      fallidos += 1;
      const err = `${e.statusCode || ''} ${(e.body || e.message || '').toString().slice(0, 200)}`.trim();
      console.error('[push] fallo', s.endpoint.slice(0, 40), err);
      q('UPDATE push_subs SET ultimo_error = $2 WHERE endpoint = $1', [s.endpoint, err]).catch(() => {});
      if (e.statusCode === 404 || e.statusCode === 410) await baja(s.endpoint).catch(() => {});
    }
  }
  return { ok, fallidos };
}

// Manda un aviso a todos una sola vez por clave (si la clave ya salio, no
// se repite). Regresa el envio o null si no salio.
async function enviar({ clave, tipo, titulo, cuerpo, url, imagen }, { forzar = false } = {}) {
  if (!llaves) return null;
  if (!forzar && (await enPausa())) return null;
  const ins = await q(`INSERT INTO push_envios (clave, tipo, titulo, cuerpo, url, imagen) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (clave) DO NOTHING RETURNING id`, [clave, tipo, titulo, cuerpo, url, imagen || null]);
  if (!ins.rows[0]) return null;
  const id = ins.rows[0].id;
  const subs = (await q('SELECT endpoint, p256dh, auth FROM push_subs WHERE activo')).rows;
  const r = await mandarA(subs, { clave, titulo, cuerpo, url, imagen, envio: id });
  await q('UPDATE push_envios SET total = $2, ok = $3, fallidos = $4 WHERE id = $1', [id, subs.length, r.ok, r.fallidos]);
  return { id, total: subs.length, ...r };
}

// Prueba a un solo dispositivo (el del admin), sin quedar en el historial.
async function probar(endpoint, aviso) {
  const r = (await q('SELECT endpoint, p256dh, auth FROM push_subs WHERE endpoint = $1', [endpoint])).rows;
  if (!r.length) throw new Error('Este dispositivo aun no activa los avisos');
  return mandarA(r, { ...aviso, clave: 'prueba-' + Date.now() });
}

async function resumen() {
  const subs = (await q(`SELECT count(*) FILTER (WHERE activo) AS activos, count(*) AS total,
    count(*) FILTER (WHERE activo AND creado_en > now() - interval '7 days') AS nuevos7 FROM push_subs`)).rows[0];
  const envios = (await q('SELECT id, tipo, titulo, cuerpo, url, enviado_en, total, ok, fallidos, abiertas FROM push_envios ORDER BY enviado_en DESC LIMIT 50')).rows;
  const dispositivos = (await q(`SELECT id, plataforma, activo, creado_en, ultimo_error, split_part(endpoint, '/', 3) AS servicio FROM push_subs ORDER BY id DESC LIMIT 30`)).rows;
  return { dispositivos, activos: Number(subs.activos), total: Number(subs.total), nuevos7: Number(subs.nuevos7), pausa: await enPausa(), envios, proximos: await proximos(), revistaDescargas: await descargasRevista(), usoApp: await usoApp(), programador: { ...diag, llaves: !!llaves, llavesDeEntorno: !!process.env.VAPID_PUBLIC_KEY, ahora: ahoraCdmx(), programadosPendientes: programados().filter((x) => x.fecha >= ahoraCdmx().fecha).length } };
}

// ---------- Avisos automaticos ----------
function ahoraCdmx() {
  const d = new Date(Date.now() - 6 * 3600 * 1000); // Mexico ya no cambia de horario
  return { fecha: d.toISOString().slice(0, 10), hora: d.getUTCHours(), min: d.getUTCMinutes(), dia: d.getUTCDay(), ms: Date.now() };
}
function sumarDias(f, n) { return new Date(new Date(f + 'T12:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10); }
function fechaCorta(f) { const s = new Date(f + 'T12:00:00Z').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); return s.charAt(0).toUpperCase() + s.slice(1); }
function titulo(t) { const s = String(t || '').toLowerCase(); return s.replace(/(^|\s)\S/g, (m) => m.toUpperCase()); }
function img(u) { return u ? (u.startsWith('http') ? u : SITE + u) : undefined; }
function utm(u, c) { return u + (u.includes('?') ? '&' : '?') + 'utm_source=app&utm_medium=push&utm_campaign=' + c; }

async function enviadosHoy(fecha) {
  const r = await q(`SELECT count(*) AS n FROM push_envios WHERE tipo <> 'vivo' AND tipo <> 'manual' AND (enviado_en - interval '6 hours')::date = $1::date`, [fecha]);
  return Number(r.rows[0].n);
}
async function ultimoEnvioHaceMin() {
  const r = await q(`SELECT EXTRACT(EPOCH FROM now() - max(enviado_en)) / 60 AS m FROM push_envios WHERE tipo <> 'manual'`);
  return r.rows[0].m == null ? 1e9 : Number(r.rows[0].m);
}

function sesionesFuturas(hoy) {
  const sedes = Object.fromEntries(store.getSedes().map((s) => [s.id, s.nombre]));
  return store.getSesionesTaller()
    .filter((s) => !s.cancelado && s.fecha >= hoy && s.slug && s.estado !== 'agotado' && s.cupoRestante !== 0)
    .map((s) => ({ ...s, sede: sedes[s.sedeId] || '' }));
}

// Clase en vivo (1 h antes y al empezar), segun la config de /admin.
function avisosClaseEnVivo(t) {
  return []; // lives cancelados hasta nuevo aviso (11 dic 2026)
  const c = store.getContent();
  if (String(c.clase_mostrar) !== 'true') return [];
  const [hh, mm] = String(c.clase_hora || '19:00').split(':').map((n) => parseInt(n, 10) || 0);
  let fecha = c.clase_fecha_especifica || '';
  if (!fecha) {
    const dia = parseInt(c.clase_dia_semana, 10) || 0;
    fecha = sumarDias(t.fecha, (dia - t.dia + 7) % 7);
  }
  const inicio = Date.parse(`${fecha}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00-06:00`);
  const falta = (inicio - t.ms) / 60000;
  const nombre = String(c.clase_titulo || 'la clase en vivo').replace(/\s+/g, ' ').trim();
  const url = utm(SITE + '/endulcora-en-vivo', 'clase-vivo');
  if (falta <= 62 && falta > 45) return [{ clave: `vivo-${fecha}-1h`, tipo: 'vivo', titulo: '🎥 En 1 hora: clase en vivo', cuerpo: `${nombre}. Prepara tu libreta y entra a tiempo.`, url }];
  if (falta <= 2 && falta > -12) return [{ clave: `vivo-${fecha}-ya`, tipo: 'vivo', titulo: '🔴 ¡Ya estamos en vivo!', cuerpo: `${nombre}. Entra ahora y pregunta en el chat.`, url }];
  return [];
}

// Talleres nuevos en el calendario: el primer arranque solo memoriza lo que
// ya hay, para no mandar 50 avisos de golpe.
async function avisoTallerNuevo(t) {
  const futuras = sesionesFuturas(t.fecha);
  const vistos = JSON.parse((await getConfig('slugs_vistos')) || 'null');
  const slugs = [...new Set(futuras.map((s) => s.slug))];
  if (!vistos) { await setConfig('slugs_vistos', JSON.stringify(slugs)); return null; }
  const nuevo = slugs.find((s) => !vistos.includes(s));
  if (!nuevo) return null;
  await setConfig('slugs_vistos', JSON.stringify([...new Set([...vistos, ...slugs])]));
  const ses = futuras.filter((s) => s.slug === nuevo);
  const s = ses[0];
  const fechas = ses.slice(0, 3).map((x) => `${fechaCorta(x.fecha)}${x.sede ? ' en ' + x.sede : ''}`).join(' · ');
  return { clave: `taller-nuevo-${nuevo}`, tipo: 'taller', titulo: `✨ Taller nuevo: ${titulo(s.titulo)}`, cuerpo: `${fechas}. Aparta tu lugar con $400.`, url: utm(`${SITE}/talleres/${nuevo}`, 'taller-nuevo'), imagen: img(s.fotoUrl) };
}

async function avisoCalendarioNuevo(t) {
  const futuras = sesionesFuturas(t.fecha);
  const meses = [...new Set(futuras.map((s) => s.fecha.slice(0, 7)))];
  const vistos = JSON.parse((await getConfig('meses_vistos')) || 'null');
  if (!vistos) { await setConfig('meses_vistos', JSON.stringify(meses)); return null; }
  const nuevo = meses.find((m) => !vistos.includes(m));
  if (!nuevo) return null;
  await setConfig('meses_vistos', JSON.stringify([...vistos, nuevo]));
  const nombreMes = new Date(nuevo + '-15T12:00:00Z').toLocaleDateString('es-MX', { month: 'long', timeZone: 'UTC' });
  return { clave: `calendario-${nuevo}`, tipo: 'calendario', titulo: `📅 Ya salió el calendario de ${nombreMes}`, cuerpo: 'Nuevos talleres en Nativitas y División. Los lugares se apartan rápido.', url: utm(SITE + '/calendario', 'calendario-nuevo') };
}

function avisoPocosLugares(t) {
  const prox = sesionesFuturas(t.fecha).filter((s) => s.fecha <= sumarDias(t.fecha, 6) && s.cupoRestante != null && s.cupoRestante > 0 && s.cupoRestante <= 3);
  const s = prox[0];
  if (!s) return null;
  return { clave: `pocos-${s.id}`, tipo: 'pocos', titulo: `⏳ Quedan ${s.cupoRestante} lugares: ${titulo(s.titulo)}`, cuerpo: `${fechaCorta(s.fecha)}${s.sede ? ' en ' + s.sede : ''}. Aparta hoy con $400.`, url: utm(`${SITE}/talleres/${s.slug}`, 'pocos-lugares'), imagen: img(s.fotoUrl) };
}

async function avisoEbookNuevo() {
  const ebooks = store.getProducts().filter((p) => p.categoria === 'ebook' && !p.oculto && p.slug);
  const vistos = JSON.parse((await getConfig('ebooks_vistos')) || 'null');
  const ids = ebooks.map((p) => p.id);
  if (!vistos) { await setConfig('ebooks_vistos', JSON.stringify(ids)); return null; }
  const p = ebooks.find((e) => !vistos.includes(e.id));
  if (!p) return null;
  await setConfig('ebooks_vistos', JSON.stringify([...vistos, p.id]));
  return { clave: `ebook-${p.id}`, tipo: 'ebook', titulo: `📚 eBook nuevo: ${p.titulo}`, cuerpo: `Recetas paso a paso con costeo, PDF + modelo de negocio. $${p.precio}.`, url: utm(`${SITE}/ebooks/${p.slug}`, 'ebook-nuevo'), imagen: img(p.imagen) };
}

// Nurturing: 2 al dia, rotando temas con lo que hay vigente en el sitio.
// ---- Plan fijo semanal (aprobado 15 dic 2026) ----
// Un producto protagonista por dia: 11:00 el producto, 18:00 refuerzo.
// Talleres y membresia cierran en WhatsApp; ebooks, revista y app a su link.
const WA = 'https://wa.me/5215575933916?text=';
function wa(txt) { return WA + encodeURIComponent(txt); }
const COMUNIDAD = 'https://chat.whatsapp.com/F4og9zbWdb32SoMek9rH7J';
// Jueves: la fecha a rescatar. Primero la que diga config/app-plan.json
// (rescate: [id de sesion]) que llena el hilo de rescate de fechas; si no,
// la de 3 a 7 dias con menos inscritos (mismo criterio que el correo de rescate).
function planApp() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'app-plan.json'), 'utf8')); } catch (_) { return {}; } }
function inscritos(id) { return store.getInscripcionesTaller().filter((i) => i.sesionTallerId === id && i.estadoPago !== 'cancelado').length; }
function fechaARescatar(t) {
  const futuras = sesionesFuturas(t.fecha);
  const fijadas = (planApp().rescate || []).map(Number);
  const f = futuras.find((s) => fijadas.includes(s.id));
  if (f) return f;
  const ventana = futuras.filter((s) => s.fecha >= sumarDias(t.fecha, 2) && s.fecha <= sumarDias(t.fecha, 7));
  return ventana.sort((x, y) => inscritos(x.id) - inscritos(y.id) || x.fecha.localeCompare(y.fecha))[0] || null;
}
function avisoRescate(t, tarde) {
  const s = fechaARescatar(t);
  if (!s) return null;
  const nombre = titulo(s.titulo);
  const cuando = `${fechaCorta(s.fecha)}${s.horario ? ', ' + s.horario : ''}${s.sede ? ' en ' + s.sede : ''}`;
  const quedan = s.cupoRestante != null ? s.cupoRestante : null;
  const tit = quedan != null && quedan > 0 && quedan <= 4 ? `🔥 Quedan ${quedan} lugares: ${nombre}` : `🔥 Aún hay lugares: ${nombre}`;
  const url = wa(`Hola, quiero apartar mi lugar en ${nombre} el ${cuando}`);
  if (tarde) return { tema: 'jue-2', titulo: `⏰ ${nombre}: aparta hoy`, cuerpo: `${cuando}. Escríbenos y te apartamos tu lugar.`, url, imagen: img(s.fotoUrl) };
  return { tema: 'jue-1', titulo: tit, cuerpo: `${cuando}. Aparta con $400 por WhatsApp.`, url, imagen: img(s.fotoUrl) };
}
function avisoPaquete(tarde) {
  let pq = null;
  try { pq = require('./eligeEbooks').paquetes()[0] || null; } catch (_) { pq = null; }
  const base = SITE + '/elige-tus-ebooks';
  if (pq && !tarde) return { tema: 'vie-1', titulo: `🎁 ${pq.nombre}`, cuerpo: pq.texto || `${pq.ids.length} ebooks para vender, descarga al momento.`, url: utm(`${base}?eb=${pq.ids.join(',')}`, 'plan-vie') };
  return { tema: tarde ? 'vie-2' : 'vie-1', titulo: '📚 Elige tus 5 ebooks favoritos por $500', cuerpo: 'Recetas paso a paso con costeo para vender. Descarga al momento.', url: utm(base, 'plan-vie') };
}
function ebookDeLaSemana(t) {
  const ebooks = store.getProducts().filter((p) => p.categoria === 'ebook' && !p.oculto && p.slug && !p.esPaquete);
  if (!ebooks.length) return null;
  const tema = (planApp().ebook_semana || '').trim();
  const fijo = tema && ebooks.find((p) => p.slug === tema);
  if (fijo) return fijo;
  // el ebook del primer taller de la semana que tenga ebook con su nombre
  const semana = sesionesFuturas(t.fecha).filter((s) => s.fecha <= sumarDias(t.fecha, 7));
  for (const s of semana) {
    const pal = String(s.titulo || '').toLowerCase().split(/\s+/).filter((w) => w.length > 4);
    const e = ebooks.find((p) => pal.some((w) => String(p.titulo).toLowerCase().includes(w)));
    if (e) return e;
  }
  return ebooks[Number(t.fecha.replace(/-/g, '')) % ebooks.length];
}
function opcionesNurturing(t, tarde = t.hora >= 15) {
  const club = wa('Hola, quiero información del Club Endulcora');
  const plan = {
    1: [{ tema: 'lun-1', titulo: '📅 Ya está el calendario de la semana', cuerpo: 'Elige tu taller en Nativitas o División y aparta por WhatsApp.', url: wa('Hola, quiero ver el calendario de talleres de esta semana') },
        { tema: 'lun-2', titulo: '👩‍🍳 ¿Cuál te late?', cuerpo: 'Escríbenos y te decimos qué fechas quedan esta semana.', url: wa('Hola, ¿qué talleres tienen esta semana?') }],
    2: (() => { const e = ebookDeLaSemana(t); return e ? [{ tema: 'mar-1', titulo: `📖 ${e.titulo}`, cuerpo: 'Recetas paso a paso con costeo para vender. $150, descarga al momento.', url: utm(`${SITE}/ebooks/${e.slug}`, 'plan-mar'), imagen: img(e.imagen) },
        { tema: 'mar-2', titulo: '🍰 Tus recetas, con costeo para vender', cuerpo: `Llévate ${e.titulo} hoy y empieza a preparar tus pedidos.`, url: utm(`${SITE}/ebooks/${e.slug}`, 'plan-mar'), imagen: img(e.imagen) }] : []; })(),
    3: [{ tema: 'mie-1', titulo: '💜 Club Endulcora: $100 al mes', cuerpo: 'Reto 30 días para vender desde casa, recetario, revista, 1 ebook al mes y calculadora de costos. Desde $100. Pregúntanos.', url: club },
        { tema: 'mie-2', titulo: '📰 La revista de Endulcora', cuerpo: 'Recetas, costeo e ideas para vender. Gratis para miembros del Club.', url: club }],
    4: [avisoRescate(t, false), avisoRescate(t, true)],
    5: [avisoPaquete(false), avisoPaquete(true)],
    6: [{ tema: 'sab-1', titulo: '💬 Únete a la Comunidad Endulcora', cuerpo: 'Recetas, tips y avisos de lugares en WhatsApp.', url: COMUNIDAD },
        { tema: 'sab-2', titulo: '📲 Comparte la app con una amiga', cuerpo: 'Ella también se lleva la Revista de Diciembre de regalo al activar los avisos.', url: utm(SITE + '/instalar-app', 'plan-sab') }],
    0: [{ tema: 'dom-1', titulo: '⏳ Última llamada de la semana', cuerpo: 'Pregúntanos qué lugares quedan y aparta hoy.', url: wa('Hola, ¿qué lugares quedan esta semana?') },
        { tema: 'dom-2', titulo: '🌙 Prepárate para la semana', cuerpo: 'Mañana sale el calendario nuevo. Tenlo a la mano en la app.', url: wa('Hola, quiero el calendario de la próxima semana') }],
  };
  const hoy = (plan[t.dia] || []).filter(Boolean);
  const o = hoy[tarde ? 1 : 0] || hoy[0];
  if (o) return [o];
  return [{ tema: 'club', titulo: '💜 Club Endulcora: $100 al mes', cuerpo: 'Reto 30 días para vender desde casa, recetario, revista, 1 ebook al mes y calculadora de costos. Desde $100.', url: club }];
}

function avisoProgramado(t) {
  const ahora = t.hora * 60 + t.min;
  const a = programados().find((x) => {
    if (x.fecha !== t.fecha) return false;
    const [h, m] = String(x.hora || '').split(':').map(Number);
    const min = h * 60 + (m || 0);
    return ahora >= min && ahora < min + 90;
  });
  if (!a) return null;
  const url = /^https?:/.test(a.url || '') ? a.url : utm(SITE + (a.url || '/'), 'nurturing-semana');
  return { clave: `prog-${a.id}`, tipo: 'nurturing', titulo: a.titulo, cuerpo: a.cuerpo, url, imagen: img(a.imagen) };
}

async function avisoNurturing(t) {
  if (programados().some((x) => x.fecha === t.fecha)) return null; // ese dia manda el nurturing programado
  if (!NURTURING_HORAS.includes(t.hora) || t.min >= 30) return null;
  const o = opcionesNurturing(t)[0];
  if (!o) return null;
  return { clave: `nurt-${t.fecha}-${t.hora}|${o.tema}`, tipo: 'nurturing', titulo: o.titulo, cuerpo: o.cuerpo, url: o.url, imagen: o.imagen };
}

// Lo que saldria en la proxima vuelta (para la vista previa del panel).
async function proximos() {
  const t = ahoraCdmx();
  const prog = programados().filter((x) => `${x.fecha} ${x.hora}` >= `${t.fecha} ${String(t.hora).padStart(2, '0')}:00`).slice(0, 8);
  if (prog.length) return prog.map((x) => ({ tipo: 'nurturing', cuando: `${x.fecha} ${x.hora}`, titulo: x.titulo, cuerpo: x.cuerpo, url: x.url, imagen: x.imagen }));
  const ops = [...opcionesNurturing(t, false), ...opcionesNurturing(t, true)];
  return ops.map((o) => ({ tipo: 'nurturing', titulo: o.titulo, cuerpo: o.cuerpo, url: o.url, imagen: o.imagen }));
}

let corriendo = false;
const diag = { inicio: null, ultimaRevision: null, ultimoError: null, errorInit: null };
async function revisar() {
  diag.ultimaRevision = new Date().toISOString();
  if (corriendo || !llaves) return;
  corriendo = true;
  try {
    if (await enPausa()) return;
    const t = ahoraCdmx();
    for (const a of avisosClaseEnVivo(t)) await enviar(a);
    if (t.hora < HORA_INICIO || t.hora >= HORA_FIN) return;
    if ((await enviadosHoy(t.fecha)) >= MAX_AL_DIA) return;
    const prog = avisoProgramado(t); // el programado sale a su hora, aunque haya salido otro hace poco
    if (prog && (await enviar(prog))) return;
    if ((await ultimoEnvioHaceMin()) < 120) return; // al menos 2 h entre avisos // al menos 2 h entre avisos
    const candidatos = [avisoNurturing]; // solo el plan fijo semanal (15 dic 2026)
    for (const f of candidatos) {
      const a = await f(t);
      if (a) { await enviar(a); break; }
    }
  } catch (e) {
    diag.ultimoError = new Date().toISOString() + ' ' + e.message;
    console.error('[push] Error en avisos automaticos:', e.message);
  } finally {
    corriendo = false;
  }
}

function iniciar() {
  diag.inicio = new Date().toISOString();
  init().then(() => {
    setTimeout(() => mandarBienvenidas().catch((e) => console.error('[push] bienvenida:', e.message)), 20 * 1000);
    setTimeout(revisar, 60 * 1000);
    setInterval(revisar, 10 * 60 * 1000);
  }).catch((e) => { diag.errorInit = e.message; console.error('[push] No se pudo iniciar:', e.message); });
}

// Prueba de nurturing a TODOS los telefonos activos (pedido de Manuel cuando
// solo el tenia la app). No cuenta para el tope diario.
async function nurturingPrueba() {
  const o = opcionesNurturing(ahoraCdmx())[0];
  const subs = (await q('SELECT endpoint, p256dh, auth FROM push_subs WHERE activo')).rows;
  const r = await mandarA(subs, { clave: 'prueba-nurt-' + Date.now(), titulo: o.titulo, cuerpo: o.cuerpo, url: o.url, imagen: o.imagen });
  return { total: subs.length, ...r, aviso: o };
}

async function suscripcionActiva(endpoint) {
  if (!pool || !endpoint) return false;
  const r = await q('SELECT 1 FROM push_subs WHERE endpoint = $1 AND activo', [String(endpoint)]);
  return r.rows.length > 0;
}
module.exports = { contarApp, suscripcionActiva, revistaValida, contarDescarga, descargasRevista, nurturingPrueba, iniciar, clavePublica, suscribir, baja, marcarAbierta, enviar, probar, resumen, setPausa, opcionesNurturing, ahoraCdmx };
