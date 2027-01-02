const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const sharp = require('sharp');
const ExcelJS = require('exceljs');
const store = require('../store');
const regalo = require('../membresiaRegalo');
const acceso = require('../accesoAnticipado');
const promoBuenFin = require('../promoBuenFin');
const { requireAdmin, requireAdminOLectura, checkPassword } = require('../auth');
const { UPLOAD_DIR, SITE_URL, GOOGLE_SHEETS } = require('../config');
const { generarCaratulaPDF } = require('../caratula');
const { enviarCorreoRevistaMensual, enviarCorreoConfirmacionPagoTaller, enviarCorreoBuenFin, htmlCorreoBuenFin, enviarCorreoRecordatorioVideoEnVivo } = require('../email');
const { procesarCampana } = require('../campanas');
const revisarPagos = require('../revisarPagos');
const entregas = require('../entregas');
const origenTrafico = require('../origenTrafico');
const recordatoriosBuenFin = require('../recordatoriosBuenFin');
const { sincronizarPagosDePreapproval, sincronizarEstadoDePreapproval } = require('./membresia');
const { ALLOWED_IMAGE, uploadImage, procesarImagenSubida, borrarSiEsSubida } = require('../uploads');
const googleSheets = require('../googleSheets');
const { sincronizarInscripcionTaller, avisarEquipoNuevoTaller } = require('../automatizacionesTaller');
const { sincronizarCalendarioFisico } = require('../syncCalendarioTalleres');

const router = express.Router();

const ALLOWED_VIDEO = ['video/mp4', 'video/webm', 'video/quicktime'];

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 150 * 1024 * 1024 }, // 150MB
  fileFilter: (req, file, cb) => {
    if ([...ALLOWED_IMAGE, ...ALLOWED_VIDEO].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Tipo de archivo no permitido. Usa JPG, PNG, WEBP, GIF, MP4, WEBM o MOV.'));
  },
});

const ALLOWED_DOCUMENTO = [
  'application/pdf',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/html',
];
const uploadDocumento = multer({
  storage,
  limits: { fileSize: 80 * 1024 * 1024 }, // 80MB, suficiente para eBooks/anexos
  fileFilter: (req, file, cb) => {
    if (ALLOWED_DOCUMENTO.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Tipo de archivo no permitido. Usa PDF, Excel, ZIP o HTML.'));
  },
});

// Genera la carátula de un PDF (primera página), la comprime y la guarda como
// imagen subida; regresa su URL o null si no se pudo generar.
async function generarYGuardarCaratula(rutaPDF) {
  const buffer = await generarCaratulaPDF(rutaPDF);
  if (!buffer) return null;
  try {
    const comprimido = await sharp(buffer).png({ quality: 82, compressionLevel: 8 }).toBuffer();
    const nombreImagen = `${crypto.randomUUID()}.png`;
    fs.writeFileSync(path.join(UPLOAD_DIR, nombreImagen), comprimido);
    return `/uploads/${nombreImagen}`;
  } catch (e) {
    console.error('No se pudo guardar la carátula generada:', e.message);
    return null;
  }
}

// ---- Autenticacion ----
router.post('/login', (req, res) => {
  const { password } = req.body || {};
  if (!checkPassword(password)) {
    return res.status(401).json({ error: 'Contrasena incorrecta' });
  }
  req.session.isAdmin = true;
  res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

router.get('/api/session', (req, res) => {
  res.json({ isAdmin: !!(req.session && req.session.isAdmin) });
});

// ---- Anuncios ----
router.get('/api/announcements', requireAdmin, (req, res) => {
  res.json(store.getAnnouncements(false));
});

router.post('/api/announcements', requireAdmin, (req, res) => {
  const { title, body, published } = req.body || {};
  if (!title || !body) return res.status(400).json({ error: 'Falta titulo o contenido' });
  const item = store.addAnnouncement({ title, body, published });
  res.status(201).json(item);
});

router.patch('/api/announcements/:id', requireAdmin, (req, res) => {
  const item = store.updateAnnouncement(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/announcements/:id', requireAdmin, (req, res) => {
  store.deleteAnnouncement(req.params.id);
  res.json({ ok: true });
});

// ---- Galeria (fotos y video) ----
router.get('/api/media', requireAdmin, (req, res) => {
  res.json(store.getMedia());
});

router.post('/api/media/upload', requireAdmin, upload.single('file'), procesarImagenSubida, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const kind = ALLOWED_VIDEO.includes(req.file.mimetype) ? 'video' : 'photo';
  const item = store.addMedia({
    kind,
    source: 'upload',
    url: `/uploads/${req.file.filename}`,
    title: req.body.title || '',
    filename: req.file.filename,
  });
  res.status(201).json(item);
});

router.post('/api/media/embed', requireAdmin, (req, res) => {
  const { url, title } = req.body || {};
  if (!url) return res.status(400).json({ error: 'Falta la URL del video' });
  const item = store.addMedia({ kind: 'video', source: 'embed', url, title: title || '' });
  res.status(201).json(item);
});

// Aprueba una foto que subio un cliente para la galeria (solo las
// 'aprobado' se ven en /galeria). Si el admin quiere rechazarla, la borra
// directo con el DELETE de abajo — no hace falta un estado "rechazado".
router.patch('/api/media/:id', requireAdmin, (req, res) => {
  const item = store.updateMedia(req.params.id, { estado: 'aprobado' });
  if (!item) return res.status(404).json({ error: 'No se encontró esa foto.' });
  res.json(item);
});

router.delete('/api/media/:id', requireAdmin, (req, res) => {
  const item = store.deleteMedia(req.params.id);
  if (item && item.source === 'upload' && item.filename) {
    fs.unlink(path.join(UPLOAD_DIR, item.filename), () => {});
  }
  res.json({ ok: true });
});

// ---- Contenido general del sitio ----
// ---- App de Endulcora: notificaciones ----
const push = require('../push');
// Solo lectura (23 dic 2026): tamaño y huella SHA-256 del archivo que sirve
// cada eBook, para comprobar reemplazos sin bajar el PDF. No da links.
router.get('/api/ventas-panel', requireAdmin, (req, res) => res.json(require('../ventasPanel').resumen(String(req.query.rango || 'hoy'))));
router.post('/api/ventas-panel/excel', requireAdmin, express.text({ type: ['text/*', 'application/csv'], limit: '200kb' }), (req, res) => {
  try { res.json(require('../ventasPanel').cargarExcel(typeof req.body === 'string' ? req.body : (req.body && req.body.filas))); } catch (e) { res.status(400).json({ error: e.message }); }
});
router.post('/api/ventas-panel/talleres', requireAdmin, express.text({ type: ['text/*', 'application/csv'], limit: '200kb' }), (req, res) => {
  try { res.json(require('../ventasPanel').cargarTalleres(req.body)); } catch (e) { res.status(400).json({ error: e.message }); }
});
router.get('/api/opinion', requireAdminOLectura, (req, res) => {
  const o = require('../opinionTaller');
  if (req.query.formato === 'csv') { res.type('text/csv'); res.set('Content-Disposition', 'attachment; filename="encuesta_talleres.csv"'); return res.send('\ufeff' + o.csv()); }
  res.json(o.resumen({ desde: req.query.desde, hasta: req.query.hasta, taller: req.query.taller, sede: req.query.sede }));
});
router.delete('/api/opinion/:id', requireAdmin, (req, res) => res.json({ ok: store.deleteOpinionTaller(req.params.id) }));
router.get('/api/receta-gratis', requireAdminOLectura, (req, res) => res.json(require('../recetaGratis').resumen()));
router.delete('/api/receta-gratis/leads/:id', requireAdmin, (req, res) => res.json({ ok: store.deleteLeadRecetaGratis(req.params.id) }));

router.get('/api/ebooks-huellas', requireAdminOLectura, (req, res) => {
  const filas = (store.getProducts ? store.getProducts() : store.getData().products || [])
    .filter((p) => p.archivo && /\.pdf$/i.test(p.archivo))
    .map((p) => {
      const ruta = path.join(UPLOAD_DIR, path.basename(p.archivo));
      try {
        const buf = fs.readFileSync(ruta);
        return { id: p.id, titulo: p.titulo, archivoNombre: p.archivoNombre, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
      } catch (e) {
        return { id: p.id, titulo: p.titulo, archivoNombre: p.archivoNombre, bytes: 0, sha256: '' };
      }
    });
  res.set('Cache-Control', 'no-store').json({ total: filas.length, filas });
});

router.get('/api/push', requireAdminOLectura, async (req, res) => {
  try { res.json(await push.resumen()); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/api/push/pausa', requireAdmin, async (req, res) => {
  try { await push.setPausa(!!(req.body && req.body.pausa)); res.json(await push.resumen()); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/api/push/nurturing-prueba', requireAdmin, async (req, res) => {
  try { res.json(await push.nurturingPrueba()); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/api/push/prueba', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const r = await push.probar(String(b.endpoint || ''), { titulo: String(b.titulo || '🧁 Prueba de Endulcora').slice(0, 80), cuerpo: String(b.cuerpo || 'Así se ven los avisos de la app.').slice(0, 200), url: String(b.url || '/'), imagen: b.imagen || undefined });
    res.json(r);
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.get('/api/content', requireAdmin, (req, res) => {
  res.json(store.getContent());
});

router.patch('/api/content', requireAdmin, (req, res) => {
  const body = { ...(req.body || {}) };
  // El admin puede pegar el link completo de YouTube (watch?v=, live/, etc.)
  // o solo el ID; aqui se normaliza a puro ID, igual que en la biblioteca de
  // clases, para que no se guarde por error una URL completa.
  if (typeof body.clase_youtube_id === 'string' && body.clase_youtube_id.trim()) {
    body.clase_youtube_id = extraerIdYoutube(body.clase_youtube_id) || body.clase_youtube_id.trim();
  }
  const item = store.updateContent(body);
  res.json(item);
});

const CAMPOS_IMAGEN_CONTENIDO = ['chef_imagen', 'asistente_icono', 'clasegratis_arte'];
router.post('/api/content/:key/image', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const { key } = req.params;
  if (!CAMPOS_IMAGEN_CONTENIDO.includes(key)) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Campo de imagen no valido' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const anterior = store.getContent()[key];
  const url = `/uploads/${req.file.filename}`;
  const content = store.updateContent({ [key]: url });
  borrarSiEsSubida(anterior);
  res.status(201).json({ url, content });
});

router.delete('/api/content/:key/image', requireAdmin, (req, res) => {
  const { key } = req.params;
  if (!CAMPOS_IMAGEN_CONTENIDO.includes(key)) return res.status(400).json({ error: 'Campo de imagen no valido' });
  const anterior = store.getContent()[key];
  const content = store.updateContent({ [key]: '' });
  borrarSiEsSubida(anterior);
  res.json({ content });
});

// PDF de regalo del lead magnet (footer/newsletter): en cuanto hay uno
// subido, cada suscripcion nueva recibe el correo de la receta gratis de
// inmediato (ver POST /api/newsletter/suscribir en api.js).
router.post('/api/content/leadmagnet-pdf', requireAdmin, uploadDocumento.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo.' });
  const anterior = store.getContent().leadmagnet_pdf_url;
  const content = store.updateContent({
    leadmagnet_pdf_url: `/uploads/${req.file.filename}`,
    leadmagnet_pdf_nombre: req.file.originalname,
  });
  borrarSiEsSubida(anterior);
  res.json({ content });
});

router.delete('/api/content/leadmagnet-pdf', requireAdmin, (req, res) => {
  const anterior = store.getContent().leadmagnet_pdf_url;
  const content = store.updateContent({ leadmagnet_pdf_url: '', leadmagnet_pdf_nombre: '' });
  borrarSiEsSubida(anterior);
  res.json({ content });
});

// El PDF del recetario del live puede seguir en uso despues de quitarlo de
// la clase: en la biblioteca de clases (al "pasar a la biblioteca") o
// guardado en la cuenta de quien activo su mes de regalo en ese live. Solo
// se borra del disco si ya nadie lo usa.
function borrarRecetarioLiveSiNoSeUsa(url) {
  if (!url) return;
  const enBiblioteca = store.getBibliotecaClases().some((c) => c.recetarioUrl === url);
  const enRegalos = store.getUsers().some((u) => u.regaloRecetarioUrl === url);
  if (!enBiblioteca && !enRegalos) borrarSiEsSubida(url);
}

// Recetario de regalo de la clase en vivo: lo descargan los miembros
// activos, y quien no es miembro lo recibe con su mes de membresia de regalo.
router.post('/api/content/clase-recetario', requireAdmin, uploadDocumento.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo.' });
  const anterior = store.getContent().clase_recetario_url;
  const content = store.updateContent({
    clase_recetario_url: `/uploads/${req.file.filename}`,
    clase_recetario_nombre: req.file.originalname,
  });
  borrarRecetarioLiveSiNoSeUsa(anterior);
  res.json({ content });
});

router.delete('/api/content/clase-recetario', requireAdmin, (req, res) => {
  const anterior = store.getContent().clase_recetario_url;
  const content = store.updateContent({ clase_recetario_url: '', clase_recetario_nombre: '' });
  borrarRecetarioLiveSiNoSeUsa(anterior);
  res.json({ content });
});

// Recetario de la master class (acceso anticipado): se manda adjunto a quien
// paga y queda guardado en su registro y en su cuenta, asi que el archivo
// anterior solo se borra si ya nadie lo tiene.
function borrarRecetarioMasterClassSiNoSeUsa(url) {
  if (!url) return;
  const enRegistros = store.getRegistrosClaseGratis().some((r) => r.accesoRecetarioUrl === url);
  const enCuentas = store.getUsers().some((u) => u.regaloRecetarioUrl === url);
  if (!enRegistros && !enCuentas) borrarSiEsSubida(url);
}

router.post('/api/content/clasegratis-recetario', requireAdmin, uploadDocumento.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo.' });
  const anterior = store.getContent().clasegratis_recetario_url;
  const content = store.updateContent({
    clasegratis_recetario_url: `/uploads/${req.file.filename}`,
    clasegratis_recetario_nombre: req.file.originalname,
  });
  borrarRecetarioMasterClassSiNoSeUsa(anterior);
  res.json({ content });
});

router.delete('/api/content/clasegratis-recetario', requireAdmin, (req, res) => {
  const anterior = store.getContent().clasegratis_recetario_url;
  const content = store.updateContent({ clasegratis_recetario_url: '', clasegratis_recetario_nombre: '' });
  borrarRecetarioMasterClassSiNoSeUsa(anterior);
  res.json({ content });
});

// ---- Elige tus eBooks: embudo y recuperacion de pagos a medias ----
router.get('/api/elige-ebooks/resumen', requireAdmin, (req, res) => {
  const e = require('../eligeEbooks');
  res.json({ semana: e.resumenEmbudo(7), mes: e.resumenEmbudo(30), ...e.resumen(), masVendidos: e.masVendidos(5) });
});

// ---- Promocion "El Buen Fin llego antes" (/buen-fin) ----
router.get('/api/buen-fin/resumen', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  const c = promoBuenFin.configPromo(contenido);
  res.json({
    abierta: promoBuenFin.promoAbierta(contenido),
    fin: c.fin ? c.fin.toISOString() : null,
    ebooksEnPromo: promoBuenFin.ebooksPromo().length,
    link: `${SITE_URL}/buen-fin`,
    whatsapp: contenido.whatsapp_numero || '',
    precioUno: c.precioUno,
    precioPaquete: c.precioPaquete,
    ...promoBuenFin.resumenVentas(),
  });
});

// ---- Correo de la promocion a la comunidad ----
// Se manda a toda la lista de contactos (cuentas, compras, suscriptores y
// registros que aceptaron promociones), menos quien se dio de baja y quien
// ya compro en la promocion. Usa el mismo envio de las campañas: se retoma
// solo si el servidor se reinicia y se puede cancelar desde Campañas.
function ultimaCampanaBuenFin() {
  return store.getCampanasCorreo().find((c) => c.plantilla === 'buen-fin') || null;
}

router.get('/api/buen-fin/correo', requireAdmin, (req, res) => {
  const { destinatarios, ...conteos } = promoBuenFin.audienciaCorreo();
  const ultima = ultimaCampanaBuenFin();
  res.json({
    ...conteos,
    destinatarios: destinatarios.length,
    abierta: promoBuenFin.promoAbierta(),
    asunto: promoBuenFin.asuntoCorreo(),
    masVendidos: promoBuenFin.masVendidos(4).map((e) => e.titulo),
    ultima: ultima
      ? { id: ultima.id, estado: ultima.estado, total: ultima.total, enviados: ultima.enviados, fallidos: ultima.fallidos, omitidos: ultima.omitidos || 0, createdAt: ultima.createdAt, ultimoError: ultima.ultimoError || '' }
      : null,
  });
});

// Vista previa exacta del correo (se abre en otra pestaña desde /admin).
router.get('/api/buen-fin/correo/vista', requireAdmin, (req, res) => {
  res.type('html').send(htmlCorreoBuenFin({ nombre: 'Laura', unsubscribeUrl: '#', ...promoBuenFin.datosCorreo() }));
});

function asuntoValido(asunto) {
  const a = String(asunto || '').trim().slice(0, 150);
  return a || promoBuenFin.asuntoCorreo();
}

router.post('/api/buen-fin/correo/prueba', requireAdmin, async (req, res) => {
  const correo = String((req.body || {}).email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'Escribe el correo donde quieres recibir la prueba.' });
  try {
    await enviarCorreoBuenFin({ to: correo, asunto: `[PRUEBA] ${asuntoValido(req.body.asunto)}`, nombre: 'Laura', unsubscribeUrl: `${SITE_URL}/`, ...promoBuenFin.datosCorreo() });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: e.message || 'No se pudo mandar la prueba.' });
  }
});

router.post('/api/buen-fin/correo/enviar', requireAdmin, (req, res) => {
  if (!promoBuenFin.promoAbierta()) return res.status(400).json({ error: 'La promoción está cerrada: actívala o mueve la fecha de fin antes de mandar el correo.' });
  const ultima = ultimaCampanaBuenFin();
  if (ultima && ultima.estado === 'enviando') return res.status(409).json({ error: 'Ya hay un envío de este correo en curso.' });
  const { destinatarios } = promoBuenFin.audienciaCorreo();
  if (!destinatarios.length) return res.status(400).json({ error: 'No hay contactos a quién mandarle.' });
  const campana = store.addCampanaCorreo({
    asunto: asuntoValido((req.body || {}).asunto),
    cuerpoHtml: '',
    plantilla: 'buen-fin',
    ebookIds: promoBuenFin.masVendidos(4).map((e) => e.id),
    contactoIds: destinatarios.map((c) => c.id),
  });
  res.status(202).json(campana);
  procesarCampana(campana.id).catch(() => {});
});

// ---- Carrusel de imagenes del inicio (publicidad) ----
router.get('/api/hero-carrusel', requireAdmin, (req, res) => {
  res.json(store.getHeroCarrusel());
});

router.post('/api/hero-carrusel/upload', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const item = store.addHeroCarruselImagen({
    url: `/uploads/${req.file.filename}`,
    filename: req.file.filename,
    titulo: req.body.title || '',
  });
  res.status(201).json(item);
});

router.patch('/api/hero-carrusel/:id', requireAdmin, (req, res) => {
  const item = store.updateHeroCarruselImagen(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/hero-carrusel/:id', requireAdmin, (req, res) => {
  const item = store.deleteHeroCarruselImagen(req.params.id);
  if (item && item.filename) {
    fs.unlink(path.join(UPLOAD_DIR, item.filename), () => {});
  }
  res.json({ ok: true });
});

// ---- Productos de la tienda ----
router.get('/api/products', requireAdmin, (req, res) => {
  res.json(store.getProducts());
});

// Revisa que el archivo que se entrega al comprar cada producto exista de
// verdad en el volumen (y no solo que el producto tenga algo guardado en el
// campo "archivo") — util para detectar archivos perdidos de antes de que se
// corrigiera DATA_DIR, sin tener que volver a subir todo por si acaso.
router.get('/api/products/verificar-archivos', requireAdmin, (req, res) => {
  const resultado = store.getProducts().map((p) => {
    if (!p.archivo) {
      return { id: p.id, titulo: p.titulo, categoria: p.categoria, estado: 'sin_archivo' };
    }
    const existe = fs.existsSync(path.join(UPLOAD_DIR, path.basename(p.archivo)));
    return {
      id: p.id,
      titulo: p.titulo,
      categoria: p.categoria,
      archivoNombre: p.archivoNombre,
      estado: existe ? 'ok' : 'faltante',
    };
  });
  res.json(resultado);
});

function sanearProductosRelacionados(body, excludeId) {
  let saneado = body;
  if (Array.isArray(body.productosRelacionados)) {
    const idsValidos = new Set(
      store.getProducts().filter((p) => p.id !== Number(excludeId)).map((p) => p.id)
    );
    saneado = {
      ...saneado,
      productosRelacionados: [...new Set(body.productosRelacionados.map(Number))].filter((id) => idsValidos.has(id)),
    };
  }
  if ('esPaquete' in body) {
    saneado = { ...saneado, esPaquete: body.esPaquete === true };
  }
  return saneado;
}

router.post('/api/products', requireAdmin, (req, res) => {
  const item = store.addProduct(sanearProductosRelacionados(req.body || {}));
  res.status(201).json(item);
});

router.patch('/api/products/:id', requireAdmin, (req, res) => {
  const item = store.updateProduct(req.params.id, sanearProductosRelacionados(req.body || {}, req.params.id));
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/products/:id', requireAdmin, (req, res) => {
  const item = store.deleteProduct(req.params.id);
  if (item) borrarSiEsSubida(item.imagen);
  res.json({ ok: true });
});

// ---- Apartados del catalogo de eBooks (/ebooks-<slug>): se pueden crear
// nuevos, renombrar, o borrar desde /admin sin tocar codigo ----
router.get('/api/apartados-ebooks', requireAdmin, (req, res) => {
  res.json(store.getApartadosEbooks());
});

router.post('/api/apartados-ebooks', requireAdmin, (req, res) => {
  const { nombre, desc } = req.body || {};
  if (!nombre || !String(nombre).trim()) return res.status(400).json({ error: 'Ponle un nombre al apartado.' });
  const item = store.addApartadoEbook({ nombre, desc });
  res.status(201).json(item);
});

router.patch('/api/apartados-ebooks/:id', requireAdmin, (req, res) => {
  const item = store.updateApartadoEbook(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/apartados-ebooks/:id', requireAdmin, (req, res) => {
  store.deleteApartadoEbook(req.params.id);
  res.json({ ok: true });
});

// ---- Cursos presenciales/en línea (modalidad + duración, sin archivo
// descargable — se agenda por WhatsApp al comprar, ver src/email.js) ----
router.get('/api/cursos', requireAdmin, (req, res) => {
  res.json(store.getCursos());
});

router.post('/api/cursos', requireAdmin, (req, res) => {
  const item = store.addCurso(req.body || {});
  res.status(201).json(item);
});

router.patch('/api/cursos/:id', requireAdmin, (req, res) => {
  const item = store.updateCurso(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/cursos/:id', requireAdmin, (req, res) => {
  store.deleteCurso(req.params.id);
  res.json({ ok: true });
});

router.post('/api/products/:id/image', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const producto = store.getProduct(req.params.id);
  if (!producto) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrado' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const url = `/uploads/${req.file.filename}`;
  const anterior = producto.imagen;
  const item = store.updateProduct(req.params.id, { imagen: url });
  borrarSiEsSubida(anterior);
  res.status(201).json(item);
});

router.post('/api/products/:id/archivo', requireAdmin, uploadDocumento.single('file'), async (req, res) => {
  const producto = store.getProduct(req.params.id);
  if (!producto) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrado' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const url = `/uploads/${req.file.filename}`;
  const anterior = producto.archivo;
  const patch = { archivo: url, archivoNombre: req.file.originalname };

  // Si es un PDF y todavía no hay imagen puesta a mano, usamos la primera
  // página como carátula. Si el administrador ya eligió una imagen, se respeta.
  if (req.file.mimetype === 'application/pdf' && !producto.imagen) {
    const caratula = await generarYGuardarCaratula(req.file.path);
    if (caratula) patch.imagen = caratula;
  }

  const item = store.updateProduct(req.params.id, patch);
  borrarSiEsSubida(anterior);
  res.status(201).json(item);
});

router.delete('/api/products/:id/archivo', requireAdmin, (req, res) => {
  const producto = store.getProduct(req.params.id);
  if (!producto) return res.status(404).json({ error: 'No encontrado' });
  const anterior = producto.archivo;
  const item = store.updateProduct(req.params.id, { archivo: '', archivoNombre: '' });
  borrarSiEsSubida(anterior);
  res.json(item);
});

// ---- Galería de fotos extra por producto (para su página propia /ebooks/slug) ----
router.post('/api/products/:id/galeria', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const producto = store.getProduct(req.params.id);
  if (!producto) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrado' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const item = store.addProductoGaleriaImagen(req.params.id, {
    url: `/uploads/${req.file.filename}`,
    filename: req.file.filename,
  });
  res.status(201).json(item);
});

router.delete('/api/products/:id/galeria/:imagenId', requireAdmin, (req, res) => {
  const eliminada = store.deleteProductoGaleriaImagen(req.params.id, req.params.imagenId);
  if (eliminada && eliminada.filename) {
    fs.unlink(path.join(UPLOAD_DIR, eliminada.filename), () => {});
  }
  res.json({ ok: true });
});

// Carga masiva: varios archivos a la vez, cada uno con su propio nombre y
// precio. Crea un producto por archivo; si es PDF, genera su carátula sola.
router.post('/api/products/subir-lote', requireAdmin, uploadDocumento.array('archivos', 20), async (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).json({ error: 'Selecciona al menos un archivo' });
  const categoria = ['ebook', 'anexo', 'recetario'].includes(req.body.categoria) ? req.body.categoria : 'ebook';
  let titulos = [];
  let precios = [];
  try { titulos = JSON.parse(req.body.titulos || '[]'); } catch (e) { titulos = []; }
  try { precios = JSON.parse(req.body.precios || '[]'); } catch (e) { precios = []; }

  const creados = [];
  for (let i = 0; i < req.files.length; i++) {
    const file = req.files[i];
    const titulo = (titulos[i] && String(titulos[i]).trim()) || path.parse(file.originalname).name;
    const precio = precios[i] != null ? String(precios[i]).trim() : '';

    let item = store.addProduct({
      categoria,
      titulo,
      precio,
      archivo: `/uploads/${file.filename}`,
      archivoNombre: file.originalname,
    });

    if (file.mimetype === 'application/pdf') {
      const caratula = await generarYGuardarCaratula(file.path);
      if (caratula) item = store.updateProduct(item.id, { imagen: caratula }) || item;
    }

    creados.push(item);
  }
  res.status(201).json(creados);
});

// ---- Blog de recetas gratuitas ----
router.get('/api/blog', requireAdmin, (req, res) => {
  res.json(store.getBlogPosts());
});

// Qué artículos gustan: reacciones, vistas y clics por entrada.
// También con la clave de solo lectura (X-Lectura-Key) para el medidor diario.
// porDia: { 'AAAA-MM-DD': { vistas: {vista, taller…}, origen: {historias…}, reacciones: {encanta…} } }
router.get('/api/blog/reacciones', requireAdminOLectura, (req, res) => {
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(req.query.desde || '') ? req.query.desde : '';
  const filas = store.getBlogPosts().map((p) => {
    const r = p.reacciones || {};
    const total = Object.values(r).reduce((a, n) => a + n, 0);
    const porDia = {};
    for (const [campo, nombre] of [['statsDia', 'vistas'], ['origenDia', 'origen'], ['reaccionesDia', 'reacciones']]) {
      for (const [fecha, v] of Object.entries(p[campo] || {})) {
        if (desde && fecha < desde) continue;
        (porDia[fecha] = porDia[fecha] || {})[nombre] = v;
      }
    }
    return { slug: p.slug, titulo: p.titulo, publicado: !!p.publicado, publicarEn: p.publicarEn || null,
      reacciones: r, total, stats: p.stats || {}, porDia };
  }).sort((a, b) => b.total - a.total);
  res.json(filas);
});

router.post('/api/blog', requireAdmin, (req, res) => {
  const { titulo, resumen, contenido, slug, productoRelacionadoId, publicado } = req.body || {};
  if (!titulo || !String(titulo).trim()) return res.status(400).json({ error: 'Ponle un título a la entrada.' });
  const item = store.addBlogPost({
    titulo: String(titulo).trim(),
    resumen: String(resumen || '').trim(),
    contenido: String(contenido || '').trim(),
    slug: String(slug || '').trim(),
    productoRelacionadoId: productoRelacionadoId ? Number(productoRelacionadoId) : null,
    publicado: !!publicado,
  });
  res.status(201).json(item);
});

router.patch('/api/blog/:id', requireAdmin, (req, res) => {
  const patch = { ...(req.body || {}) };
  if (Object.prototype.hasOwnProperty.call(patch, 'productoRelacionadoId')) {
    patch.productoRelacionadoId = patch.productoRelacionadoId ? Number(patch.productoRelacionadoId) : null;
  }
  const item = store.updateBlogPost(req.params.id, patch);
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/blog/:id', requireAdmin, (req, res) => {
  const item = store.deleteBlogPost(req.params.id);
  if (item) borrarSiEsSubida(item.imagen);
  res.json({ ok: true });
});

router.post('/api/blog/:id/image', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const post = store.getBlogPost(req.params.id);
  if (!post) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrado' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const url = `/uploads/${req.file.filename}`;
  const anterior = post.imagen;
  const item = store.updateBlogPost(req.params.id, { imagen: url, imagenNombre: req.file.originalname });
  borrarSiEsSubida(anterior);
  res.status(201).json(item);
});

// ---- Ventas (pedidos de Mercado Pago + cobros de membresia) ----
// ---- Correos de la masterclass del plan de ventas (src/correosMasterclass.js) ----
router.get('/api/masterclass/correos', requireAdmin, (req, res) => {
  const correos = require('../correosMasterclass');
  res.json({ ...correos.resumen(), correos: Object.entries(correos.CORREOS).map(([n, c]) => ({ n: Number(n), titulo: c.titulo })) });
});

router.get('/api/masterclass/correos/vista/:n', requireAdmin, (req, res) => {
  const correos = require('../correosMasterclass');
  const n = Number(req.params.n);
  if (!correos.CORREOS[n]) return res.status(404).send('No existe.');
  const { asunto, html } = correos.ejemplo(n);
  res.type('html').send(html.replace('<body', `<body data-asunto="${asunto.replace(/"/g, '&quot;')}"`));
});

router.post('/api/masterclass/recetario/prueba', requireAdmin, async (req, res) => {
  const correo = String((req.body || {}).email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'Escribe el correo donde quieres recibir la prueba.' });
  try {
    await require('../correosMasterclass').pruebaRecetario(correo);
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: e.message || 'No se pudo mandar la prueba.' });
  }
});

router.post('/api/masterclass/correo7/mandar', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  if (!contenido.clasegratis_fecha) return res.status(400).json({ error: 'No hay masterclass configurada.' });
  if (!acceso.accesoAbierto(contenido)) return res.status(400).json({ error: 'El acceso anticipado ya está cerrado.' });
  store.updateContent({ masterclass_correo7_fecha: contenido.clasegratis_fecha });
  res.status(202).json({ ok: true });
  require('../correosMasterclass').revisar().catch(() => {});
});

router.post('/api/masterclass/correo8/mandar', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  if (!contenido.clasegratis_fecha) return res.status(400).json({ error: 'No hay masterclass configurada.' });
  const publico = (req.body || {}).publico === 'pagados' ? 'pagados' : 'todos';
  store.updateContent({ masterclass_correo8_fecha: contenido.clasegratis_fecha, masterclass_correo8_publico: publico });
  res.status(202).json({ ok: true });
  require('../correosMasterclass').revisar().catch(() => {});
});

router.post('/api/masterclass/correos/prueba', requireAdmin, async (req, res) => {
  const correos = require('../correosMasterclass');
  const { enviarCorreoHtml } = require('../email');
  const n = Number((req.body || {}).n);
  const correo = String((req.body || {}).email || '').trim().toLowerCase();
  if (!correos.CORREOS[n]) return res.status(400).json({ error: 'Correo no válido.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'Escribe el correo donde quieres recibir la prueba.' });
  try {
    const { asunto, html } = correos.ejemplo(n);
    await enviarCorreoHtml({ to: correo, asunto: `[PRUEBA] ${asunto}`, html });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: e.message || 'No se pudo mandar la prueba.' });
  }
});

// ---- Correos de talleres (9, 11) y boletin de los lunes (13) del plan de ventas ----
// Ejemplo con un taller real proximo (o el ultimo que haya).
function sesionDeEjemplo() {
  const sesiones = store.getSesionesTaller().filter((s) => s.titulo);
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
  return sesiones.find((s) => s.fecha >= hoy && s.fotoUrl) || sesiones.find((s) => s.fecha >= hoy) || sesiones[sesiones.length - 1] || null;
}

function correoTallerDeEjemplo(n) {
  const contenido = store.getContent();
  const sesion = sesionDeEjemplo();
  const sede = sesion ? store.getSedes().find((x) => x.id === sesion.sedeId) : null;
  const arte = sesion && sesion.fotoUrl ? (/^https?:/.test(sesion.fotoUrl) ? sesion.fotoUrl : `${SITE_URL}${sesion.fotoUrl}`) : '';
  if (n === 9) {
    return require('../email').correoConfirmacionPagoTaller({
      nombre: 'Rosa', taller: sesion ? sesion.titulo : 'Galletas Decoradas', fecha: sesion ? sesion.fecha : '',
      horario: sesion ? String(sesion.horario || '').split(',')[0].trim() : '', sede: sede ? `Endulcora ${sede.nombre}` : '',
      direccion: sede ? sede.direccion : '', mapaLink: sede ? sede.mapaLink : '', queAprendes: sesion ? sesion.queAprendes : '',
      tipoPago: 'anticipo', saldo: sesion && sesion.precioTotal && sesion.anticipo ? sesion.precioTotal - sesion.anticipo : 0,
      comunidadLink: contenido.comunidad_avisos_link, numeroWhatsapp: contenido.whatsapp_numero, arteUrl: arte,
    });
  }
  if (n === 11) {
    // De preferencia un taller con eBook relacionado, para ver el correo completo.
    const ct = require('../correosTaller');
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
    const conEbook = store.getSesionesTaller().find((s) => s.fecha >= hoy && s.titulo && ct.ebookDeTaller(s.titulo, s)) || sesion;
    const ins = { id: 0, resenaToken: 'ejemplo', nombre: 'Rosa', taller: conEbook ? conEbook.titulo : 'Galletas Decoradas' };
    return ct.correoGracias(ins, conEbook, contenido);
  }
  if (n === 13) {
    const boletin = require('../boletinSemanal');
    const { proximo } = boletin.estado();
    const datos = boletin.armarDatos(boletin.horaEnvio(proximo.lunes), contenido);
    return { asunto: datos.asunto, html: boletin.htmlBoletin(datos, { nombre: 'Laura', unsubscribeUrl: '#' }, contenido) };
  }
  return null;
}

router.get('/api/correos-taller', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  const sesion = sesionDeEjemplo();
  const ebook = sesion ? require('../correosTaller').ebookDeTaller(sesion.titulo, sesion) : null;
  res.json({
    graciasActivo: contenido.taller_gracias_activo !== 'false',
    graciasEnviados: store.getInscripcionesTaller().filter((i) => i.graciasEnviado).length,
    resenasDejadas: store.getInscripcionesTaller().filter((i) => i.resenaDejada).length,
    ejemplo: sesion ? { titulo: sesion.titulo, ebook: ebook ? ebook.titulo : '' } : null,
    boletin: require('../boletinSemanal').estado(),
  });
});

router.get('/api/correos-taller/vista/:n', requireAdmin, (req, res) => {
  const correo = correoTallerDeEjemplo(Number(req.params.n));
  if (!correo) return res.status(404).send('No existe.');
  res.type('html').send(correo.html.replace('<body', `<body data-asunto="${correo.asunto.replace(/"/g, '&quot;')}"`));
});

router.post('/api/correos-taller/prueba', requireAdmin, async (req, res) => {
  const correo = String((req.body || {}).email || '').trim().toLowerCase();
  const ejemplo = correoTallerDeEjemplo(Number((req.body || {}).n));
  if (!ejemplo) return res.status(400).json({ error: 'Correo no válido.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'Escribe el correo donde quieres recibir la prueba.' });
  try {
    await require('../email').enviarCorreoHtml({ to: correo, asunto: `[PRUEBA] ${ejemplo.asunto}`, html: ejemplo.html });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: e.message || 'No se pudo mandar la prueba.' });
  }
});

// Ajustes del boletin: activo, taller destacado, eBook y pausar un lunes.
router.patch('/api/boletin', requireAdmin, (req, res) => {
  const b = req.body || {};
  const patch = {};
  if ('activo' in b) patch.boletin_activo = b.activo ? 'true' : 'false';
  if ('taller' in b) patch.boletin_taller_destacado = String(b.taller || '').trim();
  if ('ebookId' in b) patch.boletin_ebook_id = b.ebookId ? String(Number(b.ebookId) || '') : '';
  if ('pausadoLunes' in b) {
    const l = String(b.pausadoLunes || '');
    if (l && !/^\d{4}-\d{2}-\d{2}$/.test(l)) return res.status(400).json({ error: 'Fecha no válida.' });
    patch.boletin_pausado_lunes = l;
  }
  if ('graciasActivo' in b) patch.taller_gracias_activo = b.graciasActivo ? 'true' : 'false';
  store.updateContent(patch);
  res.json(require('../boletinSemanal').estado());
});

// ---- Recordatorios automaticos del Buen Fin (ver src/recordatoriosBuenFin.js) ----
router.get('/api/buen-fin/recordatorios', requireAdmin, (req, res) => {
  res.json({
    activo: store.getContent().buenfin_recordatorios_activo !== 'false',
    recordatorios: recordatoriosBuenFin.programacion(),
    carritos: recordatoriosBuenFin.resumenCarritos(),
    pendientesCarrito: recordatoriosBuenFin.candidatosCarrito().length,
  });
});

// Correo de ejemplo de cada recordatorio (los "pagos a medias" con 3 de los
// mas vendidos como si los hubiera elegido).
function datosVistaRecordatorio(clave) {
  if (clave === 'carrito') {
    const elegidos = promoBuenFin.masVendidosPromo(3).map((e) => ({ id: e.id, titulo: e.titulo, imagen: e.imagen || '' }));
    return { ...promoBuenFin.datosCorreo([]), variante: 'carrito', elegidos, nombre: 'Laura', unsubscribeUrl: '#' };
  }
  return {
    ...promoBuenFin.datosCorreo(promoBuenFin.masVendidosPromo(4).map((e) => e.id)),
    variante: clave,
    comprasComunidad: promoBuenFin.resumenVentas().compras,
    nombre: 'Laura',
    unsubscribeUrl: '#',
  };
}
const CLAVES_RECORDATORIO = ['tres-dias', 'ultimo-dia', 'carrito'];

router.get('/api/buen-fin/recordatorios/vista/:clave', requireAdmin, (req, res) => {
  if (!CLAVES_RECORDATORIO.includes(req.params.clave)) return res.status(404).send('No existe.');
  res.type('html').send(htmlCorreoBuenFin(datosVistaRecordatorio(req.params.clave)));
});

router.post('/api/buen-fin/recordatorios/prueba', requireAdmin, async (req, res) => {
  const { clave, email } = req.body || {};
  if (!CLAVES_RECORDATORIO.includes(clave)) return res.status(400).json({ error: 'Recordatorio no válido.' });
  const correo = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.status(400).json({ error: 'Escribe el correo donde quieres recibir la prueba.' });
  const r = recordatoriosBuenFin.RECORDATORIOS.find((x) => x.clave === clave);
  const asunto = r ? r.asunto : 'Tus eBooks del Buen Fin te esperan 🛒';
  try {
    await enviarCorreoBuenFin({ to: correo, asunto: `[PRUEBA] ${asunto}`, ...datosVistaRecordatorio(clave), unsubscribeUrl: `${SITE_URL}/` });
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: e.message || 'No se pudo mandar la prueba.' });
  }
});

// Vuelve a mandar el correo de compra con sus botones de descarga (ej. el
// cliente lo borro, le cayo en spam o se subio un archivo que faltaba).
router.post('/api/orders/:id/reenviar-correo', requireAdmin, async (req, res) => {
  const order = store.getOrder(req.params.id);
  if (!order || order.estado !== 'aprobado') return res.status(404).json({ error: 'Pedido no encontrado o sin pagar.' });
  if (!order.email) return res.status(400).json({ error: 'Este pedido no tiene correo.' });
  if (!(order.items || []).some((i) => i.tipo === 'producto')) return res.status(400).json({ error: 'Este pedido no tiene archivos para descargar.' });
  try {
    await entregas.mandarCorreoCompra(order);
    res.json({ ok: true, email: order.email, faltan: entregas.faltantesDelPedido(order) });
  } catch (err) {
    entregas.registrarFalloCorreo(order, err);
    res.status(502).json({ error: `No se pudo mandar: ${err.message}` });
  }
});

// Entrega manual de un ebook pagado en un taller (no en la web): crea un
// pedido de $0 aprobado solo con ese ebook y manda el correo normal de
// compra, con el link de descarga de ese archivo. No repite: si ya hay una
// entrega de ese ebook a ese correo, no manda nada.
router.post('/api/orders/entrega-taller', requireAdmin, async (req, res) => {
  const { email, productoId, prueba } = req.body || {};
  const correo = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE_ADMIN.test(correo)) return res.status(400).json({ error: 'Correo no válido.' });
  const prod = store.getProducts().find((p) => p.id === Number(productoId));
  if (!prod || prod.categoria !== 'ebook' || prod.retiradoA) return res.status(400).json({ error: 'Ebook no encontrado.' });
  const previa = store.getOrders().find((o) => o.entregaTaller && String(o.email).toLowerCase() === correo && (o.items || []).some((i) => i.itemId === prod.id));
  if (previa && !prueba) return res.json({ ok: true, repetido: true, pedido: previa.id });
  const o = store.addOrder({ items: [{ tipo: 'producto', itemId: prod.id, titulo: prod.titulo, precio: 0, cantidad: 1 }], total: 0, email: correo, viewToken: crypto.randomBytes(24).toString('hex') });
  const order = store.updateOrder(o.id, { estado: 'aprobado', entregaTaller: true, descargaToken: crypto.randomBytes(24).toString('hex') });
  try {
    await entregas.mandarCorreoCompra(order);
    res.json({ ok: true, pedido: order.id, titulo: prod.titulo });
  } catch (err) {
    entregas.registrarFalloCorreo(order, err);
    res.status(502).json({ error: `No se pudo mandar: ${err.message}`, pedido: order.id });
  }
});

// Revision de todos los archivos que se venden (faltan, PDF dañado, pesado).
router.get('/api/archivos/revision', requireAdmin, (req, res) => {
  res.json(entregas.revisarArchivos());
});

// Revisar pendientes con Mercado Pago (ver src/revisarPagos.js): corre en
// segundo plano y el admin consulta el avance.
router.get('/api/orders/revisar-pendientes', requireAdmin, (req, res) => {
  res.json({ ...revisarPagos.estadoRevision(), pendientes: revisarPagos.pedidosPendientes().length });
});

router.post('/api/orders/revisar-pendientes', requireAdmin, (req, res) => {
  if (!require('./checkout').mpClient()) return res.status(503).json({ error: 'Mercado Pago todavía no está configurado.' });
  const actual = revisarPagos.estadoRevision();
  if (!actual.enCurso) {
    revisarPagos.revisarPendientes({ origen: 'boton' }).catch((err) => console.error('[admin] Revisión de pendientes:', err.message));
  }
  res.status(202).json({ ...revisarPagos.estadoRevision(), pendientes: revisarPagos.pedidosPendientes().length });
});

router.get('/api/orders', requireAdminOLectura, (req, res) => {
  // Pedidos pagados con archivos: link de descargas (para mandarlo por
  // WhatsApp), estado del correo y archivos que falten.
  const pedidos = store.getOrders().map((o) => {
    const conOrigen = { ...o, origen: origenTrafico.origenDe(o) };
    if (o.estado !== 'aprobado' || !(o.items || []).some((i) => i.tipo === 'producto')) return conOrigen;
    return { ...conOrigen, entrega: { link: entregas.linkEbooks(o), faltan: entregas.faltantesDelPedido(o) } };
  });
  const pagosMembresia = store.getMembresiaPagos().map((p) => ({
    id: `membresia-${p.id}`,
    estado: p.estado,
    createdAt: p.createdAt,
    items: [{ cantidad: 1, titulo: 'Membresía Endulcora (mensual)', precio: p.monto }],
    total: p.monto,
    email: p.email || 'sin correo',
    // Un cobro de membresia lo genera la suscripcion, no una visita: no tiene
    // origen que buscar y no debe contar como "sin dato".
    origen: { clave: 'membresia', etiqueta: 'Cobro de membresía' },
  }));
  const todos = [...pedidos, ...pagosMembresia].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(todos);
});

// Trae de Mercado Pago los cobros de membresia que falten por registrar
// (por ejemplo, los de antes de que existiera este registro, o si algun
// aviso del webhook no llego). Repara el historial contable sin depender
// solo del webhook.
router.post('/api/membresia/sincronizar-pagos', requireAdmin, async (req, res) => {
  // Ojo: esto incluye a cualquier cliente que ALGUNA VEZ haya tenido una
  // suscripcion (aunque ya la haya cancelado o pausado) — el id de Mercado
  // Pago no se borra al cancelar, se necesita para poder seguir viendo su
  // historial de cobros pasados. No es lo mismo que "suscripciones activas
  // ahora mismo" (para eso, compara con el numero que se ve en Mercado Pago).
  const usuarios = store.getUsers().filter((u) => u.membresiaPreapprovalId);
  let agregados = 0;
  let corregidos = 0;
  for (const usuario of usuarios) {
    agregados += await sincronizarPagosDePreapproval(usuario.membresiaPreapprovalId, usuario);
    // Ademas del historial de pagos, trae el estado REAL de la suscripcion
    // desde Mercado Pago y lo aplica localmente — repara a cualquier
    // cliente cuyo aviso de webhook nunca haya llegado (por ejemplo, quien
    // se suscribio antes de que se configurara notification_url) y se haya
    // quedado sin acceso a pesar de tener el cobro aprobado.
    if (await sincronizarEstadoDePreapproval(usuario.membresiaPreapprovalId)) corregidos += 1;
  }
  const activos = store.getUsers().filter((u) => u.membresiaEstado === 'activa').length;
  res.json({ agregados, corregidos, usuariosRevisados: usuarios.length, activos });
});

// El numero es permanente, por la fecha de la primera activacion de cada
// quien en toda su historia (se calcula sobre TODOS los que alguna vez
// fueron miembros, para que no cambie si alguien cancela) — pero la lista
// que se muestra solo incluye a quien tiene la membresia activa ahora mismo,
// no a cancelados ni pendientes. Por eso puede haber huecos en los numeros.
// «Activa» = tiene acceso hoy, no = paga. Se separa en 4 grupos:
// pagando (ultimo cobro aprobado), mes gratis con tarjeta domiciliada,
// mes gratis sin tarjeta (termina solo en `hasta`) y cobro fallido
// (Mercado Pago reintenta; conserva el acceso por decision de Manuel).
function categoriaMembresia(u, ultimoCobro, ahora) {
  if (regalo.regaloActivo(u, ahora)) {
    return u.membresiaRegaloCancelada
      ? { categoria: 'gratis_sin_tarjeta', hasta: u.membresiaRegaloHasta }
      : { categoria: 'gratis_domiciliado', hasta: u.membresiaRegaloHasta };
  }
  if (!u.membresiaPreapprovalId) return { categoria: 'gratis_sin_tarjeta', hasta: '' };
  const cobro = ultimoCobro.get(u.id);
  if (cobro && cobro.estado === 'aprobado') return { categoria: 'pagando', ultimoCobro: cobro.fecha };
  return { categoria: 'cobro_fallido', ultimoCobro: cobro ? cobro.fecha : '' };
}

router.get('/api/membresia/suscriptores', requireAdminOLectura, (req, res) => {
  const ahora = new Date();
  // Ultimo cobro de cada quien (getMembresiaPagos viene del mas nuevo al
  // mas viejo); los "programado" no cuentan como intento.
  const ultimoCobro = new Map();
  for (const p of store.getMembresiaPagos()) {
    if (!p.userId || p.estado === 'programado' || ultimoCobro.has(p.userId)) continue;
    ultimoCobro.set(p.userId, p);
  }
  const lista = store
    .getUsers()
    .filter((u) => u.membresiaPrimeraActivacion)
    .sort((a, b) => new Date(a.membresiaPrimeraActivacion) - new Date(b.membresiaPrimeraActivacion))
    .map((u, i) => ({
      numero: i + 1,
      nombre: u.nombre,
      email: u.email,
      membresiaEstado: u.membresiaEstado,
      membresiaPrimeraActivacion: u.membresiaPrimeraActivacion,
      ...categoriaMembresia(u, ultimoCobro, ahora),
    }))
    .filter((u) => u.membresiaEstado === 'activa');
  res.json(lista);
});

// Quien suspendio la revision de pagos (src/membresiaMorosos.js), con su
// ultimo cobro aprobado segun Mercado Pago, para avisarles (24 nov 2026).
router.get('/api/membresia/suspensiones', requireAdminOLectura, async (req, res) => {
  const { cobrosDePreapprovalEnMercadoPago } = require('./membresia');
  const afectados = store.getUsers().filter((u) => u.membresiaSuspendidaEn || u.membresiaSuspensionErronea);
  const filas = [];
  for (const u of afectados) {
    const cobros = await cobrosDePreapprovalEnMercadoPago(u.membresiaPreapprovalId);
    const aprobados = (cobros || []).filter((c) => c.estado === 'aprobado').map((c) => c.fecha).sort();
    const ultimo = aprobados.length ? aprobados[aprobados.length - 1] : '';
    let situacion;
    if (u.membresiaSuspensionErronea) situacion = 'Suspendida por error, acceso regresado';
    else if (cobros === null) situacion = 'Suspendida (no se pudo consultar Mercado Pago)';
    else if (ultimo && require('../membresiaMorosos').cobroQueCubria(u, cobros)) situacion = 'Suspendida por error: tenía un cobro vigente (pendiente de reparar)';
    else if (ultimo) situacion = 'Suspendida; su último cobro tiene más de 30 días';
    else situacion = 'Suspendida; nunca le entró un cobro';
    filas.push({
      nombre: u.nombre || '', email: u.email, telefono: u.telefono || u.whatsapp || '',
      estadoActual: u.membresiaEstado, situacion,
      suspendidaEn: u.membresiaSuspendidaEn || u.membresiaSuspensionErronea || '',
      ultimoCobroAprobado: ultimo, accesoHasta: u.membresiaRegaloHasta || '',
    });
  }
  if (req.query.formato === 'csv') {
    const cols = Object.keys(filas[0] || { nombre: '', email: '' });
    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="membresias-suspendidas.csv"');
    return res.send('\ufeff' + [cols.join(','), ...filas.map((f) => cols.map((c) => esc(f[c])).join(','))].join('\n'));
  }
  res.json(filas);
});

// ---- Suscriptores del correo (footer) ----
router.get('/api/newsletter', requireAdmin, (req, res) => {
  res.json(store.getSubscribers());
});

// ---- Inscripciones a talleres (formulario publico) ----
// Control del beneficio del Club: quien uso su precio de miembro en talleres.
router.get('/api/descuentos-miembro', requireAdminOLectura, (req, res) => {
  const c = store.getContent();
  res.json({ precio: c.taller_precio_miembro, limite: c.taller_miembro_talleres_mes, items: store.getDescuentosMiembro() });
});

router.get('/api/inscripciones-taller', requireAdminOLectura, (req, res) => {
  // Mismo criterio que en Ventas: "comoSeEntero" es lo que la persona dice,
  // "origen" es lo que de verdad paso segun los ids de clic que traia.
  res.json(store.getInscripcionesTallerConfirmadas().map((i) => ({ ...i, origen: origenTrafico.origenDe(i) })));
});

router.delete('/api/inscripciones-taller/:id', requireAdmin, (req, res) => {
  store.deleteInscripcionTaller(req.params.id);
  res.json({ ok: true });
});

// Casilla «Capturado por Lex» (control para que no se pierda ningun registro).
router.patch('/api/inscripciones-taller/:id/capturado', requireAdmin, (req, res) => {
  const item = store.marcarCapturadoInscripcionTaller(req.params.id, !!(req.body || {}).capturado);
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

// Marca a mano el pago de una inscripcion (anticipo o total) mientras no
// existe el cobro automatico por Mercado Pago — ver Fase 3.
const ESTADOS_PAGO_TALLER = ['pendiente', 'pagado', 'cancelado'];
router.patch('/api/inscripciones-taller/:id/pago', requireAdmin, (req, res) => {
  const { tipoPago, montoPagado, estadoPago, pagoId, formaPago } = req.body || {};
  if (estadoPago !== undefined && !ESTADOS_PAGO_TALLER.includes(estadoPago)) {
    return res.status(400).json({ error: 'Estado de pago no válido.' });
  }
  const item = store.actualizarPagoInscripcionTaller(req.params.id, { tipoPago, montoPagado, estadoPago, pagoId, formaPago });
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

// Registro manual desde /admin: para inscripciones y pagos que nunca pasan
// por el sitio (ej. la promoción de $800 que se cobra en efectivo directo
// en la sucursal a quien ya tomó un taller). A diferencia del formulario
// publico, aqui no se pide aviso de privacidad por pantalla — quien lo
// registra ya tiene el consentimiento de la persona en persona.
router.post('/api/inscripciones-taller', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const sesionTallerId = Number(b.sesionTallerId);
  const nombre = String(b.nombre || '').trim();
  const whatsapp = String(b.whatsapp || '').trim();
  if (!sesionTallerId) return res.status(400).json({ error: 'Elige el taller.' });
  if (!nombre) return res.status(400).json({ error: 'Escribe el nombre.' });
  if (!whatsapp) return res.status(400).json({ error: 'Escribe el WhatsApp.' });
  if (estadoPagoInvalido(b.estadoPago)) return res.status(400).json({ error: 'Estado de pago no válido.' });

  const sesion = store.getSesionesTaller().find((s) => s.id === sesionTallerId);
  if (!sesion) return res.status(404).json({ error: 'Ese taller ya no está en el calendario.' });
  const sedeInfo = store.getSedes().find((s) => s.id === sesion.sedeId);

  const item = store.addInscripcionTaller({
    nombre,
    whatsapp,
    correo: String(b.correo || '').trim(),
    sesionTallerId: sesion.id,
    taller: sesion.titulo,
    fecha: sesion.fecha,
    sede: sedeInfo ? sedeInfo.nombre : '',
    horario: sesion.horario || '',
    montoAnticipo: String(b.montoPagado || ''),
    comoSeEntero: 'Registro manual en admin',
    aceptaAvisoPrivacidad: true,
  });
  const actualizado = store.actualizarPagoInscripcionTaller(item.id, {
    tipoPago: b.tipoPago,
    montoPagado: b.montoPagado,
    estadoPago: b.estadoPago || 'pagado',
    formaPago: b.formaPago || 'Efectivo',
  });

  // Mismo trato que un pago en linea confirmado: correo de confirmacion,
  // aviso al equipo y fila en Sheets — nunca deben tumbar el registro si
  // alguno falla (ej. Resend o Sheets sin configurar).
  if (actualizado.estadoPago === 'pagado') {
    if (actualizado.correo) {
      const contenido = store.getContent();
      enviarCorreoConfirmacionPagoTaller({
        to: actualizado.correo,
        nombre: actualizado.nombre,
        taller: actualizado.taller,
        fecha: actualizado.fecha,
        horario: actualizado.horario,
        sede: actualizado.sede,
        direccion: sedeInfo ? sedeInfo.direccion : '',
        mapaLink: sedeInfo ? sedeInfo.mapaLink : '',
        queAprendes: sesion.queAprendes,
        tipoPago: actualizado.tipoPago,
        montoPagado: actualizado.montoPagado,
        saldo: actualizado.saldo,
        comunidadLink: contenido.comunidad_avisos_link || '',
        numeroWhatsapp: contenido.whatsapp_numero,
        arteUrl: sesion && sesion.fotoUrl ? (/^https?:\/\//.test(sesion.fotoUrl) ? sesion.fotoUrl : `${SITE_URL}${sesion.fotoUrl}`) : '',
      }).catch((err) => {
        console.error(`[admin] No se pudo mandar el correo de confirmacion del registro manual ${actualizado.id}:`, err.message);
      });
    }
    avisarEquipoNuevoTaller(actualizado).catch((err) => {
      console.error(`[admin] No se pudo mandar el aviso al equipo del registro manual ${actualizado.id}:`, err.message);
    });
    sincronizarInscripcionTaller(actualizado).catch((err) => {
      console.error(`[admin] No se pudo sincronizar con Google Sheets el registro manual ${actualizado.id}:`, err.message);
    });
  }

  res.status(201).json(actualizado);
});

function estadoPagoInvalido(estadoPago) {
  return estadoPago !== undefined && !ESTADOS_PAGO_TALLER.includes(estadoPago);
}

// ---- Google Sheets ("Inscritos 2026", Fase 4) ----
// Antes de que el servidor escriba una sola fila solo, hay que ver que
// columnas tiene de verdad la hoja real (nunca se adivina el orden).
router.get('/api/google-sheets/estado', requireAdmin, async (req, res) => {
  if (!googleSheets.configurado()) {
    return res.json({ configurado: false, faltantes: googleSheets.faltantes() });
  }
  try {
    const hojas = await googleSheets.listarHojas();
    const hoja = String(req.query.hoja || hojas[0] || '').trim();
    const encabezados = hoja ? await googleSheets.leerEncabezados(hoja) : [];
    res.json({ configurado: true, hojas, hoja, encabezados });
  } catch (e) {
    res.status(502).json({ configurado: true, error: e.message });
  }
});

// ---- Calendario fisico de talleres (sincronizacion automatica) ----
router.get('/api/calendario-fisico/estado', requireAdmin, async (req, res) => {
  if (!googleSheets.configurado()) {
    return res.json({ configurado: false, faltantes: googleSheets.faltantes() });
  }
  try {
    const hojas = await googleSheets.listarHojas(GOOGLE_SHEETS.calendarioFisicoId);
    res.json({ configurado: true, hojas });
  } catch (e) {
    res.status(502).json({ configurado: true, error: e.message });
  }
});

router.post('/api/calendario-fisico/sincronizar', requireAdmin, async (req, res) => {
  try {
    const resultado = await sincronizarCalendarioFisico();
    res.json(resultado);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// ---- Registros del QR de captura (multistream) ----
router.get('/api/registros-qr', requireAdmin, (req, res) => {
  res.json(store.getRegistrosQr());
});

router.delete('/api/registros-qr/:id', requireAdmin, (req, res) => {
  store.deleteRegistroQr(req.params.id);
  res.json({ ok: true });
});

// ---- Clase gratis en sala (p.ej. Pan de Muerto): registros + segmentacion
// al cierre del dia (ver src/routes/api.js para el registro publico y
// clasegratis_* en /api/content para la configuracion del evento) ----
// ---- Masterclasses: alta, activar y conteo por horario ----
router.get('/api/masterclasses', requireAdminOLectura, (req, res) => {
  res.json(store.listMasterclasses());
});
router.post('/api/masterclasses', requireAdmin, (req, res) => {
  const r = store.guardarMasterclass(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  if (req.body && req.body.activar) store.activarMasterclass(r.id);
  res.json(r);
});
router.post('/api/masterclasses/:id/activar', requireAdmin, (req, res) => {
  const m = store.activarMasterclass(req.params.id);
  if (!m) return res.status(404).json({ error: 'No existe esa masterclass.' });
  res.json(m);
});

router.get('/api/clase-gratis/registros', requireAdminOLectura, (req, res) => {
  res.json(store.getRegistrosClaseGratis());
});

router.patch('/api/clase-gratis/registros/:id', requireAdmin, (req, res) => {
  const { asistio, compro, seHizoMiembro } = req.body || {};
  const item = store.actualizarSegmentoClaseGratis(req.params.id, { asistio, compro, seHizoMiembro });
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/clase-gratis/registros/:id', requireAdmin, (req, res) => {
  store.deleteRegistroClaseGratis(req.params.id);
  res.json({ ok: true });
});

// Avisa por correo a todos los registrados de un horario de la clase gratis
// activa que ese horario se cancelo (ej. Manuel, 7 dic 2026: se cae el
// horario de las 18:00 de Casa de Jengibre por espacio). Manda en segundo
// plano y responde de una vez con cuantos van a recibir el aviso; no manda
// dos veces al mismo registro (horarioCanceladoEnviado).
router.post('/api/clase-gratis/cancelar-horario', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  const fecha = contenido.clasegratis_fecha;
  const horario = String((req.body || {}).horario || '').trim();
  if (!fecha) return res.status(400).json({ error: 'No hay clase gratis configurada.' });
  const horarios = String(contenido.clasegratis_horarios || '').split(',').map((h) => h.trim()).filter(Boolean);
  if (!horarios.includes(horario)) return res.status(400).json({ error: 'Ese horario no existe en la clase activa.' });
  const otrosHorarios = horarios.filter((h) => h !== horario);
  const registros = store.getRegistrosClaseGratis().filter((r) => r.fecha === fecha && r.horario === horario && r.correo && !r.horarioCanceladoEnviado);
  res.status(202).json({ ok: true, total: registros.length });
  const { enviarCorreoCancelacionHorarioClaseGratis } = require('../email');
  const tituloClase = String(contenido.clasegratis_titulo || '').replace(/^(masterclass|clase)( gratis)?:?\s*/i, '').trim();
  (async () => {
    for (const r of registros) {
      const contacto = store.getContactosCampana().find((c) => c.email === String(r.correo).toLowerCase());
      if (contacto && contacto.activo === false) {
        store.updateRegistroClaseGratis(r.id, { horarioCanceladoEnviado: 'omitido-baja' });
        continue;
      }
      try {
        await enviarCorreoCancelacionHorarioClaseGratis({
          to: r.correo,
          nombre: r.nombre,
          horario,
          fecha,
          tituloClase,
          otrosHorarios,
          numeroWhatsapp: contenido.whatsapp_numero,
        });
        store.updateRegistroClaseGratis(r.id, { horarioCanceladoEnviado: new Date().toISOString() });
      } catch (e) {
        console.error(`[clase-gratis] No se pudo mandar el aviso de cancelacion a ${r.correo}:`, e.message);
      }
      await new Promise((ok) => setTimeout(ok, 200));
    }
  })();
});

// ---- Control de aforo (correo "¿Asistirás?" con botones Sí/No + tope de
// cupo por horario, numero de inscrito) ----
router.get('/api/clase-gratis/confirmaciones/resumen', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  res.json({
    cupoPorHorario: store.cupoClaseGratisPorHorario(),
    resumen: store.resumenConfirmacionesClaseGratis(contenido.clasegratis_fecha),
    linkCompartible: `${SITE_URL}/confirmar-clase`,
    accesoAbierto: acceso.accesoAbierto(contenido),
    precioAcceso: acceso.precioAcceso(contenido),
  });
});

router.post('/api/clase-gratis/confirmaciones/mandar', requireAdmin, (req, res) => {
  const envioActual = store.getEnvioConfirmacionClaseGratis();
  if (envioActual && envioActual.estado !== 'terminada') {
    return res.status(400).json({ error: 'Ya hay un envío en curso.' });
  }
  // Solo a quien se registro a la master class configurada ahora (no a
  // registros de clases anteriores).
  const fechaActual = store.getContent().clasegratis_fecha;
  const ids = store.getRegistrosClaseGratis()
    .filter((r) => !r.correoConfirmarEnviado && r.fecha === fechaActual)
    .map((r) => r.id);
  if (!ids.length) return res.status(400).json({ error: 'No hay nadie pendiente de mandarle el correo de acceso anticipado.' });
  // Se marca de una vez como "ya se le mando" para que un reintento
  // posterior (ej. si llega gente nueva despues) no se lo vuelva a mandar
  // a quien ya lo recibio.
  ids.forEach((id) => store.marcarRecordatorioClaseGratisEnviado(id, 'correoConfirmarEnviado'));
  const envio = store.iniciarEnvioConfirmacionClaseGratis(ids);
  res.status(202).json(envio);
  require('../confirmacionClaseGratis').procesarEnvioConfirmacionClaseGratis().catch(() => {});
});

router.get('/api/clase-gratis/confirmaciones/envio', requireAdmin, (req, res) => {
  res.json(store.getEnvioConfirmacionClaseGratis());
});

// Override manual del equipo (ej. alguien avisa por telefono que ya no
// viene): usa la misma logica que si hubiera dado clic en "No" del correo.
router.post('/api/clase-gratis/confirmaciones/:id/marcar-no-asiste', requireAdmin, (req, res) => {
  const resultado = store.responderClaseGratis(req.params.id, 'no');
  if (!resultado) return res.status(404).json({ error: 'No encontrado' });
  res.json(resultado.item);
});

const ETIQUETA_SEGMENTO_CLASE_GRATIS = {
  asistio_no_compro: 'Asistió, no compró',
  asistio_compro: 'Asistió y compró',
  se_hizo_miembro: 'Se hizo miembro',
  no_asistio: 'No asistió',
};

router.get('/api/clase-gratis/registros/excel', requireAdmin, async (req, res) => {
  const registros = store.getRegistrosClaseGratis();

  // Una pestaña por cada fecha + horario real (cada sesion en la que la
  // gente de verdad se va a sentar), para que sirva directo como lista de
  // acomodo. Agrupar por fecha primero y horario despues, cada lista
  // ordenada alfabeticamente por nombre.
  const grupos = new Map();
  registros.forEach((r) => {
    const clave = `${r.fecha}|||${r.horario}`;
    if (!grupos.has(clave)) grupos.set(clave, { fecha: r.fecha, horario: r.horario, filas: [] });
    grupos.get(clave).filas.push(r);
  });
  const gruposOrdenados = [...grupos.values()].sort(
    (a, b) => a.fecha.localeCompare(b.fecha) || a.horario.localeCompare(b.horario)
  );

  const libro = new ExcelJS.Workbook();
  libro.creator = 'Endulcora';
  libro.created = new Date();

  const ETIQUETA_ASISTENCIA_CLASE_GRATIS = { si: 'Sí', no: 'No', '': 'Sin responder' };

  const usados = new Set();
  const columnas = [
    { header: 'N° inscrito', key: 'numeroInscrito', width: 11 },
    { header: '¿Asistirá?', key: 'asistencia', width: 12 },
    { header: 'Acceso anticipado', key: 'acceso', width: 20 },
    { header: 'Nombre', key: 'nombre', width: 26 },
    { header: 'WhatsApp', key: 'whatsapp', width: 16 },
    { header: 'Correo', key: 'correo', width: 28 },
    { header: '¿Ya tomó taller?', key: 'yaTomoTaller', width: 14 },
    { header: 'Interés', key: 'intereses', width: 26 },
    { header: 'Zona', key: 'zona', width: 18 },
    { header: 'Segmento', key: 'segmento', width: 20 },
    { header: 'Registrado el', key: 'createdAt', width: 18 },
  ];

  gruposOrdenados.forEach((grupo) => {
    const fechaLegible = grupo.fecha
      ? new Date(`${grupo.fecha}T00:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
      : 'Sin fecha';
    const MESES_CORTOS_HOJA = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const [anio, mesNum, diaNum] = (grupo.fecha || '').split('-').map(Number);
    const fechaCorta = grupo.fecha ? `${diaNum}-${MESES_CORTOS_HOJA[mesNum]}-${String(anio).slice(2)}` : 'S-fecha';
    // La fecha va primero para que nunca se corte: si el horario es largo,
    // lo que se recorta es el final, no la fecha.
    const nombreHoja = nombreHojaExcel(`${fechaCorta} ${grupo.horario}`.trim() || 'Clase gratis', usados);
    const hoja = libro.addWorksheet(nombreHoja);
    hoja.addRow([`Clase gratis — ${fechaLegible}${grupo.horario ? ` — ${grupo.horario}` : ''}`]);
    hoja.mergeCells(1, 1, 1, columnas.length);
    hoja.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF4E1454' } };
    hoja.addRow([]);

    // Solo key+width aqui: si se le pasa "header" a worksheet.columns, ExcelJS
    // reescribe la fila 1 completa con los encabezados y borra el titulo que
    // ya pusimos ahi. El encabezado real se agrega a mano, abajo.
    hoja.columns = columnas.map((c) => ({ key: c.key, width: c.width }));
    const filaEncabezado = hoja.addRow(columnas.map((c) => c.header));
    filaEncabezado.font = { bold: true };
    filaEncabezado.eachCell((celda) => {
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5A623' } };
    });

    // Primero los que ya tienen numero (en orden de gafete, para que sirva
    // directo como lista de acomodo), despues el resto por nombre.
    grupo.filas
      .sort((a, b) => {
        if (a.numeroInscrito && b.numeroInscrito) return a.numeroInscrito - b.numeroInscrito;
        if (a.numeroInscrito) return -1;
        if (b.numeroInscrito) return 1;
        return a.nombre.localeCompare(b.nombre);
      })
      .forEach((r) => {
        hoja.addRow({
          numeroInscrito: r.numeroInscrito || '',
          acceso: r.accesoEstado === 'pagado' ? (r.accesoTipo === 'presencial' ? 'Pagado · presencial' : 'Pagado · en línea') : '',
          asistencia: r.asistencia === 'si' && !r.numeroInscrito ? 'Sí (cupo lleno)' : (ETIQUETA_ASISTENCIA_CLASE_GRATIS[r.asistencia] || 'Sin responder'),
          nombre: r.nombre,
          whatsapp: r.whatsapp,
          correo: r.correo,
          yaTomoTaller: r.yaTomoTaller ? 'Sí' : 'No',
          intereses: r.interesTemas.join(', '),
          zona: textoZona(r),
          segmento: ETIQUETA_SEGMENTO_CLASE_GRATIS[r.segmento] || 'Sin marcar',
          createdAt: new Date(r.createdAt).toLocaleDateString('es-MX'),
        });
      });
  });

  if (!gruposOrdenados.length) {
    libro.addWorksheet('Sin registros').addRow(['Todavía no hay registros.']);
  }

  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="clase-gratis-endulcora.xlsx"');
  await libro.xlsx.write(res);
  res.end();
});

// ---- Registro unico para la clase en vivo (lunes a jueves): alternativa
// extra para quien no paga ni es miembro (ver POST /api/clase-en-vivo/registro
// y /confirmar-comunidad en src/routes/api.js, y comunidad_whatsapp_link en
// /api/content) ----
router.get('/api/clase-en-vivo/registros', requireAdmin, (req, res) => {
  res.json(store.getRegistrosVideoEnVivo());
});

router.delete('/api/clase-en-vivo/registros/:id', requireAdmin, (req, res) => {
  store.deleteRegistroVideoEnVivo(req.params.id);
  res.json({ ok: true });
});

// Recordatorio "hoy es tu clase" a quien se registro para la sesion de HOY
// (ver clase_dia_semana/clase_hora/clase_fecha_especifica en Contenido --
// la misma formula con la que se calculo la fecha de cada registro al
// anotarse). No es automatico: se manda a mano desde este boton, cuando el
// equipo decide que ya esta listo para enviarse.
router.post('/api/clase-en-vivo/recordatorio-hoy', requireAdmin, async (req, res) => {
  const contenido = store.getContent();
  const fechaHoy = store.proximaFechaClaseEnVivo(contenido.clase_dia_semana, contenido.clase_hora, contenido.clase_fecha_especifica);
  const registrosHoy = store.getRegistrosVideoEnVivo().filter((r) => r.fecha === fechaHoy && r.correo && !r.recordatorioHoyEnviado);
  if (!registrosHoy.length) {
    return res.status(400).json({ error: `No hay nadie pendiente de recordatorio para la clase de hoy (${fechaHoy}) -- o ya no hay registros, o ya se les mandó a todos.` });
  }
  const pie = require('../email').pieEndulcora(require('../email').datosPie(contenido));
  let enviados = 0;
  const fallidos = [];
  for (const registro of registrosHoy) {
    try {
      await enviarCorreoRecordatorioVideoEnVivo({
        to: registro.correo,
        nombre: registro.nombre,
        titulo: contenido.clase_titulo,
        descripcion: contenido.clase_descripcion,
        hora: contenido.clase_hora,
        link: `${SITE_URL}/endulcora-en-vivo`,
        pie,
      });
      store.marcarRecordatorioHoyVideoEnVivoEnviado(registro.id);
      enviados += 1;
    } catch (e) {
      fallidos.push({ correo: registro.correo, error: e.message || String(e) });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  res.json({ fecha: fechaHoy, total: registrosHoy.length, enviados, fallidos });
});

router.get('/api/clase-en-vivo/registros/excel', requireAdmin, async (req, res) => {
  const registros = store.getRegistrosVideoEnVivo();

  // Una pestaña por dia (cada sesion en vivo es un dia distinto), orden
  // alfabetico por nombre adentro de cada una.
  const grupos = new Map();
  registros.forEach((r) => {
    const clave = r.fecha || '';
    if (!grupos.has(clave)) grupos.set(clave, { fecha: r.fecha, filas: [] });
    grupos.get(clave).filas.push(r);
  });
  const gruposOrdenados = [...grupos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));

  const libro = new ExcelJS.Workbook();
  libro.creator = 'Endulcora';
  libro.created = new Date();

  const usados = new Set();
  const columnas = [
    { header: 'Nombre', key: 'nombre', width: 26 },
    { header: 'WhatsApp', key: 'whatsapp', width: 16 },
    { header: 'Correo', key: 'correo', width: 28 },
    { header: '¿Ya tomó taller?', key: 'yaTomoTaller', width: 14 },
    { header: 'Interés', key: 'intereses', width: 26 },
    { header: 'Zona', key: 'zona', width: 18 },
    { header: '¿Se unió a la comunidad?', key: 'comunidadConfirmada', width: 20 },
    { header: 'Registrado el', key: 'createdAt', width: 18 },
  ];

  gruposOrdenados.forEach((grupo) => {
    const fechaLegible = grupo.fecha
      ? new Date(`${grupo.fecha}T00:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : 'Sin fecha';
    const MESES_CORTOS_HOJA = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const [anio, mesNum, diaNum] = (grupo.fecha || '').split('-').map(Number);
    const fechaCorta = grupo.fecha ? `${diaNum}-${MESES_CORTOS_HOJA[mesNum]}-${String(anio).slice(2)}` : 'Sin fecha';
    const nombreHoja = nombreHojaExcel(fechaCorta, usados);
    const hoja = libro.addWorksheet(nombreHoja);
    hoja.addRow([`Video en vivo — ${fechaLegible}`]);
    hoja.mergeCells(1, 1, 1, columnas.length);
    hoja.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF4E1454' } };
    hoja.addRow([]);

    hoja.columns = columnas.map((c) => ({ key: c.key, width: c.width }));
    const filaEncabezado = hoja.addRow(columnas.map((c) => c.header));
    filaEncabezado.font = { bold: true };
    filaEncabezado.eachCell((celda) => {
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5A623' } };
    });

    grupo.filas
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .forEach((r) => {
        hoja.addRow({
          nombre: r.nombre,
          whatsapp: r.whatsapp,
          correo: r.correo,
          yaTomoTaller: r.yaTomoTaller ? 'Sí' : 'No',
          intereses: r.interesTemas.join(', '),
          zona: textoZona(r),
          comunidadConfirmada: r.comunidadConfirmada ? 'Sí' : 'No',
          createdAt: new Date(r.createdAt).toLocaleDateString('es-MX'),
        });
      });
  });

  if (!gruposOrdenados.length) {
    libro.addWorksheet('Sin registros').addRow(['Todavía no hay registros.']);
  }

  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="video-en-vivo-endulcora.xlsx"');
  await libro.xlsx.write(res);
  res.end();
});

// Nombre de pestaña de Excel: maximo 31 caracteres, sin los caracteres que
// Excel prohibe, y unico dentro del libro (le agrega un numero si se repite).
function nombreHojaExcel(base, usados) {
  let limpio = String(base || 'Taller').replace(/[\\/?*[\]:]/g, '-').trim() || 'Taller';
  limpio = limpio.slice(0, 31);
  let nombre = limpio;
  let n = 2;
  while (usados.has(nombre)) {
    const sufijo = ` (${n})`;
    nombre = limpio.slice(0, 31 - sufijo.length) + sufijo;
    n += 1;
  }
  usados.add(nombre);
  return nombre;
}

// De donde es quien se registro, para los exports a Excel (clase gratis,
// video en vivo, inscripciones a talleres). Registros de antes de este
// campo no tienen esDeMexico definido.
function textoZona(item) {
  if (item.esDeMexico === undefined) return '';
  if (!item.esDeMexico) return item.pais || 'Otro país';
  return item.estado || 'México';
}

router.get('/api/inscripciones-taller/excel', requireAdminOLectura, async (req, res) => {
  const inscripciones = store.getInscripcionesTallerConfirmadas();

  // Una lista (pestaña) por cada sesion real del calendario (sesionTallerId):
  // asi cada pestaña es la lista de asistencia de una sesion en concreto,
  // igual que ya manejan en su documento de Drive. Agrupar por el id de la
  // sesion (no por el texto) evita que "Paella"/"paella" o una fecha mal
  // tecleada abran una pestaña aparte — ya no es posible, porque taller,
  // fecha y sede los pone el calendario, no quien llena el formulario.
  const grupos = new Map();
  inscripciones.forEach((i) => {
    const clave = i.sesionTallerId || `${i.taller}|||${i.fecha}|||${i.sede}`;
    if (!grupos.has(clave)) grupos.set(clave, { taller: i.taller, fecha: i.fecha, sede: i.sede, filas: [] });
    grupos.get(clave).filas.push(i);
  });

  const gruposOrdenados = [...grupos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.taller.localeCompare(b.taller));

  const libro = new ExcelJS.Workbook();
  libro.creator = 'Endulcora';
  libro.created = new Date();

  const usados = new Set();
  const columnas = [
    { header: 'Nombre', key: 'nombre', width: 26 },
    { header: 'WhatsApp', key: 'whatsapp', width: 16 },
    { header: 'Correo', key: 'correo', width: 28 },
    { header: 'Fecha', key: 'fecha', width: 12 },
    { header: 'Sede', key: 'sede', width: 18 },
    { header: 'Horario', key: 'horario', width: 18 },
    { header: 'Anticipo', key: 'montoAnticipo', width: 12 },
    { header: 'Referencia o rastreo anticipo', key: 'folioAnticipo', width: 18 },
    { header: 'Anticipo pagado por', key: 'anticipoPagadoPor', width: 22 },
    { header: '¿Cómo se enteró?', key: 'comoSeEntero', width: 20 },
    { header: 'Origen real', key: 'origen', width: 20 },
    { header: 'Otras preferencias', key: 'preferencias', width: 28 },
    { header: 'Zona', key: 'zona', width: 18 },
    { header: '¿Primera vez?', key: 'esPrimeraVez', width: 12 },
    { header: '¿Recibió promoción?', key: 'recibioPromocion', width: 14 },
    { header: 'Registrado el', key: 'createdAt', width: 18 },
  ];

  gruposOrdenados.forEach((grupo) => {
    const fechaLegible = grupo.fecha
      ? new Date(`${grupo.fecha}T00:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
      : 'Sin fecha';
    const MESES_CORTOS_HOJA = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const [anio, mesNum, diaNum] = (grupo.fecha || '').split('-').map(Number);
    const fechaCorta = grupo.fecha ? `${diaNum}-${MESES_CORTOS_HOJA[mesNum]}-${String(anio).slice(2)}` : 'S-fecha';
    // La fecha va primero para que nunca se corte: si el nombre del taller es
    // largo, lo que se recorta es el final del titulo, no la fecha.
    const nombreHoja = nombreHojaExcel(`${fechaCorta} ${grupo.taller}`.trim() || 'Taller', usados);
    const hoja = libro.addWorksheet(nombreHoja);
    hoja.addRow([`${grupo.taller || 'Taller'} — ${fechaLegible}${grupo.sede ? ` — ${grupo.sede}` : ''}`]);
    hoja.mergeCells(1, 1, 1, columnas.length);
    hoja.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF4E1454' } };
    hoja.addRow([]);

    // Solo key+width aqui: si se le pasa "header" a worksheet.columns, ExcelJS
    // reescribe la fila 1 completa con los encabezados y borra el titulo que
    // ya pusimos ahi. El encabezado real se agrega a mano, abajo.
    hoja.columns = columnas.map((c) => ({ key: c.key, width: c.width }));
    const filaEncabezado = hoja.addRow(columnas.map((c) => c.header));
    filaEncabezado.font = { bold: true };
    filaEncabezado.eachCell((celda) => {
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5A623' } };
    });

    grupo.filas
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .forEach((i) => {
        hoja.addRow({
          nombre: i.nombre,
          whatsapp: i.whatsapp,
          correo: i.correo,
          fecha: i.fecha,
          sede: i.sede,
          horario: i.horario,
          montoAnticipo: i.montoAnticipo,
          folioAnticipo: i.folioAnticipo || '',
          anticipoPagadoPor: (i.personasAnticipo || 1) > 1 ? (i.anticipoPagadoPor || i.nombre) + ` (grupo de ${i.personasAnticipo}, total $${i.montoTotalAnticipo})` : '',
          comoSeEntero: i.comoSeEntero,
          origen: origenTrafico.origenDe(i).etiqueta,
          preferencias: i.preferencias,
          zona: textoZona(i),
          esPrimeraVez: i.esPrimeraVez ? 'Sí' : 'No',
          recibioPromocion: i.recibioPromocion === 'si' ? 'Sí' : i.recibioPromocion === 'no' ? 'No' : '',
          createdAt: new Date(i.createdAt).toLocaleDateString('es-MX'),
        });
      });
  });

  if (!gruposOrdenados.length) {
    libro.addWorksheet('Sin inscripciones').addRow(['Todavía no hay inscripciones.']);
  }

  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="inscripciones-talleres-endulcora.xlsx"');
  await libro.xlsx.write(res);
  res.end();
});

// ---- Sedes (calendario de talleres presenciales) ----
router.get('/api/sedes', requireAdminOLectura, (req, res) => {
  res.json(store.getSedes());
});

router.post('/api/sedes', requireAdmin, (req, res) => {
  const { nombre } = req.body || {};
  if (!nombre || !String(nombre).trim()) return res.status(400).json({ error: 'Falta el nombre de la sede' });
  res.status(201).json(store.addSede(nombre));
});

router.patch('/api/sedes/:id', requireAdmin, (req, res) => {
  const item = store.updateSede(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/sedes/:id', requireAdmin, (req, res) => {
  store.deleteSede(req.params.id);
  res.json({ ok: true });
});

router.post('/api/sedes/:id/imagen', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const sede = store.getSedes().find((s) => s.id === Number(req.params.id));
  if (!sede) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrado' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const url = `/uploads/${req.file.filename}`;
  const anterior = sede.imagenFondo;
  const item = store.updateSede(req.params.id, { imagenFondo: url });
  borrarSiEsSubida(anterior);
  res.status(201).json(item);
});

router.delete('/api/sedes/:id/imagen', requireAdmin, (req, res) => {
  const sede = store.getSedes().find((s) => s.id === Number(req.params.id));
  if (!sede) return res.status(404).json({ error: 'No encontrado' });
  const anterior = sede.imagenFondo;
  const item = store.updateSede(req.params.id, { imagenFondo: '' });
  borrarSiEsSubida(anterior);
  res.json(item);
});

// ---- Calendario de talleres presenciales ----
// Los talleres de Endulcora solo corren en dos bloques fijos: no se acepta
// cualquier texto libre de horario, para que el formulario publico siempre
// pueda mostrar un horario real y consistente.
const HORARIOS_VALIDOS = store.HORARIOS_VALIDOS_TALLER;

router.get('/api/sesiones-taller', requireAdminOLectura, (req, res) => {
  res.json(store.getSesionesTaller(req.query.sedeId));
});

// Calculadora de insumos: recetarios guardados (uno por titulo de taller),
// con su desglose de insumos y, si Lex ya subio uno, el PDF del recetario.
router.get('/api/recetarios-taller', requireAdminOLectura, (req, res) => {
  res.json(store.getRecetariosTaller());
});

router.post('/api/recetarios-taller/insumos', requireAdmin, (req, res) => {
  const titulo = String((req.body && req.body.titulo) || '').trim();
  const secciones = (req.body && req.body.secciones) || [];
  if (!titulo) return res.status(400).json({ error: 'Falta el nombre del taller.' });
  if (!Array.isArray(secciones)) return res.status(400).json({ error: 'Formato de recetas invalido.' });
  const item = store.guardarInsumosRecetarioTaller(titulo, secciones);
  res.json(item);
});

// Diagnostico de una sola vez: los 14 links reales (8 talleres x fecha) de
// la campaña de noviembre semana 1, para pegarlos en Meta Ads sin adivinar
// el slug.
router.get('/api/talleres/nov26-s1/links', requireAdmin, (req, res) => {
  const SITE_URL = require('../config').SITE_URL;
  const items = store.getLinksTalleresNov26S1().map((it) => ({
    ...it,
    url: it.slug ? `${SITE_URL}/talleres/${it.slug}` : null,
  }));
  res.json(items);
});

// Diagnostico: cuantas inscripciones a taller se pagaron de verdad a
// traves del checkout automatico del sitio (Meta Ads -> pagina del taller
// -> Mercado Pago), para diferenciarlas de las que se registraron a mano
// en /admin (ej. alguien que pago por WhatsApp/transferencia). La marca
// real es formaPago==='' (solo el checkout del sitio la deja vacia; un
// registro manual siempre trae algo ahi) + estadoPago==='pagado'.
router.get('/api/talleres/ventas-automatizadas', requireAdmin, (req, res) => {
  const pagadasEnLinea = store.getInscripcionesTaller()
    .filter((i) => i.estadoPago === 'pagado' && i.formaPago === '');

  const totalVentas = pagadasEnLinea.length;
  const totalRecaudado = pagadasEnLinea.reduce((suma, i) => suma + (Number(i.montoPagado) || 0), 0);

  const porTaller = new Map();
  pagadasEnLinea.forEach((i) => {
    const clave = i.taller || 'Sin título';
    if (!porTaller.has(clave)) porTaller.set(clave, { taller: clave, ventas: 0, recaudado: 0 });
    const entrada = porTaller.get(clave);
    entrada.ventas += 1;
    entrada.recaudado += Number(i.montoPagado) || 0;
  });

  const fechas = pagadasEnLinea.map((i) => i.createdAt).sort();

  res.json({
    totalVentas,
    totalRecaudado,
    primeraVenta: fechas[0] || null,
    ultimaVenta: fechas[fechas.length - 1] || null,
    porTaller: [...porTaller.values()].sort((a, b) => b.ventas - a.ventas),
    ventas: pagadasEnLinea.map((i) => ({
      id: i.id,
      nombre: i.nombre,
      taller: i.taller,
      fecha: i.fecha,
      tipoPago: i.tipoPago,
      montoPagado: i.montoPagado,
      pagadoEl: i.createdAt,
    })),
  });
});

// Verificacion de verdad contra Mercado Pago (no confia solo en que el
// webhook haya avisado): revisa cada pedido de taller que en nuestra base
// SIGUE sin estar "aprobado" y le pregunta directo a la API de Mercado
// Pago, por external_reference, si de verdad se pago. Es de SOLO LECTURA
// -- no corrige nada aqui, solo reporta si hay pagos reales que el conteo
// de arriba se esta perdiendo porque el aviso del webhook nunca llego.
router.get('/api/talleres/ventas-automatizadas/verificar-mp', requireAdmin, async (req, res) => {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken) return res.status(400).json({ error: 'Mercado Pago no esta configurado (falta MP_ACCESS_TOKEN).' });

  const { MercadoPagoConfig, Payment } = require('mercadopago');
  const client = new MercadoPagoConfig({ accessToken });
  const payment = new Payment(client);

  const pedidosTallerSinAprobar = store.getOrders().filter(
    (o) => o.estado !== 'aprobado' && (o.items || []).some((it) => it.tipo === 'taller')
  );

  const encontradosPagados = [];
  const errores = [];
  for (const orden of pedidosTallerSinAprobar) {
    try {
      const resultado = await payment.search({ options: { external_reference: String(orden.id) } });
      const pagoAprobado = (resultado.results || []).find((p) => p.status === 'approved');
      if (pagoAprobado) {
        const itemTaller = orden.items.find((it) => it.tipo === 'taller');
        encontradosPagados.push({
          ordenId: orden.id,
          estadoEnNuestraBase: orden.estado,
          mpPaymentId: pagoAprobado.id,
          mpStatus: pagoAprobado.status,
          montoAprobado: pagoAprobado.transaction_amount,
          fechaAprobadoEnMP: pagoAprobado.date_approved,
          taller: itemTaller ? itemTaller.titulo : '',
          inscripcionTallerId: itemTaller ? itemTaller.inscripcionTallerId : null,
          correo: orden.email,
        });
      }
    } catch (e) {
      errores.push({ ordenId: orden.id, error: e.message || String(e) });
    }
  }

  res.json({
    pedidosRevisados: pedidosTallerSinAprobar.length,
    pagosRealesNoReflejados: encontradosPagados.length,
    detalle: encontradosPagados,
    errores,
  });
});

router.post('/api/sesiones-taller', requireAdmin, (req, res) => {
  const { sedeId, fecha, titulo, estado, horario, descripcion, queAprendes, fotoUrl, precioTotal, anticipo, cupoMaximo, hojaSheets } = req.body || {};
  if (!sedeId || !fecha || !titulo) return res.status(400).json({ error: 'Falta sede, fecha o título' });
  if (horario && !HORARIOS_VALIDOS.includes(horario)) return res.status(400).json({ error: 'Ese horario no es válido.' });
  res.status(201).json(store.addSesionTaller({ sedeId, fecha, titulo, estado, horario, descripcion, queAprendes, fotoUrl, precioTotal, anticipo, cupoMaximo, hojaSheets }));
});

router.post('/api/sesiones-taller/:id/cancelar', requireAdmin, (req, res) => {
  const { cancelado, por } = req.body || {};
  const item = store.cancelarSesionTaller(req.params.id, cancelado !== false, por);
  if (!item) return res.status(404).json({ error: 'No encontramos ese taller.' });
  res.json(item);
});

router.patch('/api/sesiones-taller/:id', requireAdmin, (req, res) => {
  if (req.body && req.body.horario && !HORARIOS_VALIDOS.includes(req.body.horario)) {
    return res.status(400).json({ error: 'Ese horario no es válido.' });
  }
  const item = store.updateSesionTaller(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

// Carga varias sesiones de un jalon, pegando lineas "Sede | AAAA-MM-DD |
// Titulo | manana|tarde" (pensado para cargar un mes completo del
// calendario fisico sin dar de alta cada taller a mano uno por uno). La
// logica real vive en store.importarSesionesTaller — la misma que usa la
// sincronizacion automatica desde Google Sheets (ver
// src/syncCalendarioTalleres.js), para que pegar a mano o sincronizar solo
// se comporten identico.
router.post('/api/sesiones-taller/importar', requireAdmin, (req, res) => {
  const { filas, precioTotal, anticipo, cupoMaximo } = req.body || {};
  if (!Array.isArray(filas) || !filas.length) {
    return res.status(400).json({ error: 'Manda al menos una fila.' });
  }
  const { creadas, saltadas, errores } = store.importarSesionesTaller(filas, { precioTotal, anticipo, cupoMaximo });
  res.status(201).json({ creadas: creadas.length, saltadas: saltadas.length, detalleCreadas: creadas, detalleSaltadas: saltadas, errores });
});

// Talleres "fantasma" (titulo que es solo un numero) que dejo un bug ya
// corregido del lector del calendario fisico — se listan antes para poder
// revisarlos, y se borran aparte solo con confirmacion explicita.
router.get('/api/sesiones-taller/invalidas', requireAdmin, (req, res) => {
  res.json(store.getSesionesTallerConTituloInvalido());
});
router.post('/api/sesiones-taller/invalidas/borrar', requireAdmin, (req, res) => {
  const invalidas = store.getSesionesTallerConTituloInvalido();
  const resultado = store.borrarSesionesTallerPorId(invalidas.map((s) => s.id));
  res.json(resultado);
});

// Vista previa + borrado de un rango de fechas del calendario (para
// recuperarse de datos mal importados por un bug ya corregido en el lector
// del calendario fisico) — nunca borra una sesion con alguna inscripcion
// real ligada, esas se reportan aparte como "protegidas".
router.get('/api/sesiones-taller/rango', requireAdmin, (req, res) => {
  const { desde, hasta } = req.query;
  if (!desde || !hasta) return res.status(400).json({ error: 'Falta desde/hasta (AAAA-MM-DD).' });
  res.json(store.getResumenRangoSesionesTaller(desde, hasta));
});
router.post('/api/sesiones-taller/rango/borrar', requireAdmin, (req, res) => {
  const { desde, hasta } = req.body || {};
  if (!desde || !hasta) return res.status(400).json({ error: 'Falta desde/hasta (AAAA-MM-DD).' });
  res.json(store.borrarSesionesTallerEnRango(desde, hasta));
});

// Pone el mismo precio/anticipo/cupo a TODOS los talleres del calendario de
// un jalon (sobrescribe los que ya tenian un valor distinto, a proposito)
// — util para arreglar de golpe las sesiones viejas sin precio, que por eso
// mandaban a WhatsApp en vez de dejar comprar en la pagina.
router.post('/api/sesiones-taller/fijar-precio-default', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  const precioTotal = req.body && req.body.precioTotal !== undefined ? req.body.precioTotal : contenido.taller_precio_default;
  const anticipo = req.body && req.body.anticipo !== undefined ? req.body.anticipo : contenido.taller_anticipo_default;
  const cupoMaximo = req.body && req.body.cupoMaximo !== undefined ? req.body.cupoMaximo : contenido.taller_cupo_default;
  const resultado = store.fijarPrecioYAnticipoTodasLasSesiones({ precioTotal, anticipo, cupoMaximo });
  res.json(resultado);
});

// eBook que saldria solo por el nombre (para mostrarlo junto al selector).
router.get('/api/sesiones-taller/:id/ebook-automatico', requireAdmin, (req, res) => {
  const sesion = store.getSesionesTaller().find((s) => s.id === Number(req.params.id));
  if (!sesion) return res.status(404).json({ error: 'No encontrado' });
  const ebook = require('../correosTaller').ebookDeTaller(sesion.titulo, null, { soloNombre: true });
  res.json({ titulo: ebook ? ebook.titulo : '' });
});

router.delete('/api/sesiones-taller/:id', requireAdmin, (req, res) => {
  store.deleteSesionTaller(req.params.id);
  res.json({ ok: true });
});

router.post('/api/sesiones-taller/:id/imagen', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const existe = store.getSesionesTaller().some((s) => s.id === Number(req.params.id));
  if (!existe) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrado' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const url = `/uploads/${req.file.filename}`;
  const anterior = store.getSesionesTaller().find((s) => s.id === Number(req.params.id)).fotoUrl;
  const item = store.updateSesionTaller(req.params.id, { fotoUrl: url });
  borrarSiEsSubida(anterior);
  res.status(201).json(item);
});

router.delete('/api/sesiones-taller/:id/imagen', requireAdmin, (req, res) => {
  const sesion = store.getSesionesTaller().find((s) => s.id === Number(req.params.id));
  if (!sesion) return res.status(404).json({ error: 'No encontrado' });
  const anterior = sesion.fotoUrl;
  const item = store.updateSesionTaller(req.params.id, { fotoUrl: '' });
  borrarSiEsSubida(anterior);
  res.json(item);
});

// ---- Reseñas de alumnos (moderación) ----
router.get('/api/resenas', requireAdmin, (req, res) => {
  res.json(store.getResenas());
});

router.patch('/api/resenas/:id', requireAdmin, (req, res) => {
  const item = store.updateResena(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json(item);
});

router.delete('/api/resenas/:id', requireAdmin, (req, res) => {
  const item = store.deleteResena(req.params.id);
  if (item) borrarSiEsSubida(item.imagen);
  res.json({ ok: true });
});

// ---- Comunidad: publicaciones del admin, con comentarios de clientes ----
router.get('/api/comunidad/publicaciones', requireAdmin, (req, res) => {
  res.json(store.getPublicacionesComunidad());
});

router.post('/api/comunidad/publicaciones', requireAdmin, (req, res) => {
  const titulo = String((req.body && req.body.titulo) || '').trim();
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!titulo) return res.status(400).json({ error: 'Ponle un título a la publicación.' });
  const item = store.addPublicacionComunidad({ titulo, texto });
  res.status(201).json(item);
});

router.post('/api/comunidad/publicaciones/:id/imagen', requireAdmin, uploadImage.single('file'), procesarImagenSubida, (req, res) => {
  const publicacion = store.getPublicacionComunidad(req.params.id);
  if (!publicacion) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(404).json({ error: 'No encontrada' });
  }
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const url = `/uploads/${req.file.filename}`;
  const anterior = publicacion.imagen;
  const item = store.updatePublicacionComunidad(req.params.id, { imagen: url, imagenNombre: req.file.originalname });
  borrarSiEsSubida(anterior);
  res.status(201).json(item);
});

// Aprueba una publicacion que subio un cliente (foto/video + descripcion):
// solo las 'aprobado' se ven en /comunidad. Para rechazarla, se borra
// directo con el DELETE de abajo.
router.patch('/api/comunidad/publicaciones/:id', requireAdmin, (req, res) => {
  const item = store.updatePublicacionComunidad(req.params.id, { estado: 'aprobado' });
  if (!item) return res.status(404).json({ error: 'No se encontró esa publicación.' });
  res.json(item);
});

router.delete('/api/comunidad/publicaciones/:id', requireAdmin, (req, res) => {
  const item = store.deletePublicacionComunidad(req.params.id);
  if (item) {
    borrarSiEsSubida(item.imagen);
    borrarSiEsSubida(item.video);
  }
  res.json({ ok: true });
});

router.get('/api/comunidad/publicaciones/:id/mensajes', requireAdmin, (req, res) => {
  res.json(store.getMensajesComunidad(req.params.id));
});

router.delete('/api/comunidad/mensajes/:id', requireAdmin, (req, res) => {
  const item = store.deleteMensajeComunidad(req.params.id);
  if (item) borrarSiEsSubida(item.imagen);
  res.json({ ok: true });
});

router.get('/api/galeria/:id/comentarios', requireAdmin, (req, res) => {
  res.json(store.getComentariosGaleria(req.params.id));
});

router.delete('/api/galeria/comentarios/:id', requireAdmin, (req, res) => {
  store.deleteComentarioGaleria(req.params.id);
  res.json({ ok: true });
});

// ---- Clientes: lista para /admin (tabla) y para exportar audiencia (Meta Ads) ----
router.get('/api/users', requireAdmin, (req, res) => {
  const usuarios = store.getUsers().map((u) => {
    const digitos = String(u.telefono || '').replace(/\D/g, '');
    // Antepone el codigo de pais (52, Mexico) para mejorar el match en Meta.
    const telefonoConLada = digitos.length === 10 ? `52${digitos}` : digitos;
    return {
      id: u.id,
      email: u.email,
      nombre: u.nombre || '',
      telefono: telefonoConLada,
      membresiaEstado: u.membresiaEstado || 'ninguna',
      membresiaPlan: u.membresiaPlan === 'anual' ? 'anual' : 'mensual',
      regalo: regalo.resumenRegalo(u),
      regaloRechazado: !!u.regaloRechazado,
      origenRegalo: u.membresiaOrigen === 'regalo_live' && !!u.membresiaRegaloHasta,
    };
  });
  res.json(usuarios);
});

// ---- Mes de membresia de regalo desde el live: resumen para /admin ----
router.get('/api/membresia/regalos-resumen', requireAdminOLectura, (req, res) => {
  const ahora = new Date();
  const conRegalo = store.getUsers().filter((u) => u.membresiaRegaloHasta);
  const terminados = conRegalo.filter((u) => new Date(u.membresiaRegaloHasta) <= ahora);
  res.json({
    activados: conRegalo.length,
    enRegalo: conRegalo.filter((u) => regalo.regaloActivo(u, ahora)).length,
    // Ya paso su mes de regalo y sigue activa: su primer cobro se hizo (o
    // Mercado Pago lo esta reintentando).
    pagando: terminados.filter((u) => u.membresiaEstado === 'activa').length,
    cancelaron: conRegalo.filter((u) => u.membresiaRegaloCancelada || (new Date(u.membresiaRegaloHasta) <= ahora && u.membresiaEstado !== 'activa')).length,
    rechazados: store.getUsers().filter((u) => u.regaloRechazado).length,
  });
});

// ---- Clientes: restablecer contraseña olvidada (manual, vía WhatsApp) ----
router.get('/api/users/buscar', requireAdmin, (req, res) => {
  const q = String(req.query.q || req.query.email || '').trim().toLowerCase();
  if (!q) return res.status(400).json({ error: 'Escribe un correo o nombre para buscar.' });
  const coincidencias = store.getUsers().filter((u) =>
    u.email.toLowerCase().includes(q) || (u.nombre || '').toLowerCase().includes(q)
  );
  if (!coincidencias.length) return res.status(404).json({ error: 'No encontré ninguna cuenta con ese correo o nombre.' });
  res.json(coincidencias.slice(0, 20).map((user) => ({
    id: user.id,
    email: user.email,
    nombre: user.nombre,
    telefono: user.telefono || '',
    membresiaEstado: user.membresiaEstado || 'ninguna',
    membresiaPlan: user.membresiaPlan === 'anual' ? 'anual' : 'mensual',
  })));
});

// ---- Clientes: dar o quitar membresia a mano (fuera del cobro de Mercado
// Pago) — por ejemplo, cortesias o pagos que el cliente hizo por otro medio.
const ESTADOS_MEMBRESIA_VALIDOS = ['ninguna', 'activa', 'pausada', 'cancelada'];
router.post('/api/users/:id/membresia', requireAdmin, (req, res) => {
  const { estado } = req.body || {};
  if (!ESTADOS_MEMBRESIA_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado de membresía no válido.' });
  }
  const user = store.getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'No encontrado' });
  // Alta manual (decision de Manuel, 9 nov 2026): igual que el acceso
  // anticipado, 30 dias de acceso sin domiciliar con los recordatorios de
  // 15, 3 y 1 dias para que domicilie; si no lo hace, termina sola.
  // 19 dic 2026 (dueño): ya no se regala acceso sin domiciliar. El alta a
  // mano solo se permite si el admin confirma que la persona YA PAGÓ por otro
  // medio (pagado: true). Si no, se le manda el link para domiciliar.
  if (estado === 'activa' && user.membresiaEstado !== 'activa') {
    if (!(req.body && req.body.pagado === true)) {
      return res.status(409).json({ error: 'Ya no se dan meses sin domiciliar. Mándale este link para que registre su tarjeta: ' + SITE_URL + '/membresia', link: SITE_URL + '/membresia' });
    }
    const act = regalo.activarMesPagado(user, { origen: 'manual-pagado' });
    return res.json({ id: act.id, membresiaEstado: act.membresiaEstado });
  }
  const patch = { membresiaEstado: estado };
  // Igual que en el webhook de Mercado Pago: solo reinicia el "reloj" de la
  // biblioteca de clases si de verdad estaba inactiva antes, y solo asigna
  // el numero de suscriptor la primera vez que se activa en su historia.
  if (estado === 'activa' && user.membresiaEstado !== 'activa') {
    patch.membresiaActivaDesde = new Date().toISOString().slice(0, 10);
    if (!user.membresiaPrimeraActivacion) {
      patch.membresiaPrimeraActivacion = new Date().toISOString();
    }
  }
  const actualizado = store.updateUser(user.id, patch);
  res.json({ id: actualizado.id, membresiaEstado: actualizado.membresiaEstado });
});

// ---- Clientes: editar sus datos (nombre, correo, telefono) ----
const EMAIL_RE_ADMIN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.patch('/api/users/:id', requireAdmin, (req, res) => {
  const user = store.getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'No encontrado' });

  const { nombre, email, telefono } = req.body || {};
  const patch = {};

  if (typeof nombre === 'string') {
    if (!nombre.trim()) return res.status(400).json({ error: 'El nombre no puede quedar vacío.' });
    patch.nombre = nombre.trim();
  }
  if (typeof email === 'string' && email.trim()) {
    const nuevoEmail = email.trim().toLowerCase();
    if (!EMAIL_RE_ADMIN.test(nuevoEmail)) return res.status(400).json({ error: 'Escribe un correo válido.' });
    if (nuevoEmail !== user.email) {
      const existente = store.getUserByEmail(nuevoEmail);
      if (existente && existente.id !== user.id) {
        return res.status(409).json({ error: 'Ya hay otra cuenta con ese correo.' });
      }
      patch.email = nuevoEmail;
    }
  }
  if (typeof telefono === 'string') {
    const digitos = telefono.replace(/\D/g, '');
    if (digitos && digitos.length !== 10) {
      return res.status(400).json({ error: 'El teléfono debe tener 10 dígitos (o déjalo vacío).' });
    }
    patch.telefono = digitos;
  }

  const actualizado = store.updateUser(user.id, patch);
  res.json({
    id: actualizado.id,
    email: actualizado.email,
    nombre: actualizado.nombre,
    telefono: actualizado.telefono || '',
    membresiaEstado: actualizado.membresiaEstado || 'ninguna',
  });
});

// Borra la cuenta del cliente (login + acceso). No borra su historial de
// pedidos ni de cobros de membresia, que quedan para la contabilidad.
router.delete('/api/users/:id', requireAdmin, (req, res) => {
  const item = store.deleteUser(req.params.id);
  if (!item) return res.status(404).json({ error: 'No encontrado' });
  res.json({ ok: true });
});

router.post('/api/users/:id/reset-password', requireAdmin, (req, res) => {
  const { password } = req.body || {};
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
  }
  const user = store.getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'No encontrado' });
  store.updateUser(user.id, { passwordHash: bcrypt.hashSync(String(password), 10) });
  res.json({ ok: true });
});

// ---- Regalo mensual: revista mensual por correo a todos los clientes ----
router.post('/api/regalo-mensual/enviar', requireAdmin, uploadDocumento.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo de la revista.' });
  const mes = String((req.body && req.body.mes) || '').trim() || 'este mes';
  const url = `${SITE_URL}/uploads/${req.file.filename}`;
  const usuarios = store.getUsers();
  let enviados = 0;
  const fallidos = [];
  for (const u of usuarios) {
    if (!u.email) continue;
    try {
      await enviarCorreoRevistaMensual({ to: u.email, nombre: u.nombre, url, mes });
      enviados++;
    } catch (e) {
      fallidos.push(u.email);
    }
    // Pausa breve entre envios para no chocar con el limite de tasa de Resend.
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  res.json({ total: usuarios.length, enviados, fallidos });
});

// ---- Membresia: recetario del mes + video del taller (contenido exclusivo) ----
router.get('/api/membresia/contenido', requireAdmin, (req, res) => {
  res.json(store.getContenidoMembresia());
});

router.post('/api/membresia/contenido', requireAdmin, (req, res) => {
  const { recetarioMes, videoMostrar, videoYoutubeId, videoTitulo, videoMes, revistaNumero, whatsappGrupoUrl } = req.body || {};
  const patch = {};
  if (typeof recetarioMes === 'string') patch.recetarioMes = recetarioMes.trim();
  if (typeof videoMostrar === 'boolean') patch.videoMostrar = videoMostrar;
  if (typeof videoYoutubeId === 'string') patch.videoYoutubeId = videoYoutubeId.trim();
  if (typeof videoTitulo === 'string') patch.videoTitulo = videoTitulo.trim();
  if (typeof videoMes === 'string') patch.videoMes = videoMes.trim();
  if (typeof revistaNumero === 'string') patch.revistaNumero = revistaNumero.trim();
  if (typeof whatsappGrupoUrl === 'string') patch.whatsappGrupoUrl = whatsappGrupoUrl.trim();
  res.json(store.updateContenidoMembresia(patch));
});

router.post('/api/membresia/recetario', requireAdmin, uploadDocumento.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo del recetario.' });
  const anterior = store.getContenidoMembresia().recetarioUrl;
  const item = store.updateContenidoMembresia({
    recetarioUrl: `/uploads/${req.file.filename}`,
    recetarioNombre: req.file.originalname,
  });
  borrarSiEsSubida(anterior);
  // Mismo archivo para el producto "Recetario del mes" ($100, en /inicio):
  // se mantiene sincronizado con lo que se sube aqui, sin subirlo dos veces.
  const productoRecetario = store.getProductBySlug('recetario-del-mes');
  if (productoRecetario) {
    store.updateProduct(productoRecetario.id, {
      archivo: item.recetarioUrl,
      archivoNombre: item.recetarioNombre,
    });
  }
  res.json(item);
});

router.post('/api/membresia/revista', requireAdmin, uploadDocumento.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo de la revista.' });
  const anterior = store.getContenidoMembresia().revistaUrl;
  const item = store.updateContenidoMembresia({
    revistaUrl: `/uploads/${req.file.filename}`,
    revistaNombre: req.file.originalname,
  });
  borrarSiEsSubida(anterior);
  res.json(item);
});

// ---- Biblioteca de clases en vivo grabadas (exclusiva para miembros) ----
// El admin pega el link de YouTube de la grabacion y aqui se extrae solo el
// ID del video (lo que necesita el reproductor), sea cual sea el formato del
// link que haya copiado (youtu.be, watch?v=, live/, etc.).
function extraerIdYoutube(texto) {
  const m = String(texto || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|live\/|shorts\/))([a-zA-Z0-9_-]{6,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{6,20}$/.test(String(texto || '').trim())) return String(texto).trim();
  return '';
}

router.get('/api/clases/biblioteca', requireAdmin, (req, res) => {
  res.json(store.getBibliotecaClases());
});

// El video es opcional: una clase puede quedar solo con su recetario (ej.
// una sesion que no se grabo), sin link de YouTube. Si se pega un link, se
// valida que sea uno de verdad.
router.post('/api/clases/biblioteca', requireAdmin, (req, res) => {
  const { titulo, descripcion, youtubeUrl, fecha } = req.body || {};
  if (!titulo || !String(titulo).trim()) return res.status(400).json({ error: 'Ponle un título a la clase.' });
  const youtubeId = extraerIdYoutube(youtubeUrl);
  if (youtubeUrl && String(youtubeUrl).trim() && !youtubeId) {
    return res.status(400).json({ error: 'Ese link de YouTube no se reconoce. Pega uno válido o deja el campo vacío.' });
  }
  const item = store.addClaseBiblioteca({ titulo, descripcion, youtubeId, fecha });
  res.status(201).json(item);
});

// Corrige el titulo/fecha/descripcion/video de una clase ya dada de alta
// (ej. un error de dedo al capturarla) sin tener que borrarla y perder su
// recetario ya subido.
router.patch('/api/clases/biblioteca/:id', requireAdmin, (req, res) => {
  const { titulo, descripcion, youtubeUrl, fecha } = req.body || {};
  const patch = {};
  if (titulo !== undefined) {
    if (!String(titulo).trim()) return res.status(400).json({ error: 'Ponle un título a la clase.' });
    patch.titulo = String(titulo).trim();
  }
  if (descripcion !== undefined) patch.descripcion = String(descripcion).trim();
  if (fecha !== undefined) patch.fecha = fecha;
  if (youtubeUrl !== undefined) {
    const youtubeId = extraerIdYoutube(youtubeUrl);
    if (youtubeUrl && String(youtubeUrl).trim() && !youtubeId) {
      return res.status(400).json({ error: 'Ese link de YouTube no se reconoce. Pega uno válido o deja el campo vacío.' });
    }
    patch.youtubeId = youtubeId || '';
  }
  const item = store.updateClaseBiblioteca(req.params.id, patch);
  if (!item) return res.status(404).json({ error: 'No se encontró esa clase.' });
  res.json(item);
});

router.delete('/api/clases/biblioteca/:id', requireAdmin, (req, res) => {
  store.deleteClaseBiblioteca(req.params.id);
  res.json({ ok: true });
});

// Recetario que acompaña a una clase grabada de la biblioteca (opcional, se
// puede subir/reemplazar despues de crear la clase). Se lee dentro de la
// misma pagina de /biblioteca-clases, igual que la revista mensual.
router.post('/api/clases/biblioteca/:id/recetario', requireAdmin, uploadDocumento.single('file'), (req, res) => {
  const clase = store.getBibliotecaClases().find((c) => c.id === Number(req.params.id));
  if (!clase) return res.status(404).json({ error: 'No se encontró esa clase.' });
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo del recetario.' });
  const anterior = clase.recetarioUrl;
  const item = store.updateClaseBiblioteca(clase.id, {
    recetarioUrl: `/uploads/${req.file.filename}`,
    recetarioNombre: req.file.originalname,
  });
  borrarSiEsSubida(anterior);
  res.json(item);
});

// El video que se transmitio en vivo pasa a la biblioteca de miembros y se
// quita del campo de la clase en vivo: asi deja de verse en /clases-en-vivo
// para quien solo entro al en vivo (o para quien aun no paga, si la clase
// era de pago) y se queda guardado solo para quien tenga membresia activa.
router.post('/api/clase-en-vivo/archivar', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  const youtubeId = String(contenido.clase_youtube_id || '').trim();
  if (!youtubeId) return res.status(400).json({ error: 'No hay ningún video de YouTube configurado en la clase en vivo.' });
  let item = store.addClaseBiblioteca({
    titulo: contenido.clase_titulo || 'Clase en vivo',
    descripcion: contenido.clase_descripcion || '',
    youtubeId,
    fecha: new Date().toISOString().slice(0, 10),
  });
  if (contenido.clase_recetario_url) {
    item = store.updateClaseBiblioteca(item.id, {
      recetarioUrl: contenido.clase_recetario_url,
      recetarioNombre: contenido.clase_recetario_nombre || '',
    });
  }
  const content = store.updateContent({ clase_youtube_id: '' });
  res.json({ content, claseBiblioteca: item });
});

// ---- Chat de la clase en vivo actual (moderacion) ----
router.get('/api/clase-en-vivo/chat', requireAdmin, (req, res) => {
  const contenido = store.getContent();
  const fecha = store.proximaFechaClaseEnVivo(contenido.clase_dia_semana, contenido.clase_hora, contenido.clase_fecha_especifica);
  const sesionChat = store.claveSesionClaseEnVivo(contenido.clase_youtube_id, fecha);
  res.json(store.getChatClaseEnVivo(sesionChat));
});

router.delete('/api/clase-en-vivo/chat/:id', requireAdmin, (req, res) => {
  store.deleteMensajeChatClaseEnVivo(req.params.id);
  res.json({ ok: true });
});

// ---- Campañas de correo masivo (lista propia de contactos, vía Resend) ----
function escapeHtmlAdmin(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Parser de CSV sin depender de una librería externa: soporta campos entre
// comillas (con comas o comillas escapadas adentro), que es lo único que
// necesitamos para un archivo de contactos exportado de Excel/Sheets.
function parseCSV(texto) {
  const filas = [];
  let fila = [];
  let campo = '';
  let dentroComillas = false;
  const limpio = String(texto || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < limpio.length; i++) {
    const ch = limpio[i];
    if (dentroComillas) {
      if (ch === '"') {
        if (limpio[i + 1] === '"') { campo += '"'; i++; } else dentroComillas = false;
      } else {
        campo += ch;
      }
    } else if (ch === '"') {
      dentroComillas = true;
    } else if (ch === ',') {
      fila.push(campo); campo = '';
    } else if (ch === '\n') {
      fila.push(campo); campo = '';
      filas.push(fila); fila = [];
    } else {
      campo += ch;
    }
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter((f) => f.some((c) => c.trim() !== ''));
}

// Acepta encabezados en español o inglés, en cualquier orden. Regresa null
// si no encuentra una columna de correo (la única obligatoria).
function filasAContactos(filas) {
  if (!filas.length) return null;
  const encabezado = filas[0].map((h) => h.trim().toLowerCase());
  const idxEmail = encabezado.findIndex((h) => ['email', 'correo', 'mail', 'e-mail', 'correo electronico', 'correo electrónico'].includes(h));
  if (idxEmail === -1) return null;
  const idxNombre = encabezado.findIndex((h) => ['nombre', 'name', 'nombre completo'].includes(h));
  const idxTelefono = encabezado.findIndex((h) => ['telefono', 'teléfono', 'phone', 'celular', 'whatsapp'].includes(h));
  return filas.slice(1).map((fila) => ({
    email: fila[idxEmail] || '',
    nombre: idxNombre !== -1 ? fila[idxNombre] || '' : '',
    telefono: idxTelefono !== -1 ? fila[idxTelefono] || '' : '',
  }));
}

const uploadCSV = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB, de sobra para varios miles de contactos
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.mimetype === 'application/vnd.ms-excel' || /\.csv$/i.test(file.originalname)) cb(null, true);
    else cb(new Error('Sube un archivo .csv (en Excel o Google Sheets: Archivo > Descargar/Exportar > CSV).'));
  },
});

router.post('/api/campanas/importar', requireAdmin, uploadCSV.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo CSV.' });
  const filas = parseCSV(req.file.buffer.toString('utf-8'));
  const contactos = filasAContactos(filas);
  if (contactos === null) {
    return res.status(400).json({ error: 'No encontré una columna de correo. Pon un encabezado "email" o "correo" en la primera fila.' });
  }
  const resultado = store.importarContactosCampana(contactos);
  res.status(201).json(resultado);
});

router.get('/api/clientes/ficha', requireAdmin, async (req, res) => {
  const f = store.getFichaCliente(req.query.email);
  if (!f) return res.status(400).json({ error: 'Escribe un correo.' });
  try {
    const ev = f.contacto ? await require('../rastreoCorreo').resumenContacto(f.contacto.id) : null;
    if (ev) {
      const camp = new Map(store.getCampanasCorreo().map((c) => [c.id, c.asunto]));
      f.correos = ev.map((e) => ({ ...e, asunto: camp.get(e.campana_id) || `Campaña ${e.campana_id}` }));
    }
  } catch (e) { /* sin medicion no se rompe la ficha */ }
  res.json(f);
});

router.get('/api/campanas/medicion', requireAdmin, async (req, res) => {
  try { res.json(await require('../rastreoCorreo').resumenCampanas()); } catch (e) { res.json({}); }
});

// Encuesta del emprendedor: lista y conteos (?formato=csv).
router.get('/api/links-clics', requireAdminOLectura, (req, res) => res.json(store.getClicsLinks()));

// Registros de la encuesta por día y por origen del link (CDMX).
router.get('/api/encuesta-emprendedor/origenes', requireAdminOLectura, (req, res) => {
  const filas = store.getEncuestasEmprendedor();
  const m = {};
  for (const f of filas) {
    const dia = new Date(new Date(f.fecha).getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10);
    const u = f.utm || {};
    const k = `${dia}|${u.source || 'sin_dato'}|${u.medium || ''}|${u.campaign || ''}`;
    m[k] = (m[k] || 0) + 1;
  }
  res.json(Object.entries(m).map(([k, n]) => { const [dia, source, medium, campaign] = k.split('|'); return { dia, source, medium, campaign, registros: n }; }).sort((a, b) => b.dia.localeCompare(a.dia) || b.registros - a.registros));
});
router.get('/api/encuesta-emprendedor', requireAdminOLectura, (req, res) => {
  const filas = store.getEncuestasEmprendedor();
  if (req.query.formato === 'csv') {
    const cols = ['fecha', 'nombre', 'email', 'telefono', 'alcaldia', 'cumple', 'edad', 'negocio', 'tipoNegocio', 'comoCalcula', 'dificultades', 'pagaria', 'talleres', 'tallerOtro', 'horarios', 'comoNosConocio', 'recetaDeseada', 'frenos', 'frenoOtro'];
    const q = (v) => `"${String(Array.isArray(v) ? v.join(' | ') : (v ?? '')).replace(/"/g, '""')}"`;
    res.type('text/csv').set('Content-Disposition', 'attachment; filename="encuesta-emprendedor.csv"');
    return res.send('\ufeff' + [cols.join(','), ...filas.map((f) => cols.map((c) => q(f[c])).join(','))].join('\n'));
  }
  const contar = (campo) => {
    const m = {};
    filas.forEach((f) => [].concat(f[campo] || []).forEach((v) => { if (v) m[v] = (m[v] || 0) + 1; }));
    return Object.entries(m).sort((x, y) => y[1] - x[1]);
  };
  res.json({ total: filas.length, conteos: { negocio: contar('negocio'), comoCalcula: contar('comoCalcula'), dificultades: contar('dificultades'), pagaria: contar('pagaria'), talleres: contar('talleres'), horarios: contar('horarios'), edad: contar('edad'), comoNosConocio: contar('comoNosConocio'), frenos: contar('frenos') }, filas });
});

router.get('/api/clientes/lista', requireAdmin, async (req, res) => {
  const filtros = { ...req.query };
  if (['abrio', 'clic', 'nunca'].includes(req.query.correo)) {
    try {
      const ids = await require('../rastreoCorreo').contactosCon(req.query.correo === 'clic' ? 'clic' : 'abrio', req.query.campana);
      const porCorreo = new Map(store.getContactosCampana().map((c) => [c.email, c.id]));
      filtros.filtroCorreo = (email) => { const id = porCorreo.get(email); const si = id != null && ids.has(id); return req.query.correo === 'nunca' ? !si : si; };
    } catch (e) { /* sin base, sin filtro */ }
  }
  const r = store.getClientes360(filtros);
  if (req.query.formato === 'csv') {
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const filas = [['nombre', 'email', 'telefono', 'alcaldia', 'para_que_cocina', 'cumple', 'gastado', 'compras', 'talleres', 'encuesta', 'negocio', 'taller_interes', 'horario_sede']]
      .concat(r.lista.map((c) => [c.nombre, c.email, c.telefono, c.alcaldia, c.motivo, c.cumple, c.gastado, c.compras, c.talleres, c.encuesta ? 'sí' : 'no', c.negocio, c.tallerInteres, c.horarioSede]));
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="clientes.csv"');
    return res.send('\ufeff' + filas.map((f) => f.map(esc).join(',')).join('\n'));
  }
  res.json(r);
});

router.get('/api/campanas/contactos', requireAdminOLectura, (req, res) => {
  res.json(store.getContactosCampana());
});

// Agregar un contacto uno por uno a mano (ademas de la importacion masiva
// por CSV). Reusa importarContactosCampana para que, si el correo ya
// existia, solo se actualicen sus datos en vez de duplicarlo.
router.post('/api/campanas/contactos', requireAdmin, (req, res) => {
  const { email, nombre, telefono } = req.body || {};
  if (!email || !EMAIL_RE_ADMIN.test(String(email).trim())) {
    return res.status(400).json({ error: 'Escribe un correo válido.' });
  }
  const resultado = store.importarContactosCampana([{ email, nombre, telefono }]);
  res.status(201).json(resultado);
});

router.delete('/api/campanas/contactos/:id', requireAdmin, (req, res) => {
  store.deleteContactoCampana(req.params.id);
  res.json({ ok: true });
});

// ---- Adjuntos de campaña (imagen incrustada + archivo adjunto) ----
// Los videos NO se suben aqui: un video pesa demasiado para mandarlo de
// verdad a miles de correos (la mayoria de los clientes de correo ni
// siquiera lo reproducen adjunto) y arriesga que el correo caiga en spam.
// En vez de eso, la campaña solo guarda un link (YouTube, o una pagina del
// sitio) y en el correo aparece como un boton "Ver video".
const uploadAdjuntoArchivo = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB: ya es un archivo pesado para mandarlo a miles de correos
  fileFilter: (req, file, cb) => {
    if (ALLOWED_DOCUMENTO.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Tipo de archivo no permitido. Usa PDF, Excel, ZIP o HTML.'));
  },
});

const MAX_IMAGENES_CAMPANA = 6;
const MAX_ARCHIVOS_CAMPANA = 5;

router.post('/api/campanas/adjuntos/imagenes', requireAdmin, uploadImage.array('files', MAX_IMAGENES_CAMPANA), async (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).json({ error: 'Falta el archivo.' });
  for (const file of req.files) {
    await new Promise((resolve) => procesarImagenSubida({ file }, res, resolve));
  }
  res.status(201).json(req.files.map((f) => ({ url: `/uploads/${f.filename}` })));
});

router.post('/api/campanas/adjuntos/archivos', requireAdmin, uploadAdjuntoArchivo.array('files', MAX_ARCHIVOS_CAMPANA), (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).json({ error: 'Falta el archivo.' });
  res.status(201).json(req.files.map((f) => ({ url: `/uploads/${f.filename}`, nombre: f.originalname })));
});

// El envio se hace en segundo plano (puede tardar varios minutos con miles
// de contactos): la respuesta regresa de inmediato con el id de la campaña,
// y /admin consulta el progreso con GET /api/campanas. Todo el contenido y
// la lista de destinatarios se guardan en la campaña ANTES de mandar nada,
// para que si el servidor se reinicia a la mitad (ej. un deploy), se pueda
// retomar exactamente donde se quedo en vez de perderse (ver src/campanas.js).
// Regala un nivel con fecha límite a todos los miembros activos que hoy
// están debajo de ese nivel (ej. enero 2027 en Plus a los miembros de antes).
router.post('/api/membresia/nivel-regalo', requireAdmin, (req, res) => {
  const { nivel, hasta } = req.body || {};
  if (!['plus', 'emprendedor'].includes(nivel) || !/^\d{4}-\d{2}-\d{2}$/.test(String(hasta || ''))) return res.status(400).json({ error: 'Nivel o fecha no válidos.' });
  const orden = { basica: 0, plus: 1, emprendedor: 2 };
  const tocados = [];
  for (const u of store.getUsers()) {
    if (u.membresiaEstado !== 'activa') continue;
    if ((orden[u.membresiaNivel] || 0) >= orden[nivel]) continue;
    store.updateUser(u.id, { nivelRegalo: { nivel, hasta, desde: new Date().toISOString() } });
    tocados.push({ id: u.id, email: u.email, nombre: u.nombre || '' });
  }
  res.json({ ok: true, total: tocados.length, miembros: tocados });
});


// Apartados de diplomados (pedidos con promo 'diplomado').
router.get('/api/diplomados/apartados', requireAdmin, (req, res) => {
  const filas = store.getOrders().filter((o) => o.promo === 'diplomado' && o.estado !== 'error').map((o) => ({
    id: o.id, fecha: o.createdAt, estado: o.estado, email: o.email, monto: o.total, ...(o.promoDetalle || {}),
  })).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  res.json(filas);
});

router.post('/api/campanas/enviar', requireAdmin, (req, res) => {
  const { asunto, cuerpo, contactoIds, imagenes, archivos, videoUrl, botonTexto } = req.body || {};
  if (!asunto || !String(asunto).trim()) return res.status(400).json({ error: 'Ponle un asunto al correo.' });
  if (!cuerpo || !String(cuerpo).trim()) return res.status(400).json({ error: 'Escribe el contenido del correo.' });
  if (videoUrl && !/^https?:\/\//i.test(String(videoUrl).trim())) {
    return res.status(400).json({ error: 'El link del video debe empezar con http:// o https://' });
  }

  let destinatarios = store.getContactosCampana().filter((c) => c.activo !== false);
  if (Array.isArray(contactoIds)) {
    const idsSeleccionados = new Set(contactoIds.map(Number));
    destinatarios = destinatarios.filter((c) => idsSeleccionados.has(c.id));
  }
  if (!destinatarios.length) return res.status(400).json({ error: 'No hay contactos seleccionados a quién enviarle.' });

  const asuntoLimpio = String(asunto).trim();
  // Si el contenido es un correo con diseño (HTML completo pegado tal cual),
  // se manda así, sin la plantilla de texto. Acepta {nombre}, {baja} y
  // {link_acceso} (link personal de pago del acceso anticipado).
  const esHtmlCompleto = /^<(!doctype|html|table|div)/i.test(String(cuerpo).trim());
  const cuerpoHtml = esHtmlCompleto ? String(cuerpo).trim() : String(cuerpo).trim()
    .split(/\n{2,}/)
    .map((parrafo) => `<p style="margin:0 0 14px;">${escapeHtmlAdmin(parrafo).replace(/\n/g, '<br>')}</p>`)
    .join('');
  // Las imagenes/archivos suben como ruta relativa (/uploads/...); el correo
  // necesita la URL completa para que se vea/descargue fuera del sitio.
  const imagenesCompletas = Array.isArray(imagenes) ? imagenes.slice(0, MAX_IMAGENES_CAMPANA).map((u) => `${SITE_URL}${u}`) : [];
  const archivosCompletos = Array.isArray(archivos)
    ? archivos.slice(0, MAX_ARCHIVOS_CAMPANA).map((a) => ({ filename: a.nombre || 'archivo', path: `${SITE_URL}${a.url}` }))
    : [];
  const videoUrlLimpia = videoUrl ? String(videoUrl).trim() : '';
  const botonTextoLimpio = botonTexto ? String(botonTexto).trim().slice(0, 40) : '';

  const campana = store.addCampanaCorreo({
    asunto: asuntoLimpio,
    cuerpoHtml,
    imagenes: imagenesCompletas,
    archivos: archivosCompletos,
    videoUrl: videoUrlLimpia,
    botonTexto: botonTextoLimpio,
    contactoIds: destinatarios.map((c) => c.id),
    plantilla: esHtmlCompleto ? 'html' : '',
  });
  res.status(202).json(campana);
  procesarCampana(campana.id).catch(() => {});
});

router.get('/api/campanas', requireAdmin, (req, res) => {
  res.json(store.getCampanasCorreo());
});

// Detiene una campaña que sigue en curso (ej. se mandó por error a más
// contactos de los que se querían). Ya no se le manda a nadie más; a quien
// ya se le mandó, se le mandó — eso no se puede deshacer.
router.post('/api/campanas/:id/cancelar', requireAdmin, (req, res) => {
  const campana = store.getCampanaCorreo(req.params.id);
  if (!campana) return res.status(404).json({ error: 'No encontrada' });
  if (campana.estado === 'terminada') return res.status(400).json({ error: 'Esta campaña ya había terminado.' });
  const actualizada = store.actualizarCampanaCorreo(campana.id, { estado: 'cancelada', terminadaAt: new Date().toISOString() });
  res.json(actualizada);
});

// ---- Manejo de errores (ej. archivo demasiado grande, tipo no permitido) ----
router.use((err, req, res, next) => {
  res.status(400).json({ error: err.message || 'Error al procesar la solicitud' });
});

module.exports = router;
