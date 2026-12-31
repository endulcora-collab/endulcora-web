const express = require('express');
const path = require('path');
const fs = require('fs');
const store = require('../store');
const { UPLOAD_DIR, GOOGLE_ADS, SITE_URL } = require('../config');
const { requireCliente } = require('./auth');
const { uploadImage, uploadMedia, procesarImagenSubida, ALLOWED_VIDEO } = require('../uploads');
const { enviarCorreoConfirmacionInscripcionTaller, linkAgregarCalendario } = require('../email');
const { sincronizarInscripcionTaller } = require('../automatizacionesTaller');
const acceso = require('../accesoAnticipado');
const promoBuenFin = require('../promoBuenFin');
const origenTrafico = require('../origenTrafico');
const { paginaDescargas } = require('../paginaDescargas');
const entregas = require('../entregas');

const router = express.Router();

// Valida el pais/estado que mandan los formularios de registro (clase
// gratis, video en vivo, talleres): si dice ser de Mexico, el estado tiene
// que ser uno de los 32 validos. Regresa null si todo esta bien, o un
// mensaje de error para responder al cliente.
function errorZonaInvalida(b) {
  if (b.esDeMexico && !store.ESTADOS_MEXICO.includes(b.estado)) {
    return 'Elige tu estado de la lista.';
  }
  if (b.esDeMexico === false && !String(b.pais || '').trim()) {
    return 'Escribe de qué país te registras.';
  }
  return null;
}

// El sitio pregunta aqui que etiquetas de medicion debe cargar, para no tener
// que tocar el HTML cada vez que cambia un ID. Si GOOGLE_ADS_ID esta vacio, el
// sitio simplemente no carga nada de Google.
router.get('/medicion', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json({
    googleAdsId: GOOGLE_ADS.medicionId,
    conversionCompra: GOOGLE_ADS.conversionCompra,
  });
});

router.get('/announcements', (req, res) => {
  res.json(store.getAnnouncements(true));
});

router.get('/media', (req, res) => {
  res.json(store.getMedia().filter((m) => m.estado === 'aprobado'));
});

// Foto que sube un cliente para la galeria (queda pendiente de aprobar).
router.post('/galeria/subir', requireCliente, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const user = store.getUserById(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  if (!req.file) return res.status(400).json({ error: 'Sube una foto.' });
  const item = store.addMediaCliente({
    userId: user.id,
    nombreAutor: user.nombre,
    url: `/uploads/${req.file.filename}`,
    filename: req.file.filename,
    title: (req.body && req.body.titulo) || '',
  });
  res.status(201).json(item);
});

router.get('/galeria/:id/comentarios', (req, res) => {
  const item = store.getMedia().find((m) => m.id === Number(req.params.id));
  if (!item) return res.status(404).json({ error: 'No se encontró esa foto.' });
  res.json(store.getComentariosGaleria(req.params.id));
});

router.post('/galeria/:id/comentarios', requireCliente, (req, res) => {
  const item = store.getMedia().find((m) => m.id === Number(req.params.id));
  if (!item) return res.status(404).json({ error: 'No se encontró esa foto.' });
  const user = store.getUserById(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!texto) return res.status(400).json({ error: 'Escribe un comentario.' });
  if (texto.length > 1000) return res.status(400).json({ error: 'Tu comentario es muy largo (máximo 1000 caracteres).' });
  const comentario = store.addComentarioGaleria({
    mediaId: item.id,
    userId: user.id,
    nombre: user.nombre,
    texto,
    fotoAutor: user.fotoPerfilUrl || '',
  });
  res.status(201).json(comentario);
});

// 27 dic 2026 (la persona): en la página pública la sede Nativitas sale sin
// calle ni número, solo «Nativitas, CDMX». La dirección completa sigue en
// los avisos privados a quien ya apartó (correos y página de gracias).
const NATIVITAS_PUBLICA = 'Nativitas, CDMX';
const esNativitas = (t) => /nativitas/i.test(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
function sedePublica(s) {
  if (!s || !esNativitas(s.nombre)) return s;
  return { ...s, direccion: NATIVITAS_PUBLICA, mapaLink: '' };
}

router.get('/content', (req, res) => {
  const contenido = { ...store.getContent() };
  if (/antonio rodr/i.test(contenido.clasegratis_ubicacion || '')) contenido.clasegratis_ubicacion = `Endulcora ${NATIVITAS_PUBLICA}`;
  // El link para entrar a la clase en vivo y el recetario de regalo solo se
  // mandan tal cual cuando NO hay cobro activo (clases gratis, como hasta
  // ahora). Con el cobro encendido se quitan de aqui — se revelan solo a
  // quien ya pago, desde GET /api/clase-en-vivo — para que nadie se los
  // salte pidiendo esta ruta publica directamente.
  // El recetario de la clase en vivo ya nunca se manda por aqui: es
  // exclusivo para miembros (o se gana con el mes de regalo del live).
  if (contenido.clase_cobro_activo === 'true') {
    res.json({ ...contenido, clase_url: '', clase_recetario_url: '', clase_recetario_nombre: '', clase_youtube_id: '' });
  } else {
    res.json({ ...contenido, clase_recetario_url: '', clase_recetario_nombre: '' });
  }
});

// Cookies de largo plazo (no la sesion de 12h que usa el login) para el
// registro UNICO a la clase en vivo: una vez que alguien llena el
// formulario y confirma que se unio a la comunidad, no se le vuelve a
// pedir en su navegador — ni ese dia, ni en sesiones futuras.
const DOS_ANIOS_MS = 2 * 365 * 24 * 60 * 60 * 1000;
const COOKIE_OPTS_LARGO_PLAZO = {
  maxAge: DOS_ANIOS_MS,
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};
function leerCookie(req, nombre) {
  const header = req.headers.cookie || '';
  for (const parte of header.split(';')) {
    const i = parte.indexOf('=');
    if (i === -1) continue;
    if (parte.slice(0, i).trim() === nombre) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return null;
}

// Regresa si quien hace la peticion tiene acceso a la sesion de clase en
// vivo que toca ahora (gratis, o pagada), y la fecha que la identifica —
// la misma logica que usan /clase-en-vivo y el chat en vivo. Cuando la
// clase no tiene cobro, el acceso ya no es automatico para cualquiera:
// hay que ser miembro activo, o haber completado el registro UNICO (ver
// cookies ev_registrado/ev_comunidad mas arriba).
function accesoClaseEnVivoDeRequest(req) {
  const contenido = store.getContent();
  const requierePago = contenido.clase_cobro_activo === 'true';
  const fecha = store.proximaFechaClaseEnVivo(contenido.clase_dia_semana, contenido.clase_hora, contenido.clase_fecha_especifica);
  const sesionChat = store.claveSesionClaseEnVivo(contenido.clase_youtube_id, fecha);
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  if (requierePago) {
    const acceso = !!(usuario && store.tieneAccesoClaseEnVivo({ fecha, userId: usuario.id }));
    return { acceso, fecha, sesionChat };
  }
  const esMiembroActivo = !!(usuario && usuario.membresiaEstado === 'activa');
  const registroCompleto = leerCookie(req, 'ev_registrado') === '1' && leerCookie(req, 'ev_comunidad') === '1';
  // Compatibilidad con quien ya tenia acceso concedido por el sistema
  // anterior (sesion de 12h amarrada a la fecha de hoy, de antes del
  // registro unico): no se le debe cortar el acceso a medio live solo
  // porque su navegador no alcanzo a pasar por el nuevo flujo de 2 pasos.
  const accesoSesionVieja = req.session && req.session.accesoVideoEnVivoFecha === fecha;
  return { acceso: esMiembroActivo || registroCompleto || accesoSesionVieja, fecha, sesionChat };
}

// ---- Clase en vivo: cobro opcional por sesion ----
router.get('/clase-en-vivo', (req, res) => {
  const contenido = store.getContent();
  const requierePago = contenido.clase_cobro_activo === 'true';
  const fecha = store.proximaFechaClaseEnVivo(contenido.clase_dia_semana, contenido.clase_hora, contenido.clase_fecha_especifica);
  if (!requierePago) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    const esMiembroActivo = !!(usuario && usuario.membresiaEstado === 'activa');
    const registrado = leerCookie(req, 'ev_registrado') === '1';
    const comunidadConfirmada = leerCookie(req, 'ev_comunidad') === '1';
    // Compatibilidad con quien ya tenia acceso concedido por el sistema
    // anterior (ver accesoClaseEnVivoDeRequest arriba) — no se le debe
    // cortar el acceso a medio live.
    const accesoSesionVieja = req.session && req.session.accesoVideoEnVivoFecha === fecha;
    const tieneAcceso = esMiembroActivo || (registrado && comunidadConfirmada) || accesoSesionVieja;
    return res.json({
      requierePago: false,
      requiereRegistro: !esMiembroActivo && !registrado && !accesoSesionVieja,
      requiereComunidad: !esMiembroActivo && registrado && !comunidadConfirmada && !accesoSesionVieja,
      hayVideo: !!contenido.clase_youtube_id || /^https?:\/\//i.test(contenido.clase_url || ''),
      tieneAcceso,
      url: tieneAcceso ? (contenido.clase_url || '') : '',
      youtubeId: tieneAcceso ? (contenido.clase_youtube_id || '') : '',
      // El PDF ya no se expone aqui: el recetario solo se descarga desde
      // /membresia (miembros activos). A quien no es miembro, el boton del
      // live le ofrece el mes de regalo.
      recetarioDisponible: tieneAcceso && !!contenido.clase_recetario_url,
      temas: store.TEMAS_CLASE_GRATIS,
      comunidadLink: contenido.comunidad_whatsapp_link || '',
    });
  }
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  const esMiembroActivo = !!(usuario && usuario.membresiaEstado === 'activa');
  const tieneAcceso = !!(usuario && store.tieneAccesoClaseEnVivo({ fecha, userId: usuario.id }));
  res.json({
    requierePago: true,
    precioNormal: contenido.clase_precio_normal,
    precioMiembro: contenido.clase_precio_miembro,
    esMiembroActivo,
    tieneAcceso,
    url: tieneAcceso ? (contenido.clase_url || '') : '',
    youtubeId: tieneAcceso ? (contenido.clase_youtube_id || '') : '',
    recetarioDisponible: tieneAcceso && !!contenido.clase_recetario_url,
  });
});

// Paso 1 del registro unico para entrar a la clase en vivo cuando no hay
// cobro activo (alternativa extra, junto a pago/membresia — no las
// reemplaza). Guarda el registro para control/campañas y deja la cookie
// "ev_registrado" — falta el paso 2 (confirmar-comunidad) para tener
// acceso de verdad.
router.post('/clase-en-vivo/registro', (req, res) => {
  const contenido = store.getContent();
  if (contenido.clase_cobro_activo === 'true') {
    return res.status(400).json({ error: 'Esta clase no usa registro gratuito en este momento.' });
  }
  const fecha = store.proximaFechaClaseEnVivo(contenido.clase_dia_semana, contenido.clase_hora, contenido.clase_fecha_especifica);
  const b = req.body || {};
  const nombre = String(b.nombre || '').trim();
  const whatsapp = String(b.whatsapp || '').trim();
  const correo = String(b.correo || '').trim();

  if (!nombre) return res.status(400).json({ error: 'Escribe tu nombre completo.' });
  if (!WHATSAPP_RE.test(whatsapp)) return res.status(400).json({ error: 'Escribe un número de WhatsApp válido.' });
  if (!EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido.' });
  if (typeof b.yaTomoTaller !== 'boolean') return res.status(400).json({ error: 'Dinos si ya tomaste un taller con nosotros.' });
  const errorZona = errorZonaInvalida(b);
  if (errorZona) return res.status(400).json({ error: errorZona });
  if (!b.aceptaAvisoPrivacidad) return res.status(400).json({ error: 'Tienes que aceptar el aviso de privacidad para registrarte.' });

  store.addRegistroVideoEnVivo({
    nombre,
    whatsapp,
    correo,
    fecha,
    yaTomoTaller: b.yaTomoTaller,
    interesTemas: Array.isArray(b.interesTemas) ? b.interesTemas : [],
    esDeMexico: b.esDeMexico,
    estado: b.estado,
    pais: b.pais,
    aceptaAvisoPrivacidad: b.aceptaAvisoPrivacidad,
  });

  res.cookie('ev_registrado', '1', COOKIE_OPTS_LARGO_PLAZO);
  res.status(201).json({
    ok: true,
    requiereComunidad: true,
    comunidadLink: contenido.comunidad_whatsapp_link || '',
  });
});

// Paso 2: confirma que ya se unio a la Comunidad Endulcora. Requiere haber
// pasado por el paso 1 (cookie ev_registrado). El correo es opcional —
// solo sirve para marcar el registro correspondiente en el reporte; el
// acceso se concede igual aunque no llegue (ej. alguien que vuelve en otra
// visita ya con ev_registrado pero sin el correo a la mano en el navegador).
router.post('/clase-en-vivo/confirmar-comunidad', (req, res) => {
  if (leerCookie(req, 'ev_registrado') !== '1') {
    return res.status(400).json({ error: 'Primero completa el registro.' });
  }
  const correo = String((req.body && req.body.correo) || '').trim().toLowerCase();
  if (correo) store.confirmarComunidadVideoEnVivo(correo);

  res.cookie('ev_comunidad', '1', COOKIE_OPTS_LARGO_PLAZO);
  const contenido = store.getContent();
  res.json({
    ok: true,
    url: contenido.clase_url || '',
    youtubeId: contenido.clase_youtube_id || '',
    recetarioDisponible: !!contenido.clase_recetario_url,
  });
});

// ---- Chat en vivo de la clase (solo para quien tiene acceso a esa sesion) ----
router.get('/clase-en-vivo/chat', (req, res) => {
  const { acceso, sesionChat } = accesoClaseEnVivoDeRequest(req);
  if (!acceso) return res.status(403).json({ error: 'Necesitas acceso a esta clase para ver el chat.' });
  res.json(store.getChatClaseEnVivo(sesionChat));
});

router.post('/clase-en-vivo/chat', requireCliente, (req, res) => {
  const { acceso, sesionChat } = accesoClaseEnVivoDeRequest(req);
  if (!acceso) return res.status(403).json({ error: 'Necesitas acceso a esta clase para participar en el chat.' });
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!texto) return res.status(400).json({ error: 'Escribe un mensaje.' });
  if (texto.length > 500) return res.status(400).json({ error: 'Tu mensaje es muy largo.' });
  const usuario = store.getUserById(req.session.userId);
  if (!usuario) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  const item = store.addMensajeChatClaseEnVivo({ fecha: sesionChat, userId: usuario.id, nombre: usuario.nombre, texto });
  res.status(201).json(item);
});

// ---- Cuantas personas estan viendo la clase en vivo ahora mismo ----
// Mientras alguien tiene el video abierto, su pagina manda "sigo aqui" cada
// rato con un id propio de esa pestaña. Aqui solo se cuentan los que
// mandaron señal hace poco (se borran los que ya se fueron), y no se guarda
// en el store porque es informacion que solo importa mientras dura la
// sesion en vivo.
const PRESENCIA_CLASE_TIMEOUT_MS = 45 * 1000;
const presenciaClaseEnVivo = new Map(); // sesionChat -> Map(id de pestaña -> ultima señal)

function contarPresenciaClaseEnVivo(fecha) {
  const vistos = presenciaClaseEnVivo.get(fecha);
  if (!vistos) return 0;
  const ahora = Date.now();
  for (const [id, ultimaVez] of vistos) {
    if (ahora - ultimaVez > PRESENCIA_CLASE_TIMEOUT_MS) vistos.delete(id);
  }
  return vistos.size;
}

router.post('/clase-en-vivo/presencia', (req, res) => {
  const { acceso, sesionChat } = accesoClaseEnVivoDeRequest(req);
  if (!acceso) return res.status(403).json({ error: 'Necesitas acceso a esta clase.' });
  const id = String((req.body && req.body.id) || '').trim().slice(0, 100);
  if (id) {
    if (!presenciaClaseEnVivo.has(sesionChat)) presenciaClaseEnVivo.set(sesionChat, new Map());
    presenciaClaseEnVivo.get(sesionChat).set(id, Date.now());
  }
  res.json({ conectados: contarPresenciaClaseEnVivo(sesionChat) });
});

// ---- Blog de recetas gratuitas ----
const PREFIJO_BLOG_POR_CATEGORIA = { ebook: 'ebooks', anexo: 'anexos', recetario: 'recetarios' };
function conProductoRelacionado(post) {
  if (!post.productoRelacionadoId) return { ...post, productoRelacionado: null };
  const producto = store.getProduct(post.productoRelacionadoId);
  if (!producto || producto.ocultoEnCatalogo) return { ...post, productoRelacionado: null };
  return {
    ...post,
    productoRelacionado: {
      titulo: producto.titulo,
      slug: producto.slug,
      prefijo: PREFIJO_BLOG_POR_CATEGORIA[producto.categoria] || 'ebooks',
    },
  };
}

router.get('/blog', (req, res) => {
  const blogRevista = require('../blogRevista');
  res.set('Cache-Control', 'no-store').json(store.getBlogPosts(true).map((p) => blogRevista.publica(p)));
});

router.get('/blog/:slug', (req, res) => {
  const blogRevista = require('../blogRevista');
  const post = store.getBlogPostBySlug(req.params.slug);
  if (!blogRevista.visible(post)) return res.status(404).json({ error: 'No se encontró esa entrada.' });
  res.set('Cache-Control', 'no-store').json({ ...conProductoRelacionado(post), ...blogRevista.publica(post, { completa: true }) });
});

// Clic a un punto de venta de la entrada (taller, ebook, membresia).
router.post('/blog/:slug/clic', (req, res) => {
  store.contarBlog(String(req.params.slug), String((req.body && req.body.tipo) || ''));
  res.json({ ok: true });
});

// Reacciones de lectores: sin cuenta; el navegador recuerda cuáles marcó.
const limitarReacciones = require('express-rate-limit')({ windowMs: 10 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });
router.post('/blog/:slug/reaccion', limitarReacciones, (req, res) => {
  const b = req.body || {};
  const r = store.reaccionarBlog(String(req.params.slug), String(b.r || ''), b.quitar ? -1 : 1);
  if (!r) return res.status(400).json({ error: 'Reacción no válida.' });
  res.json({ ok: true, reacciones: r });
});

// Revista gratis: registro desde una entrada del blog.
router.post('/blog/revista', (req, res) => {
  const b = req.body || {};
  const nombre = String(b.nombre || '').trim();
  const whatsapp = String(b.whatsapp || '').trim();
  const correo = String(b.correo || '').trim();
  if (!nombre) return res.status(400).json({ error: 'Escribe tu nombre.' });
  if (String(whatsapp).replace(/\D/g, '').length < 10) return res.status(400).json({ error: 'Escribe tu WhatsApp a 10 dígitos.' });
  if (!EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido.' });
  const r = store.registrarRevistaBlog({ nombre, whatsapp, correo, entrada: b.entrada, origen: b.origen });
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ ok: true, revista: `/encuesta/revista/${r.revistaToken}` });
});

router.get('/products', (req, res) => {
  // Sin la ruta del archivo de pago: solo se dice si tiene archivo.
  res.json(store.getProducts().map((p) => ({ ...p, archivo: p.archivo ? true : '' })));
});

// Apartados del catalogo de eBooks (/ebooks-<slug>), para el mosaico y el
// filtrado publico en /categoria.html.
router.get('/apartados-ebooks', (req, res) => {
  res.json(store.getApartadosEbooks());
});

router.get('/cursos', (req, res) => {
  res.json(store.getCursos());
});

const PREFIJO_POR_CATEGORIA = { ebook: 'ebooks', anexo: 'anexos', recetario: 'recetarios' };

function resumenProducto(r) {
  return {
    id: r.id,
    slug: r.slug,
    categoria: r.categoria,
    prefijo: PREFIJO_POR_CATEGORIA[r.categoria] || 'ebooks',
    titulo: r.titulo,
    descripcionCorta: r.descripcionCorta,
    precio: r.precio,
    precioMembresia: r.precioMembresia || '',
    imagen: r.imagen,
    esPaquete: !!r.esPaquete,
    boton: r.boton || '',
  };
}

router.get('/productos/:slug', (req, res) => {
  const producto = store.getProductBySlug(req.params.slug);
  if (!producto) return res.status(404).json({ error: 'No encontrado' });
  // No se ofrece nada que no se pueda entregar (ej. un paquete completo
  // cuyo ZIP todavia no se sube).
  const relacionados = (producto.productosRelacionados || [])
    .map((id) => store.getProduct(id))
    .filter((x) => x && !entregas.esAnexoOApp(x) && entregas.sePuedeEntregar(x))
    .map(resumenProducto);
  // Paquetes que incluyen este producto como componente, aunque el paquete
  // no lo tenga ligado desde este lado (se liga una sola vez, del paquete al componente).
  const paquetesQueLoIncluyen = store.getProducts()
    .filter((x) => x.esPaquete && x.id !== producto.id && (x.productosRelacionados || []).includes(producto.id) && entregas.sePuedeEntregar(x))
    .map(resumenProducto);
  res.json({ ...producto, productosRelacionadosInfo: relacionados, paquetesQueLoIncluyen });
});

router.get('/hero-carrusel', (req, res) => {
  res.json(store.getHeroCarrusel());
});

router.get('/sedes', (req, res) => {
  res.json(store.getSedes().map(sedePublica));
});

// Inicio nuevo (26 dic 2026): proximos talleres con sede y horario para el
// carrusel. Solo fechas futuras con lugar, no canceladas, en los proximos 14
// dias. El apartado por WhatsApp es de $200 (los $400 son en la web).
router.get('/inicio/talleres', (req, res) => {
  const ahora = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
  const limite = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const sedes = {};
  store.getSedes().forEach((x) => { sedes[x.id] = x.nombre; });
  const lista = store.getSesionesTaller()
    .filter((s) => !s.cancelado && s.fecha >= ahora && s.fecha <= limite && s.estado !== 'agotado' && s.cupoRestante !== 0)
    .map((s) => {
      const d = store.getSesionTallerPorSlug(s.slug) || s;
      return { slug: s.slug, titulo: s.titulo, fecha: s.fecha, horario: d.horario || '', sede: sedes[s.sedeId] || '', precio: s.precioTotal || d.precioTotal || 0, fotoUrl: d.fotoUrl || '' };
    })
    .sort((a, b) => (a.fecha + a.horario).localeCompare(b.fecha + b.horario))
    .slice(0, 24);
  res.json(lista);
});

router.get('/sesiones-taller', (req, res) => {
  res.json(store.getSesionesTaller(req.query.sedeId).filter((s) => !s.cancelado));
});

// Pagina publica de un taller por slug (/talleres/<slug>): trae tambien el
// nombre, direccion y link de mapa de su sede, para no hacer dos pedidos.
router.get('/talleres/:slug', (req, res) => {
  const sesion = store.getSesionTallerPorSlug(req.params.slug);
  if (!sesion || sesion.cancelado) return res.status(404).json({ error: 'Ese taller ya no está disponible.' });
  const sede = store.getSedes().find((s) => s.id === sesion.sedeId);

  // Otras fechas del MISMO taller (mismo titulo y sede) — varios talleres
  // se anuncian con "jueves o sabado" en una sola imagen, pero cada fecha
  // es su propia pagina/sesion; sin esto, la mitad de quien le da clic al
  // anuncio cae en la fecha que no queria y no tiene forma de cambiarse sin
  // preguntar por WhatsApp. Se ofrecen las que todavia sirven para comprar
  // (no agotadas, no ya pasadas).
  const hoyISO = new Date().toISOString().slice(0, 10);
  const otrasFechas = store.getSesionesTaller(sede ? sede.id : undefined)
    .filter((s) => !s.cancelado && s.id !== sesion.id && s.titulo === sesion.titulo
      && s.fecha >= hoyISO && s.estado !== 'agotado' && s.cupoRestante !== 0)
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .map((s) => ({ slug: s.slug, fecha: s.fecha, horario: s.horario, cupoRestante: s.cupoRestante }));

  // Un solo link de venta por taller, sin importar cuantas fechas tenga: el
  // anuncio siempre manda al slug de la fecha MAS TEMPRANA (el "canonico").
  // Si alguien entra por el slug de otra fecha (un link viejo, o uno que no
  // se actualizo), la pagina lo manda sola al canonico en vez de abrir una
  // segunda pagina de venta para el mismo taller.
  const canonicalSlug = [sesion, ...otrasFechas].sort((a, b) => a.fecha.localeCompare(b.fecha))[0].slug;

  // Club Endulcora: si quien ve la pagina es miembro activo y aun le quedan
  // talleres con descuento en el mes de este taller, se le muestra su precio.
  const contenido = store.getContent();
  const precioMiembro = parseFloat(String(contenido.taller_precio_miembro || 0).replace(/,/g, '')) || 0;
  const limiteMes = parseInt(contenido.taller_miembro_talleres_mes, 10) || 0;
  const userId = req.session && req.session.userId ? req.session.userId : null;
  const usuario = userId ? store.getUserById(userId) : null;
  let miembro = null;
  if (usuario && usuario.membresiaEstado === 'activa' && precioMiembro > 0 && limiteMes > 0) {
    const usados = store.usosDescuentoMiembro(usuario.id, String(sesion.fecha || '').slice(0, 7));
    miembro = { precio: precioMiembro, limite: limiteMes, usados, disponibles: Math.max(0, limiteMes - usados) };
  }

  res.json({
    ...sesion,
    sede: sede ? (({ id, nombre, direccion, mapaLink }) => ({ id, nombre, direccion, mapaLink }))(sedePublica(sede)) : null,
    miembro,
    precioMiembroAnuncio: precioMiembro > 0 && limiteMes > 0 ? precioMiembro : null,
    otrasFechas,
    canonicalSlug,
  });
});

router.get('/resenas', (req, res) => {
  res.json(store.getResenas(true));
});

router.get('/comunidad/publicaciones', (req, res) => {
  res.json(store.getPublicacionesComunidad().filter((p) => p.estado === 'aprobado'));
});

// Publicacion hecha por un cliente (foto o video + descripcion, como una
// red social): queda pendiente de aprobar, no se agrega al feed publico.
router.post('/comunidad/publicaciones', requireCliente, uploadMedia.single('archivo'), procesarImagenSubida, (req, res) => {
  const user = store.getUserById(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!req.file) return res.status(400).json({ error: 'Sube una foto o un video.' });
  if (texto.length > 1000) return res.status(400).json({ error: 'Tu descripción es muy larga (máximo 1000 caracteres).' });

  const esVideo = ALLOWED_VIDEO.includes(req.file.mimetype);
  const item = store.addPublicacionComunidadCliente({
    userId: user.id,
    nombreAutor: user.nombre,
    fotoAutor: user.fotoPerfilUrl || '',
    texto,
    imagen: esVideo ? '' : `/uploads/${req.file.filename}`,
    imagenNombre: esVideo ? null : req.file.filename,
    video: esVideo ? `/uploads/${req.file.filename}` : '',
    videoNombre: esVideo ? req.file.filename : '',
  });
  res.status(201).json(item);
});

router.get('/comunidad/publicaciones/:id/mensajes', (req, res) => {
  const publicacion = store.getPublicacionComunidad(req.params.id);
  if (!publicacion) return res.status(404).json({ error: 'Publicación no encontrada.' });
  res.json(store.getMensajesComunidad(req.params.id));
});

router.post('/comunidad/publicaciones/:id/mensajes', requireCliente, uploadImage.single('imagen'), procesarImagenSubida, (req, res) => {
  const publicacion = store.getPublicacionComunidad(req.params.id);
  if (!publicacion) return res.status(404).json({ error: 'Publicación no encontrada.' });
  const user = store.getUserById(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!texto && !req.file) return res.status(400).json({ error: 'Escribe un comentario o adjunta una foto.' });
  if (texto.length > 1000) return res.status(400).json({ error: 'Tu comentario es muy largo (máximo 1000 caracteres).' });
  const item = store.addMensajeComunidad({
    publicacionId: publicacion.id,
    userId: user.id,
    nombre: user.nombre,
    texto,
    imagen: req.file ? `/uploads/${req.file.filename}` : '',
    imagenNombre: req.file ? req.file.filename : '',
    fotoAutor: user.fotoPerfilUrl || '',
  });
  res.status(201).json(item);
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.post('/newsletter/suscribir', (req, res) => {
  const correo = String((req.body && req.body.email) || '').trim();
  if (!EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido.' });
  // Por ahora solo se guarda en la lista: el envio de correos (receta de
  // regalo, secuencia hacia la membresia) esta pausado a peticion del dueño
  // del sitio — ver src/automatizaciones.js para reactivarlo.
  store.addSubscriber(correo);
  res.status(201).json({ ok: true });
});

// Formulario publico de inscripcion a talleres (replicable en cualquier
// pagina de campaña): guarda el registro completo para control interno y
// alimenta la base de datos general de Levent con los campos de contacto.
//
// El taller, la fecha, la sede y el horario NUNCA se toman de lo que escribe
// quien llena el formulario — siempre se resuelven en el servidor a partir
// de una sesion real del calendario (sesionTallerId), para que: (1) nadie
// pueda inventar una fecha o un taller que no existe, y (2) "Paella",
// "paella" y "PAELLA" nunca se registren como talleres distintos, porque el
// texto lo escribe una sola vez el equipo de Endulcora al armar el
// calendario, no cada persona que se inscribe.
const WHATSAPP_RE = /^[0-9+\s()-]{7,20}$/;
router.post('/inscripcion-taller', async (req, res) => {
  const b = req.body || {};
  const nombre = String(b.nombre || '').trim();
  const whatsapp = String(b.whatsapp || '').trim();
  const correo = String(b.correo || '').trim();
  const sesionTallerId = Number(b.sesionTallerId);

  if (!nombre) return res.status(400).json({ error: 'Escribe tu nombre completo.' });
  if (!WHATSAPP_RE.test(whatsapp)) return res.status(400).json({ error: 'Escribe un número de WhatsApp válido.' });
  if (!EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido.' });
  if (!sesionTallerId) return res.status(400).json({ error: 'Elige el taller al que te inscribes desde el calendario.' });
  // Solo se inscribe quien ya pago su anticipo: se pide el folio del
  // comprobante, que no puede repetirse. Si el anticipo cubre a varias
  // personas, se registran todas en este mismo envio y cada una queda con
  // su parte del monto (p. ej. $2,000 entre 5 = $400 cada una).
  const folioAnticipo = String(b.folioAnticipo || '').trim().slice(0, 60);
  const montoTotal = parseFloat(String(b.montoAnticipo || '').replace(/[^0-9.]/g, ''));
  if (!(montoTotal > 0)) return res.status(400).json({ error: 'Escribe el monto de tu anticipo (solo el número, p. ej. 2000).' });
  if (folioAnticipo.replace(/[^0-9a-z]/gi, '').length < 4) return res.status(400).json({ error: 'Escribe la referencia o el código de rastreo de la transferencia de tu anticipo (viene en tu comprobante). Para inscribirte necesitas haber pagado tu anticipo.' });
  if (store.folioAnticipoUsado(folioAnticipo)) return res.status(400).json({ error: 'Esa referencia ya se usó en otra inscripción. Si pagaste por varias personas, regístralas a todas juntas aquí mismo con «¿Para cuántas personas es tu anticipo?». Si crees que es un error, escríbenos por WhatsApp.' });
  const numPersonas = Math.floor(Number(b.personasAnticipo) || 1);
  if (numPersonas < 1 || numPersonas > 50) return res.status(400).json({ error: 'Escribe para cuántas personas es tu anticipo (1 o más).' });
  const acompanantes = Array.isArray(b.acompanantes) ? b.acompanantes.slice(0, numPersonas - 1) : [];
  if (acompanantes.length !== numPersonas - 1) return res.status(400).json({ error: 'Llena los datos de todas las personas de tu anticipo.' });
  for (let k = 0; k < acompanantes.length; k++) {
    const p = acompanantes[k] || {};
    const n = k + 2;
    if (!String(p.nombre || '').trim()) return res.status(400).json({ error: `Escribe el nombre de la persona ${n}.` });
    if (!WHATSAPP_RE.test(String(p.whatsapp || '').trim())) return res.status(400).json({ error: `Escribe un WhatsApp válido para la persona ${n}.` });
    if (!EMAIL_RE.test(String(p.correo || '').trim())) return res.status(400).json({ error: `Escribe un correo válido para la persona ${n}.` });
  }
  const montoPorPersona = Math.round((montoTotal / numPersonas) * 100) / 100;
  const errorZona = errorZonaInvalida(b);
  if (errorZona) return res.status(400).json({ error: errorZona });
  if (!['si', 'no'].includes(b.recibioPromocion)) return res.status(400).json({ error: 'Dinos si recibiste alguna promoción (sí o no).' });
  if (!b.aceptaAvisoPrivacidad) return res.status(400).json({ error: 'Tienes que aceptar el aviso de privacidad para inscribirte.' });

  const sesion = store.getSesionesTaller().find((s) => s.id === sesionTallerId);
  if (!sesion || sesion.cancelado) return res.status(400).json({ error: 'Ese taller ya no está disponible en el calendario. Elige otro.' });
  if (sesion.fecha && sesion.fecha < new Date().toISOString().slice(0, 10)) {
    return res.status(400).json({ error: 'Ese taller ya se realizó.' });
  }
  if (sesion.estado === 'agotado') return res.status(400).json({ error: 'Ese taller ya está agotado. Elige otra fecha o sede.' });
  const sedeInfo = store.getSedes().find((s) => s.id === sesion.sedeId);

  const personas = [{ nombre, whatsapp, correo }, ...acompanantes.map((p) => ({
    nombre: String(p.nombre).trim(), whatsapp: String(p.whatsapp).trim(), correo: String(p.correo).trim(),
  }))];
  const items = personas.map((persona, k) => store.addInscripcionTaller({
    nombre: persona.nombre,
    whatsapp: persona.whatsapp,
    correo: persona.correo,
    sesionTallerId: sesion.id,
    taller: sesion.titulo,
    fecha: sesion.fecha,
    sede: sedeInfo ? sedeInfo.nombre : '',
    horario: sesion.horario || '',
    montoAnticipo: String(montoPorPersona),
    folioAnticipo,
    personasAnticipo: numPersonas,
    montoTotalAnticipo: String(montoTotal),
    anticipoPagadoPor: k === 0 ? '' : nombre,
    comoSeEntero: b.comoSeEntero,
    preferencias: b.preferencias,
    cumpleDia: b.cumpleDia,
    cumpleMes: b.cumpleMes,
    esDeMexico: b.esDeMexico,
    estado: b.estado,
    pais: b.pais,
    esPrimeraVez: b.esPrimeraVez,
    recibioPromocion: b.recibioPromocion,
    aceptaPromociones: b.aceptaPromociones,
    aceptaAvisoPrivacidad: b.aceptaAvisoPrivacidad,
    // De donde llego de verdad, aparte de lo que haya contestado en
    // "comoSeEntero". Ver src/origenTrafico.js.
    ...origenTrafico.idsDeClic(b),
  }));
  // Quien se inscribe con su folio de transferencia ya pago su anticipo:
  // queda inscrito y pagado en automatico (decision de Manuel, 4 nov 2026).
  items.forEach((it) => store.actualizarPagoInscripcionTaller(it.id, {
    tipoPago: 'anticipo', estadoPago: 'pagado', montoPagado: montoPorPersona, formaPago: 'Transferencia',
  }));

  // Medicion del apartado (Purchase con el mismo event_id en navegador y
  // servidor). El folio no se puede repetir, asi que reenviar el formulario
  // no cuenta doble; quien paga con Mercado Pago no pasa por aqui.
  const eventoApartado = { eventId: `apartado-${items[0].id}`, valor: montoTotal, personas: numPersonas, sesionTallerId: sesion.id };
  res.status(201).json({ ok: true, id: items[0].id, ids: items.map((i) => i.id), evento: eventoApartado });
  require('../metaConversions').enviarApartadoCAPI({
    id: items[0].id, valor: montoTotal, correo, whatsapp, fbp: items[0].fbp, fbc: items[0].fbc,
    ip: req.ip, userAgent: req.get('user-agent'), sesionTallerId: sesion.id, personas: numPersonas,
    sourceUrl: `${SITE_URL}/inscripcion-taller`,
  });

  const contenido = store.getContent();
  for (const item of items) {
  // El correo de confirmacion nunca debe tumbar la inscripcion: la persona
  // ya quedo registrada aunque Resend falle o no este configurado. Se manda
  // despues de responder para no retrasar la confirmacion en pantalla.
  enviarCorreoConfirmacionInscripcionTaller({
    to: item.correo,
    nombre: item.nombre,
    taller: item.taller,
    fecha: item.fecha,
    sede: item.sede,
    horario: item.horario,
    siteUrl: SITE_URL,
    numeroWhatsapp: contenido.whatsapp_numero,
  }).catch((e) => {
    console.error(`[inscripcion-taller] No se pudo mandar el correo de confirmacion a ${item.correo}:`, e.message);
  });

  // Toda inscripcion (pagada o no) se intenta mandar a "Inscritos 2026" de
  // inmediato, para que Lex vea ahi lo mismo que ve en /admin casi en el
  // momento. Si Sheets no esta configurado o falla, no pasa nada grave: el
  // barrido automatico de cada 30 min (ver automatizacionesTaller.js) la
  // vuelve a intentar sola, nunca se pierde.
  sincronizarInscripcionTaller(item).catch((e) => {
    console.error(`[inscripcion-taller] No se pudo sincronizar con Google Sheets la inscripcion ${item.id}:`, e.message);
  });
  }
});

// Formulario corto para el QR de captura (pensado para escanearse desde el
// celular a la mitad de un live en StreamYard): solo nombre, contacto y
// que marca le interesa. Igual que el resto de formularios publicos, la
// base de datos general de Levent solo recibe lo necesario para
// mercadotecnia (ver leventSync.js).
router.post('/registro', (req, res) => {
  const b = req.body || {};
  const nombre = String(b.nombre || '').trim();
  const whatsapp = String(b.whatsapp || '').trim();
  const correo = String(b.correo || '').trim();

  if (!nombre) return res.status(400).json({ error: 'Escribe tu nombre completo.' });
  if (!WHATSAPP_RE.test(whatsapp)) return res.status(400).json({ error: 'Escribe un número de WhatsApp válido.' });
  if (!EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido.' });
  if (!b.aceptaAvisoPrivacidad) return res.status(400).json({ error: 'Tienes que aceptar el aviso de privacidad para registrarte.' });

  const item = store.addRegistroQr({
    nombre,
    whatsapp,
    correo,
    marcaInteres: b.marcaInteres,
    aceptaPromociones: b.aceptaPromociones,
    aceptaAvisoPrivacidad: b.aceptaAvisoPrivacidad,
  });
  res.status(201).json({ ok: true, id: item.id });
});

// ---- Clase gratis en sala (p.ej. Pan de Muerto): registro + horarios.
// El "registro vive en el sitio", no en WhatsApp. Los horarios siempre
// estan abiertos, sin tope de cupo.
function horariosClaseGratis(contenido) {
  const cupo = store.cupoRegistroClaseGratisPorHorario();
  return String(contenido.clasegratis_horarios || '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean)
    .map((horario) => ({
      horario,
      lleno: store.contarRegistrosClaseGratisPorHorario(contenido.clasegratis_fecha, horario) >= cupo,
    }));
}

router.get('/clase-gratis', (req, res) => {
  const contenido = store.getContent();
  const abierto = acceso.registroAbierto(contenido);
  res.json({
    activo: abierto,
    titulo: abierto ? contenido.clasegratis_titulo || '' : '',
    descripcion: contenido.clasegratis_descripcion || '',
    fecha: contenido.clasegratis_fecha || '',
    horarios: horariosClaseGratis(contenido),
    temas: store.TEMAS_CLASE_GRATIS,
    whatsappGrupo: contenido.clasegratis_whatsapp_grupo || '',
    comunidadLink: contenido.comunidad_whatsapp_link || '',
  });
});

router.post('/clase-gratis/registro', (req, res) => {
  const b = req.body || {};
  const contenido = store.getContent();
  if (!acceso.registroAbierto(contenido)) {
    return res.status(400).json({ error: 'El registro para esta clase no está abierto en este momento.' });
  }
  const nombre = String(b.nombre || '').trim();
  const whatsapp = String(b.whatsapp || '').trim();
  const correo = String(b.correo || '').trim();
  const horario = String(b.horario || '').trim();

  if (!nombre) return res.status(400).json({ error: 'Escribe tu nombre completo.' });
  if (!WHATSAPP_RE.test(whatsapp)) return res.status(400).json({ error: 'Escribe un número de WhatsApp válido.' });
  if (!EMAIL_RE.test(correo)) return res.status(400).json({ error: 'Escribe un correo válido.' });
  if (typeof b.yaTomoTaller !== 'boolean') return res.status(400).json({ error: 'Dinos si ya tomaste un taller con nosotros.' });
  const errorZona = errorZonaInvalida(b);
  if (errorZona) return res.status(400).json({ error: errorZona });
  if (!b.aceptaAvisoPrivacidad) return res.status(400).json({ error: 'Tienes que aceptar el aviso de privacidad para registrarte.' });

  const horariosDisponibles = horariosClaseGratis(contenido);
  const elegido = horariosDisponibles.find((h) => h.horario === horario);
  if (!elegido) return res.status(400).json({ error: 'Elige un horario válido.' });
  if (elegido.lleno) return res.status(400).json({ error: 'Ese horario ya está agotado. Elige otro horario.', horarioLleno: true });

  const item = store.addRegistroClaseGratis({
    nombre,
    whatsapp,
    correo,
    fecha: contenido.clasegratis_fecha,
    horario,
    yaTomoTaller: b.yaTomoTaller,
    interesTemas: Array.isArray(b.interesTemas) ? b.interesTemas : [],
    esDeMexico: b.esDeMexico,
    estado: b.estado,
    pais: b.pais,
    aceptaAvisoPrivacidad: b.aceptaAvisoPrivacidad,
  });
  // addRegistroClaseGratis devuelve null si el horario se llenó justo entre
  // la revisión de arriba y este insert (dos personas al mismo tiempo).
  if (!item) return res.status(400).json({ error: 'Ese horario se acaba de llenar. Elige otro horario.', horarioLleno: true });
  // Si el acceso anticipado ya esta abierto (el correo masivo ya salio),
  // quien se registra ahora pasa directo a su pagina personal y recibe su
  // correo de acceso anticipado, para no quedarse fuera del embudo.
  const accesoYaAbierto = acceso.accesoAbierto(contenido);
  res.status(201).json({ ok: true, id: item.id, accesoUrl: accesoYaAbierto ? `/acceso-anticipado?id=${item.id}&token=${item.confirmToken}` : '' });
  // El correo de confirmacion (correo 1 del plan) ya lleva el link de su
  // acceso anticipado cuando esta abierto: no se le manda otro aparte.
  if (accesoYaAbierto) store.marcarRecordatorioClaseGratisEnviado(item.id, 'correoConfirmarEnviado');

  // El correo de confirmacion nunca debe tumbar el registro: la persona ya
  // quedo registrada aunque Resend falle o no este configurado. Se manda
  // despues de responder para no retrasar la confirmacion en pantalla.
  require('../correosMasterclass').mandarConfirmacionRegistro(item, contenido).catch((e) => {
    console.error(`[clase-gratis] No se pudo mandar el correo de confirmacion a ${item.correo}:`, e.message);
  });
});

// Registra si alguien va o no a la clase gratis (control de aforo, tope de
// 100 por horario, se reinicia por horario -- ver store.responderClaseGratis)
// -- dos formas de llegar aqui:
// 1. Desde el correo personal: trae id+token+respuesta (los botones Sí/No
//    de ese correo).
// 2. Desde el link compartido en el grupo de WhatsApp: trae correo (la
//    persona lo escribe en la pagina publica /confirmar-clase) -- siempre
//    cuenta como "Sí", ya que no tiene botones.
router.post('/clase-gratis/confirmar', (req, res) => {
  const b = req.body || {};
  let registro = null;
  if (b.id && b.token) {
    registro = store.getRegistroClaseGratisPorToken(b.id, b.token);
  } else if (b.correo) {
    registro = store.buscarRegistroClaseGratisActivo(String(b.correo).trim());
  }
  if (!registro) {
    return res.status(404).json({ error: 'No encontramos tu registro. Revisa que el correo sea el mismo con el que te registraste.' });
  }
  const respuesta = b.respuesta === 'no' ? 'no' : 'si';
  // Ya no hay ficha gratis: decir "Sí" lleva al acceso anticipado. Con el
  // link personal (id+token) se le manda directo a su pagina; con el link
  // compartido (solo escribe su correo) se le manda su link por correo, para
  // que nadie entre a la pagina de otra persona.
  if (respuesta === 'si' && registro.fecha === store.getContent().clasegratis_fecha) {
    const contenidoActual = store.getContent();
    if (registro.accesoEstado === 'pagado' || acceso.accesoAbierto(contenidoActual)) {
      if (b.id && b.token) {
        return res.json({ resultado: 'accesoAnticipado', accesoUrl: `/acceso-anticipado?id=${registro.id}&token=${registro.confirmToken}` });
      }
      require('../confirmacionClaseGratis').mandarCorreoAcceso(registro, contenidoActual).catch((e) => {
        console.error(`[acceso-anticipado] No se pudo reenviar el link a ${registro.correo}:`, e.message);
      });
      return res.json({ resultado: 'linkEnviado', nombre: registro.nombre });
    }
    return res.json({ resultado: 'accesoCerrado', nombre: registro.nombre });
  }
  const { item, resultado } = store.responderClaseGratis(registro.id, respuesta);
  const contenido = store.getContent();
  const vaAVenir = resultado === 'confirmado' || resultado === 'yaConfirmado';
  const calendarLink = vaAVenir
    ? linkAgregarCalendario({
        titulo: 'Clase gratis Endulcora — Pan de muerto',
        fecha: item.fecha,
        horario: item.horario,
        ubicacion: contenido.clasegratis_ubicacion,
      })
    : '';
  res.json({
    resultado, // 'confirmado' | 'yaConfirmado' | 'declinado' | 'yaRespondidoNo' | 'cupoLleno'
    nombre: item.nombre,
    horario: item.horario,
    fecha: item.fecha,
    ubicacion: contenido.clasegratis_ubicacion,
    numeroInscrito: item.numeroInscrito,
    calendarLink,
    linkClasesEnVivo: !vaAVenir ? '/clases-en-vivo' : '',
  });
});

// ---- Promocion "El Buen Fin llego antes" (/buen-fin) ----
// Nunca se manda la ruta del PDF: solo lo necesario para mostrar el catalogo.
router.get('/buen-fin', (req, res) => {
  const contenido = store.getContent();
  const c = promoBuenFin.configPromo(contenido);
  const abierta = promoBuenFin.promoAbierta(contenido);
  const apartados = store.getApartadosEbooks();
  const ventas = promoBuenFin.resumenVentas();
  res.json({
    abierta,
    fin: c.fin ? c.fin.toISOString() : null,
    precioUno: c.precioUno,
    precioPaquete: c.precioPaquete,
    whatsapp: contenido.whatsapp_numero || '',
    // Prueba social solo con compras reales, y solo cuando ya son varias.
    compras: ventas.compras >= 5 ? ventas.compras : 0,
    apartados: apartados.map((a) => ({ slug: a.slug, nombre: a.nombre })),
    ebooks: abierta
      ? promoBuenFin.ebooksPromo().map((p) => ({
          id: p.id,
          titulo: p.titulo,
          subtitulo: p.subtitulo || '',
          descripcionCorta: p.descripcionCorta || '',
          imagen: p.imagen || '',
          apartado: p.apartado || '',
          precioNormal: p.precio || '',
          slug: p.slug || '',
        }))
      : [],
  });
});

// ---- Elige tus eBooks (/elige-tus-ebooks) ----
// Nunca se manda la ruta del PDF. ?express=<pedido>.<token> trae el precio
// de la promo expres si el link sigue vigente.
router.get('/elige-ebooks', (req, res) => {
  const eligeEbooks = require('../eligeEbooks');
  const contenido = store.getContent();
  const c = eligeEbooks.config(contenido);
  const { precios, express } = eligeEbooks.preciosPara(req.query.express, c);
  res.set('Cache-Control', 'no-store').json({
    abierta: c.activo,
    precioUno: precios.precioUno,
    precioPaquete: precios.precioPaquete,
    tamano: precios.tamano,
    precioTodos: precios.precioTodos,
    normal: { precioUno: c.precioUno, precioPaquete: c.precioPaquete },
    express: express ? { vencido: !!express.vencido, hasta: express.hasta || null } : null,
    whatsapp: contenido.whatsapp_numero || '',
    apartados: store.getApartadosEbooks().map((a) => ({ slug: a.slug, nombre: a.nombre })),
    ebooks: c.activo
      ? eligeEbooks.ebooks().map((p) => ({ id: p.id, titulo: p.titulo, subtitulo: p.subtitulo || '', descripcionCorta: p.descripcionCorta || '', imagen: eligeEbooks.FOTOS[p.slug] || p.imagen || '', apartado: p.apartado || '', slug: p.slug || '', muestras: eligeEbooks.muestras(p.slug) }))
      : [],
    masVendidos: c.activo ? eligeEbooks.masVendidos(c.tamano) : [],
    paquetes: c.activo ? eligeEbooks.paquetes(contenido) : [],
    opiniones: eligeEbooks.opiniones(contenido),
  });
});

// Embudo de la pagina: visita, muestra, elige, comprar, pagar. Solo cuenta.
router.post('/elige-ebooks/evento', (req, res) => {
  const ok = require('../eligeEbooks').registrarPaso(String((req.body && req.body.paso) || ''));
  res.status(ok ? 204 : 400).end();
});

// ---- Acceso anticipado de la master class (ver src/accesoAnticipado.js) ----
// Pagina personal del link del correo: solo con id + token del registro.
// Link fijo a la transmision de la masterclass (lo que este en
// clasegratis_link_clase del admin).
router.get('/masterclass-en-vivo', (req, res) => {
  const link = String(store.getContent().clasegratis_link_clase || '').trim();
  if (/^https?:\/\//i.test(link)) return res.redirect(link);
  res.type('html').send('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Transmisión en vivo</title></head><body style="margin:0;background:#F4ECF4;font-family:Arial,sans-serif;color:#1B0720;"><div style="max-width:480px;margin:40px auto;background:#fff;border-radius:22px;padding:32px 24px;text-align:center;"><div style="font-size:44px;">📺</div><h1 style="font-size:24px;">La transmisión todavía no empieza</h1><p>Regresa a esta página a la hora de tu clase: aquí se abrirá en vivo.</p></div></body></html>');
});

// Respuesta del correo 8 "¿Asistirás?" de la masterclass (botones Si / No).
router.get('/asistencia-masterclass', (req, res) => {
  const registro = store.getRegistroClaseGratisPorToken(req.query.id, req.query.token);
  const contenido = store.getContent();
  const pagina = (titulo, cuerpo) => res.type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title></head>
<body style="margin:0;background:#F4ECF4;font-family:Arial,Helvetica,sans-serif;color:#1B0720;"><div style="max-width:480px;margin:40px auto;background:#fff;border-radius:22px;padding:32px 24px;text-align:center;">
<p style="font-size:11px;letter-spacing:.22em;color:#7A2E7E;font-weight:700;margin:0 0 14px;">ENDULCORA</p>${cuerpo}</div></body></html>`);
  if (!registro) return pagina('Registro no encontrado', '<h1 style="font-size:24px;">No encontramos tu registro</h1><p>Abre el botón del correo que te mandamos.</p>');
  const va = req.query.va === 'no' ? 'no' : 'si';
  // Sin tope de aforo (Manuel, 5 dic 2026): se invita a todos los que
  // confirman a venir en persona, sin desviar a nadie a "solo en línea" por
  // llegar a los 40 de la sala.
  store.updateRegistroClaseGratis(registro.id, { asistenciaMc: va, asistenciaMcEn: new Date().toISOString() });
  const esc = (t) => String(t || '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  if (va === 'no') return pagina('¡Gracias!', `<div style="font-size:44px;">💜</div><h1 style="font-size:26px;margin:10px 0;">¡Muchas gracias por avisarnos${registro.nombre ? `, ${esc(String(registro.nombre).split(' ')[0])}` : ''}!</h1><p style="color:#4b3f4e;">Te esperamos en la próxima masterclass.</p>`);
  const ubicacion = contenido.clasegratis_ubicacion || 'Endulcora Nativitas — Av. Antonio Rodríguez 34, Col. San Simón Ticumac, Benito Juárez, CDMX';
  const mapa = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Endulcora Nativitas, Av. Antonio Rodríguez 34, San Simón Ticumac, Benito Juárez, CDMX')}`;
  return pagina('¡Te esperamos!', `<div style="font-size:44px;">🍪</div><h1 style="font-size:26px;margin:10px 0;">¡Te esperamos${registro.nombre ? `, ${esc(String(registro.nombre).split(' ')[0])}` : ''}!</h1>
<p style="font-size:16px;"><strong>${esc(registro.horario)} h</strong> · Masterclass ${esc(contenido.clasegratis_titulo || '')}</p>
<div style="background:#FBF4E9;border-radius:14px;padding:16px;margin:18px 0;"><div style="font-size:11px;letter-spacing:.15em;color:#7A2E7E;font-weight:700;">DIRECCIÓN</div><p style="margin:6px 0 0;font-size:15px;">${esc(ubicacion)}</p></div>
<a href="${mapa}" style="display:block;background:#F5A623;color:#1B0720;padding:16px;border-radius:999px;text-decoration:none;font-weight:800;">📍 ABRIR EN GOOGLE MAPS</a>
<p style="font-size:13px;color:#6b5a6e;margin-top:16px;">Llega 10 minutos antes.</p>`);
});

router.get('/acceso-anticipado', (req, res) => {
  const registro = store.getRegistroClaseGratisPorToken(req.query.id, req.query.token);
  if (!registro) return res.status(404).json({ error: 'No encontramos tu registro. Usa el link de tu correo.' });
  const contenido = store.getContent();
  const esClaseActual = registro.fecha === contenido.clasegratis_fecha;
  const { cupo, ocupadas, quedan } = acceso.estadoHorario(registro.fecha, registro.horario);
  const usuario = store.getUserByEmail(registro.correo);
  const sesionUsuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  const cierre = acceso.fechaCierre(contenido);
  const ahora = new Date();
  const apartadoVigente = registro.accesoEstado === 'apartado' && registro.accesoApartadoHasta && new Date(registro.accesoApartadoHasta) > ahora;
  res.json({
    abierto: esClaseActual && acceso.accesoAbierto(contenido),
    titulo: contenido.clasegratis_titulo || 'Master class',
    nombre: registro.nombre,
    correo: registro.correo,
    fecha: registro.fecha,
    horario: registro.horario,
    ubicacion: contenido.clasegratis_ubicacion || '',
    precio: acceso.precioAcceso(contenido),
    cupo,
    ocupadas,
    quedan,
    cierre: cierre ? cierre.toISOString() : null,
    esDeCDMX: acceso.esDeCDMX(registro),
    cuenta: {
      existe: !!usuario,
      sesionActiva: !!(usuario && sesionUsuario && sesionUsuario.id === usuario.id),
      esMiembroActivo: !!(usuario && usuario.membresiaEstado === 'activa'),
      membresiaHasta: usuario && usuario.membresiaOrigen === 'acceso_anticipado' ? usuario.membresiaRegaloHasta : null,
      // true mientras su mes de membresia (el del acceso anticipado) no
      // tiene tarjeta domiciliada: con esto la pagina de gracias puede
      // ofrecerle domiciliarla ahi mismo, sin que tenga que ir a /membresia.
      membresiaSinDomiciliar: !!(usuario && usuario.membresiaOrigen === 'acceso_anticipado' && usuario.membresiaRegaloCancelada),
    },
    acceso: {
      estado: registro.accesoEstado === 'apartado' && !apartadoVigente ? '' : registro.accesoEstado,
      tipo: registro.accesoTipo,
      numero: registro.accesoEstado === 'pagado' ? registro.numeroInscrito : null,
      pasoAOnline: !!registro.accesoPasoAOnline,
      fueraDeZona: !!registro.accesoFueraDeZona,
      apartadoHasta: apartadoVigente ? registro.accesoApartadoHasta : null,
      recetarioDisponible: registro.accesoEstado === 'pagado' && !!registro.accesoRecetarioUrl && !!registro.accesoRecetarioCorreoEnviado,
    },
  });
});

// Recetario de la master class: lo pago con su acceso, asi que no depende
// de que su membresia siga activa.
router.get('/acceso-anticipado/recetario', (req, res) => {
  const registro = store.getRegistroClaseGratisPorToken(req.query.id, req.query.token);
  if (!registro || registro.accesoEstado !== 'pagado' || !registro.accesoRecetarioUrl || !registro.accesoRecetarioCorreoEnviado) {
    return res.status(404).send('No encontramos tu recetario.');
  }
  const filename = path.basename(registro.accesoRecetarioUrl);
  const ruta = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(ruta)) return res.status(404).send('No pudimos encontrar el recetario en este momento.');
  res.download(ruta, (registro.accesoRecetarioNombre || `Recetario${path.extname(filename)}`).replace(/"/g, ''));
});

// Estado de un pedido para la pagina de gracias: requiere el viewToken que
// Mercado Pago devuelve en la URL (no es adivinable, a diferencia del id).
router.get('/pedidos/:orderId/estado', (req, res) => {
  const order = store.getOrder(req.params.orderId);
  if (!order || !order.viewToken || req.query.token !== order.viewToken) {
    return res.status(404).json({ error: 'Pedido no encontrado.' });
  }
  const aprobado = order.estado === 'aprobado';
  const contenido = store.getContent();
  res.json({
    estado: order.estado,
    total: order.total,
    moneda: 'MXN',
    items: (order.items || []).map((item, i) => {
      const producto = item.tipo === 'producto' ? store.getProduct(item.itemId) : null;
      const archivoExiste = !!(producto && producto.archivo && fs.existsSync(path.join(UPLOAD_DIR, path.basename(producto.archivo))));
      let tallerInfo = null;
      if (item.tipo === 'taller' && item.inscripcionTallerId) {
        const inscripcion = store.getInscripcionTaller(item.inscripcionTallerId);
        const sesion = inscripcion ? store.getSesionesTaller().find((s) => s.id === inscripcion.sesionTallerId) : null;
        const sedeInfo = sesion ? store.getSedes().find((s) => s.id === sesion.sedeId) : null;
        if (inscripcion) {
          tallerInfo = {
            taller: inscripcion.taller,
            fecha: inscripcion.fecha,
            horario: inscripcion.horario,
            sede: inscripcion.sede,
            direccion: sedeInfo ? sedeInfo.direccion : '',
            mapaLink: sedeInfo ? sedeInfo.mapaLink : '',
            queAprendes: sesion ? sesion.queAprendes : '',
            tipoPago: inscripcion.tipoPago,
            saldo: inscripcion.saldo,
            estadoPago: inscripcion.estadoPago,
            vencePendienteEn: inscripcion.vencePendienteEn,
            comunidadLink: contenido.comunidad_whatsapp_link || '',
          };
        }
      }
      return {
        index: i,
        itemId: item.itemId,
        tipo: item.tipo,
        titulo: item.titulo,
        cantidad: item.cantidad,
        precio: item.precio,
        descargaDisponible: aprobado && archivoExiste,
        tallerInfo,
      };
    }),
    descargaToken: aprobado ? order.descargaToken : null,
  });
});

// Pedido pagado + token del correo; si no, nada.
function pedidoConToken(req, res) {
  const order = store.getOrder(req.params.orderId);
  if (!order || order.estado !== 'aprobado') {
    res.status(404).send('Pedido no encontrado.');
    return null;
  }
  if (!order.descargaToken || req.query.token !== order.descargaToken) {
    res.status(403).send('Enlace no válido.');
    return null;
  }
  return order;
}

// Pagina "Tus eBooks" (todos los archivos del pedido).
router.get('/pedidos/:orderId/ebooks', (req, res) => {
  const order = pedidoConToken(req, res);
  if (!order) return;
  res.set('Cache-Control', 'no-store');
  res.type('html').send(paginaDescargas(order));
});

router.get('/pedidos/:orderId/descarga/:itemIndex', (req, res) => {
  const order = pedidoConToken(req, res);
  if (!order) return;
  // Desde el correo (sin archivo=1) se abre la pagina "Tus eBooks", que si
  // funciona dentro de las apps de correo; sus botones bajan el PDF.
  if (req.query.archivo !== '1') {
    res.set('Cache-Control', 'no-store');
    return res.type('html').send(paginaDescargas(order, { itemElegido: Number(req.params.itemIndex) }));
  }
  const item = (order.items || [])[Number(req.params.itemIndex)];
  if (!item || item.tipo !== 'producto') {
    return res.status(404).send('Artículo no encontrado.');
  }
  const producto = store.getProduct(item.itemId);
  const archivo = entregas.archivoDeProducto(producto);
  if (!producto || !producto.archivo) {
    return res.status(404).send('Este artículo todavía no tiene un archivo disponible. Escríbenos por WhatsApp al 5575933916.');
  }
  if (!archivo.existe) {
    console.error(`[descarga] Falta el archivo de "${producto.titulo}" (producto ${producto.id}) en ${archivo.ruta}. Hay que volver a subirlo en /admin.`);
    return res.status(404).send('No pudimos encontrar tu archivo en este momento. Escríbenos por WhatsApp al 5575933916 y te lo mandamos directo.');
  }
  const nombre = entregas.nombreDescarga(producto, archivo);
  // ver=1 (iPhone/iPad): se abre en el visor y de ahi se guarda con
  // Compartir. Si no, se descarga como archivo con su nombre.
  const disposicion = req.query.ver === '1' ? 'inline' : 'attachment';
  res.set('Cache-Control', 'private, no-store');
  res.attachment(nombre);
  if (disposicion === 'inline') res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
  res.sendFile(archivo.ruta, (err) => {
    if (err && !res.headersSent) {
      console.error(`[descarga] Error al enviar el archivo de "${producto.titulo}":`, err.message);
      res.status(500).send('Ocurrió un error al preparar tu descarga. Escríbenos por WhatsApp al 5575933916.');
    }
  });
});

// "Mandarmelo por correo": el PDF llega como archivo adjunto.
router.post('/pedidos/:orderId/adjunto/:itemIndex', async (req, res) => {
  const order = store.getOrder(req.params.orderId);
  if (!order || order.estado !== 'aprobado' || !order.descargaToken || req.query.token !== order.descargaToken) {
    return res.status(403).json({ error: 'Enlace no válido.' });
  }
  try {
    const r = await entregas.mandarAdjunto(order, Number(req.params.itemIndex));
    if (r.error) return res.status(r.status || 400).json({ error: r.error });
    res.json({ ok: true });
  } catch (err) {
    console.error(`[descarga] No se pudo mandar el adjunto del pedido ${order.id}:`, err.message);
    res.status(502).json({ error: 'No se pudo mandar el correo en este momento. Intenta en un rato o escríbenos por WhatsApp.' });
  }
});

// Perfil de cliente (preguntas opcionales + origen). Lo manda
// public/perfil-cliente.js junto con cada formulario de registro.
router.post('/perfil-cliente', (req, res) => {
  const b = req.body || {};
  const p = store.guardarPerfilCliente(b);
  if (!p) return res.status(400).json({ error: 'Falta el correo.' });
  res.json({ ok: true });
});

// ---- Encuesta del emprendedor (/encuesta) ----
router.get('/encuesta', (req, res) => {
  const eligeEbooks = require('../eligeEbooks');
  res.set('Cache-Control', 'no-store').json({
    ebooks: eligeEbooks.ebooks().map((p) => ({ id: p.id, titulo: p.titulo, imagen: eligeEbooks.FOTOS[p.slug] || p.imagen || '' })),
  });
});
router.post('/encuesta', async (req, res) => {
  const b = req.body || {};
  const eligeEbooks = require('../eligeEbooks');
  if (b.ebookId && !eligeEbooks.ebooks().some((p) => p.id === Number(b.ebookId))) return res.status(400).json({ error: 'Ese eBook ya no está disponible. Elige otro.' });
  // Desde el 16 dic solo se regala la revista (decisión del dueño); ya no se crea pedido de eBook.
  const r = store.guardarEncuestaEmprendedor({ ...b, ebookId: null });
  if (r.error) return res.status(400).json({ error: r.error });
  // Confirmacion por correo con los dos regalos (una sola vez por correo).
  try {
    const correo = String(b.correo || '').trim().toLowerCase();
    const perfil = store.getFichaCliente(correo)?.perfil || {};
    if (!perfil.encuestaCorreoEnviado) {
      const { enviarCorreoHtml } = require('../email');
      const linkEbook = false && r.regalo ? `${SITE_URL}/api/pedidos/${r.regalo.id}/ebooks?token=${r.regalo.token}` : '';
      const linkRevista = `${SITE_URL}/encuesta/revista/${r.revistaToken}`;
      const btn = (u, t, c) => `<p style="margin:18px 0;text-align:center"><a href="${u}" style="background:${c};color:#fff;padding:14px 24px;border-radius:30px;text-decoration:none;font-weight:bold;display:inline-block">${t}</a></p>`;
      const nombre = String(b.nombre || '').trim().split(' ')[0].replace(/[<>&"]/g, '');
      const html = `<!doctype html><html><body style="margin:0;background:#F7F1FB;font-family:Arial,sans-serif"><div style="max-width:560px;margin:auto;background:#fff;padding:26px 24px;color:#2c2c2a">
<div style="text-align:center"><img src="${SITE_URL}/logo-endulcora.png" alt="Endulcora" style="height:52px"></div>
<p>Hola${nombre ? ` ${nombre}` : ''}:</p><h1 style="color:#4A1650;font-size:24px">¡Gracias por contestar la encuesta! 💜</h1>
<p style="line-height:1.6">Tus respuestas nos ayudan a crear los talleres y las herramientas que de verdad necesitas. Aquí está tu regalo, la Revista Endulcora de diciembre:</p>
${linkEbook ? btn(linkEbook, `DESCARGAR MI EBOOK${r.regalo.titulo ? ` · ${String(r.regalo.titulo).replace(/[<>&"]/g, '')}` : ''} →`, '#7A2E7E') : ''}
${btn(linkRevista, 'DESCARGAR LA REVISTA DE DICIEMBRE →', '#E8541E')}
<p style="line-height:1.6">¿Quieres aprender en persona? Escríbenos y te pasamos las fechas de los talleres:</p>
${btn('https://wa.me/5215575933916?text=Hola%2C%20contest%C3%A9%20la%20encuesta%20y%20quiero%20info%20de%20talleres', 'QUIERO INFO DE TALLERES POR WHATSAPP', '#25D366')}
</div></body></html>`;
      await enviarCorreoHtml({ to: correo, asunto: 'Tu regalo de Endulcora: la Revista de diciembre 🎁', html });
      store.marcarEncuestaCorreo(correo);
    }
  } catch (e) { console.error('[encuesta] correo de confirmacion:', e.message); }
  res.json({ ok: true, link: null && r.regalo ? `/api/pedidos/${r.regalo.id}/ebooks?token=${r.regalo.token}` : null, titulo: r.regalo ? r.regalo.titulo : null, revista: `/encuesta/revista/${r.revistaToken}` });
});

module.exports = router;
