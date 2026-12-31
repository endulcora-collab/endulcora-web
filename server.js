require('dotenv').config();

const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieSession = require('cookie-session');
const rateLimit = require('express-rate-limit');
const QRCode = require('qrcode');

const { UPLOAD_DIR, SITE_URL } = require('./src/config');
const store = require('./src/store');
const apiRoutes = require('./src/routes/api');
const adminRoutes = require('./src/routes/admin');
const checkoutRoutes = require('./src/routes/checkout');
const authRoutes = require('./src/routes/auth');
const asistenteRoutes = require('./src/routes/asistente');
const googleAdsRoutes = require('./src/routes/googleAds');
const reporteVentasRoutes = require('./src/routes/reporteVentas');
const membresiaRoutes = require('./src/routes/membresia');
const leventSyncRoutes = require('./src/routes/leventSync');
const lexRoutes = require('./src/routes/lex');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
console.log(`[uploads] Los archivos subidos se guardan en: ${UPLOAD_DIR}`);
if (process.env.NODE_ENV === 'production' && !UPLOAD_DIR.startsWith('/data')) {
  console.error(
    `[uploads] AVISO: en produccion, UPLOAD_DIR deberia vivir dentro de /data (el Volume de Railway) para sobrevivir a cada despliegue. ` +
    `Ruta actual: ${UPLOAD_DIR}. Revisa la variable DATA_DIR en Railway (debe ser "/data", sin ruta relativa) o las imagenes que se suban se perderan en el proximo deploy.`
  );
}

const app = express();
app.set('trust proxy', 1);

// Tailwind (CDN) y los scripts inline del sitio original necesitan CSP relajado.
// referrerPolicy se relaja de "no-referrer" (default de helmet) a
// "strict-origin-when-cross-origin": sigue sin mandar la URL completa a
// otros sitios, pero manda el origen (https://www.endulcora.com), que
// YouTube necesita para autorizar la reproducción de videos no listados
// incrustados (sin esto tira el Error 153).
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

app.use(
  cookieSession({
    name: 'endulcora_session',
    secret: process.env.SESSION_SECRET || 'cambia-esta-clave-en-las-variables-de-entorno',
    maxAge: 12 * 60 * 60 * 1000,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  })
);

// Sesion aparte para el portal de Lex: mismo mecanismo que la de /admin,
// pero dura meses en vez de horas — es un codigo corto, no una
// contraseña, y se espera que la computadora lo recuerde solo (ver
// src/authLex.js).
app.use(
  '/lex',
  cookieSession({
    name: 'endulcora_lex_session',
    secret: process.env.SESSION_SECRET || 'cambia-esta-clave-en-las-variables-de-entorno',
    maxAge: 180 * 24 * 60 * 60 * 1000,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  })
);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
});
app.use('/admin/login', loginLimiter);

const clienteAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
});
app.use('/api/auth/login', clienteAuthLimiter);
app.use('/api/auth/register', clienteAuthLimiter);

const checkoutLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de compra. Intenta de nuevo en unos minutos.' },
});
app.use('/api/checkout/preference', checkoutLimiter);
app.use('/api/checkout/buen-fin', checkoutLimiter);
app.use('/api/checkout/elige-ebooks', checkoutLimiter);
// Contador del embudo de /elige-tus-ebooks: pocos eventos por visita.
app.use(['/api/blog/revista', '/api/blog/:slug/clic'], rateLimit({ windowMs: 10 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));
app.use('/api/encuesta', rateLimit({ windowMs: 10 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false }));
app.use('/api/elige-ebooks/evento', rateLimit({ windowMs: 10 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false }));
// Tambien pide la contraseña de la cuenta: mismo limite que el login.
app.use('/api/checkout/acceso-anticipado', clienteAuthLimiter);

const newsletterLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
});
app.use('/api/newsletter/suscribir', newsletterLimiter);

const inscripcionTallerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
});
app.use('/api/inscripcion-taller', inscripcionTallerLimiter);

const registroQrLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
});
app.use('/api/registro', registroQrLimiter);

const claseGratisLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
});
app.use('/api/clase-gratis/registro', claseGratisLimiter);

const asistenteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas preguntas seguidas. Espera unos minutos.' },
});
app.use('/api/asistente/chat', asistenteLimiter);

const comunidadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Escribiste muchos mensajes muy rápido. Espera unos minutos.' },
});
app.use('/api/comunidad/publicaciones', (req, res, next) => (req.method === 'POST' && req.path.endsWith('/mensajes') ? comunidadLimiter(req, res, next) : next()));

// Panel de Google Ads: protegido por token propio (GOOGLE_ADS_ADMIN_TOKEN) y
// limitado, porque desde ahi se pueden crear cuentas y mover conversiones.
const googleAdsLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones al panel de Google Ads. Espera unos minutos.' },
});
app.use('/api/google-ads', googleAdsLimiter, googleAdsRoutes);

// Lectura de ventas e inscripciones para decidir presupuesto de anuncios:
// protegida por su propio token (REPORTE_VENTAS_TOKEN), solo lectura y sin
// datos personales. Limitada igual que el resto de lo que lleva token.
const reporteVentasLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones al reporte de ventas. Espera unos minutos.' },
});
app.use('/api/reporte', reporteVentasLimiter, reporteVentasRoutes);

// Sincronizacion con la base de datos general de Levent: protegida por su
// propio token y limitada, porque expone contactos aunque sean pocos campos.
const leventSyncLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones de sincronizacion. Espera unos minutos.' },
});
app.use('/api/levent-sync', leventSyncLimiter, leventSyncRoutes);

// Secciones retiradas (Manuel, 16 nov 2026: Blog, Galeria y Comunidad
// llevaban semanas sin uso). Los links viejos regresan al inicio. Sus datos
// siguen guardados en la base por si algun dia se quieren recuperar.
app.get(/^\/(galeria|comunidad)(\.html|\/.*)?$/, (req, res) => res.redirect(301, '/'));
// Miniaturas (22 nov 2026): /uploads/foto.jpg?w=480 sirve una copia chica
// (se genera una vez y se guarda en uploads/_mini). Las portadas de eBooks
// pesaban ~3 MB y la sala en vivo bajaba casi 40 MB en el celular.
app.get('/uploads/:archivo', require('./src/miniaturas')(UPLOAD_DIR));
// Los archivos de pago (eBooks, anexos, paquetes, recetarios) no se sirven
// por /uploads: solo por la descarga del pedido o la membresia.
app.use('/uploads', (req, res, next) => {
  const nombre = path.basename(decodeURIComponent(req.path || ''));
  // 21 dic 2026: ningun documento (PDF, ZIP, Excel, HTML) sale por /uploads,
  // aunque su producto se haya borrado o cambiado de archivo (el PDF viejo de
  // Velas seguia abierto). Los documentos solo salen por sus rutas con permiso.
  if (!/\.(jpe?g|png|webp|gif|svg|avif|mp4|webm|mov)$/i.test(nombre)) return res.status(404).send('No encontrado.');
  next();
});
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d' }));
// El contenido de /api cambia en cualquier momento desde /admin (precios,
// productos, disponibilidad...), asi que nunca debe quedar en cache de
// navegador, proxy o CDN intermedio.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api/checkout', checkoutRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/asistente', asistenteRoutes);
app.use('/api/membresia/reto', require('./src/routes/reto'));
app.use('/api/clases-grabadas', require('./src/routes/clasesGrabadas'));
app.get('/clases-grabadas', (req, res) => res.sendFile(path.join(__dirname, 'public', 'clases-grabadas.html')));
app.get('/clases-grabadas/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'clase-grabada.html')));
app.use('/api/membresia', membresiaRoutes);
// Encuesta de satisfacción de talleres (src/opinionTaller.js).
app.use('/api/opinion', rateLimit({ windowMs: 10 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false }), require('./src/opinionTaller').router);
app.get('/carrito', (req, res) => { res.set('X-Robots-Tag', 'noindex'); res.sendFile(path.join(__dirname, 'public', 'carrito.html')); });
app.get('/opinion', (req, res) => { res.set('X-Robots-Tag', 'noindex'); res.sendFile(path.join(__dirname, 'public', 'opinion.html')); });
// Página «Lee gratis la receta» (src/recetaGratis.js). Sin publicar solo se
// ve con ?prueba=<RECETA_GRATIS_PRUEBA>.
app.use('/api/receta-gratis', rateLimit({ windowMs: 10 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false }), require('./src/recetaGratis').router);
app.get('/receta-gratis/:slug', (req, res) => {
  if (!require('./src/recetaGratis').pagina(req.params.slug, req.query.prueba)) return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'), (e) => e && res.end());
  res.set('X-Robots-Tag', 'noindex');
  res.sendFile(path.join(__dirname, 'public', 'receta-gratis.html'));
});
// App de Endulcora: notificaciones push (src/push.js).
const push = require('./src/push');
const rastreoCorreo = require('./src/rastreoCorreo');
rastreoCorreo.rutas(app);
rastreoCorreo.init().catch((e) => console.error('[rastreo] init', e.message));
app.get('/api/push/clave', (req, res) => res.json({ clave: push.clavePublica() }));
app.post('/api/push/suscribir', express.json({ limit: '10kb' }), async (req, res) => {
  try {
    await push.suscribir(req.body && req.body.subscription, { userId: req.session && req.session.userId, plataforma: req.body && req.body.plataforma });
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: 'No se pudieron activar los avisos.' }); }
});
// Conteo de la app: solo sumas por día, sin guardar quién es.
app.post('/api/app/evento', rateLimit({ windowMs: 10 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false }), express.json({ limit: '1kb' }), async (req, res) => {
  try { await push.contarApp(req.body && req.body.tipo, req.body && req.body.plataforma); } catch (e) {}
  res.json({ ok: true });
});
app.post('/api/push/baja', express.json({ limit: '10kb' }), async (req, res) => {
  try { await push.baja(String((req.body && req.body.endpoint) || '')); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: 'No se pudo.' }); }
});
app.post('/api/push/abierta', express.json({ limit: '2kb' }), async (req, res) => {
  try { await push.marcarAbierta(req.body && req.body.envio); } catch (e) {}
  res.json({ ok: true });
});
app.use('/api', apiRoutes);
// El panel de /admin (HTML y JS incluidos) cambia seguido con cada deploy;
// sin esto el navegador puede seguir mostrando una version vieja de la
// pagina despues de un deploy (ej. numeros de cupo desactualizados) hasta
// que alguien haga un refresh forzado.
app.use('/admin', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/admin', adminRoutes);
app.use('/lex', lexRoutes);

// Pagina propia por producto (ej. /ebooks/velas-comestibles, /anexos/costeo):
// se sirve la misma plantilla para cualquier slug, pero se inyectan las
// etiquetas de meta/Open Graph en el servidor (con los datos reales del
// producto) para que se vean bien las vistas previas al compartir o anunciar.
const escaparHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CATEGORIA_POR_PREFIJO = { ebooks: 'ebook', anexos: 'anexo', recetarios: 'recetario' };

function servirPaginaProducto(prefijo) {
  return (req, res) => {
    const producto = store.getProductBySlug(req.params.slug);
    if (!producto || producto.categoria !== CATEGORIA_POR_PREFIJO[prefijo]) {
      return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
    }
    // Producto retirado de la venta: su link manda al que lo reemplaza.
    if (producto.retiradoA) {
      const nuevo = store.getProduct(producto.retiradoA);
      if (nuevo && nuevo.slug) return res.redirect(301, `/ebooks/${nuevo.slug}`);
    }
    let html;
    try {
      html = fs.readFileSync(path.join(__dirname, 'public', 'producto.html'), 'utf8');
    } catch (e) {
      return res.status(500).send('No se pudo cargar la pagina del producto.');
    }
    const titulo = producto.titulo || 'Producto';
    const descripcion = (producto.descripcionCorta || producto.subtitulo || 'Producto de Endulcora, Estudio Gastronómico.').slice(0, 300);
    const imagen = producto.imagen
      ? (producto.imagen.startsWith('http') ? producto.imagen : `${SITE_URL}${producto.imagen}`)
      : `${SITE_URL}/og-image.png`;
    const url = `${SITE_URL}/${prefijo}/${producto.slug}`;
    html = html
      .replace(/__TITULO__/g, escaparHtml(titulo))
      .replace(/__DESCRIPCION__/g, escaparHtml(descripcion))
      .replace(/__IMAGEN__/g, escaparHtml(imagen))
      .replace(/__URL__/g, escaparHtml(url));
    res.send(html);
  };
}

app.get('/ebooks/:slug', servirPaginaProducto('ebooks'));
app.get('/anexos/:slug', servirPaginaProducto('anexos'));
app.get('/recetarios/:slug', servirPaginaProducto('recetarios'));

// Entrada del blog (ej. /blog/como-templar-chocolate): misma logica que
// servirPaginaProducto, pero para public/blog-post.html.
app.get('/blog/:slug', (req, res) => {
  const post = store.getBlogPostBySlug(req.params.slug);
  if (!require('./src/blogRevista').visible(post)) {
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  let html;
  try {
    html = fs.readFileSync(path.join(__dirname, 'public', 'blog-post.html'), 'utf8');
  } catch (e) {
    return res.status(500).send('No se pudo cargar la entrada del blog.');
  }
  const titulo = post.titulo || 'Blog';
  const descripcion = (post.resumen || 'Recetas y consejos de Endulcora, Estudio Gastronómico.').slice(0, 300);
  const imagen = post.imagen
    ? (post.imagen.startsWith('http') ? post.imagen : `${SITE_URL}${post.imagen}`)
    : `${SITE_URL}/og-image.png`;
  const url = `${SITE_URL}/blog/${post.slug}`;
  // Origen de la visita: utm_source del link (historias, comunidad, etc.).
  // Los robots de vista previa (WhatsApp, Facebook) no cuentan como visita.
  if (!/bot|crawler|spider|facebookexternalhit|whatsapp|telegram|preview/i.test(req.get('user-agent') || '')) {
    store.contarBlog(post.slug, 'vista', String(req.query.utm_source || '') || (req.get('referer') ? 'referido' : 'directo'));
  }
  html = html
    .replace(/__TITULO__/g, escaparHtml(titulo))
    .replace(/__DESCRIPCION__/g, escaparHtml(descripcion))
    .replace(/__IMAGEN__/g, escaparHtml(imagen))
    .replace(/__URL__/g, escaparHtml(url));
  res.send(html);
});

// Revista vigente: la N.º 03 de enero sale sola el lunes 28 dic 2026 a las 10:00 (CDMX).
const REVISTA_ENERO_DESDE = Date.parse('2026-12-28T10:00:00-06:00');
function revistaEsEnero() { return Date.now() >= REVISTA_ENERO_DESDE; }
function enviarPaginaRevista(res, archivo) {
  const ruta = path.join(__dirname, 'public', archivo);
  if (!revistaEsEnero()) return res.sendFile(ruta);
  let html = require('fs').readFileSync(ruta, 'utf8');
  html = html.replace(/revista de diciembre/gi, 'revista de enero')
    .replace(/Revista Endulcora de diciembre/g, 'Revista Endulcora de enero')
    .replace(/recetas de Navidad/g, 'Rosca de Reyes, tamales de la Candelaria')
    .replace(/ideas para vender esta Navidad/g, 'ideas para vender en enero')
    .replace(/N\.º 02 · Diciembre 2026/g, 'N.º 03 · Enero 2027')
    .replace(/\/blog\/2026-12\/RevistaDic26_Portada_v1\.webp/g, '/blog/2027-01/RevistaEne27_Portada_v1.webp')
    .replace(/\/blog\/2026-12\/CakeRoll_foto41_v1\.webp/g, '/blog/2027-01/RevEne27_Rosca_12.webp')
    .replace(/\/blog\/2026-12\/PavosNavidenos_foto23_v1\.webp/g, '/blog/2027-01/ENE27_TamalesDulces.webp')
    .replace(/\/blog\/2026-12\/F1_casa_terminada\.webp/g, '/blog/2027-01/ENE27_Keto.webp')
    .replace(/\/img\/og-revista-diciembre\.jpg/g, '/blog/2027-01/RevistaEne27_Portada_v1.webp')
    .replace(/En este número:[^<]*/, 'En este número: la Rosca de Reyes (historia, receta casera y 5 variantes para vender), tamales y atole de la Candelaria, cómo vender en la cuesta de enero, ensaladas y aderezos, repostería keto, coctelería, el Reto de Velas, tendencias 2027 y la agenda de talleres de enero y febrero.');
  res.type('html').send(html);
}

app.get('/revista/desbloquear', (req, res) => res.sendFile(path.join(__dirname, 'public', 'revista-desbloquear.html')));
app.get(['/revista', '/revista-gratis'], (req, res) => {
  enviarPaginaRevista(res, 'revista.html');
});

app.get('/blog', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'blog.html'));
});

// Paginas de catalogo, propias y separadas de la pagina principal (para
// anunciar sin que la gente tenga que bajar por todo el sitio). Los
// /ebooks-<apartado> son los apartados en los que se divide el catalogo de
// eBooks (administrables desde /admin, ver store.getApartadosEbooks) --
// esta ruta acepta cualquier slug (letras/numeros/guiones) para que un
// apartado nuevo funcione sin tener que tocar codigo ni volver a hacer
// deploy; si el slug no existe de verdad, categoria.html lo resuelve como
// "Tienda" (mismo fallback que ya tenia para cualquier otra ruta rara).
// /ebooks de entrada es el mosaico para elegir uno, no el listado completo.
app.get(['/tienda', '/ebooks', '/anexos', '/recetarios', /^\/ebooks-[a-z0-9]+(?:-[a-z0-9]+)*$/], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'categoria.html'));
});

// Página de links para las bios (IG, TikTok, FB) con clics medidos.
const LINKS_BIO = {
  whatsapp: 'https://wa.me/5215575933916?text=' + encodeURIComponent('Hola, vengo de sus redes y quiero información.'),
  talleres: '/calendario?utm_source=bio&utm_medium=links',
  ebooks: '/elige-tus-ebooks?utm_source=bio&utm_medium=links',
  blog: '/blog?utm_source=bio&utm_medium=links',
  revista: '/encuesta?utm_source=bio&utm_medium=links',
  membresia: '/membresia?utm_source=bio&utm_medium=links',
  app: '/descargar-app?utm_source=bio&utm_medium=links',
};
app.get(['/links', '/link'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'links.html'));
});
app.get('/l/:clave', (req, res) => {
  const destino = LINKS_BIO[req.params.clave];
  if (!destino) return res.redirect('/links');
  try { store.registrarClicLink(req.params.clave); } catch (e) { /* sin base: igual redirige */ }
  res.redirect(302, destino);
});

app.get('/calendario', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'calendario.html'));
});

// Confirmar lugar en la clase gratis (control de aforo): el link personal
// del correo trae ?id=&token=, el link compartido en el grupo de WhatsApp
// no trae nada y la misma pagina muestra el formulario de "escribe tu
// correo" en su lugar.
app.get('/confirmar-clase', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'confirmar-clase.html'));
});

// Reseña sin cuenta desde el correo de gracias del taller (link personal).
const correosTaller = require('./src/correosTaller');
app.get('/resena', (req, res) => {
  const ins = correosTaller.inscripcionConToken(req.query.i, req.query.t);
  if (!ins) return res.status(404).send('Este enlace ya no es válido. Escríbenos por WhatsApp y te ayudamos.');
  res.set('Cache-Control', 'no-store').type('html').send(correosTaller.paginaResena(ins));
});
app.post('/resena', express.urlencoded({ extended: false }), (req, res) => {
  const ins = correosTaller.inscripcionConToken(req.query.i, req.query.t);
  if (!ins) return res.status(404).send('Este enlace ya no es válido. Escríbenos por WhatsApp y te ayudamos.');
  const r = correosTaller.guardarResena(ins, req.body || {});
  res.set('Cache-Control', 'no-store').type('html').send(correosTaller.paginaResena(correosTaller.inscripcionConToken(req.query.i, req.query.t), r.error ? { error: r.error } : { enviada: true }));
});

// Promocion "El Buen Fin llego antes": pagina exclusiva para la comunidad
// (sin link en el menu).
app.get('/buen-fin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'buen-fin.html'));
});

// Encuesta del emprendedor (regalo: 1 eBook). Ver guardarEncuestaEmprendedor.
app.get(['/encuesta', '/encuesta-emprendedor'], (req, res) => {
  enviarPaginaRevista(res, 'encuesta.html');
});

// Revista de diciembre de regalo por contestar la encuesta.
// Regla (21 dic 2026): la revista solo se descarga con la app instalada y los
// avisos activos (el telefono manda su suscripcion en ?ep=) o siendo miembro.
// Si no, pasa a la pagina que explica como bajar la app y activar avisos.
app.get('/encuesta/revista/:token', async (req, res) => {
  if (!store.tokenRevistaValido(req.params.token)) return res.status(404).send('Enlace no válido.');
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  const miembro = !!(usuario && usuario.membresiaEstado === 'activa');
  let conApp = false;
  try { conApp = await require('./src/push').suscripcionActiva(req.query.ep); } catch (_) { conApp = false; }
  if (!miembro && !conApp) return res.redirect(302, '/revista/desbloquear?t=' + encodeURIComponent(req.params.token));
  require('./src/push').contarDescarga(conApp ? 'app' : 'miembro').catch(() => {});
  if (revistaEsEnero()) return res.download(path.join(__dirname, 'seed-archivos', 'revista-mensual', 'Endulcora_Revista_N03_Enero2027.pdf'), 'Endulcora_Revista_Enero_2027.pdf');
  res.download(path.join(__dirname, 'seed-archivos', 'revista-mensual', 'Endulcora_Revista_N02_Diciembre2026.pdf'), 'Endulcora_Revista_Diciembre_2026.pdf');
});

// Revista de regalo a quien activa los avisos de la app (link personal de la notificacion).
app.get('/app/revista/:id/:firma', (req, res) => {
  // Ya no se entrega directo (16 dic 2026): primero registro en /revista.
  res.redirect(302, '/revista?modo=app');
});

// Elige tus eBooks: 1 por $150 o 5 por $500 (ver src/eligeEbooks.js).
app.get(['/elige-tus-ebooks', '/paquete-ebooks'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'elige-tus-ebooks.html'));
});

// Acceso anticipado de la master class: link personal del correo.
app.get('/acceso-anticipado', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'acceso-anticipado.html'));
});

// /talleres: mismo calendario que /calendario (filtro por sede), pero desde
// aqui cada sesion con precio configurado lleva a su propia pagina de
// compra (/talleres/<slug>) en lugar de abrir WhatsApp — es la URL pensada
// para los anuncios de Meta.
app.get('/talleres', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'calendario.html'));
});

// /talleres-landing: una sola pagina para todos los anuncios genericos de
// "talleres" (no de uno en especifico). Elige el taller de un menu
// desplegable y, al llenar el formulario, NO manda a pagar de inmediato —
// solo guarda el lead (igual que /talleres/<slug>) y dispara el correo de
// info+pago en paralelo (ver enviarCorreoInfoYPagoTaller en checkout.js).
// El menu se arma solo desde /api/sesiones-taller, que ya trae el
// calendario actualizado por el sincronizador automatico — no hay nada
// que tocar aqui cuando cambien los talleres de la semana.
app.get('/talleres-landing', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'talleres-landing.html'));
});

// Pagina propia por taller (ej. /talleres/pizza-artesanal-nov): foto,
// descripcion, fecha/hora/sede con mapa, precio, cupo y botones de compra.
// Igual que /ebooks/:slug, se inyectan las etiquetas Open Graph en el
// servidor con los datos reales del taller para que se vean bien las
// vistas previas al anunciar.
app.get('/talleres/:slug', (req, res) => {
  const sesion = store.getSesionTallerPorSlug(req.params.slug);
  if (!sesion || sesion.cancelado) {
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  // Link viejo de una fecha que cambió de nombre: manda al link nuevo.
  if (sesion.slug !== req.params.slug) {
    const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    return res.redirect(301, `/talleres/${sesion.slug}${q}`);
  }
  let html;
  try {
    html = fs.readFileSync(path.join(__dirname, 'public', 'taller.html'), 'utf8');
  } catch (e) {
    return res.status(500).send('No se pudo cargar la pagina del taller.');
  }
  const titulo = sesion.titulo || 'Taller';
  const descripcion = (sesion.descripcion || 'Taller presencial de Endulcora, Estudio Gastronómico.').slice(0, 300);
  const imagen = sesion.fotoUrl
    ? (sesion.fotoUrl.startsWith('http') ? sesion.fotoUrl : `${SITE_URL}${sesion.fotoUrl}`)
    : `${SITE_URL}/og-image.png`;
  const url = `${SITE_URL}/talleres/${sesion.slug}`;
  html = html
    .replace(/__TITULO__/g, escaparHtml(titulo))
    .replace(/__DESCRIPCION__/g, escaparHtml(descripcion))
    .replace(/__IMAGEN__/g, escaparHtml(imagen))
    .replace(/__URL__/g, escaparHtml(url));
  res.send(html);
});

app.get('/inscripcion-taller', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'inscripcion-taller.html'));
});

app.get('/registro', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'registro.html'));
});

app.get('/clase-gratis', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'clase-gratis.html'));
});

app.get('/clase-gratis-sala', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'clase-gratis-sala.html'));
});

// Imagen del QR que lleva a /registro, lista para bajar y pegar en
// StreamYard u otro programa de transmision. Publica a proposito (no trae
// nada sensible, solo apunta a un formulario publico) para que cualquiera
// que necesite el archivo lo pueda tomar sin entrar a /admin.
let qrRegistroCache = null;
app.get('/qr-registro.png', async (req, res) => {
  try {
    if (!qrRegistroCache) {
      qrRegistroCache = await QRCode.toBuffer(`${SITE_URL}/registro`, { width: 1000, margin: 2 });
    }
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(qrRegistroCache);
  } catch (e) {
    res.status(500).send('No se pudo generar el QR.');
  }
});

// Imagen del QR que lleva a /clase-gratis-sala, para proyectar en pantalla y
// poner en el arte de sala durante la clase gratis en vivo.
let qrClaseGratisSalaCache = null;
app.get('/qr-clase-gratis-sala.png', async (req, res) => {
  try {
    if (!qrClaseGratisSalaCache) {
      qrClaseGratisSalaCache = await QRCode.toBuffer(`${SITE_URL}/clase-gratis-sala`, { width: 1000, margin: 2 });
    }
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(qrClaseGratisSalaCache);
  } catch (e) {
    res.status(500).send('No se pudo generar el QR.');
  }
});

// Imagen del QR que lleva a /clase-gratis, el registro en el sitio — este es
// el que se comparte para que la gente se apunte antes de la clase (no
// confundir con el QR de /clase-gratis-sala, que es para comprar el
// recetario ya adentro, el día de la clase).
let qrClaseGratisCache = null;
app.get('/qr-clase-gratis.png', async (req, res) => {
  try {
    if (!qrClaseGratisCache) {
      qrClaseGratisCache = await QRCode.toBuffer(`${SITE_URL}/clase-gratis`, { width: 1000, margin: 2 });
    }
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(qrClaseGratisCache);
  } catch (e) {
    res.status(500).send('No se pudo generar el QR.');
  }
});

app.get('/galeria', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'galeria.html'));
});

app.get('/app/talleres', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'app-talleres.html'));
});
// Link directo para compartir la app (Comunidad de WhatsApp) y recetario
// de regalo que se descarga desde la app ya instalada (23 nov 2026).
app.get(['/instalar-app', '/descargar-app'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'instalar-app.html'));
});
app.get('/app/regalo', (req, res) => {
  res.download(path.join(__dirname, 'regalos-app', 'recetario-regalo.pdf'), 'Endulcora_Recetario_de_regalo.pdf');
});
app.get('/app', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'app.html'));
});

app.get('/membresia/calculadora', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'calculadora-miembros.html'));
});
app.get('/membresia', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'membresia.html'));
});

// /clases-en-vivo quedo reemplazada por /endulcora-en-vivo (mismo video y
// chat, mas venta de eBooks y membresia en la misma pagina). Se deja un
// redirect permanente para no perder el trafico ya indexado ni los
// enlaces guardados de quien tenia esta URL vieja.
app.get('/clases-en-vivo', (req, res) => {
  res.redirect(301, '/endulcora-en-vivo');
});

app.get('/endulcora-en-vivo', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'endulcora-en-vivo.html'));
});

app.get('/biblioteca-clases', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'biblioteca-clases.html'));
});

app.get('/juego', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'juego.html'));
});

// Baja de la lista de campañas de correo. Sirve el link visible al final de
// cada correo (GET, para que la persona vea la confirmación) y también
// responde a POST: los clientes de correo que soportan "un clic para darse
// de baja" (Gmail, Yahoo) lo hacen con un POST silencioso, sin abrir nada.
function manejarDesuscripcion(req, res) {
  const { id, token } = req.method === 'POST' ? req.body || {} : req.query;
  const item = store.desuscribirContactoCampanaPorToken(id, token);
  if (req.method === 'POST') return res.status(200).end();
  res.set('Content-Type', 'text/html; charset=utf-8');
  if (!item) {
    return res.status(400).send('<!DOCTYPE html><html lang="es-MX"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;max-width:420px;margin:80px auto;text-align:center;color:#1B0720;"><h1>Enlace no válido</h1><p>Este enlace para dejar de recibir correos ya no es válido.</p></body></html>');
  }
  const correoSeguro = String(item.email).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  res.send(`<!DOCTYPE html><html lang="es-MX"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;max-width:420px;margin:80px auto;text-align:center;color:#1B0720;"><h1>Listo</h1><p>${correoSeguro} ya no recibirá correos de Endulcora.</p></body></html>`);
}
app.get('/desuscribir', manejarDesuscripcion);
app.post('/desuscribir', express.urlencoded({ extended: false }), manejarDesuscripcion);

// Baja de la lista del footer (newsletter/lead magnet). Misma logica que la
// de arriba, pero para src/store.js#subscribers (una lista aparte de la de
// campañas masivas importadas en /admin).
function manejarDesuscripcionCorreos(req, res) {
  const { id, token } = req.method === 'POST' ? req.body || {} : req.query;
  const item = store.desuscribirSubscriberPorToken(id, token);
  if (req.method === 'POST') return res.status(200).end();
  res.set('Content-Type', 'text/html; charset=utf-8');
  if (!item) {
    return res.status(400).send('<!DOCTYPE html><html lang="es-MX"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;max-width:420px;margin:80px auto;text-align:center;color:#1B0720;"><h1>Enlace no válido</h1><p>Este enlace para dejar de recibir correos ya no es válido.</p></body></html>');
  }
  const correoSeguro = String(item.email).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  res.send(`<!DOCTYPE html><html lang="es-MX"><meta charset="utf-8"><body style="font-family:Arial,sans-serif;max-width:420px;margin:80px auto;text-align:center;color:#1B0720;"><h1>Listo</h1><p>${correoSeguro} ya no recibirá correos de Endulcora.</p></body></html>`);
}
app.get('/desuscribir-correos', manejarDesuscripcionCorreos);
app.post('/desuscribir-correos', express.urlencoded({ extended: false }), manejarDesuscripcionCorreos);

// Secciones que se quedan dentro de la pagina principal, pero con URL propia
// ademas de las anclas #seccion. Sirven la misma index.html; el script del
// cliente hace scroll a la seccion segun la ruta.
app.get(
  ['/calculadora', '/resenas', '/anuncios'],
  (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
);

// Mapa de vuelta de categoria -> prefijo de URL (lo contrario de
// CATEGORIA_POR_PREFIJO, usado en servirPaginaProducto).
const PREFIJO_POR_CATEGORIA = { ebook: 'ebooks', anexo: 'anexos', recetario: 'recetarios' };

// Sitemap generado en cada solicitud (no un archivo estatico) para que
// siempre incluya los productos que existen en este momento — nunca se
// queda desactualizado cuando se agrega o se borra un producto desde
// /admin. Solo incluye productos visibles en el catalogo (los "satelite"
// como Anexo/App/Paquete solo se compran desde la pagina del eBook
// principal, no son una entrada de busqueda pensada para llegar sola) y
// con titulo real (evita listar productos de prueba sin terminar).
app.get('/sitemap.xml', (req, res) => {
  const paginasEstaticas = [
    { loc: '/', prioridad: '1.0', frecuencia: 'weekly' },
    { loc: '/tienda', prioridad: '0.8', frecuencia: 'weekly' },
    { loc: '/ebooks', prioridad: '0.8', frecuencia: 'weekly' },
    { loc: '/elige-tus-ebooks', prioridad: '0.8', frecuencia: 'weekly' },
    ...store.getApartadosEbooks().map((a) => ({ loc: `/ebooks-${a.slug}`, prioridad: '0.7', frecuencia: 'weekly' })),
    { loc: '/anexos', prioridad: '0.8', frecuencia: 'weekly' },
    { loc: '/recetarios', prioridad: '0.8', frecuencia: 'weekly' },
    { loc: '/calendario', prioridad: '0.6', frecuencia: 'weekly' },
    { loc: '/talleres', prioridad: '0.7', frecuencia: 'weekly' },
    { loc: '/inscripcion-taller', prioridad: '0.5', frecuencia: 'weekly' },
    { loc: '/clase-gratis', prioridad: '0.5', frecuencia: 'weekly' },
    { loc: '/membresia', prioridad: '0.6', frecuencia: 'monthly' },
    { loc: '/endulcora-en-vivo', prioridad: '0.6', frecuencia: 'weekly' },
    { loc: '/biblioteca-clases', prioridad: '0.5', frecuencia: 'weekly' },
    { loc: '/juego', prioridad: '0.4', frecuencia: 'monthly' },
    { loc: '/calculadora', prioridad: '0.5', frecuencia: 'monthly' },
    { loc: '/resenas', prioridad: '0.5', frecuencia: 'monthly' },
    { loc: '/anuncios', prioridad: '0.4', frecuencia: 'weekly' },
  ];

  const paginasDeProducto = store.getProducts()
    .filter((p) => !p.ocultoEnCatalogo && p.titulo && p.titulo.trim() && p.slug)
    .map((p) => ({
      loc: `/${PREFIJO_POR_CATEGORIA[p.categoria] || 'ebooks'}/${p.slug}`,
      prioridad: '0.7',
      frecuencia: 'monthly',
    }));

  const paginasDeBlog = store.getBlogPosts(true)
    .filter((p) => p.titulo && p.titulo.trim() && p.slug)
    .map((p) => ({ loc: `/blog/${p.slug}`, prioridad: '0.6', frecuencia: 'monthly' }));

  // Solo talleres futuros con precio ya configurado (los que todavia no
  // tienen precio no tienen una pagina de compra util que anunciar).
  const hoyISO = new Date().toISOString().slice(0, 10);
  const paginasDeTaller = store.getSesionesTaller()
    .filter((s) => !s.cancelado && s.slug && s.fecha >= hoyISO && (parseFloat(String(s.precioTotal || 0).replace(/,/g, '')) || 0) > 0)
    .map((s) => ({ loc: `/talleres/${s.slug}`, prioridad: '0.7', frecuencia: 'daily' }));

  const urls = [...paginasEstaticas, ...paginasDeProducto, ...paginasDeBlog, ...paginasDeTaller]
    .map(({ loc, prioridad, frecuencia }) => `
  <url>
    <loc>${SITE_URL}${loc}</loc>
    <changefreq>${frecuencia}</changefreq>
    <priority>${prioridad}</priority>
  </url>`)
    .join('');

  res.set('Content-Type', 'application/xml');
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}\n</urlset>`);
});

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/healthz', (req, res) => res.status(200).send('ok'));

app.use((req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'public', '404.html'), (err) => {
    if (err) res.status(404).send('Pagina no encontrada');
  });
});

const PORT = process.env.PORT || 3000;
let servidor;
store.init()
  .then(() => {
    try { require('./src/blogRevista').sembrar(); } catch (e) { console.error('[blog] no se pudieron sembrar las entradas:', e.message); }
    servidor = app.listen(PORT, () => {
      console.log(`Endulcora escuchando en el puerto ${PORT}`);
    });
    // Si un deploy o reinicio interrumpio una campaña de correo a la mitad,
    // la retoma automaticamente en vez de dejarla congelada para siempre.
    require('./src/campanas').reanudarCampanasPendientes();
    // La secuencia del lead magnet y el recordatorio de membresia
    // (src/automatizaciones.js) estan pausados a peticion del dueño del
    // sitio: por ahora el solo manda los correos que quiere, a mano. Para
    // reactivarlos, descomentar la siguiente linea.
    // require('./src/automatizaciones').iniciarAutomatizaciones();
    // Recordatorios de talleres pagados (2 dias antes + el mismo dia) y
    // sincronizacion con "Inscritos 2026": esta si se pidio activarla (Fase
    // 4), es independiente del interruptor pausado de arriba. Mientras no
    // haya credenciales de Google Sheets, esa parte simplemente no hace
    // nada (ver src/googleSheets.js) — los recordatorios por correo si
    // corren.
    require('./src/automatizacionesTaller').iniciarAutomatizacionesTaller();
    // Mes de membresia de regalo desde el live: correos a los 15, 3 y 1
    // dias de que termine, y fin del acceso de quien cancelo durante el
    // regalo. Independiente del interruptor pausado de arriba.
    require('./src/automatizaciones').iniciarAutomatizacionRegalos();
    // Revisa cada hora con Mercado Pago los pedidos que siguen pendientes.
    require('./src/revisarPagos').iniciarRevisionAutomatica();
    // Reintenta cada hora los correos de compra que no se pudieron mandar.
    require('./src/entregas').iniciarEntregasAutomaticas();
    // Recordatorios del Buen Fin (3 dias, ultimo dia) y pagos a medias.
    require('./src/recordatoriosBuenFin').iniciarRecordatoriosBuenFin();
    // Promo expres de 24 h a quien no termino de pagar sus eBooks.
    require('./src/eligeEbooks').iniciar();
    // Correos 2 a 6 de la masterclass (plan de ventas).
    require('./src/correosMasterclass').iniciarCorreosMasterclass();
    // Correo 11 (gracias, reseña y ebook) y 13 (boletin de los lunes).
    require('./src/correosTaller').iniciarCorreosTaller();
    require('./src/boletinSemanal').iniciarBoletinSemanal();
    // Quien aparto lugar en un taller y no termino de pagar: dos avisos
    // dentro de las 72 horas que se le guarda el lugar. Se apaga desde
    // /admin con recuperacion_taller_activa.
    require('./src/recuperarPagosTaller').iniciarRecuperacionPagosTaller();
    // Confirmacion de lugar de la clase gratis (control de aforo con tope
    // de cupo) y sus recordatorios a quien ya confirmo.
    require('./src/confirmacionClaseGratis').iniciarAutomatizacionClaseGratis();
    // App de Endulcora: avisos push automaticos (talleres, clases en vivo,
    // eBooks y nurturing). Se pausan desde /admin > Notificaciones.
    push.iniciar();
  })
  .catch((err) => {
    console.error('No se pudo conectar a la base de datos, el servidor no arranco:', err.message);
    process.exit(1);
  });

// Al apagar el contenedor (ej. redeploy en Railway), espera a que termine de
// guardar en la base de datos antes de salir, para no perder el ultimo cambio.
process.on('SIGTERM', async () => {
  try {
    await store.flush();
  } finally {
    if (servidor) servidor.close(() => process.exit(0));
    else process.exit(0);
  }
});
