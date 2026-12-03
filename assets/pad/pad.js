(() => {
  const status = document.getElementById("status");
  const player = document.getElementById("player");
  const root = document.getElementById("controller");
  const endpoint = new URL("socket", location.href);
  endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(endpoint);
  const pointers = new Map();
  const pressed = new Map();
  let seq = 0;
  function send(input) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ...input, seq: ++seq }));
  }
  function release(pointer) {
    const clear = pointers.get(pointer);
    if (!clear) return;
    pointers.delete(pointer);
    clear();
  }
  function button(label, zone) {
    const symbols = {Up:"↑", Down:"↓", Left:"←", Right:"→"};
    const el = document.createElement("button");
    el.type = "button";
    el.dataset.name = label;
    el.textContent = symbols[label] || label;
    el.setAttribute("aria-label", label);
    el.setAttribute("aria-pressed", "false");
    el.addEventListener("pointerdown", event => {
      event.preventDefault();
      if (pointers.has(event.pointerId)) return;
      el.setPointerCapture(event.pointerId);
      const count = pressed.get(label) || 0;
      pressed.set(label, count + 1);
      if (!count) {
        send({type:"button",button:label,down:true});
        navigator.vibrate?.(12);
        el.setAttribute("aria-pressed", "true");
      }
      pointers.set(event.pointerId, () => {
        const remaining = (pressed.get(label) || 1) - 1;
        pressed.set(label, remaining);
        if (!remaining) {
          send({type:"button",button:label,down:false});
          el.setAttribute("aria-pressed", "false");
        }
      });
    });
    zone.append(el);
  }
  function stick(side, zone) {
    const el = document.createElement("div");
    const nub = document.createElement("i");
    el.className = "stick";
    el.setAttribute("aria-label", side === "l" ? "Left stick" : "Right stick");
    el.append(nub);
    let active = null;
    let latest = null;
    let scheduled = 0;
    function move(event) {
      const bounds = el.getBoundingClientRect();
      const x = (event.clientX - bounds.left - bounds.width / 2) / (bounds.width / 2);
      const y = (event.clientY - bounds.top - bounds.height / 2) / (bounds.height / 2);
      const scale = Math.max(1, Math.hypot(x, y));
      latest = [x / scale, y / scale];
      if (!scheduled) scheduled = requestAnimationFrame(() => {
        scheduled = 0;
        if (active !== null && latest) axes(...latest);
      });
    }
    function axes(x, y) {
      nub.style.left = (50 + 30 * x) + "%";
      nub.style.top = (50 + 30 * y) + "%";
      send({type:"axis",axis:side+"x",value:x});
      send({type:"axis",axis:side+"y",value:y});
    }
    el.addEventListener("pointerdown", event => {
      if (active !== null) return;
      active = event.pointerId;
      el.setPointerCapture(active);
      pointers.set(active, () => {
        active = null;
        latest = null;
        axes(0, 0);
      });
      move(event);
    });
    el.addEventListener("pointermove", event => { if (active === event.pointerId) move(event); });
    zone.append(el);
  }
  function layout(config) {
    const left = document.createElement("section");
    const center = document.createElement("section");
    const right = document.createElement("section");
    const dpad = document.createElement("div");
    left.className = right.className = "zone";
    center.className = "zone utility";
    dpad.className = "dpad";
    left.append(dpad);
    for (const label of config.buttons) {
      let zone = right;
      if (["Up","Down","Left","Right"].includes(label)) zone = dpad;
      else if (["Start","Select","Coin","Mode","Run","Pause","Reset","Option"].includes(label)) zone = center;
      button(label, zone);
    }
    if (config.analog) {
      stick("l", left);
      stick("r", right);
    }
    root.replaceChildren(left, center, right);
  }
  for (const event of ["pointerup","pointercancel","lostpointercapture"]) {
    document.addEventListener(event, e => release(e.pointerId));
  }
  function clear() { for (const id of pointers.keys()) release(id); }
  addEventListener("blur", clear);
  addEventListener("pagehide", () => { clear(); socket.close(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) clear(); });
  document.addEventListener("contextmenu", event => event.preventDefault());
  socket.addEventListener("message", event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    const configuration = message.configuration ?? message.controller;
    if (message.type === "joined" && Array.isArray(configuration?.buttons)) {
      layout(configuration);
      player.textContent = "Player " + message.slot;
      status.textContent = "Connected";
    } else if (message.type === "haptic" && Number.isFinite(message.durationMs)) {
      navigator.vibrate?.(Math.max(0, Math.min(100, message.durationMs)));
    }
  });
  socket.addEventListener("close", () => {
    clear();
    status.textContent = "Disconnected. Scan a new code to join.";
    root.replaceChildren();
  });
})();
