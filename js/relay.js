// Yedek yol: doğrudan bağlantı kurulamayan ağlarda mesajlar herkese açık bir
// MQTT sunucusu üzerinden (WebSocket) taşınır. İçerik oda koduyla şifrelenir.
(function () {
  'use strict';

  // İlki 443 portunda: şirket ve bazı mobil filtreler diğer portları kesiyor.
  // Buradaki kullanıcı adı ve parola, sunucunun herkese açık deneme bilgileridir.
  const SERVERS = ['wss://public.cloud.shiftr.io:443', 'wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const LOGINS = { 'wss://public.cloud.shiftr.io:443': ['public', 'public'] };
  const text = new TextEncoder();

  // Oda kodundan konu adı ve anahtar üretilir.
  async function secrets(room) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode('isinavi|' + room)));
    const topic = 'isinavi/v2/' + Array.from(hash.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
    const base = await crypto.subtle.importKey('raw', text.encode(room), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: text.encode('isinavi'), iterations: 100000 },
      base, { name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt']);
    return { topic, key };
  }

  async function seal(key, message) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(message))));
    const out = new Uint8Array(12 + body.length);
    out.set(iv);
    out.set(body, 12);
    return out;
  }

  async function open(key, data) {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  // ---- küçük MQTT 3.1.1 istemcisi ----
  const field = (value) => {
    const bytes = typeof value === 'string' ? text.encode(value) : value;
    return [bytes.length >> 8, bytes.length & 255, ...bytes];
  };

  function packet(type, body) {
    const head = [type];
    let n = body.length;
    do {
      head.push((n % 128) | (n > 127 ? 128 : 0));
      n = Math.floor(n / 128);
    } while (n);
    const out = new Uint8Array(head.length + body.length);
    out.set(head);
    out.set(body, head.length);
    return out;
  }

  // Bir sunucuya bağlanır, bir konuyu dinler; koparsa kendisi yeniden bağlanır.
  function client(url, listen, onData, onUp) {
    let socket = null;
    let buffer = new Uint8Array(0);
    let up = false;
    let closed = false;
    let heard = 0;
    let retry = 0;
    let wait = 1000;

    function connect() {
      clearTimeout(retry);
      if (closed) return;
      const ws = (socket = new WebSocket(url, 'mqtt'));
      ws.binaryType = 'arraybuffer';
      buffer = new Uint8Array(0);
      heard = Date.now();
      ws.onopen = () => {
        const id = 'ia' + Math.random().toString(36).slice(2, 12);
        const login = LOGINS[url];
        ws.send(packet(0x10, [...field('MQTT'), 4, login ? 0xc2 : 2, 0, 30, ...field(id),
          ...(login ? [...field(login[0]), ...field(login[1])] : [])]));
      };
      ws.onmessage = (e) => ws === socket && read(new Uint8Array(e.data));
      ws.onclose = () => ws === socket && drop();
    }

    function drop() {
      up = false;
      const old = socket;
      socket = null;
      if (old) {
        old.onclose = old.onmessage = old.onopen = null;
        old.close();
      }
      if (closed) return;
      clearTimeout(retry);
      retry = setTimeout(connect, wait);
      wait = Math.min(8000, wait * 2);
    }

    function read(chunk) {
      heard = Date.now();
      const joined = new Uint8Array(buffer.length + chunk.length);
      joined.set(buffer);
      joined.set(chunk, buffer.length);
      buffer = joined;
      for (;;) {
        let length = 0, scale = 1, at = 1, byte;
        do {
          if (at >= buffer.length) return;
          byte = buffer[at++];
          length += (byte & 127) * scale;
          scale *= 128;
        } while (byte & 128);
        if (buffer.length < at + length) return;
        const type = buffer[0] >> 4;
        const body = buffer.slice(at, at + length);
        buffer = buffer.slice(at + length);
        if (type === 2) {
          if (body[1] !== 0) return drop();
          socket.send(packet(0x82, [0, 1, ...field(listen), 0]));
        } else if (type === 9) {
          up = true;
          wait = 1000;
          onUp();
        } else if (type === 3) {
          onData(body.slice(2 + (body[0] << 8) + body[1]));
        }
        if (!socket) return;
      }
    }

    const beat = setInterval(() => {
      if (!socket) return;
      if (Date.now() - heard > 40000) return drop(); // ses yok: hat ölmüş
      if (up) socket.send(new Uint8Array([0xc0, 0]));
    }, 12000);

    connect();
    return {
      up: () => up,
      publish(topic, payload) {
        if (!up || socket.readyState !== 1) return false;
        const head = field(topic);
        const body = new Uint8Array(head.length + payload.length);
        body.set(head);
        body.set(payload, head.length);
        socket.send(packet(0x30, body));
        return true;
      },
      wake() {
        if (!up) {
          wait = 1000;
          drop();
          clearTimeout(retry);
          connect();
        }
      },
      close() {
        closed = true;
        clearInterval(beat);
        clearTimeout(retry);
        drop();
      },
    };
  }

  window.Relay = { SERVERS, secrets, seal, open, client };
})();
