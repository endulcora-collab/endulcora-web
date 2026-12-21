// Marca de agua con el nombre y correo de quien ve el recetario (21 dic
// 2026): las páginas se sirven como imagen, así que no se puede copiar el
// texto, y si alguien hace captura queda su nombre y correo encima.
const sharp = require('sharp');
const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function marcar(png, texto) {
  if (!texto) return png;
  const { width: w, height: h } = await sharp(png).metadata();
  const t = esc(texto);
  const filas = [];
  for (let y = -h; y < h * 2; y += 220) filas.push(`<text x="${-w}" y="${y}">${(t + '      ').repeat(8)}</text>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g transform="rotate(-30 ${w / 2} ${h / 2})" font-family="Arial, sans-serif" font-size="${Math.round(w / 45)}" fill="#4A1650" fill-opacity="0.13">${filas.join('')}</g></svg>`;
  return sharp(png).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}
const textoDe = (u) => (u ? `${u.nombre || ''} · ${u.email || ''}`.replace(/^ · /, '') : '');
module.exports = { marcar, textoDe };
