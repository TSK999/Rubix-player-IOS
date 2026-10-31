// Parser-blocking, local script: runs before splash markup, CSS and React.
(() => {
  const saved = window.__RUBIX_STARTUP__;
  const root = document.documentElement;
  const valid = (color) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  const appearance = saved?.appearance;
  const colors = appearance?.theme?.colors;
  if (
    appearance &&
    [
      appearance.background,
      appearance.text,
      appearance.textMuted,
      colors?.background,
      colors?.text,
      colors?.textMuted,
    ].every(valid)
  ) {
    for (const [name, color] of [
      ['bg', colors.background],
      ['text', colors.text],
      ['text-muted', colors.textMuted],
      ['startup-bg', appearance.background],
      ['startup-text', appearance.text],
      ['startup-muted', appearance.textMuted],
    ])
      root.style.setProperty('--rubix-' + name, color);
  }
  root.style.backgroundColor = 'var(--rubix-startup-bg, #191919)';
  root.classList.add('rubix-starting');
  let watchdog = setTimeout(() => {
    if (window.__RUBIX_STARTUP_ATTACHED__) return;
    const screen = document.getElementById('startup-screen');
    const status = document.getElementById('startup-status');
    const actions = document.getElementById('startup-actions');
    if (screen) screen.dataset.outcome = 'error';
    if (status) status.textContent = 'Rubix Player could not load. Reload the application.';
    if (actions) actions.hidden = false;
  }, 20000);
  const clear = () => {
    clearTimeout(watchdog);
    watchdog = 0;
  };
  function reload(event) {
    if (event.target instanceof Element && event.target.closest('[data-startup-reload]'))
      location.reload();
  }
  const release = () => {
    clear();
    document.removeEventListener('click', reload);
    window.removeEventListener('rubix:startup-attached', release);
    window.removeEventListener('pagehide', release);
  };
  window.addEventListener('rubix:startup-attached', release, { once: true });
  window.addEventListener('pagehide', release, { once: true });
  document.addEventListener('click', reload);
})();
