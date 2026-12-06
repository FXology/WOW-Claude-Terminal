// The chosen look and the chats panel's width, set before the first paint so the window never flashes another one.
// app.js changes them.
try {
  document.documentElement.dataset.skin = JSON.parse(localStorage.getItem('skin')) === 'wow' ? 'wow' : 'default';
  if (JSON.parse(localStorage.getItem('settings'))?.frame === 'widget') document.documentElement.dataset.frame = 'widget';
  const width = JSON.parse(localStorage.getItem('sidebarWidth'));
  if (Number.isFinite(width)) document.documentElement.style.setProperty('--sidebar-w', `${width}px`);
} catch { /* no storage: the defaults */ }
