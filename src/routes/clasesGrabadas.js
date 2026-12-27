// Clases grabadas (/clases-grabadas). Decidido el 21 dic 2026:
// - Cada martes se publican 2: una clase GRATIS de colaboradores (se ve con
//   cuenta en endulcora.com + app instalada + avisos activos, o siendo
//   miembro) y un taller o clase VIEJA a la venta suelta ($99 / $199), que
//   además entra a la biblioteca de miembros.
// - Los miembros solo ven lo de venta publicado desde su alta (borrón y
//   cuenta nueva, también en la prueba de 7 días y al reactivarse).
// - Los videos de YouTube son OCULTOS: el id solo se entrega a quien tiene
//   acceso. Recetarios solo en visor (páginas como imagen), sin descarga.
// - Se mide quién ve qué (usuario.clasesVistas y GET /admin/resumen).
const express = require('express');
const fs = require('fs');
const path = require('path');
const store = require('../store');
const push = require('../push');
const { UPLOAD_DIR } = require('../config');
const { generarPaginaLecturaPDF } = require('../caratula');

const router = express.Router();
const ARCHIVO = path.join(__dirname, '..', '..', 'config', 'clases-grabadas.json');
const RECETARIOS = path.join(__dirname, '..', '..', 'recetarios-clases');
const CACHE = path.join(UPLOAD_DIR, 'lectura-cache', 'clases-grabadas');

const hoyCdmx = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
function todas() {
  try { return JSON.parse(fs.readFileSync(ARCHIVO, 'utf8')).clases || []; } catch (_) { return []; }
}
// «publicada» puede llevar hora de CDMX («2026-12-29T18:00»): sale a esa hora, no a medianoche.
const ahoraCdmx = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 16);
const publicadas = () => todas().filter((c) => (c.publicada || '') <= ahoraCdmx());
const usuarioDe = (req) => (req.session && req.session.userId ? store.getUserById(req.session.userId) : null);
const esAdmin = (req) => !!(req.session && req.session.isAdmin);
const esMiembro = (u) => !!(u && u.membresiaEstado === 'activa');
const anio = (c) => String(c.grabada || '').slice(0, 4);

function compro(u, slug) {
  if (!u) return false;
  const correo = String(u.email || '').toLowerCase();
  return store.getOrders().some((o) => o.estado === 'aprobado'
    && (o.userId === u.id || (correo && String(o.email || '').toLowerCase() === correo))
    && (o.items || []).some((i) => i.tipo === 'clase_grabada' && i.itemId === slug));
}

// Qué puede hacer esta persona con esta clase: 'ver' o el motivo del candado.
async function acceso(req, c) {
  if (esAdmin(req)) return { ok: true, como: 'admin' };
  const u = usuarioDe(req);
  if (c.tipo === 'gratis') {
    if (!u) return { ok: false, falta: 'registro' };
    if (esMiembro(u)) return { ok: true, como: 'miembro' };
    const ep = String(req.query.ep || '');
    if (ep && await push.suscripcionActiva(ep)) return { ok: true, como: 'app' };
    return { ok: false, falta: 'app' };
  }
  if (compro(u, c.slug)) return { ok: true, como: 'compra' };
  if (esMiembro(u)) {
    const desde = u.membresiaActivaDesde || '';
    if (!desde || (c.publicada || '') >= desde) return { ok: true, como: 'miembro' };
    return { ok: false, falta: 'compra', antesDeAlta: true };
  }
  return { ok: false, falta: u ? 'compra' : 'registro' };
}

const publico = (c) => ({
  slug: c.slug, tipo: c.tipo, titulo: c.titulo, subtitulo: c.subtitulo || '', anio: anio(c), grabada: c.grabada,
  duracion: c.duracion || '', chef: c.chef || '', precio: c.tipo === 'venta' ? Number(c.precio) || 0 : 0,
  recetario: !!c.recetario, ebook: c.ebook || null, publicada: c.publicada,
});

// Catálogo: lo ve cualquiera (sin ids de video).
router.get('/', async (req, res) => {
  const u = usuarioDe(req);
  const lista = await Promise.all(publicadas().map(async (c) => ({ ...publico(c), acceso: (await acceso(req, c)).ok })));
  res.json({ clases: lista, sesion: !!u, miembro: esMiembro(u) });
});

// Una clase: con acceso entrega el video; sin acceso, qué le falta.
router.get('/:slug', async (req, res) => {
  const c = publicadas().find((x) => x.slug === req.params.slug);
  if (!c) return res.status(404).json({ error: 'Esa clase no está disponible.' });
  const a = await acceso(req, c);
  const base = publico(c);
  if (!a.ok) return res.json({ ...base, acceso: false, falta: a.falta, antesDeAlta: !!a.antesDeAlta });
  const u = usuarioDe(req);
  if (u) {
    const vistas = (u.clasesVistas || []).filter((v) => !(v.slug === c.slug && v.fecha === hoyCdmx()));
    store.updateUser(u.id, { clasesVistas: [...vistas, { slug: c.slug, fecha: hoyCdmx(), como: a.como }].slice(-300) });
  }
  res.set('Cache-Control', 'private, no-store');
  res.json({ ...base, acceso: true, como: a.como, youtube: c.youtube });
});

// Recetario en visor: página N como imagen, solo con acceso.
router.get('/:slug/recetario/:n', async (req, res) => {
  const c = publicadas().find((x) => x.slug === req.params.slug);
  if (!c || !c.recetario) return res.status(404).end();
  if (!(await acceso(req, c)).ok) return res.status(403).end();
  const n = parseInt(req.params.n, 10);
  if (!Number.isInteger(n) || n < 1 || n > 200) return res.status(400).end();
  const pdf = path.join(RECETARIOS, path.basename(c.recetario));
  if (!fs.existsSync(pdf)) return res.status(404).end();
  const cache = path.join(CACHE, c.slug, `p${n}.png`);
  try {
    if (!fs.existsSync(cache)) {
      const buf = await generarPaginaLecturaPDF(pdf, n);
      if (!buf) return res.status(404).end();
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      fs.writeFileSync(cache, buf);
    }
    res.set('Cache-Control', 'private, no-store');
    const { marcar, textoDe } = require('../marcaAgua');
    res.type('png').send(await marcar(fs.readFileSync(cache), textoDe(usuarioDe(req)) || 'Endulcora'));
  } catch (e) {
    console.error('[clases-grabadas] recetario:', e.message);
    res.status(500).end();
  }
});

// Medición para el equipo: quién vio qué (admin o llave de lectura).
router.get('/admin/resumen', require('../auth').requireAdminOLectura, (req, res) => {
  const porClase = {};
  for (const u of store.getUsers()) {
    for (const v of u.clasesVistas || []) {
      const p = porClase[v.slug] || (porClase[v.slug] = { personas: new Set(), vistas: 0, como: {}, quien: [] });
      p.vistas++; p.como[v.como] = (p.como[v.como] || 0) + 1;
      if (!p.personas.has(u.id)) { p.personas.add(u.id); p.quien.push({ nombre: u.nombre || '', email: u.email, fecha: v.fecha, como: v.como }); }
    }
  }
  const ventas = {};
  for (const o of store.getOrders()) {
    if (o.estado !== 'aprobado') continue;
    for (const i of o.items || []) if (i.tipo === 'clase_grabada') { const x = ventas[i.itemId] || (ventas[i.itemId] = { n: 0, total: 0 }); x.n++; x.total += Number(i.precio) || 0; }
  }
  res.json({ clases: todas().map((c) => { const p = porClase[c.slug]; return { slug: c.slug, tipo: c.tipo, publicada: c.publicada, personas: p ? p.personas.size : 0, vistas: p ? p.vistas : 0, como: p ? p.como : {}, ventas: ventas[c.slug] || { n: 0, total: 0 }, quien: p ? p.quien : [] }; }) });
});

router.todas = todas;
router.publicadas = publicadas;
module.exports = router;
