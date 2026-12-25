// İnsan tanıma: MediaPipe iskelet modeli telefonun içinde çalışır, görüntü hiçbir yere gönderilmez.
(function () {
  'use strict';

  const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0';
  const model = (kind) => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${kind}/float16/latest/pose_landmarker_${kind}.task`;
  const SLOW_MS = 60; // ayrıntılı model bundan yavaşsa hafife geçilir
  // iPhone ayrıntılı modeli kaldırır; diğer telefonlar doğrudan hızlı modelle başlar.
  const fast = /iphone|ipad/i.test(navigator.userAgent) && localStorage.getItem('model') !== 'lite';
  let kind = fast ? 'full' : 'lite';
  let times = [];
  const SIZE = 384; // ortadaki kare incelenir (model zaten 256 pikselde çalışır)

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d'); // ekran kartında kalsın: modele aktarımı hızlı
  // Renk okumak için ayrı, küçücük bir tuval.
  const swatch = document.createElement('canvas');
  swatch.width = swatch.height = 16;
  const pick = swatch.getContext('2d', { willReadFrequently: true });

  let landmarker = null;
  let loading = null;
  let status = 'idle'; // idle | loading | ready | failed
  let stamp = 0;
  let errors = 0;
  // Tek rakip aranırken tek kişi izlenir: tarama yaklaşık iki kat hızlanır.
  const apple = /iphone|ipad/i.test(navigator.userAgent);
  let poses = apple ? 2 : 1;

  async function create() {
    const { FilesetResolver, PoseLandmarker } = await import(LIB + '/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(LIB + '/wasm');
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: model(kind), delegate },
      runningMode: 'VIDEO',
      numPoses: poses,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      return await PoseLandmarker.createFromOptions(files, options('GPU'));
    } catch (e) {
      return PoseLandmarker.createFromOptions(files, options('CPU'));
    }
  }

  function load() {
    if (loading) return loading;
    status = 'loading';
    loading = create().then((l) => {
      // İlk tarama birkaç saniye sürebilir: maçta takılmasın diye burada yapılır.
      stamp = Math.round(performance.now());
      l.detectForVideo(canvas, stamp);
      landmarker = l;
      status = 'ready';
    }).catch((e) => {
      console.warn('İnsan tanıma açılamadı', e);
      status = 'failed';
      loading = null; // sonra tekrar denenebilir
    });
    return loading;
  }

  // Videonun (ya da resmin) ortasındaki kareyi inceler. İskelet noktaları 0..1 arası kare koordinatıdır.
  function detect(source, zoom = 1, rivals = 1) {
    const w = source.videoWidth || source.naturalWidth;
    const h = source.videoHeight || source.naturalHeight;
    if (!landmarker || !w) return null;
    const wanted = apple || rivals > 1 ? 2 : 1;
    if (wanted !== poses) {
      poses = wanted;
      landmarker.setOptions({ numPoses: poses });
    }
    const side = Math.min(w, h) / zoom; // dürbün: daha dar kare, uzaktaki daha büyük görünür
    const crop = { x: (w - side) / 2, y: (h - side) / 2, side, width: w, height: h };
    ctx.drawImage(source, crop.x, crop.y, side, side, 0, 0, SIZE, SIZE);
    stamp = Math.max(stamp + 1, Math.round(performance.now()));
    const started = performance.now();
    let result;
    try {
      result = landmarker.detectForVideo(canvas, stamp);
      errors = 0;
    } catch (e) {
      // Uygulama arka plandan dönünce ekran kartı bağlamı ölmüş olabilir: model yeniden kurulur.
      if (++errors >= 5) restart();
      return null;
    }
    if (kind === 'full' && result.landmarks.length) measureSpeed(performance.now() - started);
    return { people: result.landmarks, crop };
  }

  function restart() {
    errors = 0;
    try { landmarker.close(); } catch (e) { /* zaten bozuk */ }
    landmarker = null;
    loading = null;
    load();
  }

  function measureSpeed(ms) {
    if (times.length >= 12) return;
    times.push(ms);
    if (times.length < 12) return;
    const typical = times.slice().sort((a, b) => a - b)[6];
    if (typical <= SLOW_MS) return;
    kind = 'lite';
    localStorage.setItem('model', 'lite');
    create().then((light) => {
      light.detectForVideo(canvas, (stamp = Math.max(stamp + 1, Math.round(performance.now()))));
      landmarker.close();
      landmarker = light;
    }).catch((e) => console.warn('Hafif modele geçilemedi', e));
  }

  // Gövdenin kıyafet rengi (64 kutulu renk dağılımı).
  function color(lm) {
    const body = Body.measure(lm);
    if (!body) return null;
    const x = Math.round((body.shoulders.x - body.half * 0.7) * SIZE);
    const y = Math.round((body.shoulders.y + body.height * 0.15) * SIZE);
    const w = Math.round(body.half * 1.4 * SIZE);
    const h = Math.round(body.height * 0.75 * SIZE);
    const left = Math.max(0, x), top = Math.max(0, y);
    const width = Math.min(SIZE, x + w) - left, height = Math.min(SIZE, y + h) - top;
    if (width < 4 || height < 4) return null;
    pick.drawImage(canvas, left, top, width, height, 0, 0, 16, 16);
    const data = pick.getImageData(0, 0, 16, 16).data;
    const bins = new Array(64).fill(0);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      bins[(data[i] >> 6) * 16 + (data[i + 1] >> 6) * 4 + (data[i + 2] >> 6)]++;
      n++;
    }
    return bins.map((v) => v / n);
  }

  window.Vision = { load, detect, color, status: () => status };
})();
