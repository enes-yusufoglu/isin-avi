// İnsan tanıma: MediaPipe iskelet modeli telefonun içinde çalışır, görüntü hiçbir yere gönderilmez.
(function () {
  'use strict';

  const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0';
  const MODELS = 'https://storage.googleapis.com/mediapipe-models/';
  const apple = /iphone|ipad/i.test(navigator.userAgent);
  // Kim insan: nesne tanıma modeli. Kafa, gövde, kol, bacak: iskelet modeli (yalnızca yakındaki kişide).
  const PERSON_MODEL = MODELS + 'object_detector/efficientdet_lite0/float16/latest/efficientdet_lite0.tflite';
  const kind = apple && localStorage.getItem('model') !== 'lite' ? 'full' : 'lite';
  const POSE_MODEL = MODELS + `pose_landmarker/pose_landmarker_${kind}/float16/latest/pose_landmarker_${kind}.task`;
  const SIZE = 384; // ortadaki kare incelenir
  const POSE_SIZE = 256;
  const NEAR = 0.28; // kişi karenin bu kadarından uzunsa iskeleti çıkarılır

  const surface = (side, options) => {
    const c = document.createElement('canvas');
    c.width = c.height = side;
    return [c, c.getContext('2d', options)];
  };
  const [canvas, ctx] = surface(SIZE); // ekran kartında kalsın: modele aktarımı hızlı
  const [closer, closerCtx] = surface(SIZE); // nişangâh çevresi, iki kat yakından
  const [body, bodyCtx] = surface(POSE_SIZE);
  // Renk ve hareket okumak için ayrı, küçük tuvaller.
  const [swatch, pick] = surface(16, { willReadFrequently: true });
  const [, tiny] = surface(Tracker.N, { willReadFrequently: true });

  const tracker = Tracker.create();
  let finder = null;
  let landmarker = null;
  let loading = null;
  let status = 'idle'; // idle | loading | ready | failed
  let errors = 0;
  let turn = 0;

  async function make(Task, files, path, options) {
    const build = (delegate) => Task.createFromOptions(files, { ...options, runningMode: 'IMAGE', baseOptions: { modelAssetPath: path, delegate } });
    try {
      return await build('GPU');
    } catch (e) {
      return build('CPU');
    }
  }

  async function create() {
    const { FilesetResolver, ObjectDetector, PoseLandmarker } = await import(LIB + '/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(LIB + '/wasm');
    return Promise.all([
      make(ObjectDetector, files, PERSON_MODEL, { scoreThreshold: 0.22, maxResults: 6, categoryAllowlist: ['person'] }),
      make(PoseLandmarker, files, POSE_MODEL, { numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5 }),
    ]);
  }

  function load() {
    if (loading) return loading;
    status = 'loading';
    loading = create().then(([f, l]) => {
      // İlk tarama birkaç saniye sürebilir: maçta takılmasın diye burada yapılır.
      f.detect(canvas);
      l.detect(body);
      finder = f;
      landmarker = l;
      status = 'ready';
    }).catch((e) => {
      console.warn('İnsan tanıma açılamadı', e);
      status = 'failed';
      loading = null; // sonra tekrar denenebilir
    });
    return loading;
  }

  // Karedeki insan kutuları (0..1). Bir tarama bütün kareye, sonraki nişangâh çevresine bakar.
  function boxes(source, crop) {
    const zoomed = ++turn % 2 === 0;
    let input = canvas;
    if (zoomed) {
      closerCtx.drawImage(source, crop.x + crop.side / 4, crop.y + crop.side / 4, crop.side / 2, crop.side / 2, 0, 0, SIZE, SIZE);
      input = closer;
    }
    return finder.detect(input).detections
      .map((d) => {
        const r = d.boundingBox;
        return { x: r.originX / SIZE, y: r.originY / SIZE, w: r.width / SIZE, h: r.height / SIZE, score: d.categories[0].score };
      })
      // Yakından bakışta kenardan taşan kutu alınmaz (kişi kesilmiş olur).
      .filter((r) => !zoomed || (r.x > 0.02 && r.y > 0.02 && r.x + r.w < 0.98 && r.y + r.h < 0.98))
      .map((r) => (zoomed ? { x: 0.25 + r.x / 2, y: 0.25 + r.y / 2, w: r.w / 2, h: r.h / 2, score: r.score } : r));
  }

  function thumb() {
    tiny.drawImage(canvas, 0, 0, Tracker.N, Tracker.N);
    const data = tiny.getImageData(0, 0, Tracker.N, Tracker.N).data;
    const gray = new Uint8Array(Tracker.N * Tracker.N);
    for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10;
    return gray;
  }

  // Yakındaki kişinin kutusuna yaklaşıp iskeletini çıkarır; noktalar kare koordinatına çevrilir.
  function skeleton(source, crop, box) {
    const side = Math.max(box.w, box.h) * 1.2;
    const left = box.x + box.w / 2 - side / 2;
    const top = box.y + box.h / 2 - side / 2;
    bodyCtx.clearRect(0, 0, POSE_SIZE, POSE_SIZE);
    bodyCtx.drawImage(source, crop.x + left * crop.side, crop.y + top * crop.side, side * crop.side, side * crop.side, 0, 0, POSE_SIZE, POSE_SIZE);
    const found = landmarker.detect(body).landmarks[0];
    if (!found) return null;
    const lm = found.map((p) => ({ x: left + p.x * side, y: top + p.y * side, visibility: p.visibility }));
    return Body.measure(lm) ? lm : null;
  }

  // Videonun (ya da resmin) ortasındaki kareyi inceler. İskelet noktaları 0..1 arası kare koordinatıdır.
  function detect(source, zoom = 1) {
    const w = source.videoWidth || source.naturalWidth;
    const h = source.videoHeight || source.naturalHeight;
    if (!finder || !w) return null;
    const side = Math.min(w, h) / zoom; // dürbün: daha dar kare, uzaktaki daha büyük görünür
    const crop = { x: (w - side) / 2, y: (h - side) / 2, side, width: w, height: h };
    ctx.drawImage(source, crop.x, crop.y, side, side, 0, 0, SIZE, SIZE);
    try {
      const found = tracker.step(boxes(source, crop), performance.now(), thumb(), zoom);
      const off = (t) => Math.hypot(t.x + t.w / 2 - 0.5, t.y + t.h / 2 - 0.5);
      // İskelet yalnızca nişangâha en yakın kişide çıkarılır; diğerleri kutudan tahmin edilir.
      const closest = found.filter((t) => t.h >= NEAR).sort((p, q) => off(p) - off(q))[0];
      const people = found.map((t) => (t === closest && skeleton(source, crop, t)) || Body.fromBox(t));
      errors = 0;
      return { people, crop };
    } catch (e) {
      // Uygulama arka plandan dönünce ekran kartı bağlamı ölmüş olabilir: model yeniden kurulur.
      console.warn(e);
      if (++errors >= 5) restart();
      return null;
    }
  }

  function restart() {
    errors = 0;
    try {
      finder.close();
      landmarker.close();
    } catch (e) { /* zaten bozuk */ }
    finder = landmarker = null;
    loading = null;
    load();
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
