// Efektler: geri tepme, sarsıntı, kıvılcım, uçan hasar yazısı, büyük duyuru, hedef kilidi.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  function replay(el, name) {
    el.classList.remove(name);
    void el.offsetWidth;
    el.classList.add(name);
  }

  function add(className, text, life) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    $('play').append(el);
    setTimeout(() => el.remove(), life);
    return el;
  }

  function shot(heavy) {
    $('play').classList.toggle('heavy', heavy);
    replay($('crosshair'), 'kick');
    replay($('muzzle'), 'on');
    replay($('fire'), 'kick');
  }

  const shake = () => replay($('play'), 'shake');

  function burst(color, count = 14) {
    count = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const el = add('spark', '', 500);
      const angle = Math.random() * Math.PI * 2;
      const reach = 40 + Math.random() * 90;
      el.style.setProperty('--dx', Math.cos(angle) * reach + 'px');
      el.style.setProperty('--dy', Math.sin(angle) * reach + 'px');
      el.style.background = color;
    }
  }

  function pop(text, color) {
    const el = add('pop', text, 900);
    el.style.color = color;
    el.style.marginLeft = Math.round(Math.random() * 80 - 40) + 'px';
  }

  function banner(title, sub = '') {
    $('banner-title').textContent = title;
    $('banner-sub').textContent = sub;
    replay($('banner'), 'on');
  }

  // Kilit çerçevesi: insanı yakaladığı an daralarak oturur, sonra onu izler.
  function lock(box, label = '', hot = false) {
    const el = $('lock');
    if (!box) return void (el.hidden = true);
    const fresh = el.hidden;
    el.hidden = false;
    el.style.left = box.x + 'px';
    el.style.top = box.y + 'px';
    el.style.width = box.w + 'px';
    el.style.height = box.h + 'px';
    el.classList.toggle('hot', hot);
    $('lock-label').textContent = label;
    if (fresh) {
      replay(el, 'acquire');
      Device.sounds.lock();
    }
  }

  // Vurulan parçadan kopan kırıklar.
  function shards(x, y, color, count = 12) {
    count = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const el = add('shard', '', 800);
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.background = color;
      el.style.width = el.style.height = 8 + Math.random() * 14 + 'px';
      el.style.setProperty('--dx', Math.random() * 180 - 90 + 'px');
      el.style.setProperty('--dy', 40 + Math.random() * 160 + 'px');
      el.style.setProperty('--turn', Math.random() * 720 - 360 + 'deg');
    }
  }

  window.Fx = { shards, shot, shake, burst, pop, banner, lock };
})();
