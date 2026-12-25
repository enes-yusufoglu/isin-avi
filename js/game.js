// Oyun kuralları. Yalnızca odayı kuran telefon (hakem) bu fonksiyonlarla durumu değiştirir.
(function (root) {
  'use strict';

  const RULES = {
    maxPlayers: 12,
    lives: 5,
    hp: 100, // 5 can × 20
    damage: { head: 18, body: 10, limb: 6 }, // tek vuruş en fazla bir can götürür
    farPower: 1.1,
    farPoints: 5,
    magazine: 8,
    fireDelay: 320,
    reloadTime: 1500, // sallamadan sonra dolma süresi
    protectTime: 2000,
    killPoints: 100,
    goneTime: 30000, // bağlantısı kopan oyuncu bu kadar beklenir
  };

  // Vuruş kalitesine (bölge, uzaklık) göre hasar.
  function damageFor(zone, far) {
    const base = RULES.damage[zone] || RULES.damage.body;
    return Math.round(base * (far ? RULES.farPower : 1));
  }

  // Kalan can sayısı (yarım kalan can da sayılır).
  const lives = (hp) => Math.ceil(hp / (RULES.hp / RULES.lives));

  function createState() {
    return { phase: 'lobby', teams: false, minutes: 5, endsAt: 0, players: {} };
  }

  const list = (state) => Object.values(state.players);

  function freshStats() {
    return { hp: RULES.hp, score: 0, kills: 0, out: 0, safeUntil: 0, lastHit: 0, parts: {} };
  }

  function cleanName(name) {
    return String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14) || 'Oyuncu';
  }

  function addPlayer(state, id, name) {
    const existing = state.players[id];
    if (existing) {
      existing.name = cleanName(name);
      delete existing.gone;
      delete existing.goneAt;
      return existing;
    }
    const used = new Set(list(state).map((p) => p.tag));
    let tag = 0;
    while (used.has(tag)) tag++;
    if (tag >= RULES.maxPlayers) return null;
    const count = (team) => list(state).filter((p) => p.team === team).length;
    const player = { id, name: cleanName(name), tag, team: count(0) <= count(1) ? 0 : 1, ...freshStats() };
    state.players[id] = player;
    return player;
  }

  // Maçta sekmesini kapatıp dönen oyuncu yeni kimlikle gelir: aynı adlı ayrılmış kaydı devralır.
  function reclaim(state, id, name, idle = (p) => p.gone) {
    const old = list(state).find((p) => idle(p) && p.name === cleanName(name));
    if (!old) return null;
    delete state.players[old.id];
    delete old.gone;
    delete old.goneAt;
    old.id = id;
    state.players[id] = old;
    return old;
  }

  // Lobiye dönerken ayrılmış oyuncular silinir (işaretleri boşa çıksın).
  function toLobby(state) {
    for (const p of list(state)) if (p.gone) delete state.players[p.id];
    state.phase = 'lobby';
  }

  // left: oyuncu kendi isteğiyle çıktı (beklenmez).
  function removePlayer(state, id, now = Date.now(), left = false) {
    if (state.phase === 'lobby') return void delete state.players[id];
    const p = state.players[id];
    if (!p) return;
    p.gone = true; // maçta ayrılan vurulamaz
    p.goneAt = left ? now - RULES.goneTime : now;
  }

  function start(state, now) {
    for (const p of list(state)) if (p.gone) delete state.players[p.id];
    if (list(state).length < 2) return false;
    if (state.teams && new Set(list(state).map((p) => p.team)).size < 2) return false;
    for (const p of list(state)) Object.assign(p, freshStats(), { safeUntil: now + RULES.protectTime });
    state.phase = 'play';
    state.endsAt = now + state.minutes * 60 * 1000;
    return true;
  }

  // Ayakta kalan taraflar (takımlı oyunda takım, değilse oyuncu).
  function standing(state, now) {
    const alive = list(state).filter((p) => !p.out && !(p.gone && now - p.goneAt >= RULES.goneTime));
    return new Set(alive.map((p) => (state.teams ? p.team : p.id))).size;
  }

  function finishIfDone(state, now) {
    if (state.phase !== 'play' || (standing(state, now) > 1 && now < state.endsAt)) return false;
    state.phase = 'over';
    return true;
  }

  const tick = (state, now) => finishIfDone(state, now);

  function hit(state, shooterId, tag, now, zone = 'body', { far = false, part = null } = {}) {
    if (state.phase !== 'play' || now >= state.endsAt) return null;
    const shooter = state.players[shooterId];
    const target = list(state).find((p) => p.tag === tag);
    if (!shooter || !target || shooter === target || target.gone) return null;
    if (shooter.out || target.out || now < target.safeUntil) return null;
    if (state.teams && shooter.team === target.team) return null;
    if (now - shooter.lastHit < RULES.fireDelay - 100) return null;
    shooter.lastHit = now;
    if (zone === 'block') return { from: shooter.id, to: target.id, blocked: true };

    const damage = damageFor(zone, far);
    const before = lives(target.hp);
    target.hp = Math.max(0, target.hp - damage);
    shooter.score += damage + (far ? RULES.farPoints : 0);
    const where = part || { head: 'head', body: 'torso', limb: 'leftArm' }[zone] || 'torso';
    target.parts[where] = (target.parts[where] || 0) + damage;
    const killed = target.hp === 0;
    if (killed) {
      target.out = now;
      shooter.kills++;
      shooter.score += RULES.killPoints;
    }
    finishIfDone(state, now);
    return { from: shooter.id, to: target.id, killed, part: where, zone, damage, far, left: lives(target.hp), lost: before - lives(target.hp) };
  }

  // Ayakta olan önde; sonra kalan can, sonra puan. Elenenlerde sonra elenen önde.
  function ranking(state) {
    return list(state).sort((a, b) => Boolean(a.out) - Boolean(b.out) || b.hp - a.hp || b.out - a.out || b.score - a.score);
  }

  // Kazanan oyuncu (ya da takım numarası); berabereyse null.
  function winner(state) {
    if (state.teams) {
      const sum = (t, key) => list(state).filter((p) => p.team === t && !p.gone).reduce((s, p) => s + p[key], 0);
      const diff = sum(0, 'hp') - sum(1, 'hp') || sum(0, 'score') - sum(1, 'score');
      return diff ? (diff > 0 ? 0 : 1) : null;
    }
    const [a, b] = ranking(state).filter((p) => !p.gone);
    if (!a) return null;
    return b && !a.out && !b.out && a.hp === b.hp && a.score === b.score ? null : a;
  }

  // Telefonların saatleri farklı olabilir: ağdan "kalan süre" gönderilir.
  function shiftTimes(state, delta) {
    const move = (t) => (t ? t + delta : 0);
    const players = {};
    for (const p of list(state)) players[p.id] = { ...p, out: move(p.out), safeUntil: move(p.safeUntil), lastHit: move(p.lastHit) };
    return { ...state, endsAt: move(state.endsAt), players };
  }

  const api = { RULES, reclaim, toLobby, lives, winner, damageFor, createState, addPlayer, removePlayer, start, tick, hit, ranking, shiftTimes, cleanName };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Game = api;
})(this);
