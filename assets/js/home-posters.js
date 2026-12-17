(() => {
  'use strict';
  const viewer = document.querySelector('.poster-viewer');
  const links = Array.from(document.querySelectorAll('a[data-poster-src]'));
  if (!viewer || typeof viewer.showModal !== 'function' || !links.length) return;

  const stage = viewer.querySelector('.poster-stage');
  const error = viewer.querySelector('.poster-error');
  const title = viewer.querySelector('#poster-title');
  const venue = viewer.querySelector('#poster-venue');
  const original = viewer.querySelector('.poster-original');
  const originalLabel = original.querySelector('span');
  const counter = viewer.querySelector('.poster-page');
  const close = viewer.querySelector('.poster-close');
  const zoom = viewer.querySelector('.poster-zoom');
  const previous = viewer.querySelector('.poster-prev');
  const next = viewer.querySelector('.poster-next');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const loaded = new Map();
  const track = document.createElement('div');
  track.className = 'poster-track';
  stage.prepend(track);
  let opener, sheet, neighbor, animation, slide, drag;
  let index = 0, displayed = 0, revision = 0, queuedStep = 1;
  let offset = 0, span = 0, frame = 0;
  let closing = false, enlarged = false;
  let pointerType;

  function loadImage(link) {
    if (loaded.has(link)) return loaded.get(link);
    const image = new Image();
    image.className = 'poster-sheet';
    image.draggable = false;
    image.decoding = 'async';
    const ready = new Promise((resolve, reject) => {
      image.onload = async () => {
        try { await image.decode?.(); } catch (_) { /* The loaded image is usable. */ }
        resolve(image);
      };
      image.onerror = () => {
        loaded.delete(link);
        reject(new Error('Poster preview unavailable'));
      };
    });
    loaded.set(link, ready);
    image.src = link.dataset.posterSrc;
    return ready;
  }

  function label(link, number) {
    const paper = link.closest('.publication-item');
    const nextTitle = paper.querySelector('.publication-title').textContent.trim();
    if (title.textContent !== nextTitle) title.textContent = nextTitle;
    venue.textContent = paper.querySelector('.publication-badge').textContent.trim();
    original.href = link.href;
    const filename = link.pathname.toLowerCase();
    let action = 'Open original';
    if (filename.endsWith('.pdf')) action = 'Open PDF';
    else if (/\.(png|webp|jpe?g)$/.test(filename)) action = 'Open full-size image';
    originalLabel.textContent = action;
    original.setAttribute('aria-label', action + ' (opens in a new tab)');
    counter.textContent = (number + 1) + ' / ' + links.length;
  }

  function relativeTransform(from, to) {
    const x = from.left + from.width / 2 - to.left - to.width / 2;
    const y = from.top + from.height / 2 - to.top - to.height / 2;
    const scale = Math.min(from.width / (to.width || 1), from.height / (to.height || 1));
    return `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function play(frames, duration) {
    if (!sheet?.animate || reducedMotion.matches) return null;
    animation?.cancel();
    animation = sheet.animate(frames, { duration, easing: 'cubic-bezier(.2,.78,.22,1)' });
    return animation;
  }

  function wrapped(number) { return (number + links.length) % links.length; }
  function updateViewportZoom() {
    // Once magnified, a one-finger drag reads the poster in both directions.
    stage.classList.toggle('is-zoomed', window.visualViewport?.scale > 1);
  }

  function fitPoster() {
    enlarged = false;
    stage.classList.remove('is-enlarged', 'is-panning', 'is-scaling');
    track.style.removeProperty('--poster-width');
    zoom.setAttribute('aria-pressed', 'false');
    zoom.title = 'Zoom in (+)';
  }

  function toggleZoom(point) {
    if (!sheet || zoom.disabled || closing || drag || slide) return;
    const before = sheet.getBoundingClientRect();
    animation?.cancel();
    if (enlarged) {
      fitPoster();
    } else {
      const fit = sheet.getBoundingClientRect();
      const viewport = stage.getBoundingClientRect();
      // Zoom around the chosen detail. Native scrolling clamps at the edges
      // and also lets trackpads pan in both directions without a wheel handler.
      const x = point ? point.clientX : fit.left + fit.width / 2;
      const y = point ? point.clientY : fit.top + fit.height / 2;
      enlarged = true;
      track.style.setProperty('--poster-width', fit.width * 2 + 'px');
      stage.classList.add('is-enlarged');
      track.scrollLeft = 2 * (x - fit.left) - (x - viewport.left);
      track.scrollTop = 2 * (y - fit.top) - (y - viewport.top);
      zoom.setAttribute('aria-pressed', 'true');
      zoom.title = 'Fit poster to window (−)';
    }
    const start = relativeTransform(before, sheet.getBoundingClientRect());
    const motion = play([{ transform: start }, { transform: 'none' }], 190);
    if (motion) {
      stage.classList.add('is-scaling');
      const done = () => {
        if (animation === motion) stage.classList.remove('is-scaling');
      };
      motion.finished.then(done, done);
    }
  }

  zoom.addEventListener('click', () => toggleZoom());
  stage.addEventListener('dblclick', event => {
    if (event.target === sheet && pointerType !== 'touch' && event.button === 0) toggleZoom(event);
  });

  function warmNeighbors() {
    if (links.length < 2 || navigator.connection?.saveData) return;
    for (const step of [-1, 1]) loadImage(links[wrapped(displayed + step)]).catch(() => {});
  }

  const translate = x => `translate3d(${x}px,0,0)`;
  function paint() {
    frame = 0;
    track.style.transform = offset ? translate(offset) : '';
  }
  function removeNeighbor() {
    if (neighbor) {
      neighbor.style.translate = '';
      neighbor.removeAttribute('aria-hidden');
      neighbor.remove();
      neighbor = null;
    }
  }
  function clearTravel() {
    cancelAnimationFrame(frame);
    frame = 0;
    slide?.cancel();
    slide = null;
    removeNeighbor();
    offset = span = 0;
    paint();
    stage.classList.remove('is-paging');
  }
  function placeNeighbor(image, step) {
    if (neighbor !== image) {
      removeNeighbor();
      neighbor = image;
      neighbor.setAttribute('aria-hidden', 'true');
      track.append(neighbor);
    }
    neighbor.style.translate = `${step * span}px 0px`;
  }

  async function glide(end, duration) {
    cancelAnimationFrame(frame);
    const start = offset;
    offset = end;
    paint();
    if (reducedMotion.matches || !track.animate || Math.abs(start - end) < 1) return;
    const motion = track.animate([{ transform: translate(start) }, { transform: translate(end) }],
      { duration, easing: 'cubic-bezier(.2,.78,.25,1)' });
    slide = motion;
    try { await motion.finished; } catch (_) { /* Close or reset interrupted the glide. */ }
    if (slide === motion) slide = null;
  }

  async function select(number, direction, speed = 0) {
    const token = ++revision;
    const link = links[number];
    if (document.activeElement === zoom) close.focus({ preventScroll: true });
    zoom.disabled = true;
    error.hidden = true;
    stage.setAttribute('aria-busy', 'true');
    if (direction && !sheet) label(link, number);
    try {
      const image = await loadImage(link);
      if (token !== revision || !viewer.open) return;
      if (direction && sheet && image !== sheet && !reducedMotion.matches) {
        animation?.cancel();
        span ||= stage.getBoundingClientRect().width + 12;
        stage.classList.add('is-paging');
        placeNeighbor(image, direction);
        const remaining = Math.abs(-direction * span - offset);
        const duration = Math.min(330, Math.max(135, remaining / Math.max(span / 320, speed)));
        await glide(-direction * span, duration);
        if (token !== revision || !viewer.open) return;
      } else if (image === sheet && offset) {
        await glide(0, 230);
        if (token !== revision || !viewer.open) return;
      }
      animation?.cancel();
      clearTravel();
      sheet?.remove();
      sheet = image;
      track.append(sheet);
      label(link, number);
      sheet.alt = 'Poster for ' + title.textContent;
      if (!direction) {
        const start = relativeTransform(opener.getBoundingClientRect(), sheet.getBoundingClientRect());
        play([{ transform: start, opacity: .12 }, { transform: 'none', opacity: 1 }], 460);
      }
      displayed = number;
      warmNeighbors();
    } catch (_) {
      if (token !== revision || !viewer.open) return;
      clearTravel();
      sheet?.remove();
      sheet = null;
      displayed = number;
      label(link, number);
      error.hidden = false;
    }
    if (token !== revision) return;
    zoom.disabled = !sheet;
    stage.setAttribute('aria-busy', 'false');
    // Coalesce rapid clicks while the current physical page is settling.
    if (index !== number) select(index, queuedStep);
  }

  function move(step, speed = 0) {
    if (closing || !viewer.open || links.length < 2) return;
    drag = null;
    fitPoster();
    index = wrapped(index + step);
    queuedStep = step;
    if (!slide) select(index, step, speed);
  }

  function dismiss() {
    if (closing || !viewer.open) return;
    closing = true;
    const token = ++revision;
    const finish = () => {
      if (viewer.open && closing && token === revision) viewer.close();
    };
    drag = null;
    viewer.classList.add('is-closing');
    if (sheet && !reducedMotion.matches) {
      if (enlarged) {
        const fade = play([{ opacity: 1 }, { opacity: 0 }], 180);
        if (fade) fade.finished.then(finish, finish);
        else finish();
        return;
      }
      // Close from the visible geometry even midway through an opening or swipe.
      if (neighbor) {
        const bounds = stage.getBoundingClientRect();
        const distance = image => {
          const rect = image.getBoundingClientRect();
          return Math.abs(rect.left + rect.width / 2 - bounds.left - bounds.width / 2);
        };
        if (distance(neighbor) < distance(sheet)) [sheet, neighbor] = [neighbor, sheet];
      }
      const current = sheet.getBoundingClientRect();
      const opacity = getComputedStyle(sheet).opacity;
      animation?.cancel();
      clearTravel();
      sheet.style.translate = '';
      sheet.removeAttribute('aria-hidden');
      const resting = sheet.getBoundingClientRect();
      const start = { transform: relativeTransform(current, resting), opacity };
      const end = relativeTransform(opener.getBoundingClientRect(), resting);
      const exit = play([start, { transform: end, opacity: 0 }], 230);
      if (exit) {
        exit.finished.then(finish, finish);
        return;
      }
    }
    finish();
  }

  links.forEach((link, number) => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (viewer.open) return;
      // showModal moves focus immediately, so its accessible name must be ready first.
      label(link, number);
      viewer.showModal();
      updateViewportZoom();
      window.visualViewport?.addEventListener('resize', updateViewportZoom);
      event.preventDefault();
      // The native close event can still be queued when a poster is reopened.
      closing = false;
      viewer.classList.remove('is-closing');
      fitPoster();
      sheet?.remove();
      sheet = null;
      clearTravel();
      opener = link;
      index = displayed = number;
      document.documentElement.classList.add('poster-viewing');
      close.focus({ preventScroll: true });
      select(number, 0);
    });
  });
  close.addEventListener('click', dismiss);
  reducedMotion.addEventListener('change', event => {
    if (!event.matches) return;
    if (animation?.playState === 'running') animation.finish();
    if (slide?.playState === 'running') slide.finish();
    if (drag) {
      drag = null;
      stage.classList.remove('is-panning');
      clearTravel();
    }
  });
  previous.disabled = next.disabled = links.length < 2;
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  viewer.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  viewer.addEventListener('close', () => {
    if (viewer.open) return;
    window.visualViewport?.removeEventListener('resize', updateViewportZoom);
    ++revision;
    fitPoster();
    clearTravel();
    animation?.cancel();
    sheet?.remove();
    sheet = null;
    drag = null;
    closing = false;
    viewer.classList.remove('is-closing');
    document.documentElement.classList.remove('poster-viewing');
    opener?.focus({ preventScroll: true });
  });
  viewer.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || closing) return;
    const zoomIn = event.key === '+';
    if (zoomIn || event.key === '-' || event.key === '0') {
      event.preventDefault();
      if (zoomIn !== enlarged) toggleZoom();
      return;
    }
    if (event.shiftKey) return;
    if (enlarged && event.key.startsWith('Arrow')) {
      event.preventDefault();
      if (event.key === 'ArrowLeft') track.scrollLeft -= 80;
      if (event.key === 'ArrowRight') track.scrollLeft += 80;
      if (event.key === 'ArrowUp') track.scrollTop -= 80;
      if (event.key === 'ArrowDown') track.scrollTop += 80;
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      move(event.key === 'ArrowRight' ? 1 : -1);
    }
  });

  // Keep the current page in view until there is a decoded neighbor to reveal.
  const swipeOffset = dx => neighbor ? Math.max(-span, Math.min(span, dx)) : 0;
  function previewSide(gesture, step) {
    gesture.step = step;
    removeNeighbor();
    loadImage(links[wrapped(displayed + step)]).then(image => {
      if (drag !== gesture || gesture.step !== step || reducedMotion.matches) return;
      placeNeighbor(image, step);
      offset = swipeOffset(gesture.lastX - gesture.x);
      if (!frame) frame = requestAnimationFrame(paint);
    }).catch(() => {}); // A committed turn provides the normal original-file fallback.
  }

  async function snapBack() {
    const token = ++revision;
    await glide(0, 235);
    if (token !== revision || !viewer.open) return;
    clearTravel();
    if (index !== displayed) select(index, queuedStep);
  }

  function releaseDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    // A touch target loses implicit capture when the stage takes over a swipe.
    if (event.type === 'lostpointercapture' && event.target !== stage && !enlarged) return;
    const gesture = drag;
    drag = null;
    stage.classList.remove('is-panning');
    if (!gesture.horizontal) return;
    const dx = event.clientX - gesture.x;
    const moving = event.timeStamp - gesture.lastMove < 85;
    const v = moving ? gesture.velocity : 0;
    const flick = Math.abs(dx) >= 24 && Math.sign(v) === Math.sign(dx) && Math.abs(v) > .55;
    const far = Math.abs(dx) >= Math.min(105, span * .23);
    if (event.type === 'pointerup' && (far || flick)) {
      if (!reducedMotion.matches) offset = swipeOffset(dx);
      cancelAnimationFrame(frame);
      paint();
      move(dx < 0 ? 1 : -1, Math.abs(v));
    } else snapBack();
  }

  stage.addEventListener('pointerdown', event => {
    pointerType = event.pointerType;
    if (!event.isPrimary) {
      if (drag?.horizontal) snapBack();
      drag = null;
      stage.classList.remove('is-panning');
      return;
    }
    if (closing || !sheet || slide || stage.getAttribute('aria-busy') === 'true'
      || event.button !== 0 || window.visualViewport?.scale > 1) return;
    if (enlarged) {
      if (pointerType === 'touch' || event.target !== sheet) return;
      animation?.cancel();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
        left: track.scrollLeft, top: track.scrollTop };
      sheet.setPointerCapture(event.pointerId);
      stage.classList.add('is-panning');
      return;
    }
    if (links.length < 2) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      lastX: event.clientX, lastMove: event.timeStamp, velocity: 0, horizontal: false, step: 0 };
  });
  stage.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId || !sheet) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (enlarged) {
      track.scrollLeft = drag.left - dx;
      track.scrollTop = drag.top - dy;
      return;
    }
    if (!drag.horizontal) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return;
      if (Math.abs(dx) <= Math.abs(dy)) { drag = null; return; }
      drag.horizontal = true;
      span = stage.getBoundingClientRect().width + 12;
      stage.setPointerCapture(event.pointerId);
      animation?.cancel();
      stage.classList.add('is-paging');
    }
    const elapsed = event.timeStamp - drag.lastMove;
    if (event.clientX !== drag.lastX && elapsed > 0) {
      const sample = (event.clientX - drag.lastX) / elapsed;
      drag.velocity = elapsed > 100 ? 0 : sample;
      drag.lastMove = event.timeStamp;
    }
    drag.lastX = event.clientX;
    if (reducedMotion.matches) return;
    const step = dx < 0 ? 1 : -1;
    if (step !== drag.step) previewSide(drag, step);
    offset = swipeOffset(dx);
    if (!frame) frame = requestAnimationFrame(paint);
  });
  stage.addEventListener('pointerleave', event => {
    if (event.pointerId === drag?.id && !drag.horizontal && !enlarged) drag = null;
  });
  stage.addEventListener('pointerup', releaseDrag);
  stage.addEventListener('pointercancel', releaseDrag);
  stage.addEventListener('lostpointercapture', releaseDrag);
})();
