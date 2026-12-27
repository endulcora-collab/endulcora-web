// Botón flotante de WhatsApp igual en todas las páginas (27 dic 2026):
// abajo a la derecha, mismo número oficial. Quita los botones flotantes
// viejos y se sube solo si hay una barra fija abajo, para no tapar botones.
(function () {
  var WA = 'https://wa.me/5215575933916';
  function listo() {
    document.querySelectorAll('a.fixed[class*="25D366"]').forEach(function (a) { a.remove(); });
    if (document.getElementById('waFlotante')) return;
    var a = document.createElement('a');
    a.id = 'waFlotante';
    a.href = WA;
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', 'Escríbenos por WhatsApp');
    a.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:45;width:56px;height:56px;border-radius:9999px;background:#25D366;display:grid;place-items:center;box-shadow:0 10px 25px rgba(0,0,0,.25)';
    a.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M17.5 14.4c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.1-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-.3-.1-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.7-.7 2-1.4.2-.7.2-1.2.2-1.4-.1-.1-.3-.2-.6-.3zM12 21.8c-1.8 0-3.5-.5-5-1.4l-.4-.2-3.7 1 1-3.6-.2-.4C2.7 15.6 2.2 13.8 2.2 12 2.2 6.6 6.6 2.2 12 2.2S21.8 6.6 21.8 12 17.4 21.8 12 21.8zM12 0C5.4 0 0 5.4 0 12c0 2.1.6 4.2 1.6 6L0 24l6.2-1.6c1.8 1 3.8 1.5 5.8 1.5 6.6 0 12-5.4 12-12S18.6 0 12 0z"/></svg>';
    a.addEventListener('click', function () { try { if (window.fbq) fbq('track', 'Contact'); } catch (e) {} });
    document.body.appendChild(a);
    function subir() {
      var alto = 0;
      document.querySelectorAll('body *').forEach(function (el) {
        if (el === a) return;
        var cs = getComputedStyle(el);
        if (cs.position === 'fixed' && cs.display !== 'none' && parseFloat(cs.bottom) === 0) {
          var r = el.getBoundingClientRect();
          if (r.height > 0 && r.height < 200 && r.width > window.innerWidth * 0.5) alto = Math.max(alto, r.height);
        }
      });
      a.style.bottom = (16 + alto) + 'px';
    }
    subir();
    window.addEventListener('resize', subir);
    setTimeout(subir, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', listo); else listo();
})();
