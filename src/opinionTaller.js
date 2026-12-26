// Encuesta de satisfacción de talleres (/opinion, aprobada el 26 dic 2026).
// Cerrada y anónima: solo opciones, sin texto libre ni datos de contacto.
// Se manda a quien tomó el taller, el mismo día, con la invitación a las
// comunidades. Todos reciben la misma receta en PDF al terminar.
// Las respuestas se guardan por taller, fecha y sede para el estudio de
// marketing (resumen en /admin/opinion.html y CSV).
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const RECETA = path.join(__dirname, '..', 'seed-archivos', 'opinion', 'Endulcora_Receta_Tartinas_de_Nuez_Pecana.pdf');
const PREGUNTAS = {
  aprendizaje: ['menos', 'igual', 'mas'],
  chef: ['1', '2', '3', '4', '5'],
  insumos: ['insuficientes', 'justos', 'suficientes'],
  precio: ['barato', 'justo', 'caro'],
  horario: ['semana_manana', 'semana_tarde', 'finde_manana', 'finde_tarde'],
  sede: ['nativitas', 'division', 'cualquiera'],
  enterado: ['facebook', 'instagram', 'tiktok', 'whatsapp', 'google', 'recomendacion', 'ya_alumno'],
  motivo: ['vender', 'negocio', 'gusto', 'regalo'],
  volveria: ['este_mes', 'despues', 'no'],
  siguiente: ['pasteleria', 'panaderia', 'chocolateria', 'postres_venta', 'salada', 'bebidas', 'saludable'],
};

function hoyCdmx(offsetDias = 0) {
  return new Date(Date.now() - 6 * 3600 * 1000 + offsetDias * 86400000).toISOString().slice(0, 10);
}

function sedeNombre(id) {
  const s = (store.getSedes ? store.getSedes() : []).find((x) => x.id === Number(id));
  return s ? s.nombre : '';
}

// Fechas que se pueden calificar: de hace 7 días a hoy, no canceladas.
function sesionesRecientes() {
  const desde = hoyCdmx(-7);
  const hoy = hoyCdmx();
  return store.getSesionesTaller()
    .filter((s) => !s.cancelado && s.estado !== 'cancelado' && String(s.fecha).slice(0, 10) >= desde && String(s.fecha).slice(0, 10) <= hoy)
    .map((s) => ({ id: s.id, slug: s.slug, titulo: s.titulo, fecha: String(s.fecha).slice(0, 10), sede: sedeNombre(s.sedeId) }))
    .reverse();
}

const router = express.Router();

router.get('/talleres', (req, res) => {
  const lista = sesionesRecientes();
  const slug = String(req.query.t || '');
  if (slug && !lista.some((s) => s.slug === slug)) {
    const s = store.getSesionTallerPorSlug(slug);
    if (s) lista.unshift({ id: s.id, slug: s.slug, titulo: s.titulo, fecha: String(s.fecha).slice(0, 10), sede: sedeNombre(s.sedeId) });
  }
  res.json({ talleres: lista });
});

router.post('/', express.json({ limit: '4kb' }), (req, res) => {
  const b = req.body || {};
  const sesion = store.getSesionesTaller().find((s) => s.id === Number(b.sesionId));
  if (!sesion) return res.status(400).json({ error: 'Elige el taller que tomaste.' });
  const estrellas = Number(b.estrellas);
  const nps = Number(b.nps);
  if (!(estrellas >= 1 && estrellas <= 5)) return res.status(400).json({ error: 'Falta la calificación con estrellas.' });
  if (!(Number.isInteger(nps) && nps >= 0 && nps <= 10)) return res.status(400).json({ error: 'Falta qué tan probable es que nos recomiendes.' });
  const r = { sesionId: sesion.id, slug: sesion.slug, taller: sesion.titulo, fecha: String(sesion.fecha).slice(0, 10), sedeTaller: sedeNombre(sesion.sedeId), estrellas, nps };
  for (const [k, ops] of Object.entries(PREGUNTAS)) {
    const v = String(b[k] || '');
    if (!ops.includes(v)) return res.status(400).json({ error: 'Contesta todas las preguntas, por favor.' });
    r[k] = v;
  }
  r.token = crypto.randomBytes(16).toString('hex');
  r.prueba = b.prueba === true;
  const item = store.addOpinionTaller(r);
  res.json({ ok: true, receta: `/api/opinion/receta/${item.token}` });
});

router.get('/receta/:token', (req, res) => {
  const ok = store.getOpinionesTaller().some((o) => o.token === String(req.params.token));
  if (!ok) return res.status(404).json({ error: 'No encontramos tu receta.' });
  res.download(RECETA, 'Endulcora_Receta_Tartinas_de_Nuez_Pecana.pdf');
});

function resumen({ desde, hasta, taller, sede } = {}) {
  let L = store.getOpinionesTaller().filter((o) => !o.prueba);
  if (desde) L = L.filter((o) => o.fecha >= desde);
  if (hasta) L = L.filter((o) => o.fecha <= hasta);
  if (taller) L = L.filter((o) => o.taller === taller);
  if (sede) L = L.filter((o) => (o.sedeTaller || '') === sede);
  const n = L.length;
  const prom = (k) => (n ? Math.round((L.reduce((a, o) => a + Number(o[k]), 0) / n) * 10) / 10 : null);
  const pct = (f) => (n ? Math.round((L.filter(f).length / n) * 100) : 0);
  const reparto = {};
  for (const k of Object.keys(PREGUNTAS)) {
    reparto[k] = {};
    for (const v of PREGUNTAS[k]) reparto[k][v] = L.filter((o) => o[k] === v).length;
  }
  const porTaller = {};
  for (const o of L) {
    const t = (porTaller[o.taller] = porTaller[o.taller] || { taller: o.taller, n: 0, est: 0, chef: 0, vuelve: 0 });
    t.n++; t.est += o.estrellas; t.chef += Number(o.chef); if (o.volveria !== 'no') t.vuelve++;
  }
  return {
    respuestas: n,
    estrellas: prom('estrellas'),
    nps: n ? pct((o) => o.nps >= 9) - pct((o) => o.nps <= 6) : null,
    volveria: pct((o) => o.volveria !== 'no'),
    reparto,
    porTaller: Object.values(porTaller).map((t) => ({ taller: t.taller, respuestas: t.n, estrellas: Math.round((t.est / t.n) * 10) / 10, chef: Math.round((t.chef / t.n) * 10) / 10, volveria: Math.round((t.vuelve / t.n) * 100) })),
    talleres: [...new Set(store.getOpinionesTaller().map((o) => o.taller))].sort(),
    sedes: [...new Set(store.getOpinionesTaller().map((o) => o.sedeTaller).filter(Boolean))].sort(),
  };
}

function csv() {
  const cols = ['id', 'creadoEn', 'taller', 'fecha', 'sedeTaller', 'estrellas', ...Object.keys(PREGUNTAS), 'nps', 'prueba'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [cols.join(','), ...store.getOpinionesTaller().map((o) => cols.map((c) => q(o[c])).join(','))].join('\n');
}

module.exports = { router, resumen, csv };
