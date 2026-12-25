// Quita el acceso a la membresia a quien tiene la suscripcion "autorizada"
// en Mercado Pago pero ya no le entra el cobro mensual (tarjeta rechazada,
// sin fondos, reintentos). Mercado Pago no siempre cancela la suscripcion en
// esos casos, y sin esto la persona seguia entrando sin pagar.
//
// Regla (Manuel, 21 nov 2026): si 5 dias despues de la fecha en que le
// tocaba pagar no hay un cobro aprobado, pierde el acceso. Si despues entra
// el cobro, se le regresa solo (ver guardarPagoDesdeInfo en
// routes/membresia.js). No aplica durante el mes de regalo ni a las altas
// manuales, que ya vencen solas.
const store = require('./store');
const regalo = require('./membresiaRegalo');
const email = require('./email');
const { SITE_URL } = require('./config');

const DIAS_PERIODO_MENSUAL = 30;
// Plan anual (26 nov 2026): el cobro solo toca una vez al año, asi que el
// periodo contra el que se mide "ya se tardo" tiene que ser de 365 dias,
// no de 30 -- si no, a cualquier miembro anual se le corta el acceso un mes
// despues de su unico cobro del año.
const DIAS_PERIODO_ANUAL = 365;
const DIAS_GRACIA = 5;
const DIA_MS = 24 * 60 * 60 * 1000;

function diasPeriodo(usuario) {
  return usuario.membresiaPlan === 'anual' ? DIAS_PERIODO_ANUAL : DIAS_PERIODO_MENSUAL;
}

function ultimoCobroAprobado(usuario, pagos) {
  const fechas = pagos
    .filter((p) => p.estado === 'aprobado' && (p.mp || p.userId === usuario.id || (p.email && p.email === usuario.email)))
    .map((p) => new Date(p.fecha).getTime())
    .filter((t) => !Number.isNaN(t));
  return fechas.length ? Math.max(...fechas) : null;
}

// Fecha en que le tocaba pagar: 30 dias despues del ultimo cobro aprobado.
// Si nunca ha pagado, el cobro tocaba al activar (o al terminar su mes de
// regalo): sin esto, quien domiciliaba con una tarjeta que rechaza el primer
// cobro tenia 35 dias gratis.
function fechaDePago(usuario, pagos) {
  const ultimo = ultimoCobroAprobado(usuario, pagos);
  const candidatos = [];
  if (ultimo) candidatos.push(ultimo + diasPeriodo(usuario) * DIA_MS);
  else {
    if (usuario.membresiaActivaDesde) candidatos.push(new Date(usuario.membresiaActivaDesde).getTime());
    if (usuario.membresiaPrimeraActivacion) candidatos.push(new Date(usuario.membresiaPrimeraActivacion).getTime());
  }
  if (usuario.membresiaRegaloHasta) candidatos.push(new Date(usuario.membresiaRegaloHasta).getTime());
  const validos = candidatos.filter((t) => t && !Number.isNaN(t));
  return validos.length ? Math.max(...validos) : null;
}

function estaMoroso(usuario, pagos, ahora = new Date()) {
  if (!usuario || usuario.membresiaEstado !== 'activa') return false;
  if (!usuario.membresiaPreapprovalId) return false; // alta manual: vence sola
  if (regalo.regaloActivo(usuario, ahora)) return false;
  const toca = fechaDePago(usuario, pagos);
  if (!toca) return false;
  return ahora.getTime() > toca + DIAS_GRACIA * DIA_MS;
}

async function revisarMorosos(ahora = new Date()) {
  const { sincronizarPagosDePreapproval, cancelarPreapprovalEnMercadoPago, cobrosDePreapprovalEnMercadoPago, PRECIO_REINGRESO } = require('./routes/membresia');
  let pagos = store.getMembresiaPagos();
  const candidatos = store.getUsers().filter((u) => estaMoroso(u, pagos, ahora));
  let suspendidos = 0;
  for (const usuario of candidatos) {
    // Antes de cortar, se trae de Mercado Pago cualquier cobro que no haya
    // llegado por webhook, para no quitarle el acceso a quien si pago.
    try { await sincronizarPagosDePreapproval(usuario.membresiaPreapprovalId, usuario); } catch (e) { /* se decide con lo que hay */ }
    // Y se decide con los cobros que Mercado Pago tiene de SU suscripcion,
    // no solo con los de la base: un cobro guardado sin usuario (llego por
    // webhook antes de ligarse) hacia ver moroso a quien si pago (caso del
    // 24 nov 2026). Si Mercado Pago no responde, no se corta a nadie.
    const cobrosMp = await cobrosDePreapprovalEnMercadoPago(usuario.membresiaPreapprovalId);
    if (!cobrosMp) continue;
    pagos = store.getMembresiaPagos().concat(cobrosMp.map((c) => ({ ...c, mp: true })));
    const actual = store.getUserById(usuario.id);
    if (!estaMoroso(actual, pagos, ahora)) continue;
    store.updateUser(actual.id, { membresiaEstado: 'suspendida', membresiaMorosa: true, membresiaSuspendidaEn: ahora.toISOString() });
    suspendidos += 1;
    // Se cancela la suscripcion vieja de $100: para volver se domicilia de
    // nuevo, ya al precio de reingreso.
    try { cancelarPreapprovalEnMercadoPago(actual.membresiaPreapprovalId); } catch (e) { /* no detiene la suspension */ }
    if (!actual.correoSuspensionEnviado) {
      try {
        await email.enviarCorreoMembresiaSuspendida({
          to: actual.email,
          nombre: actual.nombre,
          siteUrl: SITE_URL,
          precio: PRECIO_REINGRESO,
          numeroWhatsapp: store.getContent().whatsapp_numero,
        });
        store.updateUser(actual.id, { correoSuspensionEnviado: true });
      } catch (e) {
        console.error('No se pudo mandar el aviso de suspensión a', actual.email, e.message);
      }
    }
    console.warn(`[membresia] Acceso suspendido por falta de pago: ${actual.email}`);
  }
  return suspendidos;
}

// Suspension equivocada: Mercado Pago tenia un cobro aprobado que todavia
// cubria el periodo (30 dias + 5 de gracia) el dia en que se suspendio.
// Devuelve la fecha (ms) de ese cobro, o null si la suspension fue correcta.
function cobroQueCubria(usuario, cobros) {
  const susp = new Date(usuario.membresiaSuspendidaEn || '').getTime();
  if (Number.isNaN(susp)) return null;
  const ultimo = Math.max(0, ...(cobros || []).filter((c) => c.estado === 'aprobado').map((c) => new Date(c.fecha).getTime()).filter((t) => !Number.isNaN(t)));
  if (!ultimo) return null;
  return susp <= ultimo + (diasPeriodo(usuario) + DIAS_GRACIA) * DIA_MS ? ultimo : null;
}

// Regresa el acceso a quien se suspendio aunque si habia pagado.
// 25 dic 2026: tambien revisa las cuentas en "cancelada". Al suspender se
// cancelaba la suscripcion en Mercado Pago, su webhook las pasaba a
// "cancelada" y esta reparacion (que solo veia "suspendida") no las
// encontraba: asi se quedaron fuera 20 personas del corte del 21 nov.
// Si el cobro todavia cubre hoy, el acceso dura hasta 30 dias despues del
// cobro; si ya no, se le dan 30 dias desde hoy como reposicion. Sin cobro
// nuevo y sin reingreso: puede volver a domiciliar a su precio normal.
// Se hace una sola vez por cuenta (marca membresiaSuspensionErronea).
async function repararSuspendidosPorError(ahora = new Date()) {
  const { cobrosDePreapprovalEnMercadoPago } = require('./routes/membresia');
  const reparados = [];
  for (const u of store.getUsers()) {
    if (u.membresiaSuspensionErronea || !u.membresiaSuspendidaEn || !u.membresiaPreapprovalId) continue;
    if (u.membresiaEstado !== 'suspendida' && u.membresiaEstado !== 'cancelada') continue;
    const cobros = await cobrosDePreapprovalEnMercadoPago(u.membresiaPreapprovalId);
    if (!cobros) continue;
    const ultimo = cobroQueCubria(u, cobros);
    if (!ultimo) continue;
    const desde = ahora.getTime() <= ultimo + diasPeriodo(u) * DIA_MS ? new Date(ultimo) : ahora;
    regalo.activarMesPagado(store.getUserById(u.id), { origen: 'pago-recuperado', ahora: desde });
    store.updateUser(u.id, { membresiaMorosa: false, correoSuspensionEnviado: false, membresiaSuspendidaEn: '', membresiaSuspensionErronea: u.membresiaSuspendidaEn, membresiaRestauradaEn: ahora.toISOString() });
    reparados.push(u.email);
    console.warn(`[membresia] Acceso regresado (si habia pagado): ${u.email}`);
  }
  return reparados;
}

module.exports = { cobroQueCubria, repararSuspendidosPorError, revisarMorosos, estaMoroso, DIAS_GRACIA };
