// Pruebas: los pedidos de $0 y el regalo de la encuesta no se mandan a Meta.
const path = require('path');
const cfg = require.resolve(path.join(__dirname, '..', 'src', 'config'));
require.cache[cfg] = { exports: { META_PIXEL_ID: '1', META_CAPI_TOKEN: 't' } };
const enviados = [];
global.fetch = async (url, o) => { enviados.push(JSON.parse(o.body).data[0]); return { ok: true, json: async () => ({}) }; };
const { enviarPurchaseCAPI } = require(path.join(__dirname, '..', 'src', 'metaConversions'));
const ok = (n, c) => { console.log((c ? 'OK ' : 'FALLA ') + n); if (!c) process.exitCode = 1; };
(async () => {
  await enviarPurchaseCAPI({ order: { id: 1, total: 0, items: [] }, siteUrl: 'x' });
  ok('pedido de $0 no se manda', enviados.length === 0);
  await enviarPurchaseCAPI({ order: { id: 2, total: 150, regaloEncuesta: true, items: [] }, siteUrl: 'x' });
  ok('regalo de encuesta no se manda', enviados.length === 0);
  await enviarPurchaseCAPI({ order: { id: 3, total: 400, items: [{ itemId: 9 }] }, siteUrl: 'x' });
  ok('venta real se manda con orden-3', enviados.length === 1 && enviados[0].event_id === 'orden-3');
  await enviarPurchaseCAPI({ order: { id: 77, total: 199, items: [] }, eventId: 'membresia-77', sourceUrl: 'x/membresia' });
  ok('cobro de membresía usa membresia-77', enviados[1] && enviados[1].event_id === 'membresia-77');
})();
