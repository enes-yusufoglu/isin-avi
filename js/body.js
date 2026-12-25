// Vücut kuralları: nişangâh insanın neresinde, korunuyor mu, bu insan hangi oyuncu.
(function (root) {
  'use strict';

  // MediaPipe iskelet noktaları
  const NOSE = 0, L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16, L_HIP = 23, R_HIP = 24;

  const seen = (p, min = 0.5) => Boolean(p) && (p.visibility ?? 1) >= min;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  function toSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  }

  // Gerçek bir insan gövdesi mi? İki omuz net görünmeli ve makul büyüklükte olmalı.
  function measure(lm) {
    if (!lm || !seen(lm[L_SH], 0.6) || !seen(lm[R_SH], 0.6)) return null;
    const shoulders = mid(lm[L_SH], lm[R_SH]);
    const width = dist(lm[L_SH], lm[R_SH]);
    const hips = seen(lm[L_HIP]) && seen(lm[R_HIP]) ? mid(lm[L_HIP], lm[R_HIP]) : { x: shoulders.x, y: shoulders.y + width * 1.4 };
    const height = Math.max(dist(shoulders, hips), width * 0.8);
    const size = Math.max(width, height * 0.65); // yan duran kişide omuz dar görünür
    if (size < 0.022) return null;
    return { shoulders, hips, height, size, half: Math.max(width, size * 0.6) / 2 };
  }

  // Kolları göğüs ya da yüz önünde X yapmak: tam blok.
  function crossed(lm, body) {
    const a = lm[L_WR], b = lm[R_WR];
    if (!seen(a) || !seen(b)) return false;
    const order = Math.sign(lm[L_SH].x - lm[R_SH].x);
    const limit = body.shoulders.y + body.height * 0.6;
    return Math.sign(a.x - b.x) === -order && Math.abs(a.x - b.x) < body.size * 1.3 && a.y < limit && b.y < limit;
  }

  // Havaya kalkmış ön kol (ve el) nişan noktasını örtüyor mu?
  function covered(lm, body, aim) {
    return [[L_EL, L_WR], [R_EL, R_WR]].some(([e, w]) => {
      if (!seen(lm[e]) || !seen(lm[w]) || lm[w].y > body.shoulders.y + body.height * 0.65) return false;
      const hand = { x: lm[w].x + (lm[w].x - lm[e].x) * 0.3, y: lm[w].y + (lm[w].y - lm[e].y) * 0.3 };
      return toSegment(aim, lm[e], hand) < body.size * 0.22;
    });
  }

  const LIMBS = {
    leftArm: [[11, 13], [13, 15]],
    rightArm: [[12, 14], [14, 16]],
    leftLeg: [[23, 25], [25, 27]],
    rightLeg: [[24, 26], [26, 28]],
  };

  // Nişan noktasının vücuttaki karşılığı: { zone: 'head'|'body'|'limb'|'block', part } ya da null
  function locate(lm, aim) {
    const body = measure(lm);
    if (!body) return null;
    const { shoulders, hips, height, size, half } = body;
    const face = seen(lm[NOSE], 0.3) ? lm[NOSE] : { x: shoulders.x, y: shoulders.y - size * 0.6 };
    const head = dist(aim, face) < size * 0.42;
    const t = (aim.y - shoulders.y) / (hips.y - shoulders.y || height);
    const center = shoulders.x + (hips.x - shoulders.x) * Math.max(0, Math.min(1, t));
    const torso = t > -0.12 && t < 1.05 && Math.abs(aim.x - center) < half * 1.1;

    let limb = null;
    let reach = Infinity; // en yakın uzvun uzaklığı (gövde boyuna göre)
    for (const [name, pairs] of Object.entries(LIMBS)) {
      for (const [i, j] of pairs) {
        if (!seen(lm[i]) || !seen(lm[j])) continue;
        const d = toSegment(aim, lm[i], lm[j]) / size;
        if (d < (name.endsWith('Leg') ? 0.24 : 0.2) && d < reach) {
          reach = d;
          limb = name;
        }
      }
    }
    const arm = Boolean(limb) && limb.endsWith('Arm');
    if ((head || torso || arm) && crossed(lm, body)) return { zone: 'block', part: null };
    if ((head || torso) && covered(lm, body, aim)) return { zone: 'block', part: null };
    if (head) return { zone: 'head', part: 'head' };
    // Gövdenin kenarında, tam kolun üstüne nişan alındıysa kol sayılır.
    if (torso && !(arm && reach < 0.11 && Math.abs(aim.x - center) > half * 0.7)) return { zone: 'body', part: 'torso' };
    return limb ? { zone: 'limb', part: limb } : null;
  }

  const zoneAt = (lm, aim) => locate(lm, aim)?.zone ?? null;

  // Tam ortası boşa düşse de nişan halkasının içi vücuda değiyorsa sayılır.
  function aimAt(lm, aim, slack = 0.025) {
    for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const spot = locate(lm, { x: aim.x + dx * slack, y: aim.y + dy * slack });
      if (spot) return spot;
    }
    return null;
  }

  const guarding = (lm) => {
    const body = measure(lm);
    return Boolean(body) && crossed(lm, body);
  };

  // İşaret bu kişinin gövdesinde mi? (işaret ve iskelet aynı koordinatlarda)
  function wears(lm, marker) {
    const body = measure(lm);
    if (!body) return false;
    const { shoulders, hips, height, half } = body;
    return marker.y > shoulders.y - height * 0.3 && marker.y < hips.y + height * 0.1 && Math.abs(marker.x - shoulders.x) < half * 1.4;
  }

  // Yaklaşık uzaklık (metre): gövde boyu kameranın görüş açısında ne kadar yer tutuyor?
  function distance(lm, zoom = 1) {
    const body = measure(lm);
    return body ? (0.54 * zoom) / body.height : null;
  }

  // İskeleti çıkarılamayacak kadar uzaktaki kişi için kutudan tahmini iskelet (kollar bilinmez).
  function fromBox({ x, y, w, h }) {
    const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
    const center = x + w / 2;
    const half = Math.min(w * 0.65, h * 0.24) / 2;
    const put = (i, dx, dy) => { lm[i] = { x: center + dx, y: y + h * dy, visibility: 1 }; };
    put(NOSE, 0, 0.09);
    put(L_SH, half, 0.2);
    put(R_SH, -half, 0.2);
    put(L_HIP, half * 0.7, 0.52);
    put(R_HIP, -half * 0.7, 0.52);
    put(25, half * 0.6, 0.74);
    put(26, -half * 0.6, 0.74);
    put(27, half * 0.6, 0.95);
    put(28, -half * 0.6, 0.95);
    return lm;
  }

  const similarity = (a, b) => a.reduce((s, v, i) => s + Math.min(v, b[i]), 0);

  // Kim bu? Önce işaret, sonra öğrenilen kıyafet rengi, tek rakip varsa o.
  function identify(markerTag, color, signatures, candidates) {
    if (markerTag !== null) return candidates.includes(markerTag) ? markerTag : null;
    if (candidates.length === 1) return candidates[0];
    if (!color) return null;
    const scores = candidates.filter((t) => signatures[t]).map((t) => [similarity(color, signatures[t]), t]).sort((a, b) => b[0] - a[0]);
    if (!scores.length || scores[0][0] < 0.55) return null;
    if (scores[1] && scores[0][0] - scores[1][0] < 0.08) return null;
    return scores[0][1];
  }

  const api = { fromBox, aimAt, locate, distance, measure, zoneAt, guarding, wears, identify, similarity };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Body = api;
})(this);
