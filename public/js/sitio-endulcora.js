// Encabezado y pie únicos (los del inicio) para las páginas del menú que
// tenían el diseño anterior: calendario, eBooks/tienda y membresía (27 dic 2026).
(function () {
  var WA = 'https://wa.me/5215575933916';
  var MENU = [['Talleres', '/#talleres'], ['WhatsApp', WA], ['Calendario', '/calendario'], ['Diplomados', WA], ['eBooks', '/ebooks'], ['Membresía', '/membresia'], ['Reseñas', '/resenas'], ['Receta gratis', '/receta-gratis/velas-comestibles']];
  var css = '' +
    '.se-h{position:sticky;top:0;z-index:60;background:#4E1454;font-family:Poppins,sans-serif}' +
    '.se-h .se-w{max-width:1120px;margin:0 auto;padding:0 20px;display:flex;align-items:center;justify-content:space-between;height:68px;gap:12px}' +
    '.se-h img{height:34px;display:block}' +
    '.se-h nav{display:flex;gap:22px;font-size:13px;font-weight:600;letter-spacing:.06em;text-transform:uppercase}' +
    '.se-h nav a{color:#fff;text-decoration:none;opacity:.9}' +
    '.se-h .se-d{display:flex;align-items:center;gap:8px}' +
    '.se-h .se-b{position:relative;display:flex;width:42px;height:42px;border:0;border-radius:12px;background:rgba(255,255,255,.15);color:#fff;font-size:22px;align-items:center;justify-content:center;cursor:pointer;text-decoration:none}' +
    '.se-h .se-hb{display:none}' +
    '.se-h #carritoBadge{position:absolute;right:-4px;top:-4px;min-width:18px;height:18px;border-radius:9px;background:#F6C744;color:#2a0d30;font-size:10px;font-weight:700;display:none;place-items:center;padding:0 4px}' +
    '.se-h #carritoBadge:not(.hidden){display:grid}.se-h #carritoBadge.grid,.se-h #carritoBadge[style*=grid]{display:grid}' +
    '@media(max-width:900px){.se-h nav{display:none}.se-h .se-hb{display:flex}.se-h nav.abierto{display:flex;flex-direction:column;position:absolute;top:64px;right:16px;background:#4E1454;padding:18px 22px;border-radius:16px;gap:14px;box-shadow:0 12px 30px rgba(0,0,0,.3)}}' +
    // Mismas letras y botones que el inicio.
    'h1,h2,h3,.font-display,.font-titulo{font-family:Poppins,sans-serif!important;font-weight:800!important;letter-spacing:normal!important}' +
    '.rounded-full.font-ui.uppercase[class*="px-"]{font-family:Poppins,sans-serif!important;text-transform:none!important;letter-spacing:normal!important;font-weight:700!important;font-size:15px!important}' +
    '.rounded-full.bg-flama[class*="px-"],.rounded-full[class*="bg-[#F5A623]"]{background:#F6C744!important;color:#4E1454!important}' +
    // Sin botón flotante de WhatsApp (el inicio no lo tiene y tapaba texto y botones): WhatsApp va en el menú y el pie.
    '#whatsappFlotante,.whatsapp-flotante,a.fixed[class*="bg-[#25D366]"]{display:none!important}' +
    '.se-f{background:#2a0d30;color:#e9dcec;padding:40px 0 30px;font-size:14px;font-family:Poppins,sans-serif;margin-top:48px}' +
    '.se-f .se-w{max-width:1120px;margin:0 auto;padding:0 20px;display:grid;grid-template-columns:1.3fr 1fr 1fr 1fr;gap:24px}' +
    '.se-f img{height:46px}.se-f h4{color:#F6C744;margin:0 0 10px;font-size:13px;letter-spacing:.1em;text-transform:uppercase}' +
    '.se-f a{display:block;color:#e9dcec;text-decoration:none;margin:5px 0;opacity:.85}' +
    '@media(max-width:700px){.se-f .se-w{grid-template-columns:1fr 1fr}.se-f .se-w>div:first-child{grid-column:1/-1}}';
  function el(h) { var d = document.createElement('div'); d.innerHTML = h; return d.firstChild; }
  function iniciar() {
    var fl = document.createElement('link'); fl.rel = 'stylesheet'; fl.href = 'https://fonts.googleapis.com/css2?family=Poppins:wght@700;800&display=swap'; document.head.appendChild(fl);
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var viejo = document.querySelector('body > header');
    if (viejo) {
      var conCarrito = !!document.getElementById('carritoBadge');
      var nav = MENU.map(function (m) { return '<a href="' + m[1] + '">' + m[0] + '</a>'; }).join('');
      var h = el('<header class="se-h"><div class="se-w"><a href="/"><img src="/img/inicio/logo-blanco.png" alt="Endulcora"></a><nav>' + nav + '</nav><div class="se-d">' +
        (conCarrito ? '<a class="se-b se-car" href="/carrito" aria-label="Ver carrito">🛒</a>' : '') +
        '<button class="se-b se-hb" type="button" aria-label="Menú">☰</button></div></div></header>');
      if (conCarrito) { var b = document.getElementById('carritoBadge'); b.removeAttribute('class'); if (!Number(b.textContent)) b.className = 'hidden'; h.querySelector('.se-car').appendChild(b); }
      viejo.replaceWith(h);
      var n = h.querySelector('nav');
      h.querySelector('.se-hb').addEventListener('click', function () { n.classList.toggle('abierto'); });
    }
    var pie = document.querySelector('body > footer');
    if (pie) {
      pie.replaceWith(el('<footer class="se-f"><div class="se-w"><div><img src="/img/inicio/logo-blanco.png" alt="Endulcora"><p>Talleres de repostería y cocina para emprender en CDMX.</p><a href="' + WA + '" style="color:#25D366;font-weight:700;opacity:1">WhatsApp 55 7593 3916</a></div><div><h4>Talleres</h4><a href="/#talleres">Talleres de la semana</a><a href="/calendario">Calendario</a><a href="' + WA + '">Diplomados</a></div><div><h4>Aprende en casa</h4><a href="/ebooks">eBooks</a><a href="/membresia">Membresía</a><a href="/receta-gratis/velas-comestibles">Receta gratis</a></div><div><h4>Sedes</h4><a>Nativitas</a><a>División del Norte</a></div></div></footer>'));
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
