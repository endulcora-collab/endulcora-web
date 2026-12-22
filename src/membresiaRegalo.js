// Mes de membresia de regalo desde el boton "Descarga aqui el recetario"
// del live. Es una suscripcion normal de Mercado Pago ($100/mes, igual que
// /membresia) pero con el primer cobro programado a DIAS_REGALO dias: la
// clienta registra su tarjeta en el live, paga $0 ese dia y queda como
// miembro activa de inmediato. Si no cancela, al terminar el regalo se cobra
// sola cada mes, como cualquier otra membresia.
const store = require('./store');

// 19 dic 2026 (dueño): el regalo baja de 30 a 7 días y solo con tarjeta domiciliada.
const DIAS_REGALO = 7;
const DIAS_MES_PAGADO = 30;
// Dias antes de que termine el regalo en los que se le avisa (en su cuenta
// de endulcora.com y por correo). Ordenados de mayor a menor.
// Correo de aviso: uno solo, 5 dias antes de que termine (dia 25 del mes,
// plan de ventas). El aviso dentro del sitio sale desde los 15 dias.
// 4 nov 2026 (Manuel): mes gratis para todos; avisos por correo a los 7,
// 3 y 1 dias, y el contador siempre visible en su cuenta.
const RECORDATORIOS_REGALO = [3, 1];
const DIAS_AVISO_SITIO = DIAS_REGALO;
const DIA_MS = 24 * 60 * 60 * 1000;

function fechaFinRegalo(desde = new Date(), dias = DIAS_REGALO) {
  return new Date(desde.getTime() + dias * DIA_MS);
}

function ultimos10Digitos(telefono) {
  return String(telefono || '').replace(/\D/g, '').slice(-10);
}

function yaTuvoMembresiaORegalo(u) {
  return !!(u.membresiaPrimeraActivacion || u.membresiaRegaloHasta || u.regaloRechazado);
}

// Solo quien nunca ha tenido membresia en toda su historia puede recibir el
// regalo (una sola vez por persona). Quien ya fue miembro ve la oferta
// normal de $100/mes. Para que no se pueda "renovar" el regalo cancelando y
// volviendo a pedirlo, se cierra en tres niveles:
//   1. Misma cuenta: si ya tuvo membresia o regalo alguna vez, nunca mas.
//   2. Cuenta nueva con el mismo telefono que otra que ya lo tuvo: no.
//   3. Cuenta nueva con todo distinto pero la misma cuenta de Mercado Pago:
//      se detecta al activarse (ver payerYaUsoRegalo) y se cancela sola.
// Mes gratis SOLO para quien nunca ha sido miembro (Manuel, 4 nov 2026):
// quien ya fue miembro y cancelo vuelve pagando. Una vez por persona:
// misma cuenta, mismo telefono o misma cuenta de Mercado Pago.
const yaUsoRegalo = yaTuvoMembresiaORegalo;
// Segunda oportunidad (22 dic 2026, campaña a exmiembros): quien fue miembro
// o tuvo regalo ANTES de CORTE_SEGUNDA puede tomar los 7 días UNA vez más,
// sin el cargo de reingreso. Se considera usada en cuanto activa un regalo
// después del corte (membresiaRegaloHasta posterior al corte).
const CORTE_SEGUNDA = new Date('2026-12-22T06:00:00Z');
function usoRegaloDespuesDelCorte(u) {
  return !!(u.membresiaRegaloHasta && new Date(u.membresiaRegaloHasta) > fechaFinRegalo(CORTE_SEGUNDA));
}
function esSegundaOportunidad(usuario) {
  if (!usuario || usuario.membresiaEstado === 'activa') return false;
  return yaUsoRegalo(usuario) && !usuario.regaloRechazado && !usoRegaloDespuesDelCorte(usuario);
}
function bloqueaRegalo(u, segunda) {
  return segunda ? usoRegaloDespuesDelCorte(u) : yaUsoRegalo(u);
}
function esElegibleRegalo(usuario) {
  if (!usuario) return false;
  if (usuario.membresiaEstado === 'activa') return false;
  const segunda = yaUsoRegalo(usuario);
  if (segunda && !esSegundaOportunidad(usuario)) return false;
  const tel = ultimos10Digitos(usuario.telefono);
  if (tel.length === 10) {
    const mismoTelefono = store.getUsers().some(
      (u) => u.id !== usuario.id && ultimos10Digitos(u.telefono) === tel && bloqueaRegalo(u, true)
    );
    if (mismoTelefono) return false;
  }
  return true;
}

// Nivel 3: la cuenta de Mercado Pago (payer_id) ya activo un regalo con
// otra cuenta de endulcora.com.
function payerYaUsoRegalo(payerId, usuarioId) {
  if (!payerId) return false;
  // Desde la segunda oportunidad solo bloquea un regalo activado después del corte.
  return store.getUsers().some((u) => u.id !== usuarioId && u.regaloPayerId === String(payerId) && usoRegaloDespuesDelCorte(u));
}

function regaloActivo(usuario, ahora = new Date()) {
  return !!(usuario && usuario.membresiaRegaloHasta && new Date(usuario.membresiaRegaloHasta) > ahora);
}

// Dias completos que le quedan (redondeado hacia arriba: con 14.2 dias
// restantes se le muestra "15", igual que un contador de cuenta regresiva).
function diasRestantesRegalo(usuario, ahora = new Date()) {
  if (!regaloActivo(usuario, ahora)) return 0;
  return Math.ceil((new Date(usuario.membresiaRegaloHasta) - ahora) / DIA_MS);
}

// Resumen para el sitio (/api/membresia/estado) y para /admin.
function resumenRegalo(usuario, ahora = new Date()) {
  if (!regaloActivo(usuario, ahora)) return null;
  const diasRestantes = diasRestantesRegalo(usuario, ahora);
  return {
    hasta: usuario.membresiaRegaloHasta,
    diasRestantes,
    diasTotales: DIAS_REGALO,
    // true = sin domiciliar: termina sola el ultimo dia (cancelo durante el
    // regalo del live, o es el mes pagado de la master class).
    cancelada: !!usuario.membresiaRegaloCancelada,
    // 'regalo_live' | 'acceso_anticipado': cambia el texto de los avisos.
    origen: usuario.membresiaOrigen || '',
    // El aviso en su cuenta aparece a partir del primer recordatorio (15 dias).
    mostrarAviso: diasRestantes <= DIAS_AVISO_SITIO,
    recetarioDisponible: !!usuario.regaloRecetarioUrl,
  };
}

// Recordatorio que le toca ahora (el mas cercano que ya alcanzo y que
// todavia no se le manda), o null. Si el servidor estuvo apagado y se salto
// alguno, solo se manda el mas reciente — nunca dos correos seguidos.
function recordatorioPendiente(usuario, ahora = new Date()) {
  if (!regaloActivo(usuario, ahora)) return null;
  const dias = diasRestantesRegalo(usuario, ahora);
  const enviados = usuario.regaloRecordatoriosEnviados || [];
  const alcanzados = RECORDATORIOS_REGALO.filter((h) => dias <= h);
  if (!alcanzados.length) return null;
  const masCercano = alcanzados[alcanzados.length - 1];
  // (enviados con un hito igual o mas cercano: incluye a quien ya recibio
  // los avisos de antes de 3 y 1 dia, para no mandarle uno de mas).
  if (enviados.some((h) => h <= masCercano)) return null;
  return { hito: masCercano, dias, marcarComoEnviados: alcanzados };
}

// Mes de membresia pagado con el acceso anticipado de una master class
// (pago unico, sin domiciliar). Usa el mismo contador, avisos y fin de
// acceso que el regalo del live: se guarda como "sin domiciliar"
// (membresiaRegaloCancelada) para que termine solo al dia 30, y desde
// /membresia puede domiciliarla con su primer cargo ese mismo dia.
function activarMesPagado(usuario, { origen, recetarioUrl = '', recetarioNombre = '', ahora = new Date() }) {
  const patch = {
    membresiaEstado: 'activa',
    membresiaOrigen: origen,
    membresiaRegaloHasta: fechaFinRegalo(ahora, DIAS_MES_PAGADO).toISOString(),
    membresiaRegaloCancelada: true,
    regaloRecordatoriosEnviados: [],
    regaloRecetarioUrl: recetarioUrl,
    regaloRecetarioNombre: recetarioNombre,
    membresiaActivaDesde: ahora.toISOString().slice(0, 10),
  };
  if (!usuario.membresiaPrimeraActivacion) patch.membresiaPrimeraActivacion = ahora.toISOString();
  return store.updateUser(usuario.id, patch);
}

// Regalo que ya termino: si cancelo durante el regalo se le quita el acceso
// (mientras duraba lo conservo). Si no cancelo, la suscripcion de Mercado
// Pago sigue autorizada y el primer cobro mantiene su membresia activa.
function getRegalosVencidosCancelados(ahora = new Date()) {
  return store.getUsers().filter(
    (u) => u.membresiaRegaloHasta && u.membresiaRegaloCancelada && u.membresiaEstado === 'activa' && new Date(u.membresiaRegaloHasta) <= ahora
  );
}

module.exports = {
  DIAS_REGALO,
  RECORDATORIOS_REGALO,
  fechaFinRegalo,
  esSegundaOportunidad,
  CORTE_SEGUNDA,
  esElegibleRegalo,
  payerYaUsoRegalo,
  regaloActivo,
  diasRestantesRegalo,
  resumenRegalo,
  recordatorioPendiente,
  getRegalosVencidosCancelados,
  activarMesPagado,
};
