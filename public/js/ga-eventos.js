// Eventos de clic para Google Analytics (G-R0X7WJWFW6). Solo manda el tipo de
// clic y la ruta de destino SIN parámetros: nunca nombres, correos ni teléfonos.
(function () {
  function tipo(href) {
    if (/wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com/.test(href)) return 'clic_whatsapp';
    if (/\/membresia/.test(href)) return 'clic_membresia';
    if (/\/ebooks|\/elige-tus-ebooks/.test(href)) return 'clic_ebooks';
    if (/\/app(\/|$|\?)|instalar/.test(href)) return 'clic_app';
    return null;
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var t = tipo(a.href);
    if (!t) return;
    // Píxel de Meta: «Contact» en cada clic a WhatsApp (no en los links de
    // comunidades). Sin datos personales.
    if (t === 'clic_whatsapp' && typeof window.fbq === 'function' && !/chat\.whatsapp\.com/.test(a.href)) {
      try { window.fbq('track', 'Contact', { content_category: location.pathname.split('/')[1] || 'inicio' }); } catch (_) {}
    }
    if (typeof window.gtag !== 'function') return;
    var u;
    try { u = new URL(a.href, location.href); } catch (_) { return; }
    window.gtag('event', t, {
      send_to: 'G-R0X7WJWFW6',
      destino: t === 'clic_whatsapp' ? u.hostname : u.pathname,
      pagina: location.pathname,
    });
  }, true);
})();
