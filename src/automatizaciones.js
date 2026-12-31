// Correos automaticos que no dependen de una accion del admin: la secuencia
// del lead magnet (receta gratis a cambio del correo) y el recordatorio a
// quien crea una cuenta pero nunca se suscribe a la membresia. Un intervalo
// simple revisa cada cierto tiempo quien tiene un correo pendiente — no hace
// falta una cola de trabajos real para este volumen.
const store = require('./store');
const email = require('./email');
const regalo = require('./membresiaRegalo');
const { SITE_URL } = require('./config');

// Dias de espera entre cada paso de la secuencia (el paso 0, la receta
// gratis, se manda de inmediato al suscribirse desde la propia ruta de
// suscripcion — este modulo solo se encarga de los pasos 1 en adelante).
const DIAS_DESDE_PASO_ANTERIOR = { 1: 2, 2: 3, 3: 3 };
const ULTIMO_PASO = 3;
const CORREOS_LEAD_MAGNET = {
  1: email.enviarCorreoLeadMagnetPaso1,
  2: email.enviarCorreoLeadMagnetPaso2,
  3: email.enviarCorreoLeadMagnetPaso3,
};

const DIAS_RECORDATORIO_MEMBRESIA = 2;

const INTERVALO_MS = 30 * 60 * 1000; // cada 30 minutos es de sobra para esperas de dias

function sumarDias(dias) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() + dias);
  return fecha.toISOString();
}

function urlDesuscripcion(sub) {
  return `${SITE_URL}/desuscribir-correos?id=${sub.id}&token=${sub.unsubToken}`;
}

// Si el correo ya pertenece a alguien con membresia activa no tiene caso
// seguir insistiendole con la secuencia.
function emailEsDeMiembroActivo(correo) {
  const usuario = store.getUsers().find((u) => u.email === correo);
  return !!usuario && usuario.membresiaEstado === 'activa';
}

async function revisarSecuenciaLeadMagnet() {
  const pendientes = store.getSubscribersParaLeadMagnet();
  for (const sub of pendientes) {
    try {
      if (emailEsDeMiembroActivo(sub.email)) {
        store.updateSubscriber(sub.id, { leadMagnetProximoEnvio: null });
        continue;
      }
      const enviar = CORREOS_LEAD_MAGNET[sub.leadMagnetPaso];
      if (!enviar) {
        store.updateSubscriber(sub.id, { leadMagnetProximoEnvio: null });
        continue;
      }
      await enviar({ to: sub.email, siteUrl: SITE_URL, unsubscribeUrl: urlDesuscripcion(sub) });
      const siguientePaso = sub.leadMagnetPaso + 1;
      const proximo = siguientePaso <= ULTIMO_PASO ? sumarDias(DIAS_DESDE_PASO_ANTERIOR[siguientePaso]) : null;
      store.updateSubscriber(sub.id, { leadMagnetPaso: siguientePaso, leadMagnetProximoEnvio: proximo });
    } catch (e) {
      console.error('No se pudo mandar el correo del lead magnet a', sub.email, e.message);
    }
  }
}

async function revisarRecordatoriosMembresia() {
  const pendientes = store.getUsuariosParaRecordatorioMembresia(DIAS_RECORDATORIO_MEMBRESIA);
  for (const usuario of pendientes) {
    try {
      await email.enviarCorreoRecordatorioMembresia({ to: usuario.email, nombre: usuario.nombre, siteUrl: SITE_URL });
      store.updateUser(usuario.id, { registroRecordatorioEnviado: true });
    } catch (e) {
      console.error('No se pudo mandar el recordatorio de membresia a', usuario.email, e.message);
    }
  }
}

// Mes de membresia de regalo desde el live: recordatorios a los 15, 3 y 1
// dias (el aviso dentro de su cuenta se calcula en vivo en
// /api/membresia/estado, este es el del correo), y al terminar el regalo se
// le quita el acceso a quien cancelo durante el.
async function revisarRegalosMembresia() {
  const ahora = new Date();
  for (const usuario of store.getUsers()) {
    if (usuario.membresiaEstado !== 'activa') continue;
    const pendiente = regalo.recordatorioPendiente(usuario, ahora);
    if (!pendiente) continue;
    try {
      await email.enviarCorreoRecordatorioRegalo({
        to: usuario.email,
        nombre: usuario.nombre,
        siteUrl: SITE_URL,
        dias: pendiente.dias,
        hasta: usuario.membresiaRegaloHasta,
        cancelada: usuario.membresiaRegaloCancelada,
        origen: usuario.membresiaOrigen,
        numeroWhatsapp: store.getContent().whatsapp_numero,
        comunidadLink: store.getContent().comunidad_avisos_link,
      });
      const enviados = new Set([...(usuario.regaloRecordatoriosEnviados || []), ...pendiente.marcarComoEnviados]);
      store.updateUser(usuario.id, { regaloRecordatoriosEnviados: [...enviados] });
    } catch (e) {
      console.error('No se pudo mandar el recordatorio del mes de regalo a', usuario.email, e.message);
    }
  }
  for (const usuario of regalo.getRegalosVencidosCancelados(ahora)) {
    store.updateUser(usuario.id, { membresiaEstado: 'cancelada' });
  }
}

let corriendo = false;
async function revisarAutomatizaciones() {
  if (corriendo) return;
  corriendo = true;
  try {
    await revisarSecuenciaLeadMagnet();
    await revisarRecordatoriosMembresia();
  } catch (e) {
    console.error('Error revisando automatizaciones:', e.message);
  } finally {
    corriendo = false;
  }
}

function iniciarAutomatizaciones() {
  revisarAutomatizaciones();
  setInterval(revisarAutomatizaciones, INTERVALO_MS);
}

// Los recordatorios del mes de regalo corren aparte de revisarAutomatizaciones
// (que esta pausada a peticion del dueño del sitio, ver server.js): estos si
// se pidieron, y son avisos de un cobro proximo que siempre deben salir.
let corriendoRegalos = false;
async function revisarRegalosSinTraslape() {
  if (corriendoRegalos) return;
  corriendoRegalos = true;
  try {
    await revisarRegalosMembresia();
    await require('./routes/membresia').actualizarCobrosPendientes();
    await require('./membresiaMorosos').repararSuspendidosPorError();
    await require('./membresiaMorosos').revisarMorosos();
  } catch (e) {
    console.error('Error revisando los meses de regalo:', e.message);
  } finally {
    corriendoRegalos = false;
  }
}

function iniciarAutomatizacionRegalos() {
  revisarRegalosSinTraslape();
  setInterval(revisarRegalosSinTraslape, INTERVALO_MS);
}

module.exports = { iniciarAutomatizaciones, revisarAutomatizaciones, iniciarAutomatizacionRegalos, revisarRegalosMembresia };
