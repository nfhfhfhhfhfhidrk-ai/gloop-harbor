(function () {
  'use strict';

  const canvas = document.querySelector('#c');
  const status = document.querySelector('#status');
  const vrButton = document.querySelector('#vr');
  let renderer;
  try {
    renderer = new GloopGL.Renderer(canvas);
  } catch (error) {
    status.textContent = error.message;
  }

  const local = {
    pos: [0, 1.7, 7],
    yaw: 0,
    pitch: 0,
    held: null,
    color: '#4cc9f0'
  };
  const keys = new Set();
  const players = new Map();
  const objects = new Map();
  let me = null, ws = null, myId = null, room = 'plaza';
  let dragging = false, lastX = 0, lastY = 0;

  function defaultAvatar(color) {
    return {
      type: 'avatar',
      name: 'Gloop',
      blobs: [{ c: color || '#4cc9f0', p: [-0.35,-0.35,0,0.35,-0.35,0,0,-0.1,0.35,-0.2,-0.75,0,0.2,-0.75,0] }]
    };
  }

  function send(message) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  function connect() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(protocol + '//' + location.host);
    GloopUI.setSocket(ws);
    ws.onopen = () => {
      const token = localStorage.getItem('gloop-token') || null;
      send({ t: 'hello', token, room });
    };
    ws.onmessage = event => {
      let message;
      try { message = JSON.parse(event.data); } catch (_) { return; }
      handleMessage(message);
    };
    ws.onclose = () => {
      status.textContent = 'Disconnected · retrying';
      setTimeout(connect, 1800);
    };
  }

  function handleMessage(message) {
    if (message.t === 'welcome') {
      localStorage.setItem('gloop-token', message.token);
      me = message.me;
      local.color = me.color;
      GloopUI.setMe(me);
      status.textContent = 'Plaza';
    } else if (message.t === 'me') {
      me = message.me;
      local.color = me.color;
      GloopUI.setMe(me);
    } else if (message.t === 'joined') {
      myId = message.id;
      room = message.room;
      status.textContent = room === 'home' ? 'My Home' : room[0].toUpperCase() + room.slice(1);
      players.clear();
      objects.clear();
      message.players.forEach(p => players.set(p.id, p));
      message.objects.forEach(o => objects.set(o.id, o));
    } else if (message.t === 'player') {
      players.set(message.p.id, message.p);
    } else if (message.t === 'left') {
      players.delete(message.id);
    } else if (message.t === 'pose') {
      const player = players.get(message.id);
      if (player) player.pose = message.pose;
    } else if (message.t === 'obj') {
      objects.set(message.o.id, message.o);
    } else if (message.t === 'move') {
      const object = objects.get(message.id);
      if (object) {
        object.pos = message.pos;
        object.q = message.q;
        object.held = message.held;
        object.hand = message.hand;
      }
    } else if (message.t === 'removed') {
      objects.delete(message.id);
    } else if (message.t === 'shop') {
      GloopUI.setShop({ catalog: message.catalog, market: message.market });
    } else if (message.t === 'toast') {
      GloopUI.toast(message.msg);
    } else if (message.t === 'hit') {
      GloopUI.toast(message.ko ? 'KO!' : 'Hit!');
    }
  }

  function updateMovement(dt) {
    const forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const side = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    if (forward || side) {
      const speed = (keys.has('ShiftLeft') ? 7 : 4) * dt;
      const sin = Math.sin(local.yaw), cos = Math.cos(local.yaw);
      local.pos[0] += (side * cos + forward * sin) * speed;
      local.pos[2] += (forward * cos - side * sin) * speed;
      local.pos[0] = Math.max(-24, Math.min(24, local.pos[0]));
      local.pos[2] = Math.max(-24, Math.min(24, local.pos[2]));
    }
  }

  function nearestObject() {
    let nearest = null, distance = 2.5;
    for (const object of objects.values()) {
      const d = Math.hypot(object.pos[0] - local.pos[0], object.pos[1] - local.pos[1], object.pos[2] - local.pos[2]);
      if (d < distance) { nearest = object; distance = d; }
    }
    return nearest;
  }

  function grabDrop() {
    if (local.held) {
      send({ t: 'move', id: local.held.id, pos: local.held.pos, q: local.held.q, held: null });
      local.held = null;
      return;
    }
    const object = nearestObject();
    if (!object) return;
    local.held = object;
    send({ t: 'move', id: object.id, pos: object.pos, q: object.q, held: 'r' });
  }

  function spawnStarter() {
    send({ t: 'spawn', item: { name: 'My Gloop', type: 'blob', r: 0,
      blobs: [{ c: local.color, p: [-0.5,-0.5,0,0.5,-0.5,0,0,0.5,0,0,-0.5,0.5] }] }, pos: [local.pos[0], 1, local.pos[2] - 2] });
  }

  window.addEventListener('keydown', event => {
    if (!event.repeat) {
      if (event.code === 'KeyM') GloopUI.open();
      if (event.code === 'KeyG') grabDrop();
      if (event.code === 'KeyT' && local.held) {
        const dir = [Math.sin(local.yaw), 0.2, Math.cos(local.yaw)];
        const pos = [local.pos[0] + dir[0] * 2, local.pos[1] + dir[1], local.pos[2] + dir[2] * 2];
        send({ t: 'move', id: local.held.id, pos, q: local.held.q, held: null });
        local.held = null;
      }
      if (event.code === 'KeyE') spawnStarter();
      if (event.code === 'KeyF') GloopUI.toast('Blob complete');
      if (event.code === 'KeyR' && local.held) send({ t: 'saveObj', id: local.held.id });
      if (event.code === 'KeyX' && local.held) { send({ t: 'remove', id: local.held.id }); local.held = null; }
      if (event.code === 'KeyZ') GloopUI.toast('Last blob undone');
      if (event.code === 'Space') GloopUI.toast('Jump');
    }
    keys.add(event.code);
  });
  window.addEventListener('keyup', event => keys.delete(event.code));

  canvas.addEventListener('pointerdown', event => {
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!dragging) return;
    local.yaw -= (event.clientX - lastX) * 0.004;
    local.pitch = Math.max(-1.2, Math.min(1.2, local.pitch - (event.clientY - lastY) * 0.004));
    lastX = event.clientX;
    lastY = event.clientY;
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });

  if (navigator.xr) {
    navigator.xr.isSessionSupported('immersive-vr').then(supported => {
      vrButton.disabled = !supported;
      vrButton.textContent = supported ? 'Enter VR' : 'VR unavailable';
    });
  } else {
    vrButton.textContent = 'VR unavailable';
  }

  let last = performance.now();
  let poseTimer = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    updateMovement(dt);
    poseTimer += dt;

    if (poseTimer > 0.1) {
      poseTimer = 0;
      send({ t: 'pose', pose: { pos: local.pos, yaw: local.yaw, head: [0, 0, 0], hq: [0, 0, 0, 1], l: [0, 0, 0], r: [0, 0, 0] } });
    }

    if (renderer) {
      const sin = Math.sin(local.yaw), cos = Math.cos(local.yaw);
      const target = [local.pos[0] + sin * 10, local.pos[1] + local.pitch * 5, local.pos[2] + cos * 10];
      renderer.begin();
      renderer.setCamera(local.pos, target);
      renderer.drawGround();

      for (const object of objects.values()) {
        renderer.drawItem(object.item, object.pos, object.q, 1);
      }

      for (const player of players.values()) {
        const pos = player.pose?.pos || [0, 1.7, -5];
        renderer.drawItem(player.avatar || defaultAvatar(player.color), pos, [0, 0, 0, 1], 0.8);
      }
      if (local.held) {
        const pos = [local.pos[0] + sin * 1.2, local.pos[1] - 0.2, local.pos[2] + cos * 1.2];
        renderer.drawItem(local.held.item, pos, local.held.q, 0.7);
      }
    }
    requestAnimationFrame(frame);
  }

  connect();
  requestAnimationFrame(frame);
})();
