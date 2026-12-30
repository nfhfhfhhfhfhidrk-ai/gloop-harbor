(function () {
  'use strict';

  const style = document.createElement('style');
  style.textContent = `
    #menu{position:fixed;inset:0;background:#0b1020cc;display:none;align-items:center;justify-content:center;z-index:10}
    #menu.open{display:flex}
    #panel{width:min(720px,calc(100% - 32px));max-height:calc(100% - 64px);overflow:auto;background:#1b263b;border:2px solid #4cc9f0;border-radius:16px;padding:18px;box-shadow:0 20px 60px #0008}
    #tabs{display:flex;gap:8px;margin-bottom:14px}
    #tabs button{padding:8px 12px}
    #tabs button.active{background:#4cc9f0}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
    .card{background:#14213d;border-radius:12px;padding:12px}
    .card strong{display:block;margin-bottom:6px}
    .card button{width:100%;margin-top:8px;padding:7px}
    #closeMenu{float:right}
    #toast{position:fixed;left:50%;bottom:72px;transform:translateX(-50%);background:#1b263bee;border:1px solid #4cc9f0;border-radius:10px;padding:10px 16px;opacity:0;transition:.2s;pointer-events:none}
    #toast.show{opacity:1}
  `;
  document.head.appendChild(style);

  const menu = document.createElement('div');
  menu.id = 'menu';
  menu.innerHTML = `<div id="panel"><button id="closeMenu">Close</button><h2>Gloop Harbor</h2><div id="tabs"><button data-tab="profile" class="active">Profile</button><button data-tab="inventory">Inventory</button><button data-tab="shop">Shop</button><button data-tab="rooms">Rooms</button></div><div id="content"></div></div>`;
  document.body.appendChild(menu);

  const toast = document.createElement('div');
  toast.id = 'toast';
  document.body.appendChild(toast);
  let toastTimer;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
  }

  let me = null, shop = null, socket = null, currentTab = 'profile';
  const content = menu.querySelector('#content');

  function send(m) { if (socket?.readyState === 1) socket.send(JSON.stringify(m)); }

  function render() {
    if (!me) return;
    if (currentTab === 'profile') {
      content.innerHTML = `<div class="grid">
        <div class="card"><strong>${escapeHTML(me.name)}</strong><div>Drops: ${me.drops}</div><div>Slots: ${me.inventory.length}/${me.slots}</div></div>
        <div class="card"><strong>Stats</strong><div>KOs: ${me.stats.kos}</div><div>Falls: ${me.stats.falls}</div><div>Made: ${me.stats.made}</div></div>
        <div class="card"><strong>Daily reward</strong><button id="daily">Claim 50 Drops</button></div>
        <div class="card"><strong>Inventory slots</strong><button id="slots">Buy 10 slots · 100 Drops</button></div>
      </div>`;
      content.querySelector('#daily').onclick = () => send({ t: 'daily' });
      content.querySelector('#slots').onclick = () => send({ t: 'buySlots' });
    } else if (currentTab === 'inventory') {
      content.innerHTML = `<div class="grid">${me.inventory.map(i => `<div class="card"><strong>${escapeHTML(i.name)}</strong><div>${escapeHTML(i.type)}</div><button data-spawn="${i.id}">Spawn</button><button data-wear="${i.id}">Wear</button><button data-discard="${i.id}">Delete</button></div>`).join('')}</div>`;
      content.querySelectorAll('[data-spawn]').forEach(b => b.onclick = () => { send({ t: 'spawn', invId: b.dataset.spawn, pos: [0, 1, -3] }); });
      content.querySelectorAll('[data-wear]').forEach(b => b.onclick = () => send({ t: 'wear', id: b.dataset.wear }));
      content.querySelectorAll('[data-discard]').forEach(b => b.onclick = () => send({ t: 'discard', id: b.dataset.discard }));
    } else if (currentTab === 'shop') {
      const items = shop?.catalog || [];
      content.innerHTML = `<div class="grid">${items.map(i => `<div class="card"><strong>${escapeHTML(i.name)}</strong><div>${i.price} Drops</div><button data-buy="${i.id}">Buy</button></div>`).join('')}</div>`;
      content.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => send({ t: 'buy', id: b.dataset.buy }));
    } else {
      content.innerHTML = `<div class="grid"><div class="card"><strong>Plaza</strong><button data-room="plaza">Join</button></div><div class="card"><strong>My Home</strong><button data-room="home">Join</button></div></div>`;
      content.querySelectorAll('[data-room]').forEach(b => b.onclick = () => send({ t: 'join', room: b.dataset.room }));
    }
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function open() { menu.classList.add('open'); render(); }
  function close() { menu.classList.remove('open'); }
  menu.querySelector('#closeMenu').onclick = close;
  document.querySelector('#menuBtn').onclick = open;
  menu.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
    currentTab = b.dataset.tab;
    menu.querySelectorAll('#tabs button').forEach(t => t.classList.toggle('active', t === b));
    if (currentTab === 'shop') send({ t: 'shop' });
    render();
  });

  window.GloopUI = {
    setSocket(ws) { socket = ws; },
    setMe(value) { me = value; render(); },
    setShop(value) { shop = value; if (currentTab === 'shop') render(); },
    open, close, toast: showToast
  };
})();
