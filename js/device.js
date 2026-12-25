// Telefon özellikleri: kamera, ses, titreşim, sallama, ekranı açık tutma.
(function () {
  'use strict';

  const dictionaryName = 'ARUCO_MIP_25h7';
  const CROP = 480; // yalnızca ortadaki bölge işlenir: hızlı ve uzak mesafede net
  let detector = null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CROP;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const cameraLive = (video) => Boolean(video.srcObject && video.srcObject.getVideoTracks().some((t) => t.readyState === 'live'));

  let opening = null; // aynı anda iki kez kamera istenmesin
  let wanted = 0;
  function startCamera(video) {
    if (opening) return opening;
    opening = (async () => {
      if (!cameraLive(video)) {
        const ticket = ++wanted;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            // iPhone dışındaki telefonlarda 1080p görüntü kasmaya yol açıyor.
            width: { ideal: /iphone|ipad/i.test(navigator.userAgent) ? 1920 : 1280 },
            height: { ideal: /iphone|ipad/i.test(navigator.userAgent) ? 1080 : 720 },
            frameRate: { ideal: 30 },
          },
        });
        if (ticket !== wanted) return stream.getTracks().forEach((t) => t.stop());
        video.srcObject = stream;
      }
      await video.play().catch(() => {});
    })().finally(() => (opening = null));
    return opening;
  }

  function stopCamera(video) {
    wanted++; // açılmakta olan kamera da kapatılsın
    opening = null;
    if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }

  // Ortadaki bölgedeki tüm işaretler, video pikseli olarak.
  function markers(video, zoom = 1) {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w) return [];
    detector = detector || new AR.Detector({ dictionaryName, maxHammingDistance: 2 });
    const side = Math.min(CROP, w / zoom, h / zoom);
    ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, CROP, CROP);
    return detector.detect(ctx.getImageData(0, 0, CROP, CROP)).map((m) => ({
      id: m.id,
      x: (w - side) / 2 + (m.corners.reduce((s, c) => s + c.x, 0) / 4) * (side / CROP),
      y: (h - side) / 2 + (m.corners.reduce((s, c) => s + c.y, 0) / 4) * (side / CROP),
    }));
  }

  function scan(video, zoom = 1) {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w) return null;
    detector = detector || new AR.Detector({ dictionaryName, maxHammingDistance: 2 });
    const side = Math.min(CROP, w / zoom, h / zoom);
    ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, CROP, CROP);
    const markers = detector.detect(ctx.getImageData(0, 0, CROP, CROP));
    return Aim.pickTarget(markers, CROP, CROP, Game.RULES.maxPlayers);
  }

  const markerSVG = (tag) => new AR.Dictionary(dictionaryName).generateSVG(tag);

  let audio = null;
  let muted = localStorage.getItem('muted') === '1';
  const isMuted = () => muted;
  function setMuted(on) {
    muted = on;
    localStorage.setItem('muted', on ? '1' : '0');
  }
  function unlockAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audio = audio || new AC();
    audio.resume();
  }

  function tone(from, to, time, type, volume, delay = 0) {
    if (!audio || muted) return;
    const at = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + time);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + time);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + time);
  }

  const sounds = {
    shot: () => tone(1400, 180, 0.13, 'sawtooth', 0.12),
    empty: () => tone(220, 180, 0.06, 'square', 0.08),
    hit: () => tone(900, 1500, 0.09, 'square', 0.12),
    hurt: () => tone(200, 60, 0.3, 'sawtooth', 0.25),
    reload: () => [0, 0.14].forEach((d) => tone(500, 800, 0.07, 'triangle', 0.2, d)),
    sniper: () => {
      tone(2200, 90, 0.35, 'sawtooth', 0.2);
      tone(140, 40, 0.4, 'square', 0.18);
    },
    heal: () => [0, 0.09, 0.18].forEach((t, i) => tone(400 + i * 200, 700 + i * 250, 0.12, 'triangle', 0.18, t)),
    scopeIn: () => tone(300, 900, 0.16, 'triangle', 0.16),
    scopeOut: () => tone(900, 300, 0.16, 'triangle', 0.14),
    click: () => tone(1800, 1600, 0.03, 'square', 0.06),
    lock: () => [0, 0.06].forEach((t) => tone(1500, 1700, 0.035, 'square', 0.07, t)),
    block: () => tone(160, 120, 0.12, 'square', 0.18),
    kill: () => [0, 0.1, 0.2].forEach((d, i) => tone(500 + i * 250, 520 + i * 250, 0.12, 'square', 0.14, d)),
  };

  const vibrate = (pattern) => navigator.vibrate && navigator.vibrate(pattern);

  let shaking = false;
  let sensed = false; // hareket verisi gerçekten geliyor mu
  async function watchShake(onShake) {
    if (shaking || !window.DeviceMotionEvent) return;
    if (DeviceMotionEvent.requestPermission) {
      const answer = await DeviceMotionEvent.requestPermission().catch(() => 'denied');
      if (answer !== 'granted' || shaking) return;
    }
    shaking = true;
    let last = 0;
    let before = null;
    window.addEventListener('devicemotion', (e) => {
      let a = e.acceleration;
      let force = 0;
      if (a && a.x !== null) force = Math.hypot(a.x, a.y, a.z);
      else {
        // Bazı telefonlar yalnızca yerçekimli veri verir: ani değişime bakılır.
        a = e.accelerationIncludingGravity;
        if (!a || a.x === null) return;
        if (before) force = Math.hypot(a.x - before.x, a.y - before.y, a.z - before.z);
        before = { x: a.x, y: a.y, z: a.z };
      }
      sensed = true;
      if (force > 15 && Date.now() - last > 1000) {
        last = Date.now();
        onShake();
      }
    });
  }

  let lock = null;
  async function keepAwake() {
    if (!navigator.wakeLock) return;
    lock = await navigator.wakeLock.request('screen').catch(() => null);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && lock) keepAwake();
  });

  window.Device = { startCamera, stopCamera, cameraLive, scan, markers, markerSVG, unlockAudio, sounds, vibrate, watchShake, canShake: () => sensed, keepAwake, isMuted, setMuted };
})();
