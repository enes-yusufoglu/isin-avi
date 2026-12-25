// Dürbün: 1×–4× yakınlaştırma. Kenardaki kol, + / − düğmeleri ve iki parmak hareketi.
(function () {
  'use strict';

  const MAX = 4;
  const $ = (id) => document.getElementById(id);
  let zoom = 1;

  function set(value) {
    const next = Math.round(Math.max(1, Math.min(MAX, value)) * 10) / 10;
    if (next === zoom) return;
    const stepped = Math.floor(next) !== Math.floor(zoom);
    const wasOpen = zoom > 1;
    zoom = next;
    draw();
    if (!wasOpen && zoom > 1) Device.sounds.scopeIn();
    else if (wasOpen && zoom === 1) Device.sounds.scopeOut();
    else if (stepped) Device.sounds.click();
  }

  function draw() {
    $('video').style.transform = 'scale(' + zoom + ')';
    $('play').classList.toggle('scoped', zoom > 1);
    $('zoom-level').textContent = (Number.isInteger(zoom) ? zoom : zoom.toFixed(1)) + '×';
    $('zoom-knob').style.bottom = ((zoom - 1) / (MAX - 1)) * 100 + '%';
  }

  function reset() {
    zoom = 1;
    draw();
    $('range').textContent = '';
  }

  // Kol, telefonun ses tuşlarının olduğu kenarda durur (iPhone solda, Android çoğunlukla sağda).
  $('zoom').classList.toggle('left', /iphone|ipad/i.test(navigator.userAgent));
  $('zoom-in').onclick = () => set(Math.floor(zoom) + 1);
  $('zoom-out').onclick = () => set(Math.ceil(zoom) - 1);

  const track = $('zoom-track');
  const slide = (e) => {
    const box = track.getBoundingClientRect();
    set(1 + ((box.bottom - e.clientY) / box.height) * (MAX - 1));
  };
  track.addEventListener('pointerdown', (e) => {
    try { track.setPointerCapture(e.pointerId); } catch (x) { /* yapay olay */ }
    slide(e);
  });
  track.addEventListener('pointermove', (e) => e.buttons && slide(e));

  let pinch = null;
  const spread = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  // Bir parmak ateş düğmesindeyken ikinciyle yakınlaştırma sayılmasın: iki parmak da görüntüde olmalı.
  const onView = (e) => e.targetTouches.length === 2 && !e.target.closest('button, .zoom');
  $('play').addEventListener('touchstart', (e) => {
    if (onView(e)) pinch = { from: spread(e.targetTouches), zoom };
  }, { passive: true });
  $('play').addEventListener('touchmove', (e) => {
    if (pinch && e.targetTouches.length === 2) set(pinch.zoom * (spread(e.targetTouches) / pinch.from));
  }, { passive: true });
  $('play').addEventListener('touchend', () => (pinch = null));

  // Bilgisayarda deneme için klavye.
  document.addEventListener('keydown', (e) => {
    if (!$('play').classList.contains('active')) return;
    if (e.key === '+' || e.key === 'ArrowUp') set(Math.floor(zoom) + 1);
    if (e.key === '-' || e.key === 'ArrowDown') set(Math.ceil(zoom) - 1);
  });

  window.Scope = { set, reset, level: () => zoom };
})();
