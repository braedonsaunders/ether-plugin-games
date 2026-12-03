// EmulatorJS 4.2.3 input indices, keyed by the label shown on the pad.
const common = {Up:4, Down:5, Left:6, Right:7, Select:2, Start:3, A:8, B:0, X:9, Y:1, L:10, R:11};
const platform = {
  n64: {A:0, B:1, Z:12, "C Up":23, "C Down":22, "C Left":21, "C Right":20},
  md: {A:1, B:0, C:8, X:10, Y:9, Z:11, Mode:2},
  sms: {"1":0, "2":8, Pause:3},
  gg: {"1":0, "2":8},
  ps1: {Cross:0, Circle:8, Square:1, Triangle:9, L1:10, R1:11, L2:12, R2:13, L3:14, R3:15},
  pce: {I:8, II:0, Run:3},
  pcecd: {I:8, II:0, Run:3},
  atari2600: {Fire:0, Reset:3},
  atari5200: {Fire:0},
  atari7800: {"Fire 1":0, "Fire 2":8, Reset:9, Pause:3},
  jaguar: {C:1, Option:3, Pause:2},
  arcade: {A:0, B:8, C:1, D:9, E:10, F:11, Coin:2},
  mame2003plus: {A:0, B:8, C:1, D:9, E:10, F:11, Coin:2},
};
const owns = (object,key) => Object.prototype.hasOwnProperty.call(object,key);
const axis = {lx:[16,17], ly:[18,19], rx:[20,21], ry:[22,23]};

export function inputValues(descriptor, event) {
  if (event.type === "button" && typeof event.down === "boolean" &&
    descriptor.controller.buttons.includes(event.button)) {
    const mapping = platform[descriptor.system] || {};
    const index = owns(mapping,event.button) ? mapping[event.button] : common[event.button];
    if (!Number.isInteger(index)) return [];
    return [[index,event.down ? (index >= 16 ? 0x7fff : 1) : 0]];
  }
  if (event.type === "axis" && descriptor.controller.analog &&
    owns(axis,event.axis) && Number.isFinite(event.value) && Math.abs(event.value) <= 1) {
    const [positive,negative] = axis[event.axis];
    return [[positive,Math.round(Math.max(0,event.value)*0x7fff)],
      [negative,Math.round(Math.max(0,-event.value)*0x7fff)]];
  }
  return [];
}

// Keep a stalled upgrade from blocking later player commands.
function waitForRelay(socket) {
  return new Promise((resolve,reject)=>{
    function cleanup() {
      clearTimeout(timer);
      socket.removeEventListener("open",opened);
      socket.removeEventListener("error",failed);
      socket.removeEventListener("close",failed);
    }
    function opened() {
      cleanup();
      resolve();
    }
    function failed() {
      cleanup();
      reject(new Error("Controller relay unavailable."));
      if (socket.readyState<WebSocket.CLOSING) socket.close();
    }
    const timer=setTimeout(failed,5000);
    socket.addEventListener("open",opened);
    socket.addEventListener("error",failed);
    socket.addEventListener("close",failed);
  });
}

export function attachControllers({getDescriptor,getGameManager,emit}) {
  let connection = null;
  const slots = new Map();
  const reserved = new Set();

  function release(slot) {
    const active=slots.get(slot);
    if (!active) return;
    const manager=getGameManager();
    for (const index of active.values.keys()) manager?.simulateInput(slot-1,index,0);
    slots.delete(slot);
  }

  function received(event, source) {
    const descriptor=getDescriptor();
    if (!event || typeof event!=="object") return;
    const {slot,type}=event;
    if (!Number.isInteger(slot) || slot < 2 || slot > descriptor.controller.players) return;
    const active=slots.get(slot);
    if (type==="joined") {
      release(slot);
      reserved.delete(slot);
      slots.set(slot,{source,seq:0,values:new Map()});
      emit("controllerJoined",{slot});
      return;
    }
    if (type==="reserved" && source==="relay") {
      reserved.add(slot);
      emit("controllerReserved",{slot,url:event.url});
      return;
    }
    if (type==="left") {
      const pending = source==="relay" && reserved.delete(slot);
      if (active?.source===source) release(slot);
      if (pending || active?.source===source) emit("controllerLeft",{slot});
      return;
    }
    if (!active || active.source!==source) return;
    if (!Number.isSafeInteger(event.seq) || event.seq<=active.seq) return;
    active.seq=event.seq;
    const manager=getGameManager();
    if (!manager) return;
    for (const [index,value] of inputValues(descriptor,event)) {
      if (value) active.values.set(index,value);
      else active.values.delete(index);
      manager.simulateInput(slot-1,index,value);
    }
  }

  function disconnect() {
    for (const slot of reserved) emit("controllerLeft",{slot});
    reserved.clear();
    for (const [slot,active] of slots) {
      if (active.source==="relay") {
        release(slot);
        emit("controllerLeft",{slot});
      }
    }
  }

  function relay() {
    if (connection && connection.readyState < WebSocket.CLOSING) return connection;
    const endpoint=new URL("../controllers/socket",getDescriptor().runtime.playerUrl);
    endpoint.protocol=endpoint.protocol==="https:" ? "wss:" : "ws:";
    const socket=new WebSocket(endpoint);
    connection=socket;
    socket.addEventListener("message",e=>{
      if (socket!==connection) return;
      let event;
      try {event=JSON.parse(e.data);} catch {return;}
      received(event,"relay");
    });
    socket.addEventListener("close",()=>{
      if (socket!==connection) return;
      connection=null;
      disconnect();
    });
    return socket;
  }

  function inject(event) {
    received(event,"lan");
  }

  function clearSlot(slot) {
    if (!Number.isInteger(slot) || !slots.has(slot)) return;
    release(slot);
    emit("controllerLeft",{slot});
  }

  async function command(type,payload) {
    if (type==="controllerInput") {inject(payload);return;}
    if (type!=="reserveController" && type!=="revokeController") throw new Error("Unknown controller command.");
    const slot=payload?.slot;
    if (!Number.isInteger(slot)||slot<2||slot>getDescriptor().controller.players) throw new Error("Invalid controller slot.");
    const socket=relay();
    if (socket.readyState===WebSocket.CONNECTING) await waitForRelay(socket);
    if (socket.readyState!==WebSocket.OPEN) throw new Error("Controller relay unavailable.");
    socket.send(JSON.stringify({type:type==="reserveController" ? "reserve" : "revoke",slot}));
  }

  function renew() {
    const previous=connection;
    connection=null;
    previous?.close();
    disconnect();
  }

  function close() {
    renew();
    for (const slot of slots.keys()) {
      release(slot);
      emit("controllerLeft",{slot});
    }
  }

  return {command, inject, clearSlot, renew, close};
}
