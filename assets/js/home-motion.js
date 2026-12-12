(() => {
  'use strict';
  const root = document.documentElement;
  if (!root.classList.contains('quiet-home-page')) return;

  const navigation = performance.getEntriesByType('navigation')[0];
  const painted = performance.getEntriesByType('paint').some(entry => entry.name === 'first-contentful-paint');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const restored = navigation?.type === 'back_forward' || navigation?.type === 'reload';
  if (!location.hash && !window.scrollY && !restored && !painted && !reduced.matches && !document.hidden) {
    root.classList.add('home-intro');
    const stopIntro = () => root.classList.remove('home-intro');
    window.addEventListener('hashchange', stopIntro, { once: true });
    window.addEventListener('pagehide', stopIntro, { once: true });
    reduced.addEventListener('change', stopIntro, { once: true });
  }
})();
