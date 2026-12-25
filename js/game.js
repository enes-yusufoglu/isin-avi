// Oyun kuralları. Yalnızca odayı kuran telefon (hakem) bu fonksiyonlarla durumu değiştirir.
(function (root) {
  'use strict';

  const RULES = {
    maxPlayers: 12,
    hp: 100,
    shield: 30,
    damage: { head: 30, body: 18, limb: 9 },
    kitEvery: 300, // bu kadar puanda bir can paketi
    maxKits: 3,
    magazine: 8,
    fireDelay: 260,
    reloadTime: 1100,
    respawnTime: 5000,
    protectTime: 2000,
    killPoints: 100,
    weapons: {
      lazer: { delay: 260, power: 1, ammo: 1 },
      keskin: { delay: 900, power: 1.6, ammo: 4 },
    },
    farPower: 1.25,
    farPoints: 10,
  };

  // Bölge, silah ve uzaklığa göre hasar.
  function damageFor(zone, weapon, far) {
    const base = RULES.damage[zone] || RULES.damage.body;
    const power = (RULES.weapons[weapon] || RULES.weapons.lazer).power;
    return Math.round(base * power * (far ? RULES.farPower : 1));
  }

  function createState() {
    return { phase: 'lobby', teams: false, minutes: 5, endsAt: 0, players: {} };
  }

  const list = (state) => Object.values(state.players);

  function freshStats() {
    return { hp: RULES.hp, shield: RULES.shield, score: 0, kills: 0, deaths: 0, downUntil: 0, safeUntil: 0, lastHit: 0, streak: 0, parts: {}, kits: 0, kitAt: RULES.kitEvery };
  }

  function cleanName(name) {
    return String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14) || 'Oyuncu';
  }

  function addPlayer(state, id, name) {
    const existing = state.players[id];
    if (existing) {
      existing.name = cleanName(name);
      delete existing.gone;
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
    old.id = id;
    state.players[id] = old;
    return old;
  }

  // Lobiye dönerken ayrılmış oyuncular silinir (işaretleri boşa çıksın).
  function toLobby(state) {
    for (const p of list(state)) if (p.gone) delete state.players[p.id];
    state.phase = 'lobby';
  }

  function removePlayer(state, id) {
    if (state.phase === 'lobby') delete state.players[id];
    else if (state.players[id]) state.players[id].gone = true; // maçta ayrılan vurulamaz, puanı kalır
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

  // Süresi dolan canlanmaları ve maç sonunu işler.
  function tick(state, now) {
    let changed = false;
    if (state.phase !== 'play') return changed;
    for (const p of list(state)) {
      if (p.downUntil && now >= p.downUntil) {
        Object.assign(p, { hp: RULES.hp, shield: RULES.shield, downUntil: 0, safeUntil: now + RULES.protectTime, parts: {} });
        changed = true;
      }
    }
    if (now >= state.endsAt) {
      state.phase = 'over';
      changed = true;
    }
    return changed;
  }

  function hit(state, shooterId, tag, now, zone = 'body', { weapon = 'lazer', far = false, part = null } = {}) {
    if (state.phase !== 'play' || now >= state.endsAt) return null;
    const shooter = state.players[shooterId];
    const target = list(state).find((p) => p.tag === tag);
    if (!shooter || !target || shooter === target || target.gone) return null;
    if (shooter.downUntil || target.downUntil || now < target.safeUntil) return null;
    if (state.teams && shooter.team === target.team) return null;
    const gun = RULES.weapons[weapon] || RULES.weapons.lazer;
    if (now - shooter.lastHit < gun.delay - 100) return null;
    shooter.lastHit = now;
    if (zone === 'block') return { from: shooter.id, to: target.id, blocked: true };

    const damage = damageFor(zone, weapon, far);
    const absorbed = Math.min(target.shield, damage);
    target.shield -= absorbed;
    target.hp = Math.max(0, target.hp - (damage - absorbed));
    shooter.score += Math.ceil(damage / 2) + (far ? RULES.farPoints : 0);
    const where = part || { head: 'head', body: 'torso', limb: 'leftArm' }[zone] || 'torso';
    target.parts[where] = (target.parts[where] || 0) + damage;
    const killed = target.hp === 0;
    if (killed) {
      target.downUntil = now + RULES.respawnTime;
      target.deaths++;
      target.streak = 0;
      shooter.streak++;
      shooter.kills++;
      shooter.score += RULES.killPoints;
    }
    award(shooter);
    return { from: shooter.id, to: target.id, killed, part: where, zone, damage, far, streak: shooter.streak, shield: target.shield > 0 };
  }

  function award(player) {
    while (player.score >= player.kitAt) {
      player.kitAt += RULES.kitEvery;
      player.kits = Math.min(RULES.maxKits, player.kits + 1);
    }
  }

  // Can paketi: canı ve parçaları yeniler.
  function heal(state, id) {
    const p = state.players[id];
    if (state.phase !== 'play' || !p || p.downUntil || !p.kits || p.hp >= RULES.hp) return false;
    p.kits--;
    p.hp = RULES.hp;
    p.parts = {};
    return true;
  }

  function ranking(state) {
    return list(state).sort((a, b) => b.score - a.score || a.deaths - b.deaths);
  }

  // Telefonların saatleri farklı olabilir: ağdan "kalan süre" gönderilir.
  function shiftTimes(state, delta) {
    const move = (t) => (t ? t + delta : 0);
    const players = {};
    for (const p of list(state)) players[p.id] = { ...p, downUntil: move(p.downUntil), safeUntil: move(p.safeUntil), lastHit: move(p.lastHit) };
    return { ...state, endsAt: move(state.endsAt), players };
  }

  const api = { RULES, reclaim, toLobby, heal, damageFor, createState, addPlayer, removePlayer, start, tick, hit, ranking, shiftTimes, cleanName };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Game = api;
})(this);
