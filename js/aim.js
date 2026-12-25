// Nişangâhın bir oyuncu işaretine denk gelip gelmediğini bulur.
(function (root) {
  'use strict';

  // Ekran ortasındaki (nişangâh) noktaya göre vurulan işareti seçer.
  // İşaretin çevresi (gövde) de isabet sayılır: işaret boyunun yaklaşık 1,5 katı.
  function pickTarget(markers, width, height, maxTag) {
    const cx = width / 2;
    const cy = height / 2;
    let best = null;
    for (const m of markers) {
      if (m.id >= maxTag) continue;
      const x = m.corners.reduce((s, c) => s + c.x, 0) / 4;
      const y = m.corners.reduce((s, c) => s + c.y, 0) / 4;
      const size = m.corners.reduce((s, c, i) => {
        const n = m.corners[(i + 1) % 4];
        return s + Math.hypot(n.x - c.x, n.y - c.y);
      }, 0) / 4;
      const distance = Math.hypot(x - cx, y - cy);
      if (distance <= size * 1.5 + 8 && (!best || distance < best.distance)) best = { tag: m.id, distance, size };
    }
    return best;
  }

  if (typeof module !== 'undefined') module.exports = { pickTarget };
  else root.Aim = { pickTarget };
})(this);
