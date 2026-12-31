// Blog con punto de venta (dic 2026). Cada receta y articulo de la revista
// mensual se vuelve entrada de blog (config/blog-revista-AAAA-MM.json, lo
// arma /mnt/project-files/blog/generador). Las entradas se siembran como
// borrador con su hora de publicacion (2 al dia) y salen solas a esa hora.
// Cada entrada vende algo: taller (cierra en WhatsApp), ebook o membresia, e
// invita a descargar la revista registrandose (base de datos + ficha 360).
const fs = require('fs');
const path = require('path');
const store = require('./store');

const WHATSAPP = '5215575933916';
const normal = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Correcciones a entradas ya sembradas (config/blog-ajustes.json).
function ajustes() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'blog-ajustes.json'), 'utf8')); }
  catch (e) { return { ocultar: [], reemplazos: {} }; }
}
const AJUSTES = ajustes();
function corregir(post, texto) {
  let t = String(texto || '');
  for (const [buscar, poner] of (AJUSTES.reemplazos || {})[post.slug] || []) t = t.split(buscar).join(poner);
  return t;
}

function visible(post) {
  if (!post) return false;
  if ((AJUSTES.ocultar || []).includes(post.slug)) return false;
  if (post.publicado) return true;
  return !!(post.publicarEn && Date.parse(post.publicarEn) <= Date.now());
}

function sembrar() {
  const dir = path.join(__dirname, '..', 'config');
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter((f) => /^blog-revista-\d{4}-\d{2}\.json$/.test(f)); } catch (e) { return; }
  archivos.forEach((f) => {
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { console.error('[blog] no se pudo leer', f, e.message); return; }
    (cfg.entradas || []).forEach((e) => {
      if (store.getBlogPostBySlug(e.slug)) return; // ya sembrada: lo que se cambie en /admin manda
      store.addBlogPost({
        titulo: e.titulo, slug: e.slug, resumen: e.resumen || '', contenido: e.contenido || '', imagen: e.imagen || '',
        categoria: e.categoria || '', chips: e.chips || [], ventas: e.ventas || [], publicarEn: e.publicarEn || null,
        revista: cfg.revista || '', formato: 'html', publicado: false,
      });
    });
  });
}

function wa(texto) {
  return `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(texto)}`;
}

// Convierte { tipo, ref } en un recuadro listo para pintar.
function resolverVenta(v, post) {
  if (!v || !v.tipo) return null;
  if (v.tipo === 'ebook') {
    const p = store.getProducts().find((x) => x.categoria === 'ebook' && normal(x.titulo) === normal(v.ref));
    if (!p) return null;
    return {
      tipo: 'ebook', etiqueta: 'EBOOK · MÁS DE 50 RECETAS', titulo: `Ebook ${p.titulo}`,
      texto: 'La receta completa y el modelo de negocio para venderla, junto con más de 50 recetas.',
      boton: `Ver el ebook · $${Number(p.precio) || 150}`, link: `/ebooks/${p.slug}`, imagen: p.imagen || '',
    };
  }
  if (v.tipo === 'taller') {
    const tema = v.ref || post.titulo;
    return {
      tipo: 'taller', etiqueta: 'ESTO SE PRACTICA EN EL TALLER', titulo: v.ref ? `Taller de ${v.ref}` : 'Talleres presenciales',
      texto: 'Lo haces con el chef en Nativitas o División y te llevas lo que preparas. Pregunta las fechas por WhatsApp.',
      boton: 'Quiero este taller', link: wa(`Hola, vi «${post.titulo}» en el blog de Endulcora y quiero información del taller${v.ref ? ` de ${tema}` : ''}.`),
    };
  }
  if (v.tipo === 'membresia') {
    return {
      tipo: 'membresia', etiqueta: 'MEMBRESÍA ENDULCORA', titulo: 'Todo Endulcora por $100 al mes',
      texto: 'Reto 30 días para vender desde casa, recetario y revista del mes, 1 ebook nuevo al mes y calculadora de costos. Desde $100 al mes.',
      boton: 'Hazte miembro', link: '/membresia',
    };
  }
  return null;
}

function relacionadas(post, n = 3) {
  const todas = store.getBlogPosts().filter((p) => visible(p) && p.id !== post.id);
  const misma = todas.filter((p) => p.categoria && p.categoria === post.categoria);
  const resto = todas.filter((p) => !misma.includes(p));
  return [...misma, ...resto].slice(0, n).map((p) => ({ titulo: p.titulo, slug: p.slug, imagen: p.imagen }));
}

function publica(post, { completa } = {}) {
  const base = {
    id: post.id, titulo: post.titulo, slug: post.slug, resumen: post.resumen, imagen: post.imagen,
    categoria: post.categoria || '', chips: post.chips || [], reacciones: post.reacciones || {},
    fecha: post.publicarEn && !post.publicado ? post.publicarEn : post.createdAt,
  };
  if (!completa) return base;
  return {
    ...base, contenido: corregir(post, post.contenido), formato: post.formato || 'texto', revista: post.revista || '',
    ventas: (post.ventas || []).map((v) => resolverVenta(v, post)).filter(Boolean),
    relacionadas: relacionadas(post),
  };
}

module.exports = { visible, sembrar, publica, resolverVenta, wa };
