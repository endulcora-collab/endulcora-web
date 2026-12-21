// Regla (21 dic 2026): la revista se descarga con la app y los avisos activos,
// o siendo miembro. Este helper manda la suscripcion del telefono (?ep=) para
// que el servidor la compruebe; si no hay, el servidor manda a /revista/desbloquear.
window.abrirRevista = async function (link) {
  let ep = '';
  try {
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      const reg = await navigator.serviceWorker.getRegistration();
      let sub = reg ? await reg.pushManager.getSubscription() : null;
      if (!sub && window.endulcoraActivarAvisos && (matchMedia('(display-mode: standalone)').matches || navigator.standalone === true)) {
        if (await window.endulcoraActivarAvisos()) sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      }
      if (sub) ep = sub.endpoint;
    }
  } catch (_) {}
  location.href = link + (ep ? (link.includes('?') ? '&' : '?') + 'ep=' + encodeURIComponent(ep) : '');
};
