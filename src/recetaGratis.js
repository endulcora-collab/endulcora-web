// Página «Lee gratis la receta» (25 dic 2026). Imán de clientes: la persona
// deja nombre y WhatsApp, lee UNA receta del ebook en un visor (páginas como
// imagen con su nombre de marca de agua, sin descarga) y al pasar la hoja ve
// las demás recetas con foto y nombre, pero con candado, y los botones para
// comprar el ebook o hacerse miembro. Reutilizable: cada ebook es una entrada
// de config/receta-gratis.json.
//
// Lo que tiene candado nunca sale del servidor: el config solo trae número,
// título y foto de las recetas bloqueadas, y las páginas de la receta gratis
// se sirven como PNG solo con el token del registro.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const { marcar } = require('./marcaAgua');

const CONFIG = path.join(__dirname, '..', 'config', 'receta-gratis.json');
const DIR_PAGINAS = path.join(__dirname, '..', 'seed-archivos', 'receta-gratis');
const WHATSAPP = '525575933916';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EVENTOS = new Set(['visita', 'pagina_2', 'candado', 'clic_comprar', 'clic_paquete', 'clic_membresia', 'clic_whatsapp_receta', 'clic_whatsapp_pago', 'clic_whatsapp_miembro']);

function config() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')).paginas || {}; } catch (e) { return {}; }
}

// Una página sin publicar solo se ve con ?prueba=<RECETA_GRATIS_PRUEBA>. Sin
// esa variable en Railway, no se ve nunca.
function pagina(slug, prueba) {
  const p = config()[slug];
  if (!p) return null;
  if (p.publicada) return p;
  const clave = process.env.RECETA_GRATIS_PRUEBA;
  if (clave && prueba && crypto.timingSafeEqual(Buffer.from(String(prueba).padEnd(64).slice(0, 64)), Buffer.from(clave.padEnd(64).slice(0, 64)))) return p;
  return null;
}

function producto(p) {
  const lista = store.getProducts ? store.getProducts() : [];
  return lista.find((x) => x.slug === p.productoSlug) || lista.find((x) => x.id === Number(p.productoId)) || (p.productoId ? { id: Number(p.productoId) } : null);
}

const wa = (texto) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(texto)}`;

function publico(slug, p) {
  const prod = producto(p);
  return {
    slug,
    ebook: p.ebook,
    titulo: p.titulo,
    subtitulo: p.subtitulo,
    recetaGratis: p.recetaGratis,
    foto: p.foto,
    totalRecetas: p.totalRecetas,
    totalPaginas: (p.paginas || []).length,
    precioEbook: p.precioEbook,
    precioPaquete: p.precioPaquete,
    tamanoPaquete: p.tamanoPaquete,
    productoId: prod ? prod.id : null,
    bloqueadas: (p.bloqueadas || []).map((b) => ({ n: b.n, titulo: b.titulo, foto: b.foto })),
  };
}

function leadPorToken(slug, token) {
  if (!token || typeof token !== 'string') return null;
  return store.getLeadsRecetaGratis().find((l) => l.slug === slug && l.token === token) || null;
}

const router = express.Router();

router.get('/:slug', (req, res) => {
  const p = pagina(req.params.slug, req.query.prueba);
  if (!p) return res.status(404).json({ error: 'Esta página no está disponible.' });
  res.json(publico(req.params.slug, p));
});

router.post('/:slug/registro', (req, res) => {
  const slug = req.params.slug;
  const p = pagina(slug, req.query.prueba);
  if (!p) return res.status(404).json({ error: 'Esta página no está disponible.' });
  const b = req.body || {};
  const nombre = String(b.nombre || '').trim().slice(0, 80);
  const tel = String(b.whatsapp || '').replace(/\D/g, '');
  const correo = String(b.correo || '').trim().toLowerCase().slice(0, 120);
  if (nombre.length < 2) return res.status(400).json({ error: 'Escribe tu nombre.' });
  if (tel.length < 10 || tel.length > 13) return res.status(400).json({ error: 'Escribe tu WhatsApp a 10 dígitos.' });
  if (correo && !EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Revisa tu correo o déjalo vacío.' });
  if (!b.aceptaAviso) return res.status(400).json({ error: 'Para leer la receta acepta el aviso de privacidad.' });
  const whatsapp = tel.slice(-10);
  const corto = (v) => (typeof v === 'string' ? v.slice(0, 120) : null);
  const utm = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach((k) => { if (b[k]) utm[k] = corto(b[k]); });
  // Si ya se registró con ese WhatsApp, se le devuelve su mismo acceso.
  const previo = store.getLeadsRecetaGratis().find((l) => l.slug === slug && l.whatsapp === whatsapp);
  if (previo) {
    store.updateLeadRecetaGratis(previo.id, { nombre, correo: correo || previo.correo, vecesRegistro: (previo.vecesRegistro || 1) + 1 });
    return res.json({ token: previo.token, nombre, codigo: `RG-${previo.id}` });
  }
  const lead = store.addLeadRecetaGratis({
    slug,
    origen: `receta-gratis-${slug}`,
    nombre,
    whatsapp,
    correo: correo || null,
    utm,
    token: crypto.randomBytes(18).toString('hex'),
    aceptaAviso: true,
    vecesRegistro: 1,
  });
  store.contarEventoRecetaGratis(slug, 'registro');
  res.status(201).json({ token: lead.token, nombre, codigo: `RG-${lead.id}` });
});

// Cada página de la receta gratis como imagen, con el nombre y WhatsApp de
// quien la lee encima. Sin token no sale nada.
router.get('/:slug/pagina/:n', async (req, res) => {
  const slug = req.params.slug;
  const p = pagina(slug, req.query.prueba);
  const lead = p && leadPorToken(slug, req.query.t);
  if (!lead) return res.status(403).json({ error: 'Déjanos tu nombre y WhatsApp para leer la receta.' });
  const archivo = (p.paginas || [])[Number(req.params.n) - 1];
  if (!archivo) return res.status(404).end();
  try {
    const png = fs.readFileSync(path.join(DIR_PAGINAS, slug, path.basename(archivo)));
    const final = await marcar(png, `${lead.nombre} · ${lead.whatsapp}`);
    res.set('Cache-Control', 'private, no-store');
    res.type('png').send(final);
  } catch (e) {
    console.error('[receta-gratis] página:', e.message);
    res.status(500).end();
  }
});

// Mensajes de WhatsApp ya escritos: la persona nos escribe primero.
router.get('/:slug/whatsapp/:tipo', (req, res) => {
  const slug = req.params.slug;
  const p = pagina(slug, req.query.prueba);
  const lead = p && leadPorToken(slug, req.query.t);
  if (!p) return res.status(404).end();
  const cod = lead ? ` (${'RG-' + lead.id})` : '';
  const textos = {
    receta: `¡Hola! Quiero que me manden a mi WhatsApp la receta gratis de la ${p.recetaGratis.toLowerCase()} 🕯️${cod}`,
    pago: `¡Hola! Quiero el ebook ${p.ebook} en $${p.precioEbook}. ¿Me pasan las cuentas para transferir?${cod}`,
    paquete: `¡Hola! Quiero el paquete de ${p.tamanoPaquete} ebooks por $${p.precioPaquete} (con ${p.ebook}). ¿Me pasan las cuentas?${cod}`,
    miembro: `¡Hola! Quiero hacerme miembro de Endulcora. ¿Me explican cómo?${cod}`,
  };
  const texto = textos[req.params.tipo];
  if (!texto) return res.status(404).end();
  const evento = { receta: 'clic_whatsapp_receta', pago: 'clic_whatsapp_pago', paquete: 'clic_whatsapp_pago', miembro: 'clic_whatsapp_miembro' }[req.params.tipo];
  store.contarEventoRecetaGratis(slug, evento);
  if (lead) store.updateLeadRecetaGratis(lead.id, { [`whatsapp_${req.params.tipo}At`]: new Date().toISOString() });
  res.redirect(wa(texto));
});

router.post('/:slug/evento', (req, res) => {
  const slug = req.params.slug;
  if (!config()[slug]) return res.status(404).end();
  const ev = String((req.body && req.body.evento) || '');
  if (!EVENTOS.has(ev)) return res.status(400).end();
  store.contarEventoRecetaGratis(slug, ev);
  const lead = leadPorToken(slug, req.body && req.body.t);
  if (lead && ev !== 'visita') store.updateLeadRecetaGratis(lead.id, { [`${ev}At`]: new Date().toISOString() });
  res.json({ ok: true });
});

// Resumen para el admin (contraseña o llave de lectura).
function resumen() {
  const leads = store.getLeadsRecetaGratis();
  const eventos = store.getEventosRecetaGratis();
  const pedidos = (store.getOrders ? store.getOrders() : []).filter((o) => typeof o.campana === 'string' && o.campana.startsWith('receta-gratis'));
  const porSlug = {};
  for (const slug of Object.keys(config())) {
    const ev = {};
    Object.entries(eventos).forEach(([k, v]) => { const [s, , e] = k.split('|'); if (s === slug) ev[e] = (ev[e] || 0) + v; });
    const ped = pedidos.filter((o) => o.campana === `receta-gratis-${slug}`);
    porSlug[slug] = {
      eventos: ev,
      registros: leads.filter((l) => l.slug === slug).length,
      pedidos: ped.length,
      pagados: ped.filter((o) => o.estado === 'aprobado').length,
      vendido: ped.filter((o) => o.estado === 'aprobado').reduce((s, o) => s + Number(o.total || 0), 0),
    };
  }
  return { porSlug, leads: leads.map(({ token, ...l }) => l) };
}

module.exports = { router, pagina, resumen };
