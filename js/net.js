// Oda iletişimi: WebRTC (PeerJS). Telefonlar oda sahibine doğrudan bağlanır (yıldız düzeni).
// PeerJS'in herkese açık sunucusu yalnızca telefonları buluşturmak için kullanılır.
(function () {
  'use strict';

  const prefix = 'isinavi-v1-';

  function fail(peer, reject, reason) {
    peer.destroy();
    reject(new Error(reason));
  }

  // Oda sahibi: gönderilen mesaj bağlı herkese gider.
  function host(room, onMessage) {
    return new Promise((resolve, reject) => {
      const peer = new Peer(prefix + room);
      const links = new Set();
      let open = false;
      const timer = setTimeout(() => fail(peer, reject, 'network'), 12000);

      peer.on('open', () => {
        if (open) return;
        open = true;
        clearTimeout(timer);
        resolve({
          send: (m) => links.forEach((c) => c.open && c.send(m)),
          close: () => setTimeout(() => peer.destroy(), 200),
        });
      });
      peer.on('connection', (c) => {
        c.on('open', () => links.add(c));
        c.on('data', onMessage);
        c.on('close', () => links.delete(c));
      });
      // Buluşma sunucusundan düşersek yeni oyuncular katılabilsin diye geri bağlan.
      peer.on('disconnected', () => setTimeout(() => !peer.destroyed && peer.reconnect(), 1000));
      peer.on('error', (e) => {
        if (open) return;
        clearTimeout(timer);
        fail(peer, reject, e.type === 'unavailable-id' ? 'taken' : 'network');
      });
    });
  }

  // Katılan oyuncu: yalnızca oda sahibiyle konuşur, koparsa yeniden bağlanır.
  function guest(room, onMessage) {
    return new Promise((resolve, reject) => {
      const peer = new Peer();
      let conn = null;
      let open = false;
      let closed = false;
      const timer = setTimeout(() => fail(peer, reject, 'network'), 12000);

      function connect() {
        const c = (conn = peer.connect(prefix + room, { reliable: true }));
        c.on('data', onMessage);
        c.on('close', () => setTimeout(() => !closed && !peer.destroyed && conn === c && connect(), 1000));
        c.on('open', () => {
          if (open) return;
          open = true;
          clearTimeout(timer);
          resolve({
            send: (m) => conn.open && conn.send(m),
            close: () => {
              closed = true;
              setTimeout(() => peer.destroy(), 200);
            },
          });
        });
      }

      peer.once('open', connect);
      peer.on('disconnected', () => setTimeout(() => !peer.destroyed && peer.reconnect(), 1000));
      peer.on('error', (e) => {
        if (open) return;
        clearTimeout(timer);
        fail(peer, reject, e.type === 'peer-unavailable' ? 'missing' : 'network');
      });
    });
  }

  window.Net = { join: (room, onMessage, isHost) => (isHost ? host : guest)(room, onMessage) };
})();
