// Tanınan insanın üstüne parça parça zırh çizer: her parça hasar aldıkça kızarır ve çatlar.
(function () {
  'use strict';

  const CHAINS = { leftArm: [11, 13, 15], rightArm: [12, 14, 16], leftLeg: [23, 25, 27], rightLeg: [24, 26, 28] };
  const visible = (p) => Boolean(p) && (p.visibility ?? 1) >= 0.5;

  function shape(lm, part, at) {
    if (part === 'head') return visible(lm[0]) ? [at(lm[0])] : [];
    if (part === 'torso') return [11, 12, 24, 23].filter((i) => visible(lm[i])).map((i) => at(lm[i]));
    return CHAINS[part].filter((i) => visible(lm[i])).map((i) => at(lm[i]));
  }

  // Parçanın ekrandaki ortası (kırıklar buradan saçılır).
  function center(lm, part, at) {
    const points = shape(lm, part, at);
    if (!points.length) return null;
    return [0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
  }

  function style(damage, fresh, guard) {
    if (fresh) return { line: '#ffffff', fill: '#ffffffaa' };
    if (guard) return { line: '#ffc53d', fill: '#ffc53d40' };
    if (damage >= 45) return { line: '#ff2e4d', fill: '#ff2e4d73', broken: true };
    if (damage) return { line: '#ff9b3d', fill: '#ff9b3d55' };
    return { line: '#35f2c3cc', fill: '#35f2c31c' };
  }

  function draw(g, lm, at, parts, flash, guard) {
    const width = Math.hypot(at(lm[11])[0] - at(lm[12])[0], at(lm[11])[1] - at(lm[12])[1]);
    const thick = Math.max(6, width * 0.22);
    g.lineCap = g.lineJoin = 'round';
    for (const part of ['leftLeg', 'rightLeg', 'torso', 'leftArm', 'rightArm', 'head']) {
      const points = shape(lm, part, at);
      if (!points.length || (part !== 'head' && points.length < 2)) continue;
      const s = style(parts[part] || 0, flash === part, guard && (part === 'leftArm' || part === 'rightArm'));
      g.setLineDash(s.broken ? [9, 7] : []);
      g.beginPath();
      if (part === 'head') g.arc(points[0][0], points[0][1], Math.max(8, width * 0.34), 0, Math.PI * 2);
      else {
        g.moveTo(...points[0]);
        points.slice(1).forEach((p) => g.lineTo(...p));
      }
      if (part === 'head' || part === 'torso') {
        if (part === 'torso') g.closePath();
        g.fillStyle = s.fill;
        g.fill();
        g.strokeStyle = s.line;
        g.lineWidth = 2.5;
        g.stroke();
      } else {
        g.strokeStyle = s.fill;
        g.lineWidth = thick;
        g.stroke();
        g.strokeStyle = s.line;
        g.lineWidth = 2.5;
        g.stroke();
      }
    }
    g.setLineDash([]);
    if (guard) {
      g.fillStyle = '#ffc53d';
      g.font = '900 18px system-ui';
      g.textAlign = 'center';
      const [x, y] = at(lm[11]), [x2] = at(lm[12]);
      g.fillText('BLOK', (x + x2) / 2, y - 14);
    }
  }

  window.Avatar = { draw, center };
})();
