// Oda iletişimi (yıldız düzeni: herkes yalnızca oda sahibiyle konuşur).
// Önce doğrudan bağlantı (WebRTC/PeerJS); olmazsa yedek aktarma sunucusu (relay.js).
(function () {
  'use strict';

  const prefix = 'isinavi-v1-';
  const DIRECT_MS = 8000; // doğrudan bağlantıya tanınan süre
  const RELAY_MS = 10000;
  const SILENT_MS = 8000; // oda sahibi 2 sn'de bir yayın yapar; bu kadar sessizlik kopma sayılır
  // Denemek için: adrese &aktarma=1 eklenirse doğrudan bağlantı atlanır.
  const relayOnly = () => new URLSearchParams(location.search).get('aktarma') === '1';

  // ---------- oda sahibi ----------
  async function host(room, onMessage, { resume = false } = {}) {
    const { topic, key } = await Relay.secrets(room);
    return new Promise((resolve, reject) => {
      const links = new Set();
      let peer = null;
      let done = false;
      let closed = false;
      let queue = Promise.resolve();
      let sending = Promise.resolve();

      const relays = Relay.SERVERS.map((url) => {
        const relay = { heard: 0 };
        relay.client = Relay.client(url, topic + '/up', (data) => {
          queue = queue.then(() => Relay.open(key, data)).then((m) => {
            if (closed) return;
            relay.heard = Date.now();
            if (m.t === 'hello') return publish(relay, { t: 'welcome', to: m.to });
            onMessage(m);
          }).catch((e) => console.warn(e)); // başka bir oyunun ya da bozuk mesaj
        }, () => setTimeout(ready, 1500)); // doğrudan yola öncelik
        return relay;
      });

      function publish(relay, message) {
        sending = sending.then(() => Relay.seal(key, message)).then((data) => relay.client.publish(topic + '/down', data)).catch((e) => console.warn(e));
      }

      function listen() {
        if (closed || relayOnly()) return;
        const current = (peer = new Peer(prefix + room));
        current.on('open', ready);
        current.on('connection', (c) => {
          c.heard = Date.now();
          c.on('open', () => links.add(c));
          c.on('data', (m) => {
            c.heard = Date.now();
            onMessage(m);
          });
          c.on('close', () => links.delete(c));
          c.on('error', () => links.delete(c));
        });
        current.on('error', (e) => {
          if (e.type !== 'unavailable-id') return;
          if (!done && !resume) return finish(new Error('taken'));
          current.destroy(); // eski kayıt düşene kadar tekrar denenir
        });
      }

      // Buluşma sunucusundan düşülürse odaya yeni oyuncu girebilsin diye geri bağlanılır.
      const guard = setInterval(() => {
        if (relayOnly()) return;
        if (!peer || peer.destroyed) listen();
        else if (peer.disconnected) peer.reconnect();
        for (const c of links) {
          if (Date.now() - c.heard > 30000) {
            links.delete(c);
            c.close();
          }
        }
      }, 3000);

      const timer = setTimeout(() => finish(new Error('network')), 15000);

      function shutdown() {
        closed = true;
        clearInterval(guard);
        clearTimeout(timer);
        if (peer) peer.destroy();
        relays.forEach((r) => r.client.close());
      }

      function finish(error) {
        if (done) return;
        done = true;
        shutdown();
        reject(error);
      }

      function ready() {
        if (done || closed) return;
        done = true;
        clearTimeout(timer);
        resolve({
          send(m) {
            links.forEach((c) => {
              if (!c.open) return;
              try { c.send(m); } catch (e) { links.delete(c); }
            });
            // Yalnızca üzerinden oyuncu duyulan aktarma sunucusuna yayın yapılır.
            relays.forEach((r) => Date.now() - r.heard < 45000 && publish(r, m));
            return true;
          },
          wake() {
            if (peer && !peer.destroyed && peer.disconnected) peer.reconnect();
            relays.forEach((r) => r.client.wake());
          },
          mode: () => 'host',
          close: () => setTimeout(shutdown, 400),
        });
      }

      listen();
    });
  }

  // ---------- katılan oyuncu ----------

  // Doğrudan bağlantı denemesi.
  function direct(room, onData, onDrop) {
    return new Promise((resolve, reject) => {
      if (relayOnly()) return reject(new Error('network'));
      const peer = new Peer();
      let done = false;
      const fail = (reason) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        peer.destroy();
        reject(new Error(reason));
      };
      const timer = setTimeout(() => fail('network'), DIRECT_MS);
      peer.once('open', () => {
        const c = peer.connect(prefix + room, { reliable: true });
        c.on('data', onData);
        c.on('close', () => done && onDrop());
        c.on('error', () => (done ? onDrop() : fail('network')));
        c.on('open', () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({
            mode: 'direct',
            send: (m) => {
              if (!c.open) return false;
              c.send(m);
              return true;
            },
            close: () => peer.destroy(),
          });
        });
      });
      peer.on('error', (e) => fail(e.type === 'peer-unavailable' ? 'missing' : 'network'));
    });
  }

  // Yedek yol denemesi: sunucuların hepsi aynı anda denenir, ilk yanıt veren kullanılır.
  async function relayed(room, onData) {
    const { topic, key } = await Relay.secrets(room);
    const me = Math.random().toString(36).slice(2, 10);
    return new Promise((resolve, reject) => {
      let chosen = null;
      let reached = false;
      let queue = Promise.resolve();
      let sending = Promise.resolve();
      const clients = [];

      function publish(c, message) {
        sending = sending.then(() => Relay.seal(key, message)).then((data) => c.publish(topic + '/up', data)).catch((e) => console.warn(e));
      }

      const timer = setTimeout(() => {
        clearInterval(hello);
        clients.forEach((c) => c.close());
        reject(new Error(reached ? 'missing' : 'network'));
      }, RELAY_MS);

      const hello = setInterval(() => clients.forEach((c) => c.up() && publish(c, { t: 'hello', to: me })), 1500);

      for (const url of Relay.SERVERS) {
        const c = Relay.client(url, topic + '/down', (data) => {
          if (chosen && chosen !== c) return;
          queue = queue.then(() => Relay.open(key, data)).then((m) => {
            if (m.t !== 'welcome') {
              if (chosen === c) onData(m);
              return;
            }
            if (chosen || m.to !== me) return;
            chosen = c;
            clearTimeout(timer);
            clearInterval(hello);
            clients.forEach((other) => other !== c && other.close());
            resolve({
              mode: 'relay',
              send: (msg) => {
                if (!c.up()) return false;
                publish(c, msg);
                return true;
              },
              wake: () => c.wake(),
              close: () => c.close(),
            });
          }).catch((e) => console.warn(e));
        }, () => {
          reached = true;
          publish(c, { t: 'hello', to: me });
        });
        clients.push(c);
      }
    });
  }

  async function reach(room, onData, onDrop) {
    let first;
    try {
      return await direct(room, onData, onDrop);
    } catch (e) {
      first = e;
    }
    try {
      return await relayed(room, onData);
    } catch (e) {
      throw new Error(first.message === 'missing' || e.message === 'missing' ? 'missing' : 'network');
    }
  }

  async function guest(room, onMessage) {
    let current = null;
    let heard = Date.now();
    let closed = false;
    let connecting = false;
    let generation = 0;

    async function open() {
      const mine = ++generation;
      let dropped = false;
      const transport = await reach(room,
        (m) => {
          if (mine !== generation || closed) return;
          heard = Date.now();
          onMessage(m);
        },
        () => {
          dropped = true;
          if (mine === generation && current) current.dropped = true;
        });
      if (closed) return transport.close();
      transport.dropped = dropped;
      current = transport;
      heard = Date.now();
    }

    async function again() {
      if (connecting || closed) return;
      connecting = true;
      if (current) current.close();
      current = null;
      try {
        await open();
      } catch (e) {
        // bekçi birazdan yine dener
      }
      connecting = false;
    }

    await open();
    const guard = setInterval(() => {
      if (!current || current.dropped || Date.now() - heard > SILENT_MS) again();
    }, 1500);

    return {
      send: (m) => Boolean(current && current.send(m)),
      mode: () => current?.mode || 'none',
      // Ekran açılınca ya da internet dönünce beklemeden yokla.
      wake() {
        if (current?.wake) current.wake();
        if (Date.now() - heard > 4000) again();
      },
      close() {
        closed = true;
        generation++;
        clearInterval(guard);
        const old = current;
        if (old) setTimeout(() => old.close(), 300);
      },
    };
  }

  // Bağlanılamayınca hangi yolun kapalı olduğunu söyler (ekran görüntüsünden teşhis için).
  async function diagnose() {
    const check = (start) => new Promise((resolve) => {
      let stop = () => {};
      const done = (ok) => {
        clearTimeout(timer);
        stop();
        resolve(ok ? '✓' : '✗');
      };
      const timer = setTimeout(() => done(false), 6000);
      try {
        stop = start(done);
      } catch (e) {
        done(false);
      }
    });
    const results = await Promise.all([
      check((done) => {
        const peer = new Peer();
        peer.on('open', () => done(true));
        peer.on('error', () => done(false));
        return () => peer.destroy();
      }),
      ...Relay.SERVERS.map((url) => check((done) => {
        const c = Relay.client(url, 'isinavi/test', () => {}, () => done(true));
        return () => c.close();
      })),
    ]);
    return ['buluşma', 'yedek1', 'yedek2', 'yedek3'].map((name, i) => name + ' ' + results[i]).join(' · ');
  }

  window.Net = { diagnose, join: (room, onMessage, isHost, options) => (isHost ? host(room, onMessage, options) : guest(room, onMessage)) };
})();
