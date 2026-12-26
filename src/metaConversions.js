const crypto = require('crypto');
const { META_PIXEL_ID, META_CAPI_TOKEN, META_CAPI_TEST_CODE } = require('./config');

// Version soportada de la Graph API al momento de escribir esto. Meta da
// soporte a cada version por ~2 anios, asi que sigue siendo valida aunque no
// sea la mas reciente; si quieres usar una mas nueva, solo cambia este numero.
const GRAPH_API_VERSION = 'v21.0';

function sha256(valor) {
  return crypto.createHash('sha256').update(String(valor).trim().toLowerCase()).digest('hex');
}

// Manda el evento Purchase por la API de Conversiones de Meta, como respaldo
// del Purchase que ya se dispara desde el navegador en /gracias. Usa el mismo
// event_id (orden-<id>) en ambos lados para que Meta los desduplique como una
// sola venta, no dos.
//
// Nunca lanza: si falta configuracion o la llamada falla, solo registra en
// consola y regresa. La medicion nunca debe frenar ni romper una venta.
// Un pedido de $0 (p. ej. el regalo de la encuesta) no es una venta: no se
// manda a Meta.
function esCompraReal(order) {
  return !!order && !order.regaloEncuesta && (Number(order.total) || 0) > 0;
}

async function enviarPurchaseCAPI({ order, siteUrl, eventId, sourceUrl }) {
  if (!esCompraReal(order)) return;
  if (!META_PIXEL_ID || !META_CAPI_TOKEN) {
    console.log('[meta-capi] META_PIXEL_ID o META_CAPI_TOKEN no configurados; se omite el envio del Purchase por servidor.');
    return;
  }

  try {
    const userData = {};
    if (order.email) userData.em = [sha256(order.email)];
    if (order.fbp) userData.fbp = order.fbp;
    if (order.fbc) userData.fbc = order.fbc;

    const evento = {
      event_name: 'Purchase',
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId || `orden-${order.id}`,
      action_source: 'website',
      event_source_url: sourceUrl || `${siteUrl}/gracias?orden=${order.id}`,
      user_data: userData,
      custom_data: {
        value: order.total,
        currency: 'MXN',
        content_ids: (order.items || []).map((item) => String(item.itemId)),
        content_type: 'product',
      },
    };

    const body = { data: [evento] };
    if (META_CAPI_TEST_CODE) body.test_event_code = META_CAPI_TEST_CODE;

    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${META_PIXEL_ID}/events?access_token=${encodeURIComponent(META_CAPI_TOKEN)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      console.error(`[meta-capi] Meta rechazo el evento del pedido ${order.id}:`, JSON.stringify(data.error || data), data.error && data.error.fbtrace_id ? `fbtrace_id=${data.error.fbtrace_id}` : '');
      return;
    }
    console.log(`[meta-capi] Purchase del pedido ${order.id} enviado (event_id=${evento.event_id}).`, JSON.stringify(data));
  } catch (err) {
    console.error(`[meta-capi] No se pudo enviar el Purchase del pedido ${order.id}:`, err.message);
  }
}

// Apartado de taller registrado en /inscripcion-taller (26 dic 2026): la
// persona ya transfirio su anticipo y anota el folio. Se manda Purchase por
// servidor con el MISMO event_id que el navegador (apartado-<id>) para que
// Meta lo cuente una sola vez. Valor = el anticipo que reporto, nunca el
// precio completo del taller (el folio no prueba el pago).
async function enviarApartadoCAPI({ id, valor, correo, whatsapp, fbp, fbc, ip, userAgent, sesionTallerId, personas, sourceUrl }) {
  if (!(Number(valor) > 0)) return;
  if (!META_PIXEL_ID || !META_CAPI_TOKEN) {
    console.log('[meta-capi] META_PIXEL_ID o META_CAPI_TOKEN no configurados; se omite el apartado por servidor.');
    return;
  }
  try {
    const userData = {};
    if (correo) userData.em = [sha256(correo)];
    const tel = String(whatsapp || '').replace(/\D/g, '');
    if (tel) userData.ph = [sha256(tel.length === 10 ? '52' + tel : tel)];
    if (fbp) userData.fbp = fbp;
    if (fbc) userData.fbc = fbc;
    if (ip) userData.client_ip_address = ip;
    if (userAgent) userData.client_user_agent = userAgent;
    const body = { data: [{
      event_name: 'Purchase',
      event_time: Math.floor(Date.now() / 1000),
      event_id: `apartado-${id}`,
      action_source: 'website',
      event_source_url: sourceUrl,
      user_data: userData,
      custom_data: { value: Number(valor), currency: 'MXN', content_ids: [String(sesionTallerId)], content_type: 'product', content_category: 'taller', num_items: personas || 1 },
    }] };
    if (META_CAPI_TEST_CODE) body.test_event_code = META_CAPI_TEST_CODE;
    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${META_PIXEL_ID}/events?access_token=${encodeURIComponent(META_CAPI_TOKEN)}`;
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { console.error(`[meta-capi] Meta rechazo el apartado ${id}:`, JSON.stringify(data.error || data)); return; }
    console.log(`[meta-capi] Apartado ${id} enviado (event_id=apartado-${id}).`, JSON.stringify(data));
  } catch (err) {
    console.error(`[meta-capi] No se pudo enviar el apartado ${id}:`, err.message);
  }
}

module.exports = { enviarPurchaseCAPI, esCompraReal, enviarApartadoCAPI };
