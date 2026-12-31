// node test/ventas-panel-sin-doble.js
const path = require('path').join(__dirname, '..', 'src') + '/';
const t = new Date().toISOString(); const enLinea = 'Pago en línea (endulcora.com)';
const vacio = () => [];
require.cache[require.resolve(path + 'store')] = { exports: {
  getInscripcionesTaller: () => [
    { createdAt: t, estadoPago: 'pagado', comoSeEntero: enLinea, montoPagado: 400, montoAnticipo: 400 },
    { createdAt: t, estadoPago: 'pendiente', comoSeEntero: enLinea, montoPagado: 0, montoAnticipo: 400 },
    { createdAt: t, estadoPago: 'cancelado', comoSeEntero: enLinea, montoPagado: 0, montoAnticipo: 400 }],
  getOrders: () => [
    { estado: 'aprobado', createdAt: t, total: 400, items: [{ tipo: 'taller', precio: 400, cantidad: 1 }] },
    { estado: 'aprobado', createdAt: t, total: 150, items: [{ tipo: 'producto', precio: 150, cantidad: 1 }] },
    { estado: 'pendiente', createdAt: t, total: 150, items: [] }],
  getVentasExcelPorDia: vacio, getSedes: vacio, getSesionesTaller: vacio, getInscritosPorTaller: () => ({ filas: [] }), getVentasExcelMeta: () => null } };
const r = require(path + 'ventasPanel').resumen('hoy');
const a = (n, c) => { console.log((c ? 'OK ' : 'FALLA ') + n); if (!c) process.exitCode = 1; };
a('eBooks sin talleres', r.dinero.cobradoEbooks === 150);
a('talleres una vez', r.dinero.cobradoTalleres === 400);
a('solo cuenta lo pagado', r.nuevas.pagina === 1 && r.ventasPagina.length === 1);
