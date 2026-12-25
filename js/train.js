// Tek kişilik antrenman: çevrende uçan sanal hedefleri vur.
// Telefonu çevirdikçe hedefler dünyada sabit kalır; sensör yoksa parmakla sürüklenir.
(function (root) {
  'use strict';

  const DURATION = 60000;
  const DEG = Math.PI / 180;

  // Telefonun yönünden (deviceorientation açıları) dönüş matrisi.
  function matrix(alpha, beta, gamma) {
    const cA = Math.cos(alpha * DEG), sA = Math.sin(alpha * DEG);
    const cB = Math.cos(beta * DEG), sB = Math.sin(beta * DEG);
    const cG = Math.cos(gamma * DEG), sG = Math.sin(gamma * DEG);
    return [
      cA * cG - sA * sB * sG, -cB * sA, cA * sG + cG * sA * sB,
      cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB,
      -cB * sG, sB, cB * cG,
    ];
  }

  // Dünyadaki (yön, yükseklik) noktasını kamera eksenine çevirir: x sağ, y yukarı, depth ileri.
  function toCamera(m, az, el) {
    const tx = Math.cos(el * DEG) * Math.sin(az * DEG);
    const ty = Math.cos(el * DEG) * Math.cos(az * DEG);
    const tz = Math.sin(el * DEG);
    return {
      x: m[0] * tx + m[3] * ty + m[6] * tz,
      y: m[1] * tx + m[4] * ty + m[7] * tz,
      depth: -(m[2] * tx + m[5] * ty + m[8] * tz),
    };
  }

  // Kameranın baktığı yön ve yükseklik.
  function heading(m) {
    return { az: Math.atan2(-m[2], -m[5]) / DEG, el: Math.asin(Math.max(-1, Math.min(1, -m[8]))) / DEG };
  }

  // Art arda isabet puanı katlar (en fazla 5 kat).
  const points = (combo, gold) => (gold ? 300 : 100) * Math.min(5, 1 + Math.floor((combo - 1) / 3));

  if (typeof module !== 'undefined') {
    module.exports = { matrix, toCamera, heading, points, DURATION };
    return;
  }

  let canvas, ctx, frame = 0, hooks, run = null;
  const sprites = {};

  // Hedefler bir kez çizilir, sonra her karede kopyalanır (hızlı).
  function sprite(color) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const glow = g.createRadialGradient(64, 64, 8, 64, 64, 64);
    glow.addColorStop(0, color);
    glow.addColorStop(0.45, color + '99');
    glow.addColorStop(1, color + '00');
    g.fillStyle = glow;
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#fff';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(64, 64, 34, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(64, 64, 9, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  let sensor = null;
  const onOrientation = (e) => {
    if (e.alpha !== null && e.beta !== null) sensor = e;
  };

  // iOS izni yalnızca dokunma sırasında verilir: düğme tıklamasında ilk bu çağrılır.
  function askSensor() {
    const D = window.DeviceOrientationEvent;
    if (D && D.requestPermission) D.requestPermission().catch(() => {});
  }

  let drag = null;
  function onDown(e) {
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
  }
  function onMove(e) {
    if (!run || !drag || e.pointerId !== drag.id) return;
    run.yaw += (e.clientX - drag.x) * 0.18;
    run.pitch = Math.max(-60, Math.min(60, run.pitch + (e.clientY - drag.y) * 0.18));
    drag.x = e.clientX;
    drag.y = e.clientY;
  }
  const onUp = () => (drag = null);

  const view = () => (sensor ? matrix(sensor.alpha, sensor.beta, sensor.gamma || 0) : matrix(run.yaw, 90 + run.pitch, 0));

  function spawn(now, first) {
    const look = heading(view());
    const gold = !first && Math.random() < 0.12;
    const progress = (now - run.start) / DURATION;
    const spread = first ? 0 : 20 + Math.random() * (50 + 60 * progress);
    run.targets.push({
      az: look.az + (Math.random() < 0.5 ? -spread : spread),
      el: first ? 0 : -15 + Math.random() * 35,
      speed: (Math.random() < 0.5 ? -1 : 1) * (4 + 18 * progress) * (gold ? 2.2 : 1),
      phase: Math.random() * 6,
      gold,
      dies: now + (gold ? 3500 : 9000),
    });
  }

  function place(t, m, w, h) {
    const p = toCamera(m, t.az, t.el);
    const angle = (screen.orientation && screen.orientation.angle) || 0;
    const [x, y] = angle === 90 ? [-p.y, p.x] : angle === 270 ? [p.y, -p.x] : angle === 180 ? [-p.x, -p.y] : [p.x, p.y];
    const f = Math.max(w, h) * 0.75;
    const depth = Math.max(p.depth, 0.05);
    return { x: w / 2 + (x / depth) * f, y: h / 2 - (y / depth) * f, front: p.depth > 0.2, dx: x, dy: y };
  }

  const radius = () => Math.min(canvas.clientWidth, canvas.clientHeight) * 0.11;

  function draw() {
    frame = requestAnimationFrame(draw);
    const now = performance.now();
    const dt = Math.min(0.05, (now - run.last) / 1000);
    run.last = now;
    if (now - run.start >= DURATION) return finish();

    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);

    run.targets = run.targets.filter((t) => t.dies > now);
    const wanted = 2 + Math.floor(((now - run.start) / DURATION) * 3);
    while (run.targets.length < wanted) spawn(now, run.targets.length === 0 && run.shots === 0);

    const m = view();
    const r = radius();
    let visible = false;
    let nearest = null;
    for (const t of run.targets) {
      t.az += t.speed * dt;
      t.el += Math.sin(now / 600 + t.phase) * dt * 6;
      const p = place(t, m, w, h);
      if (p.front && p.x > -r && p.x < w + r && p.y > -r && p.y < h + r) {
        visible = true;
        ctx.drawImage(sprites[t.gold ? 'gold' : 'normal'], p.x - r * 1.5, p.y - r * 1.5, r * 3, r * 3);
      } else {
        nearest = nearest || p;
      }
    }

    run.bursts = run.bursts.filter((b) => now - b.at < 450);
    for (const b of run.bursts) {
      const k = (now - b.at) / 450;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = b.gold ? '#ffd166' : '#35f2c3';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r * (0.5 + k * 1.6), 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 22px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('+' + b.points, b.x, b.y - r - k * 30);
      ctx.globalAlpha = 1;
    }

    // Ekranda hedef yoksa en yakınına ok göster.
    if (!visible && nearest) {
      const a = Math.atan2(-nearest.dy, nearest.dx);
      ctx.save();
      ctx.translate(w / 2 + Math.cos(a) * w * 0.36, h / 2 + Math.sin(a) * w * 0.36);
      ctx.rotate(a);
      ctx.fillStyle = '#ff5a5f';
      ctx.beginPath();
      ctx.moveTo(22, 0);
      ctx.lineTo(-12, -18);
      ctx.lineTo(-12, 18);
      ctx.fill();
      ctx.restore();
    }

    hooks.tick({ left: DURATION - (now - run.start), score: run.score, combo: run.combo, drag: !sensor && now - run.start > 800 });
  }

  // Ateş: nişangâhtaki en yakın hedef vurulur.
  function shoot() {
    if (!run) return null;
    run.shots++;
    const m = view();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    let best = null;
    for (const t of run.targets) {
      const p = place(t, m, w, h);
      const distance = Math.hypot(p.x - w / 2, p.y - h / 2);
      if (p.front && distance <= radius() + 14 && (!best || distance < best.distance)) best = { t, p, distance };
    }
    if (!best) {
      run.combo = 0;
      return { hit: false };
    }
    run.combo++;
    run.hits++;
    const gained = points(run.combo, best.t.gold);
    run.score += gained;
    run.targets.splice(run.targets.indexOf(best.t), 1);
    run.bursts.push({ x: best.p.x, y: best.p.y, at: performance.now(), points: gained, gold: best.t.gold });
    return { hit: true, gold: best.t.gold };
  }

  function start(element, callbacks) {
    stop();
    canvas = element;
    ctx = canvas.getContext('2d');
    hooks = callbacks;
    sprites.normal = sprites.normal || sprite('#35f2c3');
    sprites.gold = sprites.gold || sprite('#ffd166');
    sensor = null;
    window.addEventListener('deviceorientation', onOrientation);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    const now = performance.now();
    run = { start: now, last: now, targets: [], bursts: [], score: 0, combo: 0, shots: 0, hits: 0, yaw: 0, pitch: 0 };
    // İlk sensör verisi gelsin diye kısa bir an beklenir.
    frame = setTimeout(() => {
      run.start = run.last = performance.now();
      frame = requestAnimationFrame(draw);
    }, 250);
  }

  function stop() {
    cancelAnimationFrame(frame);
    clearTimeout(frame);
    window.removeEventListener('deviceorientation', onOrientation);
    if (canvas) {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    run = null;
  }

  function finish() {
    const { score, hits, shots } = run;
    stop();
    hooks.end({ score, hits, accuracy: shots ? Math.round((hits / shots) * 100) : 0 });
  }

  root.Training = { start, stop, shoot, askSensor };
})(this);
