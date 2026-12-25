(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const R = Game.RULES;
  const TEAM_NAMES = ['Turuncu', 'Mavi'];

  // Kimlik sekmeye özeldir: sayfa yenilense de aynı oyuncu olarak dönülür.
  const myId = sessionStorage.getItem('id') || Math.random().toString(36).slice(2, 10);
  sessionStorage.setItem('id', myId);

  let room = null;
  let link = null;
  let isHost = false;
  let state = null; // zamanlar bu telefonun saatine göre
  let lastState = 0;
  let myName = '';
  let attempts = 0; // vazgeçilen bağlantı denemesi sonradan tamamlanırsa yok sayılır
  let timers = [];
  const seen = {}; // hakem: oyuncu -> son mesaj zamanı

  let ammo = R.magazine;
  let reloading = false;
  let lastShot = 0;
  let reloadTimer = 0;
  let cameraOk = false;
  let foeId = null; // üstte solda canı gösterilen rakip
  let flashPart = { tag: null, part: null, until: 0 }; // yeni vurulan parça
  const lastSeen = {}; // işaret no -> ekranda son görüldüğü yer
  let dummy = { hp: R.hp, parts: {} }; // insan avında karşıdakinin canı
  let smoothed = [];
  let latest = null; // son taramanın sonucu
  let lastHit = null; // nişangâhta birinin görüldüğü son tarama
  let pending = null; // kişi henüz tanınmadan atılan, sonucu beklenen atış
  let worn = { at: 0, list: [] }; // son okunan göğüs işaretleri
  let frameTime = -1;
  let calm = localStorage.getItem('recoil') === '0';
  const PART_NAMES = { head: 'KAFA', torso: 'GÖVDE', leftArm: 'SOL KOL', rightArm: 'SAĞ KOL', leftLeg: 'SOL BACAK', rightLeg: 'SAĞ BACAK' };

  let training = false;
  let human = false; // gerçek kişiyle antrenman
  let humanScore = 0;
  let signatures = {}; // işaret no -> öğrenilen kıyafet rengi
  let trainingSession = 0;

  const me = () => state && state.players[myId];
  const playing = () => training || human || Boolean(state && state.phase === 'play');

  function show(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === name));
  }

  function toast(text, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = text;
    $('toasts').append(el);
    setTimeout(() => el.remove(), 2200);
  }

  function flash(id) {
    const el = $(id);
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
  }

  // ---------- oda ----------

  // Bağlanırken ikinci kez basılmasın.
  function busy(on) {
    $('create').disabled = $('join').disabled = $('train').disabled = $('human').disabled = on;
    $('create-label').textContent = on ? 'Bağlanıyor…' : 'Oda kur';
  }

  // Sayfa yenilenirse (ya da telefon sekmeyi boşaltırsa) odaya kaldığı yerden dönülür.
  const SESSION = 'oturum';
  function saveSession() {
    if (!link) return;
    sessionStorage.setItem(SESSION, JSON.stringify({ room, host: isHost, name: myName, at: Date.now(), state: isHost ? state : null }));
  }

  function netStatus(text) {
    $('net-status').textContent = text;
    $('net-status').hidden = !text;
  }

  async function enter(code, host, saved = null, tries = 0) {
    const name = saved ? saved.name : Game.cleanName($('name').value);
    myName = name;
    localStorage.setItem('name', name);
    Device.unlockAudio();
    Device.watchShake(reload);
    Device.keepAwake();
    $('home-error').textContent = '';

    room = code;
    isHost = host;
    lastState = Date.now();
    busy(true);
    Vision.load(); // maç başlamadan hazır olsun
    const attempt = ++attempts;
    let joined;
    try {
      joined = await Net.join(room, receive, isHost, { resume: Boolean(saved) });
    } catch (e) {
      if (attempt !== attempts) return;
      if (e.message === 'taken' && !saved && tries < 3) return enter(newCode(), true, null, tries + 1);
      sessionStorage.removeItem(SESSION);
      show('home');
      busy(false);
      $('home-error').textContent = {
        missing: 'Bu kodla açık bir oda bulunamadı.',
        taken: 'Bu kod kullanımda, tekrar dene.',
      }[e.message] || 'Bağlanılamadı. İnternet bağlantını kontrol edip tekrar dene.';
      if (e.message === 'network') {
        Net.diagnose().then((report) => {
          if (attempt === attempts) $('home-error').textContent += ' [' + report + ']';
        });
      }
      return;
    }
    if (attempt !== attempts) return joined.close();
    link = joined;
    busy(false);
    lastState = Date.now();
    if (link.mode() === 'relay') toast('Yedek sunucu üzerinden bağlandı');
    $('room-code').textContent = room;
    const extra = new URLSearchParams(location.search).get('aktarma') ? '&aktarma=1' : '';
    history.replaceState(null, '', '?oda=' + room + extra); // sayfa yenilenirse kod hazır gelsin
    drawJoinQr();

    if (isHost) {
      state = saved?.state || Game.createState();
      Game.addPlayer(state, myId, name);
      for (const id of Object.keys(state.players)) seen[id] = Date.now();
      publish();
      render();
    } else {
      state = null;
      link.send({ t: 'join', id: myId, name });
      show('wait');
    }
    saveSession();

    let beat = Date.now();
    timers.push(setInterval(() => {
      const now = Date.now();
      // Uygulama arka planda donduysa geçen süre başkalarının kopması sayılmaz.
      if (now - beat > 6000) {
        lastState = now;
        for (const id of Object.keys(seen)) seen[id] = now;
      }
      beat = now;
      if (isHost) {
        for (const id of Object.keys(state.players)) {
          if (id !== myId && now - seen[id] > 20000 && !state.players[id].gone) Game.removePlayer(state, id);
        }
        publish();
        render();
        saveSession();
      } else {
        link.send(me() ? { t: 'ping', id: myId } : { t: 'join', id: myId, name });
        const silent = now - lastState;
        netStatus(silent > 6000 ? 'Bağlantı koptu, yeniden bağlanılıyor…' : '');
        if (silent > (state ? 90000 : 25000)) return leave(state ? 'Oda sahibinin bağlantısı koptu.' : 'Odaya bağlanılamadı, tekrar dene.');
        saveSession();
      }
    }, 2000));

    timers.push(setInterval(() => {
      if (isHost && Game.tick(state, Date.now())) publish();
      render();
    }, 200));
  }

  function leave(message = '') {
    attempts++;
    sessionStorage.removeItem(SESSION);
    netStatus('');
    busy(false);
    timers.forEach(clearInterval);
    timers = [];
    if (link) {
      link.send(isHost ? { t: 'bye' } : { t: 'leave', id: myId });
      link.close();
    }
    link = null;
    state = null;
    isHost = false;
    Device.stopCamera($('video'));
    history.replaceState(null, '', location.pathname);
    $('home-error').textContent = message;
    show('home');
  }

  // ---------- mesajlar ----------

  function publish(event) {
    if (!link) return;
    const now = Date.now();
    link.send({ t: 'state', state: Game.shiftTimes(state, -now), event });
  }

  function receive(msg) {
    if (!msg || typeof msg !== 'object' || (isHost && (!state || !link))) return;
    if (isHost) {
      if (typeof msg.id !== 'string' || msg.id === myId) return;
      seen[msg.id] = Date.now();
      const back = state.players[msg.id];
      if (back?.gone && msg.t !== 'leave') {
        delete back.gone; // kopup dönen oyuncu yeniden oyunda
        publish();
      }
      if (msg.t === 'join') {
        const known = state.players[msg.id] || (state.phase !== 'lobby' && Game.reclaim(state, msg.id, msg.name, (p) => p.id !== myId && (p.gone || Date.now() - seen[p.id] > 5000)));
        if (!known && state.phase !== 'lobby') return link.send({ t: 'reject', id: msg.id, reason: 'Maç başlamış. Bitince tekrar dene.' });
        if (!Game.addPlayer(state, msg.id, msg.name)) return link.send({ t: 'reject', id: msg.id, reason: 'Oda dolu.' });
      } else if (msg.t === 'leave') {
        Game.removePlayer(state, msg.id, Date.now(), true);
      } else if (msg.t === 'team') {
        const p = state.players[msg.id];
        if (!p || state.phase !== 'lobby') return;
        p.team = 1 - p.team;
      } else if (msg.t === 'hit') {
        return referee(msg.id, msg.tag, msg.zone, { far: Boolean(msg.far), part: PART_NAMES[msg.part] ? msg.part : null });
      } else if (msg.t !== 'ping') {
        return;
      }
      if (msg.t !== 'ping') {
        publish();
        render();
      }
      return;
    }
    if (msg.t === 'reject' && msg.id === myId) return leave(msg.reason);
    if (msg.t === 'bye') return leave('Oda sahibi odayı kapattı.');
    if (msg.t !== 'state') return;
    lastState = Date.now();
    netStatus('');
    state = Game.shiftTimes(msg.state, Date.now());
    if (msg.event) feedback(msg.event);
    render();
  }

  function referee(shooterId, tag, zone, options) {
    const event = Game.hit(state, shooterId, tag, Date.now(), zone, options);
    if (!event) return;
    publish(event);
    feedback(event);
    render();
  }

  function feedback(event) {
    const from = state.players[event.from];
    const to = state.players[event.to];
    if (!from || !to) return;
    if (event.blocked) {
      if (event.from === myId) toast(`${to.name} blokladı`);
      else if (event.to === myId) {
        Device.sounds.block();
        toast('Blokladın!', 'good');
      }
      return;
    }
    if (event.from === myId) {
      foeId = to.id;
      impact(event.zone, event.damage, event.part, to.tag);
      if (event.killed) {
        Device.sounds.kill();
        Fx.shake();
        Fx.banner('ELEDİN!', to.name);
      } else {
        Device.sounds.hit();
        if (event.lost) Fx.banner('BİR CANI GİTTİ', `${to.name}: ${event.left} can`);
      }
      Device.vibrate(40);
    } else if (event.to === myId) {
      foeId = from.id;
      flash('damage');
      flash('my-card');
      Fx.shake();
      Device.sounds.hurt();
      Device.vibrate(event.killed ? [200, 80, 400] : event.lost ? [120, 60, 120] : 90);
      toast(event.killed ? `${from.name} seni eledi` : event.lost ? `Bir canın gitti: ${event.left} kaldı` : `${from.name} vurdu`, 'bad');
    } else if (event.killed) {
      toast(`${from.name} ▸ ${to.name}`);
    }
  }

  // ---------- ateş ----------

  function fire() {
    const p = me();
    const now = Date.now();
    if (!playing() || (!training && !human && (!p || p.out)) || reloading) return;
    if (now - lastShot < R.fireDelay) return;
    lastShot = now;
    if (!ammo) {
      Device.sounds.empty();
      return shotResult('TELEFONU SALLA', '#ffd980');
    }
    ammo--;
    Device.sounds.shot();
    flash('beam');
    Fx.shot();
    if (training) {
      const result = Training.shoot();
      if (result && result.hit) {
        flash('hitmark');
        Fx.burst(result.gold ? '#ffd166' : '#35f2c3');
        (result.gold ? Device.sounds.kill : Device.sounds.hit)();
        Device.vibrate(30);
      }
      return renderAmmo();
    }
    shootAtCamera();
    renderAmmo();
  }

  // Şarjör yalnızca telefon sallanınca dolar.
  function reload() {
    const out = !training && !human && me()?.out;
    if (reloading || ammo === R.magazine || !playing() || out || !$('play').classList.contains('active')) return;
    reloading = true;
    Device.sounds.reload();
    Device.vibrate(30);
    renderAmmo();
    reloadTimer = setTimeout(() => {
      reloading = false;
      ammo = R.magazine;
      Device.sounds.reload();
      renderAmmo();
    }, R.reloadTime);
  }

  // ---------- nişan: insan, bölge, kimlik ----------

  // Vurulabilecek rakiplerin işaret numaraları.
  const opponents = () => Object.values(state.players)
    .filter((p) => p.id !== myId && !p.gone && !(state.teams && p.team === me()?.team))
    .map((p) => p.tag);

  // Kameraya bakar: nişangâhta kim var, neresine denk geliyor?
  function look() {
    const video = $('video');
    if (!cameraOk) return {};
    if (Vision.status() !== 'ready') {
      // İnsan tanıma yoksa yalnızca işaretle oynanır.
      const target = !human && Device.scan(video, Scope.level());
      return target ? { zone: 'body', part: 'torso', tag: target.tag } : {};
    }
    const zoom = Scope.level();
    // Kim olduğunu ayırmak yalnızca iki ve daha fazla rakipte gerekir; işaret okuma saniyede birkaç kez yeter.
    const rivals = human ? [] : opponents();
    const frame = Vision.detect(video, zoom);
    if (!frame) return {};
    const { crop } = frame;
    const several = rivals.length > 1;
    const now = performance.now();
    if (several && now - worn.at > 250) worn = { at: now, list: Device.markers(video, zoom) };
    const inCrop = several ? worn.list.map((m) => ({ id: m.id, x: (m.x - crop.x) / crop.side, y: (m.y - crop.y) / crop.side })) : [];
    const aim = { x: 0.5, y: 0.5 };
    let best = {};
    let near = null; // kilit için nişangâha en yakın kişi
    const people = [];
    for (const lm of frame.people) {
      const body = Body.measure(lm);
      if (!body) continue;
      const mark = inCrop.find((m) => m.id < R.maxPlayers && Body.wears(lm, m));
      const color = several ? Vision.color(lm) : null;
      if (mark && color) signatures[mark.id] = color;
      const spot = Body.aimAt(lm, aim);
      const zone = spot?.zone;
      let tag = human ? null : Body.identify(mark ? mark.id : null, color, signatures, rivals);
      // Bir an tanınamayan kişi, aynı yerde az önce tanınan kişidir.
      if (several && !mark && tag === null && latest && now - latest.at < 600) {
        const before = latest.seen.people.find((q) => Math.hypot(q.lm[11].x - lm[11].x, q.lm[11].y - lm[11].y) < 0.08);
        if (before && rivals.includes(before.tag)) tag = before.tag;
      }
      const meters = Body.distance(lm, zoom);
      people.push({ lm, tag });
      const off = Math.hypot(body.shoulders.x - aim.x, (body.shoulders.y + body.hips.y) / 2 - aim.y);
      if (off < 0.35 && (!near || off < near.off)) near = { lm, off, tag, meters };
      // Üst üste duran kişilerde büyük görünen (yakındaki) kazanır.
      if (zone && (!best.zone || body.size > best.size)) best = { zone, part: spot.part, size: body.size, tag, meters, lm };
    }
    const locked = best.zone ? best : near;
    return { ...best, locked, people, far: best.meters > 7, frame };
  }

  const ZONES = {
    head: ['KAFA!', '#ffd166'],
    body: ['GÖVDE', '#35f2c3'],
    limb: ['KOL/BACAK', '#9fd8ff'],
    block: ['BLOKLANDI', '#8f9abb'],
  };

  function shotResult(text, color = '#f2f5ff') {
    $('shot-result').textContent = text;
    $('shot-result').style.color = color;
    flash('shot-result');
  }

  const miss = () => shotResult('ISKA');

  function shootAtCamera() {
    if (human && Vision.status() !== 'ready') return shotResult(Vision.status() === 'failed' ? 'İNSAN TANIMA YOK' : 'HAZIRLANIYOR…', '#ffd980');
    if (pending) miss(); // bir önceki atış kimseyi bulamadan yenisi geldi
    pending = null;
    const now = performance.now();
    // Az önceki tarama hedefi gösteriyorsa beklemeden vurulur.
    let seen = latest && now - latest.at < 90 && latest.seen.zone ? latest.seen : null;
    if (!seen) {
      seen = look();
      remember(seen);
    }
    if (seen.zone) return strike(seen);
    if (seen.locked) return miss(); // kişi görülüyor ama nişan dışında
    // Kimse seçilemedi: bu kare bulanık olabilir ya da tanıma henüz yetişmemiştir.
    if (lastHit && now - lastHit.at < 250) return strike(lastHit.seen);
    if (Vision.status() !== 'ready') return miss();
    pending = { until: now + 400 };
  }

  // Bekleyen atış: sonraki taramalarda hedef çıkarsa isabet, süre dolarsa ıska.
  function settle(seen) {
    if (!pending) return;
    const shot = pending;
    if (seen.zone && performance.now() <= shot.until + 100) {
      pending = null;
      strike(seen);
    } else if (seen.locked || performance.now() > shot.until) {
      pending = null;
      miss();
    }
  }

  function strike(seen) {
    const { zone, tag, far, part } = seen;
    const [label, color] = ZONES[zone];
    const damage = Game.damageFor(zone, far);
    const text = zone === 'block' ? label : `${far ? 'UZAKTAN ' : ''}${zone === 'limb' ? PART_NAMES[part] : label}`;
    if (human) {
      shotResult(text, color);
      if (zone === 'block') {
        Fx.burst(color, 8);
        return Device.sounds.block();
      }
      humanScore += damage + (far ? R.farPoints : 0);
      $('score').textContent = humanScore;
      impact(zone, damage, part, null);
      (zone === 'head' ? Device.sounds.kill : Device.sounds.hit)();
      hitDummy(part, damage);
      return Device.vibrate(40);
    }
    const target = Object.values(state.players).find((p) => p.tag === tag);
    if (!target) return shotResult('KİM BU? İşaretini göster', '#ffd980');
    if (target.out) return shotResult(`${target.name} zaten elendi`, '#8f9abb');
    if (target.safeUntil > Date.now()) return shotResult('KORUMALI', '#54a0ff');
    shotResult(text, color);
    if (zone === 'block') {
      Fx.burst(color, 8);
      Device.sounds.block();
    }
    if (isHost) referee(myId, tag, zone, { far, part });
    else if (!link?.send({ t: 'hit', id: myId, tag, zone, far, part })) shotResult('BAĞLANTI YOK', '#ffd980');
  }

  function hitDummy(part, damage) {
    if (dummy.hp <= 0) return;
    const before = Game.lives(dummy.hp);
    dummy.parts[part] = (dummy.parts[part] || 0) + damage;
    dummy.hp = Math.max(0, dummy.hp - damage);
    renderDuel();
    if (dummy.hp > 0) {
      if (Game.lives(dummy.hp) < before) Fx.banner('BİR CANI GİTTİ', Game.lives(dummy.hp) + ' can kaldı');
      return;
    }
    humanScore += R.killPoints;
    $('score').textContent = humanScore;
    Fx.banner('KAZANDIN!', 'Tüm canları bitirdin');
    Device.sounds.kill();
    Fx.shake();
    const fallen = dummy;
    setTimeout(() => {
      if (dummy !== fallen) return;
      dummy = { hp: R.hp, parts: {} };
      renderDuel();
    }, 2500);
  }

  // ---------- üstteki can göstergesi ----------

  function drawLives(el, hp) {
    if (!el.children.length) el.append(...Array.from({ length: R.lives }, () => {
      const cell = document.createElement('i');
      cell.append(document.createElement('u'));
      return cell;
    }));
    const each = R.hp / R.lives;
    [...el.children].forEach((cell, i) => (cell.firstChild.style.width = Math.max(0, Math.min(1, (hp - i * each) / each)) * 100 + '%'));
    el.setAttribute('aria-label', Game.lives(hp) + ' can');
  }

  // Sağda ben, solda o an karşımdaki rakip.
  function renderDuel() {
    if (human) {
      setText('my-name', 'SEN');
      setText('foe-name', 'İNSAN');
      setText('foe-more', '');
      drawLives($('my-lives'), R.hp);
      drawLives($('foe-lives'), dummy.hp);
      return;
    }
    const p = me();
    if (!p) return;
    const rivals = Object.values(state.players).filter((q) => q.id !== myId && !q.gone && !(state.teams && q.team === p.team));
    const alive = rivals.filter((q) => !q.out);
    let foe = rivals.find((q) => q.id === foeId);
    if (!foe || (foe.out && alive.length)) foe = alive[0] || rivals[0];
    setText('my-name', p.name);
    drawLives($('my-lives'), p.hp);
    setText('foe-name', foe ? foe.name : 'RAKİP');
    drawLives($('foe-lives'), foe ? foe.hp : 0);
    setText('foe-more', alive.length > 1 ? `+${alive.length - 1} rakip daha` : '');
  }

  function remember(seen) {
    for (const p of seen.people || []) lastSeen[human ? 'dummy' : p.tag] = { lm: p.lm, crop: seen.frame.crop };
  }

  // İsabet anı: işaret, kıvılcım, hasar yazısı, sarsıntı.
  function impact(zone, damage, part, tag) {
    const color = ZONES[zone][1];
    flashPart = { tag, part, until: performance.now() + 450 };
    const where = lastSeen[human ? 'dummy' : tag];
    const point = where && part && Avatar.center(where.lm, part, screenPoint(where.crop));
    if (point) Fx.shards(point[0], point[1], color, zone === 'head' ? 18 : 11);
    flash('hitmark');
    Fx.burst(color, zone === 'head' ? 26 : 14);
    Fx.pop(`${PART_NAMES[part] || ''} -%${Math.round((damage * R.lives * 100) / R.hp)} can`, color);
    if (zone === 'head') Fx.shake();
  }

  // Tanınan kişinin ekrandaki yeri.
  function screenPoint(crop) {
    const canvas = $('overlay');
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const scale = Math.max(w / crop.width, h / crop.height) * Scope.level(); // video ekranı kaplar, dürbün büyütür
    return (p) => [w / 2 + (crop.x + p.x * crop.side - crop.width / 2) * scale, h / 2 + (crop.y + p.y * crop.side - crop.height / 2) * scale];
  }

  function showLock(seen) {
    const locked = seen.locked;
    $('range').textContent = locked && locked.meters ? '~' + Math.max(1, Math.round(locked.meters)) + ' m' : '';
    if (!locked) return Fx.lock(null);
    const at = screenPoint(seen.frame.crop);
    const points = locked.lm.filter((p) => (p.visibility ?? 1) >= 0.5).map(at);
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const box = { x: Math.min(...xs) - 14, y: Math.min(...ys) - 22 };
    box.w = Math.max(...xs) + 14 - box.x;
    box.h = Math.max(...ys) + 14 - box.y;
    // Dürbünde kişi ekrandan taşar: çerçeve ve isim ekranda kalsın.
    const right = Math.min(box.x + box.w, $('overlay').clientWidth - 6), bottom = Math.min(box.y + box.h, $('overlay').clientHeight - 180);
    box.x = Math.max(6, box.x);
    box.y = Math.max(96, box.y);
    box.w = Math.max(40, right - box.x);
    box.h = Math.max(40, bottom - box.y);
    const target = !human && Object.values(state.players).find((p) => p.tag === locked.tag);
    Fx.lock(box, target ? target.name : 'İNSAN', Boolean(seen.zone) && seen.zone !== 'block');
    if (target && target.id !== foeId) {
      foeId = target.id;
      renderDuel();
    }
    const health = human ? dummy : target;
    $('lock-hp').hidden = !health;
    if (health) $('lock-hp').firstElementChild.style.width = (health.hp / R.hp) * 100 + '%';
  }

  // Titremesin: yeni iskelet bir öncekiyle yumuşatılır.
  function smooth(list) {
    const next = list.map((p) => {
      const old = smoothed.find((q) => Math.hypot(q.lm[11].x - p.lm[11].x, q.lm[11].y - p.lm[11].y) < 0.08);
      return old ? { ...p, lm: p.lm.map((pt, i) => ({ ...pt, x: old.lm[i].x * 0.3 + pt.x * 0.7, y: old.lm[i].y * 0.3 + pt.y * 0.7 })) } : p;
    });
    smoothed = next;
    return next;
  }

  // Tanınan insanı parça parça zırh gibi çizer; hasar alan parça kızarır.
  function drawPeople(seen) {
    const canvas = $('overlay');
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    if (!seen || !seen.frame) return void (smoothed = []);
    const at = screenPoint(seen.frame.crop);
    for (const { lm, tag } of smooth(seen.people)) {
      const owner = human ? dummy : Object.values(state.players).find((p) => p.tag === tag);
      const fresh = performance.now() < flashPart.until && (human || flashPart.tag === tag) ? flashPart.part : null;
      Avatar.draw(g, lm, at, owner?.parts || {}, fresh, Body.guarding(lm));
    }
  }

  function visionNote() {
    const status = Vision.status();
    const text = status === 'loading' ? 'İnsan tanıma yükleniyor…' : status === 'failed' ? 'İnsan tanıma açılamadı: yalnızca işaretle vuruluyor' : '';
    setText('vision-status', text);
    $('vision-status').hidden = !text || training;
  }

  // ---------- insanla antrenman ----------

  function startHuman() {
    Device.unlockAudio();
    Device.watchShake(reload);
    Device.keepAwake();
    Vision.load();
    human = true;
    $('play').classList.remove('low');
    humanScore = 0;
    dummy = { hp: R.hp, parts: {} };
    Scope.reset();
    resetAmmo();
    $('play').classList.add('human');
    $('down').hidden = $('board').hidden = true;
    $('score').textContent = 0;
    $('clock').textContent = '∞';
    $('target-name').textContent = '';
    renderDuel();
    show('play');
    openCamera().then(() => {
      if (!human) Device.stopCamera($('video'));
    });
  }

  function stopHuman() {
    human = false;
    resetAmmo();
    Scope.reset();
    Fx.lock(null);
    Device.stopCamera($('video'));
    $('play').classList.remove('human');
    drawPeople(null);
  }

  function resetAmmo() {
    clearTimeout(reloadTimer);
    pending = latest = lastHit = null;
    worn = { at: 0, list: [] };
    ammo = R.magazine;
    reloading = false;
    renderAmmo();
  }

  // ---------- antrenman ----------

  async function openCamera() {
    try {
      await Device.startCamera($('video'));
      cameraOk = true;
    } catch (e) {
      cameraOk = false;
    }
    $('camera-error').hidden = cameraOk;
  }

  function setText(id, value) {
    const el = $(id);
    if (el.textContent !== String(value)) el.textContent = value;
  }

  function startTraining() {
    Training.askSensor(); // iOS: dokunma sırasında ilk sırada
    Device.unlockAudio();
    Device.watchShake(reload);
    Device.keepAwake();
    training = true;
    resetAmmo();
    Scope.reset();
    Fx.lock(null);
    $('play').classList.add('training');
    $('arena').hidden = false;
    $('down').hidden = $('board').hidden = $('drag-hint').hidden = true;
    drawPeople(null);
    $('vision-status').hidden = true;
    $('target-name').textContent = '';
    $('crosshair').classList.remove('locked');
    $('score').textContent = 0;
    $('clock').textContent = '1:00';
    show('play');
    const session = ++trainingSession;
    openCamera().then(() => {
      // Kamera açılırken çıkılmış olabilir.
      if (session !== trainingSession) return;
      if (!training) return Device.stopCamera($('video'));
      $('camera-error').hidden = true; // kamera yoksa da antrenman oynanır
      Training.start($('arena'), {
        tick: ({ left, score, combo, drag }) => {
          const s = Math.ceil(left / 1000);
          setText('clock', Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'));
          setText('score', score);
          setText('target-name', combo > 1 ? 'SERİ ' + combo : '');
          $('drag-hint').hidden = !drag;
        },
        end: endTraining,
      });
    });
  }

  function stopTraining() {
    training = false;
    Training.stop();
    resetAmmo();
    Device.stopCamera($('video'));
    $('play').classList.remove('training');
    $('arena').hidden = true;
    $('drag-hint').hidden = true;
    $('target-name').textContent = '';
  }

  function endTraining({ score, hits, accuracy }) {
    stopTraining();
    const best = Number(localStorage.getItem('best') || 0);
    if (score > best) localStorage.setItem('best', score);
    $('result-score').textContent = score;
    $('result-detail').textContent = hits + ' isabet · %' + accuracy + ' keskinlik';
    $('result-best').textContent = score > best ? 'Yeni rekor!' : 'Rekorun: ' + best;
    show('result');
  }

  // Kamerayı sürekli izler: insanı çerçeveler, nişangâhtaki rakibin adını gösterir.
  function aimLoop() {
    const started = performance.now();
    const active = !training && (human || (state && state.phase === 'play')) && cameraOk && !document.hidden;
    if (!training) visionNote();
    try {
      if (active) {
        // Kamera yeni kare vermediyse aynı görüntü yeniden taranmaz.
        if ($('video').currentTime !== frameTime) {
          frameTime = $('video').currentTime;
          scanFrame();
        } else if (pending) settle({});
      } else if (!training) {
        pending = latest = null;
        drawPeople(null);
        Fx.lock(null);
        setText('range', '');
        setText('target-name', '');
        $('crosshair').classList.remove('locked');
      }
    } catch (e) {
      console.warn(e);
    }
    // Tarama süresiyle orantılı bir boşluk: hızlı telefonda sık taranır, yavaşta dokunuşlar takılmaz.
    const spent = performance.now() - started;
    setTimeout(aimLoop, active ? Math.min(60, Math.max(10, spent * 0.4)) : 100);
  }

  function scanFrame() {
    const seen = look();
    const now = performance.now();
    remember(seen);
    settle(seen);
    // Tek karelik kopmada çerçeve yanıp sönmesin.
    if (!seen.people?.length && latest?.seen.people.length && now - latest.at < 200) return;
    latest = seen.frame ? { at: now, seen } : null;
    if (seen.zone) lastHit = { at: now, seen };
    drawPeople(seen);
    showLock(seen);
    const target = !human && seen.zone && Object.values(state.players).find((p) => p.tag === seen.tag);
    const name = !seen.zone ? '' : seen.zone === 'block' ? 'BLOK' : target ? target.name : 'İNSAN';
    setText('target-name', name);
    $('crosshair').classList.toggle('locked', Boolean(name) && seen.zone !== 'block');
  }

  // ---------- ekranlar ----------

  let phase = null;

  function render() {
    if (!state || !me()) return;
    const changed = phase !== state.phase || !document.querySelector('.screen.active:is(#lobby,#play,#over,#marker)');
    phase = state.phase;
    const onMarker = $('marker').classList.contains('active');

    if (state.phase === 'lobby') {
      if (changed && !onMarker) show('lobby');
      renderLobby();
    } else if (state.phase === 'play') {
      if (!$('play').classList.contains('active')) startRound();
      renderHud();
    } else {
      if (changed) {
        show('over');
        Device.stopCamera($('video'));
      }
      renderBoard($('final-board'));
      $('winner').textContent = winnerText();
      $('again').hidden = !isHost;
    }
  }

  async function startRound() {
    signatures = {};
    foeId = null;
    $('play').classList.remove('low');
    show('play');
    resetAmmo();
    Scope.reset();
    Fx.lock(null);
    Fx.banner('AVLAN!', 'Maç başladı');
    await openCamera();
  }

  function playerRow(p, detail) {
    const li = document.createElement('li');
    if (p.id === myId) li.className = 'me';
    const name = document.createElement('span');
    name.textContent = p.name;
    if (state.teams) name.className = 'team' + p.team;
    const info = document.createElement('small');
    info.textContent = detail;
    li.append(name, info);
    return li;
  }

  function renderLobby() {
    const players = Object.values(state.players).filter((p) => !p.gone);
    const list = JSON.stringify([state.teams, players.map((p) => [p.id, p.name, p.tag, p.team])]);
    if ($('players').dataset.list !== list) $('players').replaceChildren(...players.map((p) =>
      playerRow(p, `işaret ${p.tag + 1}${state.teams ? ' · ' + TEAM_NAMES[p.team] : ''}`)));
    $('players').dataset.list = list;
    $('player-count').textContent = `${players.length}/${R.maxPlayers}`;
    $('teams').checked = state.teams;
    $('teams').disabled = !isHost;
    $('duration').value = state.minutes;
    $('duration').disabled = !isHost;
    $('start').hidden = !isHost;
    $('start').disabled = players.length < 2 || (state.teams && new Set(players.map((p) => p.team)).size < 2);
    $('lobby-hint').textContent = isHost
      ? (players.length < 2 ? 'En az 2 oyuncu gerekli.' : 'Herkes işaretini göğsüne taktıysa başlat.')
      : 'Oda sahibi maçı başlatınca oyun açılır.';
    $('switch-team').hidden = !state.teams;
  }

  function renderHud() {
    const p = me();
    const now = Date.now();
    const left = Math.max(0, Math.ceil((state.endsAt - now) / 1000));
    $('clock').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('score').textContent = p.score;
    renderDuel();
    $('play').classList.toggle('low', p.hp > 0 && p.hp <= 20);
    for (const el of $('doll').querySelectorAll('[data-part]')) {
      const hurt = p.parts?.[el.dataset.part] || 0;
      el.setAttribute('class', hurt >= 30 ? 'broken' : hurt ? 'hurt' : '');
    }
    $('down').hidden = !p.out;
    if (!$('board').hidden) renderBoard($('board-list'));
  }

  function renderAmmo() {
    $('ammo').textContent = reloading ? 'DOLUYOR' : `${ammo}/${R.magazine}`;
    if (!$('pips').children.length) $('pips').append(...Array.from({ length: R.magazine }, () => document.createElement('i')));
    [...$('pips').children].forEach((el, i) => el.classList.toggle('empty', reloading || i >= ammo));
    $('pips').classList.toggle('loading', reloading);
    $('shake-hint').hidden = ammo > 0 || reloading;
    $('shake-hint').lastElementChild.textContent = Device.canShake() ? 'Telefonu salla' : 'Telefonu salla (sensör yoksa ↻ düğmesi)';
  }

  function renderBoard(el) {
    el.replaceChildren(...Game.ranking(state).map((p) => playerRow(p, `${p.out ? 'elendi' : Game.lives(p.hp) + ' can'} · ${p.kills} eleme · ${p.score} puan`)));
  }

  function winnerText() {
    const won = Game.winner(state);
    if (won === null) return 'Berabere!';
    if (state.teams) return won === me().team ? 'TAKIMIN KAZANDI!' : `${TEAM_NAMES[won]} takım kazandı`;
    return won.id === myId ? 'KAZANDIN!' : `${won.name} kazandı`;
  }

  function joinUrl() {
    return `${location.origin}${location.pathname}?oda=${room}`;
  }

  function drawJoinQr() {
    const qr = qrcode(0, 'M');
    qr.addData(joinUrl());
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
  }

  function showMarker() {
    const p = me();
    $('marker-image').innerHTML = Device.markerSVG(p.tag);
    $('marker-label').textContent = `${p.name} · işaret ${p.tag + 1}`;
    show('marker');
  }

  // ---------- olaylar ----------

  const newCode = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPRSTUVYZ23456789'[Math.floor(Math.random() * 29)]).join('');

  $('name').value = localStorage.getItem('name') || '';
  const invited = (new URLSearchParams(location.search).get('oda') || '').toUpperCase().slice(0, 4);
  $('code').value = invited;

  $('create').onclick = () => enter(newCode(), true);
  $('join-form').onsubmit = (e) => {
    e.preventDefault();
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 4) return void ($('home-error').textContent = 'Oda kodu 4 karakter.');
    enter(code, false);
  };
  document.querySelectorAll('[data-leave]').forEach((b) => (b.onclick = () => leave()));
  $('start').onclick = () => {
    Device.unlockAudio();
    if (Game.start(state, Date.now())) {
      publish();
      render();
    }
  };
  $('again').onclick = () => {
    Game.toLobby(state);
    publish();
    render();
  };
  $('teams').onchange = () => {
    state.teams = $('teams').checked;
    publish();
    render();
  };
  $('duration').onchange = () => {
    state.minutes = Number($('duration').value);
    publish();
  };
  $('switch-team').onclick = () => {
    if (isHost) {
      me().team = 1 - me().team;
      publish();
      render();
    } else {
      link.send({ t: 'team', id: myId });
    }
  };
  $('my-marker').onclick = showMarker;
  $('marker-back').onclick = () => {
    phase = null;
    show('lobby');
    render();
  };
  $('share').onclick = async () => {
    const data = { title: 'Işın Avı', text: `Oda kodu: ${room}`, url: joinUrl() };
    if (navigator.share) return navigator.share(data).catch(() => {});
    await navigator.clipboard.writeText(data.url);
    toast('Bağlantı kopyalandı', 'good');
  };
  $('print').onclick = () => window.print();
  $('fire').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Device.unlockAudio();
    fire();
  });
  $('fire').addEventListener('contextmenu', (e) => e.preventDefault());

  // Ekrana kısa dokunuş da ateş eder; sürükleme ve iki parmakla yakınlaştırma etmez.
  const touches = new Map();
  let multi = false;
  $('play').addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, .zoom, #board, #down')) return;
    if (!touches.size) multi = false;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, at: performance.now() });
    if (touches.size > 1) multi = true;
  });
  const lift = (e) => {
    const start = touches.get(e.pointerId);
    touches.delete(e.pointerId);
    if (!start || multi || e.type === 'pointercancel') return;
    if (performance.now() - start.at > 450 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 18) return;
    Device.unlockAudio();
    fire();
  };
  window.addEventListener('pointerup', lift);
  window.addEventListener('pointercancel', lift);
  // iOS hareket iznini yalnızca dokunma sonrasında verir.
  $('play').addEventListener('click', () => Device.watchShake(reload));

  // Ekran kapanıp açılınca ya da internet dönünce bağlantı, kamera ve tanıma toparlanır.
  function recover() {
    if (document.hidden) return;
    link?.wake();
    if (link && !isHost) lastState = Date.now();
    if ($('play').classList.contains('active')) {
      openCamera();
      if (Vision.status() === 'failed') Vision.load();
    }
    if (link || training || human) Device.keepAwake();
  }
  document.addEventListener('visibilitychange', recover);
  window.addEventListener('online', recover);
  window.addEventListener('pageshow', recover);
  window.addEventListener('pagehide', saveSession);
  // Başka bir uygulama kamerayı alırsa geri alınır.
  setInterval(() => {
    if (!document.hidden && cameraOk && $('play').classList.contains('active') && !Device.cameraLive($('video'))) openCamera();
  }, 3000);
  $('train').onclick = $('train-again').onclick = startTraining;
  $('human').onclick = startHuman;
  $('result-home').onclick = () => show('home');
  const soundLabel = () => {
    $('sound').querySelector('span').textContent = Device.isMuted() ? 'Ses kapalı' : 'Ses açık';
    $('sound').classList.toggle('off', Device.isMuted());
  };
  const recoilLabel = () => {
    $('recoil').querySelector('span').textContent = calm ? 'Tepme kapalı' : 'Tepme açık';
    $('recoil').classList.toggle('off', calm);
    $('play').classList.toggle('calm', calm);
  };
  $('recoil').onclick = () => {
    calm = !calm;
    localStorage.setItem('recoil', calm ? '0' : '1');
    recoilLabel();
  };
  recoilLabel();
  $('sound').onclick = () => {
    Device.setMuted(!Device.isMuted());
    soundLabel();
  };
  soundLabel();
  // Hareket sensörü olmayan cihazda düğme doldurur.
  $('reload').onclick = () => (Device.canShake() ? toast('Doldurmak için telefonu salla') : reload());
  $('show-board').onclick = () => {
    $('board').hidden = !$('board').hidden;
    render();
  };
  $('quit').onclick = () => {
    if (human) {
      stopHuman();
      return show('home');
    }
    if (training) {
      stopTraining();
      return show('home');
    }
    if (confirm('Oyundan çıkılsın mı?')) leave();
  };
  if (invited) {
    $('join').classList.add('primary');
    $('create').classList.remove('primary');
  }

  // ---------- kurulum (PWA) ----------

  let installEvent = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    $('install').hidden = false;
  });
  $('install').onclick = async () => {
    await installEvent.prompt();
    $('install').hidden = true;
  };
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  $('ios-hint').hidden = standalone || !/iphone|ipad/i.test(navigator.userAgent);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

  aimLoop();

  // Yarım kalan oda varsa geri dön.
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION));
    if (saved && Date.now() - saved.at < 10 * 60 * 1000 && (!invited || invited === saved.room)) {
      $('name').value = saved.name;
      enter(saved.room, saved.host, saved);
    }
  } catch (e) {
    sessionStorage.removeItem(SESSION);
  }
})();
