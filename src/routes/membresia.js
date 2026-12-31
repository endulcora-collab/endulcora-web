const express = require('express');
const path = require('path');
const fs = require('fs');
const { MercadoPagoConfig, PreApproval } = require('mercadopago');
const store = require('../store');
const { SITE_URL, UPLOAD_DIR } = require('../config');
const { requireCliente } = require('./auth');
const { contarPaginasPDF, generarPaginaLecturaPDF } = require('../caratula');
const regalo = require('../membresiaRegalo');
const { enviarCorreoRegaloActivado } = require('../email');

const router = express.Router();

const PRECIO_MEMBRESIA = 100;
// Quien dejo de pagar y fue suspendido vuelve pagando $200 al mes
// (Manuel, 21 nov 2026).
const PRECIO_REINGRESO = 200;
// Plan anual (Manuel, 26 nov 2026): cobro unico de $1000 una vez al año, sin
// mes de prueba (el mes gratis es solo para quien entra por el plan
// mensual). No tiene precio de reingreso aparte: quien volvio a ser moroso y
// elige anual paga los $1000 normales.
const PRECIO_MEMBRESIA_ANUAL = 1000;
// 3 niveles (dueño, 21 dic 2026): Básica $100, Plus $199, Emprendedor $349.
const NIVELES = {
  // anual (23 dic 2026): las tres con pago anual, 12 meses sin cobro mensual.
  basica: { nombre: 'Básica', precio: 100, anual: PRECIO_MEMBRESIA_ANUAL },
  plus: { nombre: 'Plus', precio: 199, anual: 1990 },
  emprendedor: { nombre: 'Emprendedor', precio: 349, anual: 3490 },
};
const ORDEN_NIVEL = { basica: 1, plus: 2, emprendedor: 3 };
// Nivel de regalo con fecha límite (21 dic 2026: a los miembros de antes de
// los 3 niveles se les regala enero en Plus). Si el regalo es mayor que su
// nivel pagado y no ha vencido (hora CDMX), cuenta el regalo.
function nivelDe(usuario) {
  const n = usuario && usuario.membresiaNivel;
  const pagado = NIVELES[n] ? n : 'basica';
  const r = usuario && usuario.nivelRegalo;
  const hoy = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
  if (r && NIVELES[r.nivel] && r.hasta >= hoy && ORDEN_NIVEL[r.nivel] > ORDEN_NIVEL[pagado]) return r.nivel;
  return pagado;
}
function tieneNivel(usuario, minimo) {
  return !!usuario && usuario.membresiaEstado === 'activa' && ORDEN_NIVEL[nivelDe(usuario)] >= ORDEN_NIVEL[minimo];
}
function precioPara(usuario, nivel = 'basica') {
  const base = NIVELES[nivel].precio;
  // Quien fue suspendido vuelve pagando $100 extra (antes: $200 en lugar de $100).
  // Segunda oportunidad de exmiembros (22 dic 2026): sin cargo de reingreso.
  return usuario && usuario.membresiaMorosa && !regalo.esSegundaOportunidad(usuario) ? base + (PRECIO_REINGRESO - PRECIO_MEMBRESIA) : base;
}

// Fecha estimada del siguiente cobro mensual (para no cobrar doble al cambiar de nivel).
function siguienteCobroEstimado(usuario) {
  const ult = usuario.membresiaUltimoCobro || usuario.membresiaActivaDesde || null;
  const base = ult ? new Date(ult) : new Date();
  const sig = new Date(base.getTime());
  while (sig.getTime() <= Date.now() + 86400000) sig.setMonth(sig.getMonth() + 1);
  return sig.toISOString();
}

function mpClient() {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken) return null;
  return new MercadoPagoConfig({ accessToken });
}

// Crea la suscripcion mensual en Mercado Pago y regresa el link para que la
// clienta registre su tarjeta. Con primerCobro (fecha futura) el primer
// cargo se programa para ese dia en vez de hacerse de inmediato — asi
// funciona el mes de regalo.
async function crearSuscripcion(client, usuario, { reason = 'Membresía Endulcora', primerCobro = null, backUrl = `${SITE_URL}/membresia`, monto = PRECIO_MEMBRESIA, frequency = 1 } = {}) {
  const autoRecurring = {
    frequency,
    frequency_type: 'months',
    transaction_amount: monto,
    currency_id: 'MXN',
  };
  // Con solo start_date Mercado Pago cobra el primer cargo al registrar la
  // tarjeta (Manuel, 9 nov 2026: «me dicen que si cobran los 100»). El
  // periodo sin cobro se pide como free_trial, en dias hasta primerCobro.
  if (primerCobro) {
    const dias = Math.max(1, Math.ceil((new Date(primerCobro).getTime() - Date.now()) / 86400000));
    autoRecurring.free_trial = { frequency: dias, frequency_type: 'days' };
  }
  const preapproval = new PreApproval(client);
  return preapproval.create({
    body: {
      reason,
      auto_recurring: autoRecurring,
      payer_email: usuario.email,
      external_reference: String(usuario.id),
      back_url: backUrl,
      notification_url: `${SITE_URL}/api/membresia/webhook`,
      status: 'pending',
    },
  });
}

router.post('/suscribirse', requireCliente, async (req, res) => {
  const client = mpClient();
  if (!client) return res.status(503).json({ error: 'Los pagos todavía no están configurados.' });

  const usuario = store.getUserById(req.session.userId);
  if (!usuario) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  const nivelPedido = NIVELES[req.body && req.body.nivel] ? req.body.nivel : 'basica';
  // Plan anual en los 3 niveles (23 dic 2026): $1,000 / $1,990 / $3,490.
  const planPedido = req.body && req.body.plan === 'anual' ? 'anual' : 'mensual';
  // Quien cancelo durante su mes de regalo sigue "activa" hasta que se le
  // acabe; puede volver a domiciliar su membresia antes, y el primer cobro
  // se programa para el dia en que termina el regalo (no se le cobra doble).
  const reactivaRegalo = usuario.membresiaEstado === 'activa' && regalo.regaloActivo(usuario) && usuario.membresiaRegaloCancelada;
  // Miembro mensual activo que pide cambiarse a anual (Manuel, 26 nov 2026):
  // se le crea la suscripcion anual nueva y, solo si eso funciona, se
  // cancela la mensual vieja — nunca al reves, para no dejarla sin ninguna
  // suscripcion si Mercado Pago llega a fallar al crear la anual.
  const preapprovalAnterior = usuario.membresiaPreapprovalId;
  const cambioAAnual = usuario.membresiaEstado === 'activa' && !reactivaRegalo
    && planPedido === 'anual' && usuario.membresiaPlan !== 'anual' && !!preapprovalAnterior;
  // Cambio de nivel (subir o bajar) de un miembro activo: misma lógica que el
  // cambio a anual (se crea la nueva y luego se cancela la vieja).
  const cambioNivel = usuario.membresiaEstado === 'activa' && !reactivaRegalo && !cambioAAnual
    && nivelPedido !== nivelDe(usuario) && !!preapprovalAnterior;
  if (usuario.membresiaEstado === 'activa' && !reactivaRegalo && !cambioAAnual && !cambioNivel) {
    return res.status(400).json({ error: 'Ya tienes la membresía activa.' });
  }

  // Mes gratis para todos (4 nov 2026): quien todavia no lo usa registra su
  // tarjeta hoy y el primer cobro de $100 llega a los 30 dias. El plan anual
  // no tiene mes de prueba (Manuel, 26 nov 2026): se cobra completo desde
  // el dia uno, asi que este bloque solo aplica al plan mensual.
  if (planPedido === 'mensual' && !reactivaRegalo && regalo.esElegibleRegalo(usuario)) {
    try {
      const creado = await crearSuscripcion(client, usuario, {
        reason: `Membresía Endulcora ${NIVELES[nivelPedido].nombre} · 7 días gratis`,
        primerCobro: regalo.fechaFinRegalo(),
        backUrl: `${SITE_URL}/membresia?regalo=1`,
        monto: precioPara(usuario, nivelPedido),
      });
      store.updateUser(usuario.id, { membresiaPreapprovalId: creado.id, membresiaPlan: 'mensual', membresiaNivel: nivelPedido, regaloPreapprovalId: creado.id, regaloSolicitadoEn: new Date().toISOString(), membresiaOrigen: 'mes_gratis' });
      return res.status(201).json({ url: creado.init_point });
    } catch (err) {
      const detalle = (err && err.cause && JSON.stringify(err.cause)) || (err && err.message) || String(err);
      console.error('[membresia] Error al crear la suscripción con mes gratis:', detalle);
      return res.status(502).json({ error: 'No se pudo activar tu mes gratis. Intenta de nuevo en un momento.' });
    }
  }

  try {
    const monto = planPedido === 'anual' ? NIVELES[nivelPedido].anual : precioPara(usuario, nivelPedido);
    const creado = await crearSuscripcion(client, usuario, {
      // En cambio de nivel, el primer cobro del nivel nuevo llega cuando tocaba el siguiente cobro (no paga doble).
      primerCobro: reactivaRegalo ? usuario.membresiaRegaloHasta : (cambioNivel ? siguienteCobroEstimado(usuario) : null),
      monto,
      frequency: planPedido === 'anual' ? 12 : 1,
      reason: planPedido === 'anual' ? `Membresía Endulcora ${NIVELES[nivelPedido].nombre} · anual` : `Membresía Endulcora ${NIVELES[nivelPedido].nombre}${usuario.membresiaMorosa ? ' · reingreso' : ''}`,
    });
    // membresiaMorosa se queda hasta que entre el primer cobro aprobado (ver
    // guardarPagoDesdeInfo y aplicarEstadoDesdePreapprovalInfo).
    const patchN = { membresiaPreapprovalId: creado.id, membresiaPlan: planPedido };
    // El nivel nuevo aplica al autorizar la tarjeta (ver webhook); si no hay cambio, se guarda ya.
    if (cambioNivel) { patchN.membresiaNivelPendiente = nivelPedido; patchN.membresiaPreapprovalAnterior = preapprovalAnterior; } else patchN.membresiaNivel = nivelPedido;
    store.updateUser(usuario.id, patchN);
    // La anual nueva ya quedo creada: ahora si se cancela la mensual vieja.
    if (cambioAAnual) cancelarPreapprovalEnMercadoPago(preapprovalAnterior);
    res.status(201).json({ url: creado.init_point });
  } catch (err) {
    const detalle = (err && err.cause && JSON.stringify(err.cause)) || (err && err.message) || String(err);
    console.error('[membresia] Error al crear la suscripción:', detalle);
    res.status(502).json({ error: 'No se pudo iniciar la suscripción. Intenta de nuevo en un momento.' });
  }
});

// Boton "Descarga aqui el recetario" del live: 1 mes de membresia de regalo
// para quien nunca ha sido miembro. Registra su tarjeta en Mercado Pago
// (paga $0 hoy) y el primer cobro de $100 se programa a los 30 dias. Se
// guarda una copia del recetario del live de hoy en su cuenta, para que lo
// pueda descargar aunque la semana siguiente se suba otro.
router.post('/suscribirse-regalo', requireCliente, async (req, res) => {
  const contenido = store.getContent();
  const client = mpClient();
  if (!client) return res.status(503).json({ error: 'Los pagos todavía no están configurados.' });

  const usuario = store.getUserById(req.session.userId);
  if (!usuario) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  if (usuario.membresiaEstado === 'activa') {
    return res.status(400).json({ error: 'Ya tienes la membresía activa.' });
  }
  if (!regalo.esElegibleRegalo(usuario)) {
    return res.status(400).json({ error: 'Ya usaste tu mes gratis. Puedes seguir como miembro por $100 al mes.' });
  }

  // Por defecto viene del boton del live (como siempre). El unico otro
  // origen valido hoy es la invitacion que se manda por WhatsApp a quien
  // nunca ha sido miembro, que activa desde /membresia directamente y no
  // tiene un recetario de "la clase de hoy" que adjuntarle.
  const origen = (req.body && req.body.origen) === 'invitacion_whatsapp' ? 'invitacion_whatsapp' : 'regalo_live';

  const nivelRegalo = NIVELES[req.body && req.body.nivel] ? req.body.nivel : 'basica';
  try {
    const creado = await crearSuscripcion(client, usuario, {
      reason: `Membresía Endulcora ${NIVELES[nivelRegalo].nombre} · 7 días gratis`,
      primerCobro: regalo.fechaFinRegalo(),
      backUrl: `${SITE_URL}/membresia?regalo=1`,
      monto: NIVELES[nivelRegalo].precio,
    });
    const patch = {
      membresiaNivel: nivelRegalo,
      membresiaPreapprovalId: creado.id,
      regaloPreapprovalId: creado.id,
      regaloSolicitadoEn: new Date().toISOString(),
      membresiaOrigen: origen,
      // Pruebas pedidas desde que se publicó esta regla: el eBook se abre con
      // el primer pago. A quien ya estaba en prueba no se le quita nada.
      ebookAlPrimerPago: true,
    };
    if (origen === 'regalo_live') {
      patch.regaloRecetarioUrl = contenido.clase_recetario_url || '';
      patch.regaloRecetarioNombre = contenido.clase_recetario_nombre || '';
    }
    store.updateUser(usuario.id, patch);
    res.status(201).json({ url: creado.init_point });
  } catch (err) {
    const detalle = (err && err.cause && JSON.stringify(err.cause)) || (err && err.message) || String(err);
    console.error('[membresia] Error al crear la suscripción de regalo:', detalle);
    res.status(502).json({ error: 'No se pudo activar tu mes de regalo. Intenta de nuevo en un momento.' });
  }
});

// Cada cobro recurrente (el primero y cada mes despues) llega como un
// "authorized_payment" independiente del estado de la suscripcion. Se
// registra aqui para que aparezca en /admin > Ventas, sin importar si el
// cobro salio bien o mal (para llevar el registro contable completo).
const MAPA_ESTADO_PAGO = {
  processed: 'aprobado',
  scheduled: 'programado',
  recycled: 'reintentando',
  cancelled: 'cancelado',
  rejected: 'rechazado',
};

// Un cobro atrasado que apenas se corrige solo regresa el acceso si todavia
// cubre hoy (30 dias + 5 de gracia).
function cobroVigente(info) {
  const t = new Date(info.debit_date || info.date_created || '').getTime();
  return !Number.isNaN(t) && Date.now() - t < 35 * 24 * 60 * 60 * 1000;
}

// Devuelve true si guardo un pago nuevo o si uno ya guardado cambio de estado
// (Mercado Pago avisa primero «programado» y despues, con el mismo id,
// «aprobado»: hasta el 31 dic 2026 ese segundo aviso se ignoraba y el cobro
// se quedaba sin contar). Un cobro ya aprobado nunca se regresa.
function guardarPagoDesdeInfo(info, usuario) {
  const estado = MAPA_ESTADO_PAGO[info.status] || info.status || 'desconocido';
  const previo = store.getMembresiaPagoPorAuthorizedId(info.id);
  if (previo) {
    if (previo.estado === estado || previo.estado === 'aprobado') return false;
    const patch = { estado };
    if (info.transaction_amount) patch.monto = info.transaction_amount;
    if (info.payment && info.payment.id) patch.mpPaymentId = String(info.payment.id);
    if (!previo.userId && usuario) Object.assign(patch, { userId: usuario.id, email: usuario.email, nombre: usuario.nombre });
    store.updateMembresiaPago(previo.id, patch);
  } else {
    store.addMembresiaPago({
      userId: usuario ? usuario.id : null,
      email: usuario ? usuario.email : '',
      nombre: usuario ? usuario.nombre : '',
      monto: info.transaction_amount || PRECIO_MEMBRESIA,
      estado,
      mpAuthorizedPaymentId: info.id,
      mpPaymentId: info.payment && info.payment.id ? info.payment.id : '',
      fecha: info.date_created,
    });
  }
  // Le regresa el acceso a quien se habia suspendido por falta de pago.
  if (usuario && usuario.membresiaMorosa && estado === 'aprobado' && (!previo || cobroVigente(info))) {
    store.updateUser(usuario.id, { membresiaEstado: 'activa', membresiaMorosa: false, correoSuspensionEnviado: false });
  }
  return true;
}

async function registrarPagoMembresia(authorizedPaymentId) {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  const res = await fetch(`https://api.mercadopago.com/authorized_payments/${authorizedPaymentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return;
  const info = await res.json();
  const usuario = info.preapproval_id ? store.getUserByPreapprovalId(info.preapproval_id) : null;
  const nuevo = guardarPagoDesdeInfo(info, usuario);
  // Cobro domiciliado aprobado: se manda una sola vez a Meta como Purchase.
  if (nuevo && MAPA_ESTADO_PAGO[info.status] === 'aprobado') {
    const { enviarPurchaseCAPI } = require('../metaConversions');
    await enviarPurchaseCAPI({
      order: { id: info.id, email: usuario ? usuario.email : '', total: Number(info.transaction_amount) || 0, items: [{ itemId: 'membresia' }] },
      eventId: `membresia-${info.id}`,
      sourceUrl: `${SITE_URL}/membresia`,
    });
  }
}

// Trae y guarda los cobros pasados de una suscripcion que no se hayan
// registrado todavia (por ejemplo, los de antes de que existiera este
// registro, o si algun aviso de Mercado Pago no llego). Se usa desde
// /admin para reparar el historial contable sin depender solo del webhook.
async function sincronizarPagosDePreapproval(preapprovalId, usuario) {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken || !preapprovalId) return 0;
  const res = await fetch(`https://api.mercadopago.com/authorized_payments/search?preapproval_id=${encodeURIComponent(preapprovalId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return 0;
  const data = await res.json();
  const resultados = data.results || [];
  let agregados = 0;
  for (const info of resultados) {
    if (guardarPagoDesdeInfo(info, usuario)) agregados += 1;
  }
  return agregados;
}

// Cobros que se quedaron en «programado» o «reintentando» aunque su fecha ya
// paso: se pregunta a Mercado Pago como terminaron. No manda Purchase a Meta
// (son cobros atrasados). Lo llama src/automatizaciones.js.
async function actualizarCobrosPendientes(ahora = Date.now()) {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken) return 0;
  const DIA = 24 * 60 * 60 * 1000;
  let corregidos = 0;
  for (const p of store.getMembresiaPagos()) {
    if (p.estado !== 'programado' && p.estado !== 'reintentando') continue;
    const edad = ahora - new Date(p.createdAt).getTime();
    if (!(edad > 60 * 60 * 1000 && edad < 60 * DIA)) continue;
    try {
      const res = await fetch(`https://api.mercadopago.com/authorized_payments/${encodeURIComponent(p.mpAuthorizedPaymentId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) continue;
      const info = await res.json();
      if (String(info.id) !== String(p.mpAuthorizedPaymentId)) continue;
      const usuario = (p.userId && store.getUserById(p.userId)) || (info.preapproval_id ? store.getUserByPreapprovalId(info.preapproval_id) : null);
      if (guardarPagoDesdeInfo(info, usuario)) corregidos += 1;
    } catch (e) { /* se intenta en la siguiente vuelta */ }
  }
  if (corregidos) console.log(`[membresia] ${corregidos} cobros pendientes actualizados con Mercado Pago`);
  return corregidos;
}

// Cobros de una suscripcion tal como los tiene Mercado Pago (no la base).
// null si no se pudo consultar: quien llama no debe cortar a nadie con eso.
async function cobrosDePreapprovalEnMercadoPago(preapprovalId) {
  const accessToken = process.env.MP_ACCESS_TOKEN;
  if (!accessToken || !preapprovalId) return null;
  try {
    const res = await fetch(`https://api.mercadopago.com/authorized_payments/search?preapproval_id=${encodeURIComponent(preapprovalId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.results || []).map((info) => ({
      estado: MAPA_ESTADO_PAGO[info.status] || info.status || 'desconocido',
      fecha: info.date_created,
    }));
  } catch (e) {
    return null;
  }
}

const MAPA_ESTADO_PREAPPROVAL = {
  authorized: 'activa',
  paused: 'pausada',
  cancelled: 'cancelada',
  pending: 'pendiente',
};

// Aplica al usuario local el estado real de una suscripcion segun Mercado
// Pago (info de un PreApproval). Se usa desde el webhook y desde la
// reconciliacion manual de /admin, para no duplicar el mapeo de estados.
// Devuelve true si cambio algo.
function aplicarEstadoDesdePreapprovalInfo(info) {
  const usuario = (info.external_reference && store.getUserById(info.external_reference)) || store.getUserByPreapprovalId(String(info.id));
  if (!usuario) return false;

  const idInfo = String(info.id);
  const nuevoEstado = MAPA_ESTADO_PREAPPROVAL[info.status] || info.status;
  // Aviso de una suscripcion que ya no es la suya actual (p.ej. la del
  // regalo que cancelo, despues de volver a domiciliar con otra): no debe
  // quitarle el acceso que le da la nueva.
  if (usuario.membresiaPreapprovalId && usuario.membresiaPreapprovalId !== idInfo && nuevoEstado !== 'activa') return false;

  // Durante el mes de regalo, cancelar (o que Mercado Pago pause la
  // suscripcion) solo detiene el cobro futuro: conserva el acceso hasta el
  // ultimo dia del regalo, y el programador de automatizaciones se lo quita
  // ese dia (ver revisarRegalosMembresia).
  if (nuevoEstado !== 'activa' && usuario.membresiaEstado === 'activa' && regalo.regaloActivo(usuario)) {
    if (usuario.membresiaRegaloCancelada) return false;
    store.updateUser(usuario.id, { membresiaRegaloCancelada: true });
    return true;
  }

  // Suspendido por falta de pago: que Mercado Pago diga "autorizada" no basta,
  // el acceso vuelve solo cuando entra un cobro aprobado.
  if (usuario.membresiaMorosa && nuevoEstado === 'activa' && usuario.membresiaPreapprovalId === idInfo) return false;

  // Cambio de nivel autorizado: aplica el nivel nuevo y cancela la suscripción vieja.
  if (nuevoEstado === 'activa' && usuario.membresiaNivelPendiente && usuario.membresiaPreapprovalId === idInfo) {
    const vieja = usuario.membresiaPreapprovalAnterior;
    store.updateUser(usuario.id, { membresiaNivel: usuario.membresiaNivelPendiente, membresiaNivelPendiente: null, membresiaPreapprovalAnterior: null, membresiaEstado: 'activa' });
    if (vieja && vieja !== idInfo) cancelarPreapprovalEnMercadoPago(vieja);
    return true;
  }

  const reactivoRegalo = nuevoEstado === 'activa' && usuario.membresiaRegaloCancelada;
  if (usuario.membresiaEstado === nuevoEstado && usuario.membresiaPreapprovalId === idInfo && !reactivoRegalo) return false;

  const patch = { membresiaEstado: nuevoEstado, membresiaPreapprovalId: idInfo };
  // Volvio a domiciliar antes de que se acabara su regalo cancelado.
  if (reactivoRegalo) patch.membresiaRegaloCancelada = false;
  // Activacion de la suscripcion del mes de regalo: arranca el contador.
  // Termina el dia del primer cobro programado en Mercado Pago.
  // Se activa el mes gratis una sola vez por suscripcion. Quien ya tuvo un
  // mes (p. ej. el de la master class) trae membresiaRegaloHasta viejo: si
  // es de antes de que pidiera este mes gratis, igual se activa.
  const hastaPrevio = usuario.membresiaRegaloHasta ? new Date(usuario.membresiaRegaloHasta) : null;
  const pedidoEn = usuario.regaloSolicitadoEn ? new Date(usuario.regaloSolicitadoEn) : null;
  const activaRegalo = nuevoEstado === 'activa' && usuario.regaloPreapprovalId === idInfo
    && usuario.regaloActivadoId !== idInfo
    && (!hastaPrevio || (pedidoEn && hastaPrevio < pedidoEn));
  // Anti "regalo doble": esa cuenta de Mercado Pago ya activo un regalo con
  // otra cuenta de endulcora.com. No se le da acceso y se cancela la
  // suscripcion en Mercado Pago (nunca se le cobra nada por ella).
  if (activaRegalo && regalo.payerYaUsoRegalo(info.payer_id, usuario.id)) {
    store.updateUser(usuario.id, { membresiaEstado: 'cancelada', regaloRechazado: true });
    cancelarPreapprovalEnMercadoPago(idInfo);
    console.warn(`[membresia] Regalo rechazado a ${usuario.email}: la cuenta de Mercado Pago ${info.payer_id} ya lo había usado.`);
    return true;
  }
  if (activaRegalo) {
    if (info.payer_id) patch.regaloPayerId = String(info.payer_id);
    const inicioCobro = info.auto_recurring && info.auto_recurring.start_date ? new Date(info.auto_recurring.start_date) : null;
    const hasta = inicioCobro && !isNaN(inicioCobro) && inicioCobro > new Date() ? inicioCobro : regalo.fechaFinRegalo();
    patch.membresiaRegaloHasta = hasta.toISOString();
    patch.membresiaRegaloCancelada = false;
    patch.regaloRecordatoriosEnviados = [];
    patch.regaloActivadoId = idInfo;
  }
  // Solo se reinicia el "reloj" de la biblioteca de clases cuando de
  // verdad se activa desde un estado que no era activo (alta nueva o
  // reactivacion) — no en cada cobro mensual de quien ya seguia activo.
  if (nuevoEstado === 'activa' && usuario.membresiaEstado !== 'activa') {
    patch.membresiaActivaDesde = new Date().toISOString().slice(0, 10);
    // A diferencia de membresiaActivaDesde (que se actualiza en cada
    // reactivacion), esta fecha se guarda una sola vez, la primera vez que
    // la cuenta se activa en toda su historia — es lo que define su
    // "numero de suscriptor" permanente, aunque despues cancele y vuelva.
    if (!usuario.membresiaPrimeraActivacion) {
      patch.membresiaPrimeraActivacion = new Date().toISOString();
    }
  }
  const actualizado = store.updateUser(usuario.id, patch);
  if (activaRegalo) {
    enviarCorreoRegaloActivado({ to: actualizado.email, nombre: actualizado.nombre, siteUrl: SITE_URL, hasta: actualizado.membresiaRegaloHasta })
      .catch((e) => console.error('[membresia] No se pudo mandar el correo de bienvenida del regalo a', actualizado.email, e.message));
  }
  return true;
}

function cancelarPreapprovalEnMercadoPago(preapprovalId) {
  const client = mpClient();
  if (!client) return;
  new PreApproval(client)
    .update({ id: preapprovalId, body: { status: 'cancelled' } })
    .catch((e) => console.error('[membresia] No se pudo cancelar la suscripción', preapprovalId, e.message));
}

// Trae de Mercado Pago el estado real de una suscripcion y lo aplica al
// usuario local. Se usa desde /admin para reparar el acceso de clientes
// cuyo aviso de webhook nunca llego (por ejemplo, suscripciones creadas
// antes de que se configurara notification_url). Devuelve true si corrigio
// algo.
async function sincronizarEstadoDePreapproval(preapprovalId) {
  const client = mpClient();
  if (!client || !preapprovalId) return false;
  try {
    const preapproval = new PreApproval(client);
    const info = await preapproval.get({ id: preapprovalId });
    return aplicarEstadoDesdePreapprovalInfo(info);
  } catch (err) {
    return false;
  }
}

// Mercado Pago avisa aqui cuando la suscripcion de un cliente cambia de
// estado (autorizada, pausada, cancelada...). Con esto se le quita o da
// acceso al contenido de membresia automaticamente, sin intervencion manual.
router.post('/webhook', async (req, res) => {
  res.status(200).end();

  const topic = req.query.topic || req.query.type || (req.body && req.body.type);
  const dataId = (req.body && req.body.data && req.body.data.id) || req.query.id || req.query['data.id'];
  if (!dataId) return;

  try {
    if (topic === 'subscription_authorized_payment') {
      await registrarPagoMembresia(dataId);
      return;
    }

    const client = mpClient();
    if (!client) return;
    if (topic && topic !== 'subscription_preapproval' && topic !== 'preapproval') return;

    const preapproval = new PreApproval(client);
    const info = await preapproval.get({ id: dataId });
    aplicarEstadoDesdePreapprovalInfo(info);
  } catch (err) {
    // Si Mercado Pago reintenta despues, se procesa en el proximo intento.
  }
});

router.post('/cancelar', requireCliente, async (req, res) => {
  const usuario = store.getUserById(req.session.userId);
  if (!usuario) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  if (usuario.membresiaEstado !== 'activa') {
    return res.status(400).json({ error: 'No tienes una membresía activa que cancelar.' });
  }
  // Membresias activadas a mano desde /admin (sin suscripcion real en
  // Mercado Pago) no tienen preapproval que cancelar ahi: solo se le quita
  // el acceso localmente.
  if (!usuario.membresiaPreapprovalId) {
    store.updateUser(usuario.id, { membresiaEstado: 'cancelada' });
    return res.json({ ok: true });
  }
  const enRegalo = regalo.regaloActivo(usuario);
  if (enRegalo && usuario.membresiaRegaloCancelada) {
    return res.status(400).json({ error: 'Tu membresía ya está cancelada; conservas el acceso hasta que termine tu mes de regalo.' });
  }

  const client = mpClient();
  if (!client) return res.status(503).json({ error: 'Los pagos todavía no están configurados.' });
  try {
    const preapproval = new PreApproval(client);
    await preapproval.update({ id: usuario.membresiaPreapprovalId, body: { status: 'cancelled' } });
    // En su mes de regalo no se le cobra nada, pero conserva el acceso
    // hasta el ultimo dia que se le regalo.
    if (enRegalo) {
      store.updateUser(usuario.id, { membresiaRegaloCancelada: true });
      return res.json({ ok: true, conservaAccesoHasta: usuario.membresiaRegaloHasta });
    }
    store.updateUser(usuario.id, { membresiaEstado: 'cancelada' });
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: 'No se pudo cancelar la membresía. Intenta de nuevo en un momento.' });
  }
});

// El admin (sesion aparte, /admin) siempre puede ver el contenido de
// membresia para revisarlo sin necesitar una cuenta de cliente ni pagar.
function esAdmin(req) {
  return !!(req.session && req.session.isAdmin);
}

function miembroActivoDeRequest(req) {
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  return usuario && usuario.membresiaEstado === 'activa' ? usuario : null;
}

router.get('/estado', async (req, res) => {
  if (esAdmin(req)) return res.json({ activa: true, estado: 'activa', esAdmin: true, regalo: null, elegibleRegalo: false, nivel: 'emprendedor', niveles: NIVELES });
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  let usuario = store.getUserById(req.session.userId);
  if (!usuario) return res.status(401).json({ error: 'Tienes que iniciar sesión.' });
  // Al volver de Mercado Pago (?sincronizar=1) el aviso del webhook puede
  // tardar unos segundos: se pregunta directo para no mostrarle "sin
  // membresia" justo despues de haber registrado su tarjeta.
  if (req.query.sincronizar && usuario.membresiaEstado !== 'activa' && usuario.membresiaPreapprovalId) {
    await sincronizarEstadoDePreapproval(usuario.membresiaPreapprovalId);
    usuario = store.getUserById(usuario.id);
  }
  res.json({
    activa: usuario.membresiaEstado === 'activa' || !!req.session.vistaPreviaMasterclass,
    estado: usuario.membresiaEstado,
    regalo: regalo.resumenRegalo(usuario),
    elegibleRegalo: regalo.esElegibleRegalo(usuario),
    regaloRechazado: !!usuario.regaloRechazado,
    precioMensual: precioPara(usuario),
    precioAnual: PRECIO_MEMBRESIA_ANUAL,
    nivel: nivelDe(usuario),
    nivelPendiente: usuario.membresiaNivelPendiente || null,
    niveles: Object.fromEntries(Object.entries(NIVELES).map(([k, v]) => [k, { ...v, precio: precioPara(usuario, k) }])),
    plan: usuario.membresiaPlan === 'anual' ? 'anual' : 'mensual',
    suspendidaPorPago: !!usuario.membresiaMorosa,
  });
});

// Recetario de la master class (acceso anticipado): se guarda en su
// membresia. Se busca por el correo de su cuenta el registro pagado al que
// ya se le entrego (desde un dia antes de la clase).
// Vista previa para las pruebas del correo (se mandan a quien las pide
// desde /admin): link firmado, valido 7 dias, que muestra el recuadro del
// recetario en la membresia de esa cuenta aunque no haya pagado el acceso.
const crypto = require('crypto');
function firmaVistaMasterclass(correo, vence) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET || 'cambia-esta-clave-en-las-variables-de-entorno')
    .update(`vista-masterclass:${String(correo).toLowerCase()}:${vence}`).digest('hex').slice(0, 32);
}
function linkVistaMasterclass(correo) {
  const vence = Date.now() + 7 * 24 * 60 * 60 * 1000;
  return `${SITE_URL}/api/membresia/entrar-masterclass?vista=${firmaVistaMasterclass(correo, vence)}&e=${encodeURIComponent(correo)}&x=${vence}`;
}
function registroVistaPrevia(req) {
  const c = store.getContent();
  if (!c.clasegratis_recetario_url) return null;
  if (!esAdmin(req) && !(req.session && req.session.vistaPreviaMasterclass)) return null;
  return { fecha: c.clasegratis_fecha, accesoRecetarioUrl: c.clasegratis_recetario_url, accesoRecetarioNombre: c.clasegratis_recetario_nombre };
}

function registroMasterclassConRecetario(usuario) {
  if (!usuario || !usuario.email) return null;
  const correo = String(usuario.email).toLowerCase();
  const lista = store.getRegistrosClaseGratis().filter((r) => String(r.correo || '').toLowerCase() === correo
    && r.accesoEstado === 'pagado' && r.accesoRecetarioUrl && r.accesoRecetarioCorreoEnviado);
  return lista.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0] || null;
}

router.get('/contenido', (req, res) => {
  if (!esAdmin(req) && !(req.session && req.session.vistaPreviaMasterclass)) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    if (!usuario || usuario.membresiaEstado !== 'activa') {
      return res.status(403).json({ error: 'Necesitas una membresía activa para ver este contenido.' });
    }
  }
  const { recetarioUrl, revistaUrl, ...resto } = store.getContenidoMembresia();
  // Recetario de la clase en vivo de esta semana: solo se descarga aqui, en
  // la pagina de membresia. A quien activo su regalo en ese mismo live ya
  // se le muestra en su bloque de regalo, asi que no se repite.
  const claseRecetario = store.getContent().clase_recetario_url || '';
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  const yaEnSuRegalo = !!(usuario && regalo.regaloActivo(usuario) && usuario.regaloRecetarioUrl === claseRecetario);
  const vigente = require('../revistaVigente').revistaVigente();
  res.json({
    ...resto,
    ...(vigente ? { revistaNumero: vigente.numero, revistaNombre: vigente.nombre } : {}),
    recetarioDisponible: !!recetarioUrl,
    revistaDisponible: !!revistaUrl || !!vigente,
    recetarioLiveDisponible: !!claseRecetario && !yaEnSuRegalo,
    recetarioMasterclass: (() => {
      const r = registroMasterclassConRecetario(usuario) || registroVistaPrevia(req);
      return r ? { titulo: store.getContent().clasegratis_titulo || 'Master class', fecha: r.fecha } : null;
    })(),
  });
});

// No se expone el link directo del recetario (igual que el resto de
// archivos de membresia): solo si esta disponible, para que la descarga
// real siempre pase por la ruta de abajo (que vuelve a revisar membresia).
function sinRecetarioUrl(clase) {
  const { recetarioUrl, ...resto } = clase;
  return { ...resto, recetarioDisponible: !!recetarioUrl };
}

// Biblioteca de clases en vivo grabadas: exclusiva para miembros con
// membresia activa (o el admin, para revisarla sin pagar).
router.get('/biblioteca-clases', (req, res) => {
  if (esAdmin(req)) return res.json(store.getBibliotecaClases().map(sinRecetarioUrl));
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  if (!usuario || usuario.membresiaEstado !== 'activa') {
    return res.status(403).json({ error: 'Necesitas una membresía activa para ver la biblioteca de clases.' });
  }
  // "Borron y cuenta nueva": si tiene fecha de corte guardada (se puso la
  // ultima vez que se activo su membresia), solo ve clases grabadas desde
  // ese dia en adelante — no las de antes de que se hiciera miembro.
  const desde = usuario.membresiaActivaDesde || '';
  const lista = desde ? store.getBibliotecaClases().filter((c) => (c.fecha || '') >= desde) : store.getBibliotecaClases();
  res.json(lista.map(sinRecetarioUrl));
});

// Recetario que acompaña a una clase grabada especifica. Igual que el
// recetario/revista mensual: revisa la membresia en cada solicitud. Por
// defecto se sirve "inline" para leerse dentro de la misma pagina;
// ?descargar=1 lo manda como descarga real (boton "Descargar recetario").
router.get('/biblioteca-clases/:id/recetario', (req, res) => {
  if (!esAdmin(req)) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    if (!usuario || usuario.membresiaEstado !== 'activa') {
      return res.status(403).send('Necesitas una membresía activa para ver el recetario.');
    }
  }
  const clase = store.getBibliotecaClases().find((c) => c.id === Number(req.params.id));
  if (!clase || !clase.recetarioUrl) return res.status(404).send('Esta clase no tiene recetario.');
  const filename = path.basename(clase.recetarioUrl);
  const rutaCompleta = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(rutaCompleta)) return res.status(404).send('No pudimos encontrar el recetario en este momento.');
  return enviarArchivoSubido(req, res, clase.recetarioUrl, clase.recetarioNombre, 'No pudimos encontrar el recetario en este momento.');
});

// Descarga del recetario del mes: revisa la membresia en cada solicitud
// (en vez de exponer el link fijo de /uploads) para que el archivo no se
// pueda seguir descargando si se comparte el link o si la membresia vence.
router.get('/recetario', (req, res) => {
  if (!esAdmin(req)) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    if (!usuario || usuario.membresiaEstado !== 'activa') {
      return res.status(403).send('Necesitas una membresía activa para descargar el recetario.');
    }
  }
  const contenido = store.getContenidoMembresia();
  if (!contenido.recetarioUrl) return res.status(404).send('Todavía no hay recetario publicado este mes.');
  const filename = path.basename(contenido.recetarioUrl);
  const rutaCompleta = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(rutaCompleta)) return res.status(404).send('No pudimos encontrar el recetario en este momento.');
  return enviarArchivoSubido(req, res, contenido.recetarioUrl, contenido.recetarioNombre, 'No pudimos encontrar el recetario en este momento.');
});

// Recetarios SOLO en visor (regla de Manuel, 21 dic 2026: quien entra con
// la prueba de 7 días no debe poder bajarse todo). La misma URL sirve el
// visor (HTML) y, con ?pagina=N, cada página como imagen PNG sin cache.
// Archivos que no son PDF se muestran como imagen dentro del visor.
const CACHE_RECETARIOS_DIR = path.join(UPLOAD_DIR, 'lectura-cache', 'recetarios');
function htmlVisor(titulo) {
  const t = String(titulo || 'Recetario').replace(/[<>&"]/g, '');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t}</title>
<style>body{margin:0;background:#2b1530;font-family:system-ui,sans-serif;color:#fff}header{position:sticky;top:0;background:#4E1454;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;z-index:2}header a{color:#f5c542;text-decoration:none;font-weight:700;font-size:14px}h1{font-size:15px;margin:0}main{max-width:900px;margin:0 auto;padding:12px}img{display:block;width:100%;margin:0 0 12px;background:#fff;border-radius:6px;-webkit-user-drag:none;user-select:none}p{text-align:center;opacity:.7;font-size:13px}</style></head>
<body oncontextmenu="return false"><header><h1>${t}</h1><a href="/membresia">← Mi membresía</a></header><main id="m"><p id="c">Cargando…</p></main>
<script>(async()=>{const m=document.getElementById('m'),c=document.getElementById('c');const base=location.pathname+(location.search?location.search+'&':'?');let n=1;
while(n<200){const r=await fetch(base+'pagina='+n,{credentials:'same-origin'});if(!r.ok)break;const b=await r.blob();const i=new Image();i.alt='Página '+n;i.src=URL.createObjectURL(b);m.insertBefore(i,c);n++;}
c.textContent=n>1?'Recetario solo para ver en línea mientras tu membresía esté activa.':'No pudimos abrir el recetario. Intenta de nuevo.';})()</script></body></html>`;
}
async function enviarArchivoSubido(req, res, url, nombre, textoNoEncontrado) {
  const filename = path.basename(url);
  // Una ruta absoluta del repo (p. ej. la revista vigente en seed-archivos)
  // se usa tal cual; lo demás vive en UPLOAD_DIR.
  const rutaCompleta = path.isAbsolute(url) && url.startsWith(path.join(__dirname, '..', '..', 'seed-archivos')) ? url : path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(rutaCompleta)) return res.status(404).send(textoNoEncontrado);
  res.set('Cache-Control', 'private, no-store');
  const esPdf = path.extname(filename).toLowerCase() === '.pdf';
  if (req.query.pagina === undefined) return res.type('html').send(htmlVisor(String(nombre || 'Recetario').replace(/\.[a-z0-9]+$/i, '')));
  const numero = parseInt(req.query.pagina, 10);
  if (!Number.isInteger(numero) || numero < 1) return res.status(400).end();
  if (!esPdf) return numero === 1 ? res.sendFile(rutaCompleta) : res.status(404).end();
  const rutaCache = path.join(CACHE_RECETARIOS_DIR, filename, `pagina-${numero}.png`);
  try {
    if (!fs.existsSync(rutaCache)) {
      const buffer = await generarPaginaLecturaPDF(rutaCompleta, numero);
      if (!buffer) return res.status(404).end();
      fs.mkdirSync(path.dirname(rutaCache), { recursive: true });
      fs.writeFileSync(rutaCache, buffer);
    }
    const { marcar, textoDe } = require('../marcaAgua');
    const u = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    res.type('png').send(await marcar(fs.readFileSync(rutaCache), textoDe(u) || 'Endulcora'));
  } catch (e) {
    console.error('[membresia] visor de recetario:', e.message);
    res.status(500).end();
  }
}

// Recetario de la clase en vivo de esta semana. Ya no se expone el link de
// /uploads: el boton del live (y /membresia) lo descargan por aqui, y se
// revisa en cada descarga que tenga membresia activa, comprada o de regalo.
// Quien no es miembro recibe en el live la oferta del mes de regalo.
router.get('/recetario-live', (req, res) => {
  if (!esAdmin(req) && !miembroActivoDeRequest(req)) {
    return res.status(403).send('Necesitas una membresía activa para descargar el recetario.');
  }
  const contenido = store.getContent();
  if (!contenido.clase_recetario_url) return res.status(404).send('Esta clase todavía no tiene recetario.');
  enviarArchivoSubido(req, res, contenido.clase_recetario_url, contenido.clase_recetario_nombre, 'No pudimos encontrar el recetario en este momento.');
});

router.get('/recetario-masterclass', (req, res) => {
  const vista = registroVistaPrevia(req);
  if (vista) return enviarArchivoSubido(req, res, vista.accesoRecetarioUrl, vista.accesoRecetarioNombre, 'No pudimos encontrar el recetario en este momento.');
  const usuario = miembroActivoDeRequest(req);
  if (!usuario) return res.status(403).send('Necesitas una membresía activa para descargar el recetario.');
  const r = registroMasterclassConRecetario(usuario);
  if (!r) return res.status(404).send('No hay recetario de master class en tu cuenta.');
  enviarArchivoSubido(req, res, r.accesoRecetarioUrl, r.accesoRecetarioNombre, 'No pudimos encontrar el recetario en este momento.');
});

// Link del correo del recetario: entra a su cuenta (el token es el mismo
// del link personal de su acceso anticipado) y lo lleva a su membresia,
// donde esta guardado el recetario.
router.get('/entrar-masterclass', (req, res) => {
  if (req.query.vista && req.query.e && Number(req.query.x) > Date.now()) {
    const esperada = firmaVistaMasterclass(req.query.e, req.query.x);
    const dada = String(req.query.vista);
    if (dada.length === esperada.length && crypto.timingSafeEqual(Buffer.from(dada), Buffer.from(esperada))) {
      const u = store.getUserByEmail(String(req.query.e));
      if (u && req.session) { req.session.userId = u.id; req.session.vistaPreviaMasterclass = true; }
    }
    return res.redirect('/membresia#recetario-masterclass');
  }
  const registro = store.getRegistroClaseGratisPorToken(req.query.id, req.query.token);
  const usuario = registro && registro.accesoEstado === 'pagado' ? store.getUserByEmail(registro.correo) : null;
  if (usuario && req.session) req.session.userId = usuario.id;
  res.redirect('/membresia#recetario-masterclass');
});

// Recetario del live en el que activo su mes de regalo (copia guardada en
// su cuenta en ese momento).
router.get('/recetario-regalo', (req, res) => {
  const usuario = miembroActivoDeRequest(req);
  if (!usuario) return res.status(403).send('Necesitas una membresía activa para descargar el recetario.');
  if (!usuario.regaloRecetarioUrl) return res.status(404).send('No hay recetario guardado en tu cuenta.');
  enviarArchivoSubido(req, res, usuario.regaloRecetarioUrl, usuario.regaloRecetarioNombre, 'No pudimos encontrar el recetario en este momento.');
});

// Lectura de la revista mensual: igual que el recetario, revisa la
// membresia en cada solicitud. Se sirve "inline" (no como descarga forzada)
// para que se abra directo en el visor de PDF del navegador, listo para leer.
router.get('/revista', (req, res) => {
  if (!esAdmin(req)) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    if (!usuario || usuario.membresiaEstado !== 'activa') {
      return res.status(403).send('Necesitas una membresía activa para leer la revista.');
    }
  }
  // 26 dic 2026: la revista se abría como PDF dentro de un iframe y en el
  // celular no se veía nada. Ahora usa el mismo visor por páginas (imagen
  // con marca de agua) que los recetarios.
  const vigente = require('../revistaVigente').revistaVigente();
  if (vigente && fs.existsSync(vigente.ruta)) {
    return enviarArchivoSubido(req, res, vigente.ruta, vigente.nombre, 'No pudimos encontrar la revista en este momento.');
  }
  const contenido = store.getContenidoMembresia();
  if (!contenido.revistaUrl) return res.status(404).send('Todavía no hay revista publicada este mes.');
  return enviarArchivoSubido(req, res, contenido.revistaUrl, contenido.revistaNombre || 'Revista', 'No pudimos encontrar la revista en este momento.');
});

// ---- Biblioteca de lectura de eBooks (exclusiva para miembros) ----
// A diferencia del recetario/revista (que se sirven "inline" con el PDF
// real, lo que se puede guardar desde el propio visor de PDF del
// navegador), aqui cada pagina se manda como una imagen generada en el
// servidor: nunca se expone el archivo original, asi que no hay boton de
// descarga que valga. Solo aplica a productos categoria "ebook" con un PDF
// propio subido (los paquetes/anexos no tienen archivo propio que leer).
function productosLegiblesMembresia() {
  return store
    .getProducts()
    .filter((p) => p.categoria === 'ebook' && p.archivo && path.extname(p.archivo).toLowerCase() === '.pdf' && !p.ocultoEnCatalogo && !p.esPaquete);
}

function rutaArchivoProducto(producto) {
  return path.join(UPLOAD_DIR, path.basename(producto.archivo));
}

// Cuantas paginas tiene cada eBook: se calcula una vez (es barato, solo lee
// el indice del PDF, no renderiza nada) y se guarda en memoria mientras
// corre el proceso.
const cachePaginasPorProducto = new Map();
async function paginasDeProducto(producto) {
  if (cachePaginasPorProducto.has(producto.id)) return cachePaginasPorProducto.get(producto.id);
  try {
    const total = await contarPaginasPDF(rutaArchivoProducto(producto));
    cachePaginasPorProducto.set(producto.id, total);
    return total;
  } catch (e) {
    return 0;
  }
}

// Desde el 1 ene 2027 (decisión del dueño, 15 dic 2026): ya no se lee toda
// la biblioteca. Cada miembro desbloquea 1 eBook por mes (mes de CDMX) y
// todos empiezan de cero. Se guarda en usuario.ebooksDesbloqueados [{id, mes}].
const INICIO_EBOOK_MENSUAL = Date.parse('2027-01-01T06:00:00Z');
function mesCDMX(t = Date.now()) { return new Date(t - 6 * 3600 * 1000).toISOString().slice(0, 7); }
// Durante los 7 días gratis no se abre ningún eBook: se abre con el primer
// pago, para que nadie lea el eBook y cancele (25 dic 2026, página «Lee
// gratis la receta»). Solo para pruebas pedidas desde entonces
// (ebookAlPrimerPago); quien ya estaba en prueba o con mes de regalo
// conserva lo que se le ofreció. En la prueba sí usa la app, la
// calculadora y las clases.
function estadoDesbloqueo(usuario, ahora = Date.now()) {
  if (usuario && usuario.ebookAlPrimerPago && regalo.regaloActivo(usuario, new Date(ahora))) return { mensual: true, ids: new Set(), puede: false, enPrueba: true };
  if (ahora < INICIO_EBOOK_MENSUAL || !usuario) return { mensual: false, ids: null, puede: false };
  const lista = Array.isArray(usuario.ebooksDesbloqueados) ? usuario.ebooksDesbloqueados : [];
  return { mensual: true, ids: new Set(lista.map((x) => Number(x.id))), puede: !lista.some((x) => x.mes === mesCDMX(ahora)) };
}

router.get('/ebooks', async (req, res) => {
  if (!esAdmin(req)) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    if (!usuario || usuario.membresiaEstado !== 'activa') {
      return res.status(403).json({ error: 'Necesitas una membresía activa para ver la biblioteca de eBooks.' });
    }
  }
  const usuarioE = !esAdmin(req) && req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  const est = estadoDesbloqueo(usuarioE);
  const productos = productosLegiblesMembresia().filter((p) => fs.existsSync(rutaArchivoProducto(p)));
  const lista = await Promise.all(
    productos.map(async (p) => ({
      id: p.id,
      titulo: p.titulo,
      subtitulo: p.subtitulo || '',
      imagen: p.imagen || '',
      apartado: p.apartado || '',
      totalPaginas: await paginasDeProducto(p),
      desbloqueado: !est.mensual || est.ids.has(p.id),
    }))
  );
  const visibles = lista.filter((l) => l.totalPaginas > 0);
  if (req.query.v === '2') return res.json({ mensual: est.mensual, enPrueba: !!est.enPrueba, puedeDesbloquear: est.puede, ebooks: visibles });
  res.json(visibles);
});

router.post('/ebooks/:id/desbloquear', (req, res) => {
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  if (!usuario || usuario.membresiaEstado !== 'activa') return res.status(403).json({ error: 'Necesitas una membresía activa.' });
  const est = estadoDesbloqueo(usuario);
  if (!est.mensual) return res.json({ ok: true });
  const id = Number(req.params.id);
  if (!productosLegiblesMembresia().some((p) => p.id === id)) return res.status(404).json({ error: 'Ese eBook no está disponible.' });
  if (est.ids.has(id)) return res.json({ ok: true });
  if (est.enPrueba) return res.status(409).json({ error: 'Tu eBook del mes se abre con tu primer pago, al terminar tus 7 días gratis.' });
  if (!est.puede) return res.status(409).json({ error: 'Ya desbloqueaste tu eBook de este mes. El próximo mes podrás elegir otro.' });
  const lista = Array.isArray(usuario.ebooksDesbloqueados) ? usuario.ebooksDesbloqueados : [];
  store.updateUser(usuario.id, { ebooksDesbloqueados: [...lista, { id, mes: mesCDMX(), fecha: new Date().toISOString() }] });
  res.json({ ok: true });
});

// La carpeta de cache vive dentro de UPLOAD_DIR (el Volume de Railway en
// produccion), para no tener que volver a renderizar cada pagina despues de
// cada redeploy.
const CACHE_LECTURA_DIR = path.join(UPLOAD_DIR, 'lectura-cache');

router.get('/ebooks/:id/pagina/:numero', async (req, res) => {
  if (!esAdmin(req)) {
    const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    if (!usuario || usuario.membresiaEstado !== 'activa') {
      return res.status(403).json({ error: 'Necesitas una membresía activa para leer este eBook.' });
    }
    const est = estadoDesbloqueo(usuario);
    if (est.mensual && !est.ids.has(Number(req.params.id))) return res.status(403).json({ error: 'Desbloquea este eBook para leerlo.' });
  }
  const producto = productosLegiblesMembresia().find((p) => p.id === Number(req.params.id));
  if (!producto) return res.status(404).json({ error: 'Ese eBook no está disponible para lectura.' });
  const numero = parseInt(req.params.numero, 10);
  if (!Number.isInteger(numero) || numero < 1) return res.status(400).json({ error: 'Número de página inválido.' });

  const rutaPDF = rutaArchivoProducto(producto);
  if (!fs.existsSync(rutaPDF)) return res.status(404).json({ error: 'No pudimos encontrar este eBook en este momento.' });

  const rutaCache = path.join(CACHE_LECTURA_DIR, String(producto.id), `pagina-${numero}.png`);
  try {
    if (!fs.existsSync(rutaCache)) {
      const buffer = await generarPaginaLecturaPDF(rutaPDF, numero);
      if (!buffer) return res.status(404).json({ error: 'Esa página no existe en este eBook.' });
      fs.mkdirSync(path.dirname(rutaCache), { recursive: true });
      fs.writeFileSync(rutaCache, buffer);
    }
    // No-store: esta imagen solo debe verse mientras la sesion tiene
    // membresia activa, nunca quedarse en el cache del navegador/CDN.
    res.set('Cache-Control', 'private, no-store');
    const { marcar, textoDe } = require('../marcaAgua');
    const u = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
    res.type('png').send(await marcar(fs.readFileSync(rutaCache), textoDe(u) || 'Endulcora'));
  } catch (e) {
    console.error(`[membresia] No se pudo generar la página ${numero} del eBook ${producto.id}:`, e.message);
    res.status(500).json({ error: 'No se pudo cargar esta página. Intenta de nuevo.' });
  }
});


// Calculadora de costos para miembros (6 paneles). Los datos los captura cada
// miembro y se guardan en usuario.calculadora (JSON, máx. 400 KB).
function miembroActivo(req) {
  const u = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  return u && u.membresiaEstado === 'activa' ? u : null;
}
router.get('/calculadora', (req, res) => {
  const u = miembroActivo(req);
  if (!u && !esAdmin(req)) return res.status(403).json({ error: 'La calculadora completa es para miembros.' });
  res.json({ datos: (u && u.calculadora) || null, nivel: u ? nivelDe(u) : 'emprendedor' });
});
router.put('/calculadora', express.json({ limit: '450kb' }), (req, res) => {
  const u = miembroActivo(req);
  if (!u) return res.status(403).json({ error: 'La calculadora completa es para miembros.' });
  const datos = req.body && req.body.datos;
  if (!datos || typeof datos !== 'object') return res.status(400).json({ error: 'Datos no válidos.' });
  if (JSON.stringify(datos).length > 400000) return res.status(413).json({ error: 'Son demasiados datos.' });
  store.updateUser(u.id, { calculadora: datos, calculadoraActualizada: new Date().toISOString() });
  res.json({ ok: true });
});


// Descarga del eBook del mes con marca de agua personal (Plus y Emprendedor,
// dueño 21 dic 2026). Cada página lleva nombre, correo y folio del miembro.
router.get('/ebooks/:id/descargar', async (req, res) => {
  const usuario = req.session && req.session.userId ? store.getUserById(req.session.userId) : null;
  // Desde el 21 dic 2026 los eBooks de la membresía son solo para leer en el
  // visor (ningún nivel descarga): así la prueba de 7 días no sirve para
  // bajarse todo. Quien quiera el PDF lo compra aparte.
  if (!esAdmin(req) || !usuario) return res.status(403).send('Los eBooks de la membresía se leen en el visor. Si quieres el PDF, cómpralo desde su ficha.');
  const id = Number(req.params.id);
  const producto = productosLegiblesMembresia().find((p) => p.id === id);
  if (!producto) return res.status(404).send('Ese eBook no está disponible.');
  const est = estadoDesbloqueo(usuario);
  if (est.mensual && !est.ids.has(id)) return res.status(403).send('Primero desbloquea este eBook en tu portal.');
  const ruta = rutaArchivoProducto(producto);
  if (!fs.existsSync(ruta)) return res.status(404).send('Archivo no encontrado.');
  try {
    const { PDFDocument, StandardFonts, rgb, degrees } = require('pdf-lib');
    const pdf = await PDFDocument.load(fs.readFileSync(ruta), { ignoreEncryption: true });
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const folio = `EB-${usuario.id}-${id}`;
    const limpio = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '');
    const texto = limpio(`Licencia de uso personal: ${usuario.nombre || ''} · ${usuario.email} · Folio ${folio} · Prohibida su distribucion`).replace(/·/g, '-');
    for (const page of pdf.getPages()) {
      const { width, height } = page.getSize();
      const size = Math.max(6, Math.min(9, width / 80));
      page.drawText(texto, { x: 18, y: 10, size, font, color: rgb(0.45, 0.45, 0.45), opacity: 0.85 });
      page.drawText(limpio(usuario.nombre || usuario.email), { x: width * 0.18, y: height * 0.35, size: Math.min(40, width / 14), font, color: rgb(0.5, 0.5, 0.5), opacity: 0.07, rotate: degrees(35) });
    }
    pdf.setTitle(`${producto.titulo} - licencia de ${limpio(usuario.nombre || usuario.email)}`);
    const bytes = await pdf.save();
    const lista = Array.isArray(usuario.ebooksDescargados) ? usuario.ebooksDescargados : [];
    store.updateUser(usuario.id, { ebooksDescargados: [...lista, { id, fecha: new Date().toISOString() }].slice(-100) });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${limpio(producto.titulo).replace(/[^A-Za-z0-9]+/g, '_')}_${folio}.pdf"`);
    res.end(Buffer.from(bytes));
  } catch (e) {
    console.error('[membresia] Error al generar el PDF con marca de agua:', e.message);
    res.status(500).send('No se pudo preparar tu PDF. Intenta de nuevo en un momento.');
  }
});

module.exports = router;
module.exports.nivelDe = nivelDe;
module.exports.tieneNivel = tieneNivel;
module.exports.NIVELES = NIVELES;
module.exports.linkVistaMasterclass = linkVistaMasterclass;
module.exports.sincronizarPagosDePreapproval = sincronizarPagosDePreapproval;
module.exports.actualizarCobrosPendientes = actualizarCobrosPendientes;
module.exports.guardarPagoDesdeInfo = guardarPagoDesdeInfo;
module.exports.sincronizarEstadoDePreapproval = sincronizarEstadoDePreapproval;
module.exports.cancelarPreapprovalEnMercadoPago = cancelarPreapprovalEnMercadoPago;
module.exports.PRECIO_REINGRESO = PRECIO_REINGRESO;
module.exports.PRECIO_MEMBRESIA_ANUAL = PRECIO_MEMBRESIA_ANUAL;
module.exports.cobrosDePreapprovalEnMercadoPago = cobrosDePreapprovalEnMercadoPago;
