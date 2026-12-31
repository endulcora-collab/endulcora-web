// Pantalla de ventas del admin (/admin/ventas.html, aprobada el 26 dic 2026).
// Junta las ventas de talleres de la página con las de WhatsApp (Excel de
// inscritos, cargadas como conteos por día, sin datos de clientes).
// Reglas (memoria del proyecto, 23 dic 2026):
// - Venta = cada lugar apartado o pagado, el día en que apartó.
// - Meta: 10 ventas nuevas al día por redes; el acompañante cuenta como nueva;
//   la recompra (saldo de otro taller) NO cuenta en la meta.
// - Equilibrio: 7 lugares al día contando todo, recompras incluidas.
// - Para abrir un taller hacen falta 3 personas.
const store = require('./store');

const META_DIA = 10;
const EQUILIBRIO_DIA = 7;
const MINIMO = 3;
const DIA_MS = 86400000;

const diaCdmx = (iso) => new Date(new Date(iso).getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10);
const hoyCdmx = (mas = 0) => new Date(Date.now() - 6 * 3600 * 1000 + mas * DIA_MS).toISOString().slice(0, 10);
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[,$\s]/g, '')); return Number.isFinite(n) ? n : 0; };

function rangoFechas(rango) {
  const hoy = hoyCdmx();
  if (rango === 'ayer') { const a = hoyCdmx(-1); return { desde: a, hasta: a, dias: 1 }; }
  if (rango === '7d') return { desde: hoyCdmx(-6), hasta: hoy, dias: 7 };
  if (rango === 'mes') { const d = hoy.slice(0, 8) + '01'; return { desde: d, hasta: hoy, dias: Number(hoy.slice(8, 10)) }; }
  return { desde: hoy, hasta: hoy, dias: 1 };
}

// Solo el pago en línea es venta propia de la página. Los registros de
// /inscripcion-taller (transferencia) y las capturas manuales también los
// anota el equipo en el Excel: se cuentan una vez, del lado del Excel.
function esDelExcel(i) {
  return !/pago en l[ií]nea|mercado ?pago/i.test(String(i.comoSeEntero || '') + ' ' + String(i.formaPago || ''));
}
function esRecompra(i) {
  return /saldo|a favor|ver /i.test(String(i.formaPago || '')) || (num(i.montoAnticipo) === 0 && num(i.montoPagado) === 0);
}

// Solo cuenta lo que ya se pago: abrir el pago y no terminarlo no es venta.
function ventasPagina(desde, hasta) {
  const fil = [];
  for (const i of store.getInscripcionesTaller()) {
    if (!i.createdAt || i.estadoPago !== 'pagado' || esDelExcel(i)) continue;
    const dia = diaCdmx(i.createdAt);
    if (dia < desde || dia > hasta) continue;
    const lugares = Math.max(1, Number(i.personasAnticipo) || 1);
    const rec = esRecompra(i);
    fil.push({
      dia, hora: new Date(new Date(i.createdAt).getTime() - 6 * 3600 * 1000).toISOString().slice(11, 16),
      taller: i.taller || '', fecha: String(i.fecha || '').slice(0, 10), sede: i.sede || '',
      nuevas: rec ? 0 : 1, recompras: rec ? lugares : 0, acompanantes: rec ? 0 : lugares - 1,
      lugares, cobrado: num(i.montoPagado),
      forma: i.formaPago || '', origen: i.comoSeEntero || '',
    });
  }
  return fil;
}

function ventasExcel(desde, hasta) {
  return (store.getVentasExcelPorDia() || []).filter((f) => f.fecha >= desde && f.fecha <= hasta);
}

function resumen(rango) {
  const { desde, hasta, dias } = rangoFechas(rango);
  const pag = ventasPagina(desde, hasta);
  const exc = ventasExcel(desde, hasta);
  const s = (L, k) => L.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const nuevas = { pagina: s(pag, 'nuevas'), excel: s(exc, 'nuevas') };
  const acomp = { pagina: s(pag, 'acompanantes'), excel: s(exc, 'acompanantes') };
  const recomp = { pagina: s(pag, 'recompras'), excel: s(exc, 'recompras') };
  // Manda el Excel: el equipo también anota ahí los pagos en línea, así que
  // la página solo se muestra como dato («de esas, N por la página»).
  const metaVentas = nuevas.excel + acomp.excel;
  const total = metaVentas + recomp.excel;

  // Dinero de la página (el Excel no trae montos por día).
  let cobradoEbooks = 0;
  for (const o of store.getOrders()) {
    if (o.estado !== 'aprobado' || !o.createdAt) continue;
    const d = diaCdmx(o.createdAt);
    if (d >= desde && d <= hasta) {
      // El taller pagado en linea tambien genera un pedido; ya va en
      // cobradoTalleres y aqui se resta para no contarlo dos veces.
      const deTaller = (o.items || []).filter((x) => x.tipo === 'taller').reduce((a, x) => a + num(x.precio) * (Number(x.cantidad) || 1), 0);
      cobradoEbooks += Math.max(0, num(o.total) - deTaller);
    }
  }
  const cobradoTalleres = s(pag, 'cobrado');

  // Talleres de los próximos 7 días y lo que falta por cobrar.
  const hoy = hoyCdmx();
  const en7 = hoyCdmx(7);
  const sedes = Object.fromEntries((store.getSedes() || []).map((x) => [x.id, x.nombre]));
  const proximos = store.getSesionesTaller()
    .filter((x) => !x.cancelado && x.estado !== 'cancelado' && String(x.fecha).slice(0, 10) >= hoy && String(x.fecha).slice(0, 10) <= en7)
    .map((x) => {
      const cupo = Number(x.cupoMaximo) || 0;
      const inscritos = cupo && x.cupoRestante != null ? Math.max(0, cupo - Number(x.cupoRestante)) : 0;
      return { titulo: x.titulo, fecha: String(x.fecha).slice(0, 10), horario: x.horario || '', sede: sedes[x.sedeId] || '', inscritos, cupo };
    });
  // Inscritos del Excel por taller (inscritos/Inscritos_por_taller.csv): ya
  // incluye a quien se registró en la página, así que no se suma la página.
  const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 3);
  const ipt = store.getInscritosPorTaller();
  let proximosExcel = null;
  let excelCobrar = null;
  if (ipt.filas.length) {
    proximosExcel = ipt.filas.filter((f) => f.fecha >= hoy && f.fecha <= en7).map((f) => {
      const w = norm(f.taller);
      const ses = proximos.find((x) => x.fecha === f.fecha && (x.sede || '').slice(0, 4) === String(f.sede).slice(0, 4) && norm(x.titulo).some((y) => w.includes(y)));
      return { titulo: f.taller, fecha: f.fecha, horario: ses ? ses.horario : '', sede: f.sede, inscritos: f.inscritos, cupo: ses ? ses.cupo : 0, porCobrar: f.por_cobrar };
    });
    excelCobrar = ipt.filas.filter((f) => f.fecha >= hoy).reduce((a, f) => a + f.por_cobrar, 0);
  }
  let porCobrar = 0;
  for (const i of store.getInscripcionesTaller()) {
    if (i.estadoPago === 'cancelado') continue;
    if (String(i.fecha || '').slice(0, 10) >= hoy) porCobrar += num(i.saldo);
  }

  // Atender hoy: máximo 3 avisos, solo si hay algo.
  const avisos = [];
  const en3 = hoyCdmx(3);
  // Aviso de taller con menos de 3: apagado hasta tener los inscritos del Excel
  // (con solo la página casi todos salen en 0 y engaña).
  if (proximosExcel) {
    for (const p of proximosExcel.filter((p) => p.fecha <= en3 && p.inscritos < MINIMO).sort((a, b) => a.fecha.localeCompare(b.fecha))) {
      avisos.push({ nivel: 'rojo', texto: `${p.titulo} · ${p.fecha === hoy ? 'hoy' : p.fecha === hoyCdmx(1) ? 'mañana' : p.fecha} · ${p.sede}: ${p.inscritos} de ${MINIMO}. Decidir si se abre.` });
    }
  }
  const pend = store.getInscripcionesTaller().filter((i) => i.estadoPago === 'pendiente').length;
  if (pend) avisos.push({ nivel: 'amarillo', texto: `${pend} ${pend === 1 ? 'inscripción' : 'inscripciones'} con pago sin confirmar` });
  const ultimoExcel = store.getVentasExcelMeta();
  if (!ultimoExcel || !ultimoExcel.cargadoEn || Date.now() - new Date(ultimoExcel.cargadoEn).getTime() > 36 * 3600 * 1000) {
    avisos.push({ nivel: 'amarillo', texto: 'Las ventas del Excel no se han cargado en más de un día: los números de WhatsApp pueden estar incompletos.' });
  }

  // Origen de las ventas nuevas de la página.
  const origen = {};
  for (const p of pag) if (p.nuevas) origen[p.origen || 'Sin dato'] = (origen[p.origen || 'Sin dato'] || 0) + 1;

  return {
    rango: rango || 'hoy', desde, hasta, dias,
    meta: { objetivo: META_DIA * dias, ventas: metaVentas },
    equilibrio: { objetivo: EQUILIBRIO_DIA * dias, ventas: total },
    nuevas, acompanantes: acomp, recompras: recomp,
    dinero: { cobradoTalleres, cobradoEbooks, porCobrar: excelCobrar != null ? excelCobrar : porCobrar, porCobrarFuente: excelCobrar != null ? 'excel' : 'pagina' },
    proximosFuente: proximosExcel ? 'excel' : 'pagina',
    talleresExcel: ipt.meta,
    avisos: avisos.slice(0, 3),
    proximos: (proximosExcel || proximos).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.horario.localeCompare(b.horario)),
    ventasPagina: pag.sort((a, b) => (b.dia + b.hora).localeCompare(a.dia + a.hora)),
    ventasExcel: exc,
    origen,
    excel: ultimoExcel || null,
  };
}

// Carga de conteos por día del Excel: CSV con encabezado
// fecha_venta,ventas_nuevas,recompras,acompanantes (como inscritos/Ventas_por_dia.csv)
// o JSON [{fecha, nuevas, recompras, acompanantes}]. Sin datos de clientes.
function cargarExcel(entrada) {
  let filas = [];
  if (typeof entrada === 'string') {
    const lineas = entrada.trim().split(/\r?\n/);
    const enc = lineas.shift().split(',').map((x) => x.trim().toLowerCase());
    const col = (n) => enc.indexOf(n);
    for (const l of lineas) {
      const c = l.split(',');
      filas.push({ fecha: c[col('fecha_venta')] ?? c[col('fecha')], nuevas: c[col('ventas_nuevas')] ?? c[col('nuevas')], recompras: c[col('recompras')], acompanantes: c[col('acompanantes')] });
    }
  } else if (Array.isArray(entrada)) filas = entrada;
  const limpias = [];
  for (const f of filas) {
    const fecha = String(f.fecha || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    limpias.push({ fecha, nuevas: Math.max(0, parseInt(f.nuevas, 10) || 0), recompras: Math.max(0, parseInt(f.recompras, 10) || 0), acompanantes: Math.max(0, parseInt(f.acompanantes, 10) || 0) });
  }
  if (!limpias.length) throw new Error('No encontré filas con fecha (AAAA-MM-DD).');
  store.setVentasExcelPorDia(limpias);
  return { filas: limpias.length };
}

function cargarTalleres(texto) {
  const lineas = String(texto || '').trim().split(/\r?\n/);
  const enc = lineas.shift().split(',').map((x) => x.trim().toLowerCase());
  const c = (n) => enc.indexOf(n);
  const filas = [];
  for (const l of lineas) {
    const v = l.split(',');
    const fecha = (v[c('fecha')] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    filas.push({ fecha, taller: (v[c('taller')] || '').trim().slice(0, 80), sede: (v[c('sede')] || '').trim().slice(0, 40), inscritos: Math.max(0, parseInt(v[c('inscritos')], 10) || 0), cobrado: num(v[c('cobrado')]), por_cobrar: num(v[c('por_cobrar')]) });
  }
  if (!filas.length) throw new Error('No encontré filas con fecha (AAAA-MM-DD).');
  store.setInscritosPorTaller(filas);
  return { filas: filas.length };
}

module.exports = { resumen, cargarExcel, cargarTalleres };
