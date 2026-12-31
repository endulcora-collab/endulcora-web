// Reto 30 días de la membresía (21 dic 2026). Cada miembro suma puntos:
// tarea del día con foto, cotización enviada desde el cotizador (se registra
// sola), foto del cliente recibiendo su pedido y votos del grupo (los pone el
// equipo). Las fotos se guardan en UPLOAD_DIR/reto (no públicas): solo las ve
// su dueño y el admin. El equipo revisa el top 5 antes de premiar.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const store = require('../store');
const { UPLOAD_DIR } = require('../config');

const router = express.Router();
const DIR = path.join(UPLOAD_DIR, 'reto');
fs.mkdirSync(DIR, { recursive: true });
const TIPOS_IMG = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const subir = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, DIR),
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + TIPOS_IMG[file.mimetype]),
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (TIPOS_IMG[file.mimetype] ? cb(null, true) : cb(new Error('Sube una foto JPG, PNG o WEBP.'))),
});

function config() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'reto.json'), 'utf8'));
}
const hoyCdmx = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
const esAdmin = (req) => !!(req.session && req.session.isAdmin);
function miembro(req) {
  const u = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  return u && u.membresiaEstado === 'activa' ? u : null;
}
function eventosDe(u, cfg) {
  return ((u.reto && u.reto[cfg.clave]) || []).filter((e) => !e.anulado);
}
const total = (evs) => evs.reduce((s, e) => s + (e.pts || 0), 0);
function enCurso(cfg) {
  if (cfg.pausado) return false;
  const d = hoyCdmx();
  return d >= cfg.inicio && d <= cfg.fin;
}
function registrar(u, cfg, tipo, extra = {}) {
  const dia = hoyCdmx();
  const todos = (u.reto && u.reto[cfg.clave]) || [];
  const tope = (cfg.topes_dia || {})[tipo];
  if (tope && todos.filter((e) => !e.anulado && e.tipo === tipo && e.dia === dia).length >= tope) return null;
  const ev = { id: crypto.randomUUID().slice(0, 8), tipo, pts: cfg.puntos[tipo] || 0, dia, fecha: new Date().toISOString(), ...extra };
  store.updateUser(u.id, { reto: { ...(u.reto || {}), [cfg.clave]: [...todos, ev] } });
  return ev;
}
function tabla(cfg) {
  return store.getUsers()
    .map((u) => ({ u, evs: eventosDe(u, cfg) }))
    .filter((x) => x.evs.length)
    .map((x) => ({ id: x.u.id, nombre: x.u.nombre || '', email: x.u.email || '', puntos: total(x.evs), eventos: x.evs }))
    .sort((a, b) => b.puntos - a.puntos);
}
const primerNombre = (n) => String(n || '').trim().split(/\s+/).slice(0, 2).map((p, i) => (i ? p[0] + '.' : p)).join(' ');

// Estado del reto para el miembro: sus puntos, su lugar y el top 10.
router.get('/', (req, res) => {
  const cfg = config();
  const u = miembro(req);
  if (!u && !esAdmin(req)) return res.status(403).json({ error: 'El reto es para miembros.' });
  if (cfg.pausado) return res.status(404).json({ error: 'No hay reto en curso.' });
  const t = tabla(cfg);
  const mio = u ? eventosDe(u, cfg) : [];
  const dia = hoyCdmx();
  res.json({
    titulo: cfg.titulo, inicio: cfg.inicio, fin: cfg.fin, premio: cfg.premio, puntos: cfg.puntos, enCurso: enCurso(cfg),
    misPuntos: total(mio), miLugar: u ? t.findIndex((x) => x.id === u.id) + 1 || null : null,
    hoy: { tarea: mio.some((e) => e.tipo === 'tarea' && e.dia === dia) },
    misEventos: mio.slice(-20).reverse().map((e) => ({ tipo: e.tipo, pts: e.pts, dia: e.dia })),
    top: t.slice(0, 10).map((x, i) => ({ lugar: i + 1, nombre: primerNombre(x.nombre), puntos: x.puntos, yo: u ? x.id === u.id : false })),
  });
});

// Tarea del día o foto del cliente: con foto obligatoria.
router.post('/foto', (req, res) => {
  const cfg = config();
  const u = miembro(req);
  if (!u) return res.status(403).json({ error: 'El reto es para miembros.' });
  if (!enCurso(cfg)) return res.status(400).json({ error: `El reto corre del ${cfg.inicio} al ${cfg.fin}.` });
  subir.single('foto')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'Falta la foto.' });
    const tipo = req.body.tipo === 'cliente' ? 'cliente' : 'tarea';
    const ev = registrar(store.getUserById(u.id), cfg, tipo, { foto: req.file.filename, nota: String(req.body.nota || '').slice(0, 300) });
    if (!ev) { fs.unlink(req.file.path, () => {}); return res.status(429).json({ error: tipo === 'tarea' ? 'Ya entregaste la tarea de hoy.' : 'Ya subiste las fotos de clientes de hoy.' }); }
    res.status(201).json({ ok: true, puntos: ev.pts });
  });
});

// Cotización enviada desde el cotizador: la registra la calculadora sola.
router.post('/cotizacion', express.json({ limit: '2kb' }), (req, res) => {
  const cfg = config();
  const u = miembro(req);
  if (!u || !enCurso(cfg)) return res.json({ ok: false });
  const ev = registrar(u, cfg, 'cotizacion', { total: Number(req.body && req.body.total) || 0 });
  res.json({ ok: !!ev, puntos: ev ? ev.pts : 0 });
});

// Fotos: su dueño o el admin.
router.get('/foto/:archivo', (req, res) => {
  const archivo = path.basename(req.params.archivo);
  const u = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  const cfg = config();
  const propia = u && ((u.reto && u.reto[cfg.clave]) || []).some((e) => e.foto === archivo);
  if (!propia && !esAdmin(req)) return res.status(403).end();
  res.sendFile(path.join(DIR, archivo), (e) => e && res.status(404).end());
});

// Admin: tabla completa, votos del grupo y anular eventos.
router.get('/admin/tabla', (req, res) => {
  if (!esAdmin(req)) return res.status(401).json({ error: 'Solo admin.' });
  res.json({ titulo: config().titulo, tabla: tabla(config()) });
});
router.post('/admin/voto', express.json({ limit: '2kb' }), (req, res) => {
  if (!esAdmin(req)) return res.status(401).json({ error: 'Solo admin.' });
  const u = store.getUserById(Number(req.body.usuarioId) || req.body.usuarioId);
  if (!u) return res.status(404).json({ error: 'No existe ese miembro.' });
  const n = Math.max(1, Math.min(50, parseInt(req.body.votos, 10) || 1));
  const cfg = config();
  registrar(u, { ...cfg, topes_dia: {} }, 'voto', { votos: n, pts: n * (cfg.puntos.voto || 0) });
  res.json({ ok: true });
});
router.post('/admin/anular', express.json({ limit: '2kb' }), (req, res) => {
  if (!esAdmin(req)) return res.status(401).json({ error: 'Solo admin.' });
  const cfg = config();
  const u = store.getUserById(Number(req.body.usuarioId) || req.body.usuarioId);
  if (!u) return res.status(404).json({ error: 'No existe ese miembro.' });
  const lista = ((u.reto || {})[cfg.clave] || []).map((e) => (e.id === req.body.eventoId ? { ...e, anulado: true } : e));
  store.updateUser(u.id, { reto: { ...u.reto, [cfg.clave]: lista } });
  res.json({ ok: true });
});

module.exports = router;
