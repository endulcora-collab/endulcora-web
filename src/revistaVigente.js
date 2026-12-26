// Revista del mes que se entrega a los miembros (y por la encuesta).
// Cada mes se agrega una linea con la fecha y hora (CDMX) en que entra la
// nueva edicion; el PDF vive en seed-archivos/revista-mensual/. Asi la
// revista cambia sola el dia de su lanzamiento, sin pasar por /admin.
const path = require('path');

const EDICIONES = [
  { desde: '2026-12-15T00:00:00-06:00', numero: 'N.º 02 · Diciembre 2026', archivo: 'Endulcora_Revista_N02_Diciembre2026.pdf', nombre: 'Endulcora_Revista_Diciembre_2026.pdf' },
  { desde: '2026-12-28T10:00:00-06:00', numero: 'N.º 03 · Enero 2027', archivo: 'Endulcora_Revista_N03_Enero2027.pdf', nombre: 'Endulcora_Revista_Enero_2027.pdf' },
];

function revistaVigente(ahora = Date.now()) {
  let actual = null;
  for (const e of EDICIONES) if (Date.parse(e.desde) <= ahora) actual = e;
  if (!actual) return null;
  return { ...actual, ruta: path.join(__dirname, '..', 'seed-archivos', 'revista-mensual', actual.archivo) };
}

module.exports = { revistaVigente, EDICIONES };
