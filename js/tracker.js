// Bulunan "insan" kutularını izler ve doğrular. Emin olunan kutu hemen kabul edilir; şüpheli kutu
// ancak telefonun hareketinden bağımsız kıpırdarsa insan sayılır (tabela, direk, vitrin elenir).
(function (root) {
  'use strict';

  const N = 96; // hareket ölçülen küçük gri görüntünün kenarı
  const REACH = 14; // kareler arasında aranan en büyük kayma (piksel)
  const SURE = 0.62; // bu puan ve üstü tek başına yeter; altı ancak kıpırdarsa sayılır
  const BIG = 0.3; // karenin bu kadarından uzun kutu
  const SURE_BIG = 0.5;
  const KEEP_MS = 400;
  const LOOKBACK_MS = 220; // hareket, en az bu kadar önceki kareyle karşılaştırılır

  // Telefonun hareketi: önceki görüntü kaç piksel kayınca yeniye oturuyor?
  function shift(prev, cur) {
    let light = 0;
    for (let i = 0; i < cur.length; i += 7) light += cur[i] - prev[i];
    light /= Math.ceil(cur.length / 7); // kamera pozlaması değişmiş olabilir
    const cost = (dx, dy) => {
      let sum = 0;
      let n = 0;
      for (let y = REACH; y < N - REACH; y += 3) {
        for (let x = REACH; x < N - REACH; x += 3) {
          sum += Math.abs(cur[y * N + x] - prev[(y - dy) * N + x - dx] - light);
          n++;
        }
      }
      return sum / n;
    };
    // Her kayma denenir: ince desenlerde atlayarak aramak doğru yeri kaçırır.
    let best = { dx: 0, dy: 0, cost: cost(0, 0) };
    for (let dy = -REACH; dy <= REACH; dy++) {
      for (let dx = -REACH; dx <= REACH; dx++) {
        const c = cost(dx, dy);
        if (c < best.cost) best = { dx, dy, cost: c };
      }
    }
    return { dx: best.dx, dy: best.dy, light, lost: Math.abs(best.dx) >= REACH || Math.abs(best.dy) >= REACH };
  }

  // Kutunun içi, çevresine göre kendi başına değişmiş mi? (box: 0..1 koordinat)
  function moved(prev, cur, box, move = shift(prev, cur)) {
    if (move.lost) return false; // telefon çok hızlı dönüyor: kanıt sayılmaz
    const { dx, dy, light } = move;
    const changed = (x, y) => {
      // Komşu piksellerden biri bile tutuyorsa değişmemiştir: kenar titremesi elenir.
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          if (Math.abs(cur[y * N + x] - prev[(y - dy + j) * N + x - dx + i] - light) <= 16) return false;
        }
      }
      return true;
    };
    const cx = (box.x + box.w / 2) * N;
    const cy = (box.y + box.h / 2) * N;
    const hw = Math.max(3, (box.w * N) / 2);
    const hh = Math.max(4, (box.h * N) / 2);
    let inside = 0, insideN = 0, ring = 0, ringN = 0;
    for (let y = Math.max(0, Math.round(cy - hh * 1.8)); y < Math.min(N, cy + hh * 1.8); y++) {
      for (let x = Math.max(0, Math.round(cx - hw * 2.5)); x < Math.min(N, cx + hw * 2.5); x++) {
        const px = x - dx, py = y - dy;
        if (px < 1 || py < 1 || px > N - 2 || py > N - 2) continue;
        if (Math.abs(x - cx) <= hw && Math.abs(y - cy) <= hh) {
          insideN++;
          if (changed(x, y)) inside++;
        } else {
          ringN++;
          if (changed(x, y)) ring++;
        }
      }
    }
    if (insideN < 12) return false;
    return inside >= 4 && inside / insideN > 0.04 + 2.2 * (ringN ? ring / ringN : 0);
  }

  function overlap(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / (a.w * a.h + b.w * b.h - w * h);
  }

  const near = (a, b) => Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) < 0.5 * Math.max(a.h, b.h);

  function create() {
    let tracks = [];
    let frames = []; // { at, thumb, zoom }

    // boxes: [{ x, y, w, h, score }]; thumb: N×N gri görüntü (yoksa hareket ölçülmez)
    function step(boxes, now, thumb, zoom = 1) {
      if (frames.length && (frames[frames.length - 1].zoom !== zoom || now - frames[frames.length - 1].at > 700)) {
        frames = [];
        tracks = [];
      }
      const last = frames[frames.length - 1];
      if (thumb && last) {
        const move = shift(last.thumb, thumb);
        if (!move.lost) tracks.forEach((t) => { t.x += move.dx / N; t.y += move.dy / N; });
      }
      // En eski uygun kare: yavaş yürüyen de yeterince yer değiştirmiş olur.
      const ref = thumb && frames.find((f) => now - f.at >= LOOKBACK_MS);
      const move = ref ? shift(ref.thumb, thumb) : null;
      const free = new Set(tracks);
      for (const box of [...boxes].sort((a, b) => b.score - a.score)) {
        let track = null;
        let best = 0;
        for (const t of free) {
          const score = overlap(t, box) || (near(t, box) ? 0.01 : 0);
          if (score > best) [track, best] = [t, score];
        }
        if (!track) {
          // Aynı kişiye ikinci kutu açılmasın.
          if (tracks.some((t) => !free.has(t) && overlap(t, box) > 0.3)) continue;
          track = { best: 0, stirred: 0, ok: false };
          tracks.push(track);
        }
        free.delete(track);
        Object.assign(track, { x: box.x, y: box.y, w: box.w, h: box.h, score: box.score, seen: now });
        track.best = Math.max(track.best, box.score);
        // Tek seferlik titreme yetmez: art arda kıpırdamalı.
        if (!track.ok && ref) track.stirred = moved(ref.thumb, thumb, box, move) ? track.stirred + 1 : Math.max(0, track.stirred - 0.5);
        // Büyük (yakın) kutuda model daha az yanılır: hareketsiz duran yakın rakip de sayılır.
        if (box.score >= (box.h >= BIG ? SURE_BIG : SURE) || track.stirred >= 2) track.ok = true;
      }
      tracks = tracks.filter((t) => now - t.seen < KEEP_MS);
      if (thumb) frames = [...frames, { at: now, thumb, zoom }].filter((f) => now - f.at < 700);
      return tracks.filter((t) => t.ok);
    }

    return { step, reset: () => { tracks = []; frames = []; } };
  }

  const api = { create, shift, moved, N };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Tracker = api;
})(this);
