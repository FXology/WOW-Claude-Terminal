// The chosen look, set before the first paint so the window never flashes the other one. app.js switches it.
try {
  document.documentElement.dataset.skin = JSON.parse(localStorage.getItem('skin')) === 'wow' ? 'wow' : 'default';
} catch { /* no storage: the default look */ }
