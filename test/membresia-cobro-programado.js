// node test/membresia-cobro-programado.js
const path = require('path').join(__dirname, '..', 'src') + '/';
const hoy = Date.now(); const D = 864e5; const iso = (d) => new Date(hoy - d * D).toISOString();
let pagos = []; const users = { 1: { id: 1, email: 'a@a', nombre: 'A', membresiaMorosa: true, membresiaEstado: 'suspendida', membresiaPreapprovalId: 'P1' } };
const store = {
  getMembresiaPagos: () => [...pagos], getMembresiaPagoPorAuthorizedId: (id) => pagos.find((p) => p.mpAuthorizedPaymentId === String(id)) || null,
  addMembresiaPago: (p) => { pagos.push({ ...p, id: pagos.length + 1, mpAuthorizedPaymentId: String(p.mpAuthorizedPaymentId), createdAt: p.fecha }); },
  updateMembresiaPago: (id, x) => Object.assign(pagos.find((p) => p.id === id), x),
  getUserById: (id) => users[id] || null, getUserByPreapprovalId: () => null, updateUser: (id, x) => Object.assign(users[id], x), getContent: () => ({}),
};
require.cache[require.resolve(path + 'store')] = { exports: store };
process.env.MP_ACCESS_TOKEN = 'prueba';
const m = require(path + 'routes/membresia');
const a = (n, c) => { console.log((c ? 'OK ' : 'FALLA ') + n); if (!c) process.exitCode = 1; };
(async () => {
  const info = (id, status, dias) => ({ id, status, transaction_amount: 100, date_created: iso(dias), payment: { id: 9 } });
  a('primer aviso programado se guarda', m.guardarPagoDesdeInfo(info(5, 'scheduled', 2), users[1]) === true && pagos[0].estado === 'programado');
  a('mismo aviso repetido no cuenta', m.guardarPagoDesdeInfo(info(5, 'scheduled', 2), users[1]) === false);
  a('pasa a aprobado', m.guardarPagoDesdeInfo(info(5, 'processed', 2), users[1]) === true && pagos[0].estado === 'aprobado' && pagos.length === 1);
  a('regresa el acceso si cubre hoy', users[1].membresiaEstado === 'activa');
  a('aprobado repetido no vuelve a contar', m.guardarPagoDesdeInfo(info(5, 'processed', 2), users[1]) === false);
  a('aprobado no se regresa a programado', m.guardarPagoDesdeInfo(info(5, 'scheduled', 2), users[1]) === false && pagos[0].estado === 'aprobado');
  Object.assign(users[1], { membresiaEstado: 'suspendida', membresiaMorosa: true });
  m.guardarPagoDesdeInfo(info(6, 'scheduled', 50), users[1]); m.guardarPagoDesdeInfo(info(7, 'scheduled', 3), null);
  const pedidos = []; global.fetch = async (u) => { const id = Number(u.split('/').pop()); pedidos.push(id); return { ok: true, json: async () => info(id, 'processed', id === 6 ? 50 : 3) }; };
  a('la revisión corrige los 2 atrasados', (await m.actualizarCobrosPendientes()) === 2 && pagos.every((p) => p.estado === 'aprobado'));
  a('un cobro de hace 50 días no reactiva a nadie', users[1].membresiaEstado === 'suspendida');
  await m.actualizarCobrosPendientes(); a('ya no vuelve a preguntar por los corregidos', pedidos.length === 2);
  process.exit();
})();
