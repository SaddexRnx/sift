/* Fit the A4 sheet inside the app's preview frame and make Print work
   without an inline handler (the app ships a strict script-src 'self'). */
(() => {
  const sheet = document.querySelector('.sheet');
  if (sheet) {
    let natural = 0;
    const fit = () => {
      if (!natural) natural = sheet.getBoundingClientRect().width;
      const available = document.documentElement.clientWidth - 24;
      const zoom = Math.min(1, available / natural);
      sheet.style.zoom = String(Math.max(0.25, zoom));
    };
    requestAnimationFrame(fit);
    window.addEventListener('resize', fit, { passive: true });
  }
  document.getElementById('print')?.addEventListener('click', () => window.print());
})();
