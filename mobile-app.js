/* Presentation/installation help only. Never accesses student records or atlas datasets. */
(() => {
  'use strict';
  let deferredPrompt = null;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  function syncHeaderHeight() {
    const header = document.querySelector('body > header');
    if (header) document.documentElement.style.setProperty('--farbatlas-header-height', `${Math.ceil(header.getBoundingClientRect().height)}px`);
  }
  function init() {
    const header = document.querySelector('body > header');
    if (header) {
      syncHeaderHeight();
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncHeaderHeight).observe(header);
      window.addEventListener('orientationchange', () => setTimeout(syncHeaderHeight, 250));
      window.addEventListener('resize', syncHeaderHeight, { passive: true });
    }
    const stack = document.querySelector('.access-stack');
    if (!stack || document.getElementById('farbatlasAppInstall')) return;
    const wrap = document.createElement('div');
    wrap.className = 'farbatlas-install-row';
    const button = document.createElement('button');
    button.id = 'farbatlasAppInstall';
    button.className = 'btn';
    button.type = 'button';
    button.textContent = '📱 App-Ansicht einrichten';
    const note = document.createElement('div');
    note.className = 'farbatlas-install-hint';
    note.id = 'farbatlasAppInstallHint';
    note.setAttribute('role', 'status');
    note.hidden = true;
    button.onclick = async () => {
      note.hidden = false;
      if (standalone()) {
        note.textContent = 'App-Ansicht ist aktiv. Die Navigation bleibt auch nach dem Drehen innerhalb der App.';
      } else if (deferredPrompt) {
        const prompt = deferredPrompt;
        deferredPrompt = null;
        prompt.prompt();
        try { await prompt.userChoice; } catch {}
        note.textContent = 'Nach der Installation die Farbatlas-App vom Startbildschirm öffnen. In einem normalen Browsertab bleiben dessen Leisten sichtbar.';
      } else if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
        note.textContent = 'iPhone/iPad: In Safari „Teilen“ → „Zum Home-Bildschirm“ → „Hinzufügen“. Danach die App über das neue Symbol öffnen. Ein gewöhnlicher Browser-Tab kann seine Adressleiste beim Kippen weiterhin zeigen.';
      } else {
        note.textContent = 'Im Browsermenü „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen und danach das neue App-Symbol öffnen. Browsertabs und Adressleiste lassen sich innerhalb eines normalen Browser-Tabs nicht zuverlässig ausblenden.';
      }
    };
    wrap.append(button, note);
    stack.append(wrap);
  }
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredPrompt = event; });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    const note = document.getElementById('farbatlasAppInstallHint');
    if (note) { note.hidden = false; note.textContent = 'Installiert. Die Farbatlas-App jetzt über das Symbol auf dem Startbildschirm öffnen.'; }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
