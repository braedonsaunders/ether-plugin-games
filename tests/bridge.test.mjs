import assert from 'node:assert/strict';
import { test } from 'node:test';

const nonce = 'a'.repeat(32);
const parentOrigin = 'https://client.example';
const protocol = 'ether.clientLaunch';

async function player(t, framed, handleFetch, resume, prefetchOnly, loadROM = false, {
  webKitCore, touchPoints = 0, isSafari = !!webKitCore, moduleFailure, cartridgeFailure,
} = {}) {
  const outbound = [];
  const inputs = [];
  const requests = [];
  const listeners = new Map();
  const intervals = new Map();
  const surface = {id: "player", style: {}};
  const restored = [];
  const mounted = [];
  let frameCount = 4;
  let canAdvance = !webKitCore;
  const audioContext = {
    state: webKitCore ? 'suspended' : 'running',
    async resume() { this.state = 'running'; canAdvance = true; },
  };
  let state = new Uint8Array([1]);
  const manager = {
    getSaveFile: () => Uint8Array.of(1),
    getState: () => state,
    getFrameNum: () => canAdvance ? (frameCount += 2) : frameCount,
    loadState(bytes) { restored.push({ bytes, visibility: surface.style.visibility }); },
    simulateInput: (...input) => inputs.push(input),
  };
  const shoulder = {
    style: {},
    getBoundingClientRect: () => ({left: 348, top: 12, width: 42, height: 42}),
  };
  const canvasStyle = new Map();
  const canvasClass = new Set();
  const touchClass = new Set();
  const emulator = {
    gameManager: manager,
    canvas: { width:160, height:144, style:{setProperty:(key, value) => canvasStyle.set(key, value)}, classList:{add:value => canvasClass.add(value)}, addEventListener() {} },
    isSafari,
    Module: {AL:{currentCtx: webKitCore === 'gambatte'
      ? {sources:[{gain:{context:audioContext}}]} : {audioCtx:audioContext, sources:[]}}},
    virtualGamepad: {addEventListener() {},style:{setProperty() {}},classList:{add:value => touchClass.add(value)},children: [{children: [shoulder]}]},
    startGameError() {},
    downloadFile() { throw new Error("Expected the scoped ROM reader"); },
    initModule() {
      if (moduleFailure) void window.EJS_Runtime().catch(() => emulator.startGameError('Failed to start game'));
    },
    startGame() {
      if (moduleFailure) { emulator.initModule(); return; }
      if (cartridgeFailure) {
        try { emulator.Module.callMain(); }
        catch { emulator.startGameError('Failed to start game'); }
        return;
      }
      window.EJS_onGameStart();
    },
    pause() {},
    play() {},
    setVolume(value) { assert.equal(value, 0); },
  };
  const postMessage = (raw, origin) => {
    outbound.push(JSON.parse(raw));
    assert.equal(origin, framed ? parentOrigin : '*');
  };
  const fetch = async (url, options) => {
    requests.push([url, options]);
    if (handleFetch) return handleFetch(url, options);
    return options.method === 'PUT'
      ? new Response(null, { status: 204, headers: { ETag: '"saved"' } })
      : new Response(null, { status: 404 });
  };
  const launch = {
    titleId: 'fixture', name: 'Fixture', system: 'n64', bios: [],
    core: webKitCore || 'mupen64plus_next',
    romUrl: 'https://ether.example/launch/rom/fixture.bin',
    runtime: { playerUrl: 'https://ether.example/launch/player/', loaderUrl: 'https://ether.example/loader.js' },
    saves: {
      sramUrl: 'https://ether.example/sram',
      statesUrl: 'https://ether.example/states',
      stateUrlTemplate: 'https://ether.example/states/{slot}',
      compatibilityKey: 'fixture', firstSlot: 1, lastSlot: 2,
    },
    controller: { players: 4, buttons: ['A'] },
    resume, prefetchOnly,
  };
  const window = {
    ETHER_LAUNCH: launch, ETHER_PARENT_ORIGIN: parentOrigin,
    EJS_emulator: emulator, EJS_GameManager: class {}, EJS_COMPRESSION: class {},
    postMessage, fetch, innerWidth: 400, innerHeight: 220,
    requestAnimationFrame: callback => {
      setImmediate(callback);
      return 1;
    },
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  if (moduleFailure) window.EJS_Runtime = async () => { throw moduleFailure; };
  if (cartridgeFailure) emulator.Module.callMain = () => { throw cartridgeFailure; };
  const parent = framed ? { postMessage } : window;
  let starts = 0;
  const styles = [];
  const startButton = { click: async () => {
    starts++;
    if (loadROM) {
      const result = await emulator.downloadFile(launch.romUrl, null, true, {method:'GET', responseType:'arraybuffer'});
      if (result === -1) { emulator.startGameError(); return; }
    }
    emulator.startGame();
  } };
  const document = {
    documentElement: { style: {}, getBoundingClientRect() {} }, body: { style: {}, append(node) { mounted.push(node); } },
    getElementById: id => id === 'player' ? surface : null,
    createElement: name => {
      const events = new Map();
      return {name, style:{}, events, getBoundingClientRect:()=>({left:0,top:0,width:0,height:0}), append() {}, remove() {}, setAttribute() {},
        addEventListener: (type, callback) => events.set(type, callback),
        getBoundingClientRect: () => ({width:0,height:0})};
    },
    head: { append: element => {
      if (element.name === 'style') styles.push(element.textContent);
      if (element.name === 'script') {
        // The pinned loader polls during construction, before its ready event.
        assert.deepEqual(navigator.getGamepads(), []);
        queueMicrotask(() => window.EJS_ready());
      }
    } },
    querySelector: () => startButton,
  };
  for (const [key, value] of Object.entries({
    window, parent, document, fetch,
    navigator: { maxTouchPoints: touchPoints, getGamepads() { throw new DOMException('Denied by embedder', 'SecurityError'); } },
    setInterval: (callback, delay) => { intervals.set(delay, callback); return delay; },
    clearInterval: delay => { intervals.delete(delay); },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  await import('../assets/player.mjs?case=' + encodeURIComponent(t.name));
  const send = (data, {source = parent, origin = parentOrigin} = {}) => {
    listeners.get('message')({source, origin, data: JSON.stringify({protocol, version: 1, nonce, ...data})});
  };
  const settle = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  return { outbound, inputs, requests, launch, send, settle, shoulder, styles, surface, restored, intervals, mounted,
    loaderOptions: () => window.EJS_defaultOptions, canvasStyle, canvasClass, touchClass,
    startCount: () => starts, keyEvent: (type, event) => listeners.get(type)(event),
    setState: bytes => { state = bytes; } };
}

test('framed launch validates its parent and starts without a second gesture', async t => {
  const { outbound, inputs, send, settle, startCount, styles, keyEvent } = await player(t, true);
  assert.deepEqual(outbound.map(event => event.type), ['hello']);
  send({type: 'init', id: 'wrong-origin'}, {origin: 'https://wrong.example'});
  send({type: 'init', id: 'wrong-source'}, {source: {}});
  await settle();
  assert.deepEqual(outbound.map(event => event.type), ['hello']);
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  assert.equal(startCount(), 1);
  assert(styles.some(style => style.includes('.ejs_start_button { display: none')));
  assert(styles.some(style => style.includes('.ejs_menu_bar, .ejs_virtualGamepad_open { display: none')));
  assert.deepEqual(outbound.map(event => event.type), ['hello', 'startupProgress', 'controls', 'startupProgress', 'ack', 'ready']);
  assert.deepEqual(outbound.filter(event => event.type === 'startupProgress').map(event => event.payload.phase), ['loading', 'starting']);
  assert(outbound.find(event => event.type === 'controls').payload.keyboard.some(binding => binding.code === 'KeyZ'));
  assert.deepEqual(outbound.slice(-2).map(event => [event.type, event.id]), [['ack', 'init'], ['ready', undefined]]);
  const button = {slot: 1, type: 'standardButton', index: 0, down: true};
  send({type: 'controllerInput', nonce: 'b'.repeat(32), payload: button});
  send({type: 'controllerInput', id: 'not-an-input', payload: button});
  send({type: 'controllerInput', payload: button});
  assert.deepEqual(inputs, [[0, 0, 1]]);
  keyEvent('keydown', {type: 'keydown', code: 'KeyZ', preventDefault() {}, stopImmediatePropagation() {}});
  keyEvent('blur');
  send({type: 'controllerInput', payload: {slot: 1, type: 'key', code: 'KeyX', down: true}});
  send({type: 'controllerInput', payload: {slot: 1, type: 'key', code: 'KeyX', down: false}});
  assert.deepEqual(inputs.slice(-4), [[0, 0, 1], [0, 0, 0], [0, 8, 1], [0, 8, 0]]);
  keyEvent('keydown', {type: 'keydown', code: 'Escape', preventDefault() {}, stopImmediatePropagation() {}});
  assert.equal(outbound.at(-1).type, 'menu');
  assert.equal(outbound.at(-1).nonce, nonce);
});

test('layout is nonce-bound, id-less, silent and replaces the initial reservations', async t => {
  const { outbound, send, settle, shoulder } = await player(t, true);
  const reserved = [{x: 345, y: 0, width: 55, height: 63}];
  send({type: 'init', id: 'init', payload: {muted: true, reserved}});
  await settle();
  const firstPlacement = shoulder.style.translate;
  assert(firstPlacement);

  const clear = {type: 'layout', payload: {reserved: []}};
  const messageCount = outbound.length;
  send({...clear, nonce: 'b'.repeat(32)});
  send({...clear, id: 'unexpected'});
  send(clear, {source: {}});
  await settle();
  assert.equal(shoulder.style.translate, firstPlacement);
  send({type: 'layout', payload: {reserved: [{x: 0, y: 0, width: 80, height: 80}]}});
  await settle();
  assert.equal(shoulder.style.translate, undefined);
  send({type: 'layout', payload: {reserved}});
  await settle();
  assert.equal(shoulder.style.translate, firstPlacement);
  send(clear);
  await settle();
  assert.equal(shoulder.style.translate, undefined);
  assert.equal(outbound.length, messageCount);
});

test('top-level launch exchanges postMessage commands, renews and closes inputs in the background', async t => {
  const { outbound, inputs, requests, launch, send, settle } = await player(t, false);
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  assert.equal(outbound.at(-1).type, 'ready');
  send({type: 'controllerInput', payload: {slot: 3, type: 'joined'}});
  send({type: 'controllerInput', payload: {slot: 3, type: 'button', button: 'A', down: true, seq: 1}});
  assert.deepEqual(inputs, [[2, 0, 1]]);
  send({type: 'pause', id: 'pause', payload: {background: true}});
  await settle();
  assert.deepEqual(inputs.at(-1), [2, 0, 0]);
  assert.deepEqual(outbound.slice(-2).map(event => event.type), ['controllerLeft', 'ack']);
  const press = {slot: 1, type: 'key', code: 'Enter', down: true};
  const whilePaused = inputs.length;
  send({type: 'controllerInput', payload: press});
  assert.equal(inputs.length, whilePaused);
  send({type: 'resume', id: 'resume'});
  await settle();
  assert.equal(outbound.at(-1).id, 'resume');
  send({type: 'controllerInput', payload: press});
  assert.deepEqual(inputs.at(-1), [0, 3, 1]);
  send({type: 'renew', id: 'renew', payload: {...launch, saves: {
    ...launch.saves, stateUrlTemplate: 'https://ether.example/renewed/{slot}',
  }}});
  send({type: 'invoke', id: 'save', payload: {actionId: 'save_state', value: 2}});
  await settle();
  assert.equal(requests.at(-1)[0], 'https://ether.example/renewed/2');
  assert.equal(requests.at(-1)[1].headers['If-None-Match'], '*');
  assert.equal(outbound.at(-1).id, 'save');
  send({type: 'quit', id: 'quit'});
  await settle();
  assert.deepEqual(outbound.slice(-2).map(event => [event.type, event.id]), [['ack', 'quit'], ['quit', undefined]]);
});

test('save conflict confirmation keeps the original local bytes', async t => {
  let writes = 0;
  const { outbound, send, settle, setState } = await player(t, false, (url, options) => {
    if (url.endsWith('/sram')) return new Response(null, {status: 404});
    if (options.method !== 'PUT') return new Response(new Uint8Array([9]), {headers: {ETag: '"remote"'}});
    writes++;
    if (writes === 1) return new Response(null, {status: 412});
    assert.equal(options.headers['If-Match'], '"remote"');
    assert.deepEqual(options.body, new Uint8Array([1]));
    return new Response(null, {status: 204, headers: {ETag: '"updated"'}});
  });
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  const save = {actionId: 'save_state', value: 1};
  send({type: 'invoke', id: 'save', payload: save});
  await settle();
  assert.equal(outbound.at(-1).type, 'error');
  assert.equal(outbound.at(-1).payload.code, 'save_conflict');
  const { token } = outbound.at(-1).payload.confirmation;
  assert.match(token, /^[a-f0-9]{32}$/);
  setState(new Uint8Array([2]));
  send({type: 'invoke', id: 'confirm', payload: {...save, confirmationToken: token}});
  await settle();
  assert.equal(writes, 2);
  assert.deepEqual(outbound.slice(-1).map(event => [event.type, event.id]), [['ack', 'confirm']]);
});

test('manual saves distinguish an empty slot, stale ticket, and incompatible bytes', async t => {
  let mode = 'empty';
  const { outbound, requests, send, settle } = await player(t, false, (url, options) => {
    if (url.endsWith('/sram') || mode === 'expired') return new Response(null, {status: 404});
    if (url.endsWith('/states')) {
      assert.notEqual(options.method, 'PUT');
      return Response.json({states: []});
    }
    if (mode === 'incompatible') return new Response(null, {status: options.method === 'PUT' ? 412 : 409});
    return new Response(null, {status: 404});
  });
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  const invoke = async (actionId, code) => {
    send({type: 'invoke', id: actionId, payload: {actionId, value: 2}});
    await settle();
    assert.equal(outbound.at(-1).nonce, nonce);
    assert.equal(outbound.at(-1).id, actionId);
    assert.equal(outbound.at(-1).payload.code, code);
  };
  await invoke('load_state', 'save_slot_empty');
  mode = 'expired';
  await invoke('load_state', 'ticket_expired');
  await invoke('save_state', 'ticket_expired');
  mode = 'incompatible';
  await invoke('load_state', 'save_incompatible');
  await invoke('save_state', 'save_incompatible');
  assert.equal(requests.filter(([, options]) => options.method === 'PUT').length, 2);
});

test('a stalled relay reservation releases the command queue before the host timeout', async t => {
  const { outbound, requests, send, settle } = await player(t, false);
  let relay;
  class ConnectingSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = ConnectingSocket.CONNECTING;
    constructor() {
      super();
      relay = this;
    }
    close() {
      this.readyState = ConnectingSocket.CLOSED;
      this.dispatchEvent(new Event('close'));
    }
  }
  const previousSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  Object.defineProperty(globalThis, 'WebSocket', {value: ConnectingSocket, configurable: true});
  t.after(() => {
    if (previousSocket) Object.defineProperty(globalThis, 'WebSocket', previousSocket);
    else delete globalThis.WebSocket;
  });
  let expire;
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    assert(ms > 0 && ms < 15_000);
    expire = callback;
    return 1;
  });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  assert.equal(outbound.at(-1).type, 'ready');
  send({type: 'reserveController', id: 'reserve', payload: {slot: 2}});
  send({type: 'invoke', id: 'save', payload: {actionId: 'save_state', value: 2}});
  send({type: 'quit', id: 'quit'});
  await settle();
  assert.equal(relay.readyState, ConnectingSocket.CONNECTING);
  assert.equal(outbound.at(-1).type, 'ready');
  expire();
  await settle();
  assert.equal(relay.readyState, ConnectingSocket.CLOSED);
  assert(requests.some(([url, options]) => url.endsWith('/states/2') && options.method === 'PUT'));
  assert.deepEqual(outbound.slice(-4).map(event => [event.type, event.id]), [
    ['error', 'reserve'], ['ack', 'save'], ['ack', 'quit'], ['quit', undefined],
  ]);
});

test('the bridge restores before revealing the canvas and checkpoints periodic, background and quit state', async t => {
  const resume = {
    url: 'https://ether.example/resume', format: 'core', compatibilityKey: 'fixture', maxStateBytes: 32,
  };
  const loaded = Uint8Array.of(37);
  const { outbound, requests, send, settle, surface, restored, intervals, setState } = await player(t, true, (url, options) => {
    if (url === resume.url) return Response.json(resume, {headers: {ETag: '"old"'}});
    if (url === resume.url + '/state') return new Response(loaded, {headers: {'Content-Length': 1}});
    return new Response(null, options.method
      ? {status: 204, headers: {ETag: '"new"'}}
      : {status: 404});
  }, resume);
  send({type: 'init', id: 'init', payload: {muted: true}});
  for (let i = 0; i < 6 && outbound.at(-1).type !== 'ready'; i++) await settle();
  assert.equal(outbound.at(-1).type, 'ready');
  assert.deepEqual(restored, [{bytes: loaded, visibility: 'hidden'}]);
  assert.equal(surface.style.visibility, '');
  const periodic = [...intervals].find(([delay]) => delay > 15_000 && delay <= 60_000);
  assert(periodic);
  periodic[1]();
  await settle();
  assert(requests.some(([url, options]) => url.endsWith('/commit') && options.method === 'POST'));
  setState(Uint8Array.of(8));
  send({type: 'suspend', id: 'background', payload: {reason:'background', close:false}});
  await settle();
  assert.deepEqual(outbound.at(-1), {protocol, version: 1, nonce, type:'ack', id:'background'});
  send({type: 'resume', id: 'resume'});
  setState(Uint8Array.of(9));
  send({type: 'suspend', id: 'back', payload: {reason:'back', close:true}});
  await settle();
  assert.deepEqual(outbound.slice(-2).map(event => [event.type, event.id]), [['ack','back'], ['quit', undefined]]);
  assert.equal(requests.filter(([url]) => url.endsWith('/commit')).length, 3);
  assert.equal(requests.filter(([url]) => url.includes('/states/')).length, 0);
});

test('an incomplete prefetch returns the nonce-bound init error without opening content', async t => {
  const { outbound, requests, send, settle } = await player(t, true, undefined, undefined, true);
  send({type: 'init', id:'open', payload: {muted:true}});
  await settle();
  assert.equal(outbound.at(-1).type, 'error');
  assert.equal(outbound.at(-1).id, 'open');
  assert.equal(outbound.at(-1).nonce, nonce);
  assert.equal(outbound.at(-1).payload.code, 'play_required');
  assert.equal(requests.length, 0);
});

test('a formerly warm release preserves a scoped play_required response', async () => {
  const { readScopedContent } = await import('../assets/player.mjs');
  await assert.rejects(
    readScopedContent(async (_, options) => {
      assert.equal(options.credentials, 'omit');
      return Response.json({error: {code:'play_required'}}, {status:409});
    }, 'https://ether.example/launch/payload', 'GET','arraybuffer'),
    {code:'play_required'},
  );
});

test('the player preserves no_matching_file from scoped content', async () => {
  const { readScopedContent } = await import('../assets/player.mjs');
  await assert.rejects(
    readScopedContent(async () => Response.json({error:{code:'no_matching_file'}}, {status:409}),
      'https://ether.example/launch/payload', 'GET', 'arraybuffer'),
    { code:'no_matching_file', message:'No matching file was found in the release.' },
  );
});

test('a stalled runtime cannot report a healthy start', async () => {
  const { waitForGameFrames } = await import('../assets/player.mjs');
  await assert.rejects(waitForGameFrames({getFrameNum: () => 4}, async () => {}), {code:'runtime_stalled'});
  const burst = [0, 7, 8];
  await assert.rejects(waitForGameFrames({getFrameNum: () => burst.shift() ?? 8}, async () => {}), {code:'runtime_stalled'});
  let frame = 0;
  await waitForGameFrames({getFrameNum: () => frame}, async () => { frame += 3; });
  assert.equal(frame, 9);
});

test('a raced 409 from a folder ROM reaches the host as the init error', async t => {
  const { outbound, requests, send, settle } = await player(t, true, (url, {method}) => {
    if (url.endsWith('/rom/fixture.bin') && method === 'GET') {
      return Response.json({error: {code:'play_required'}}, {status:409});
    }
    return new Response(null, {status:404});
  }, undefined, false, true);
  send({type:'init', id:'open', payload:{muted:true}});
  await settle();
  assert(requests.some(([url]) => url.endsWith('/rom/fixture.bin')));
  assert.equal(outbound.at(-1).id, 'open');
  assert.equal(outbound.at(-1).nonce, nonce);
  assert.equal(outbound.at(-1).payload.code, 'play_required');
  assert(!outbound.some(event => event.type === 'ready'));
});

test('a stalled WebKit launch waits for trusted activation before arming saves', async t => {
  t.mock.method(globalThis, 'setTimeout', callback => setImmediate(callback));
  const { outbound, send, settle, mounted, intervals } = await player(t, true, undefined, undefined, false, false, { webKitCore: 'gambatte' });
  send({type:'init', id:'open',payload:{muted:true}});
  for (let i=0; i<6 && outbound.at(-1).type!=='startRequired'; i++) await settle();
  assert.equal(outbound.at(-1).type,'startRequired');
  assert(intervals.size===0);
  const activate = mounted.find(node => node.textContent==='Continue');
  assert(activate);
  activate.events.get('click')({isTrusted:false});
  await settle();
  assert.equal(outbound.at(-1).type,'startRequired');
  activate.events.get('click')({isTrusted:true});
  for (let i=0; i<6 && outbound.at(-1).type!=='ready'; i++) await settle();
  assert.equal(outbound.at(-1).type,'ready');
  assert(intervals.has(15_000));
});


test('a restored core waits for trusted activation of a suspended audio clock without a Safari user agent', async t => {
  t.mock.method(globalThis, 'setTimeout', callback => setImmediate(callback));
  const resume = {
    url: 'https://ether.example/resume', format: 'core', compatibilityKey: 'fixture', maxStateBytes: 32,
  };
  const saved = Uint8Array.of(37);
  const {outbound, requests, send, settle, mounted, intervals, surface, restored, inputs} =
    await player(t, true, url => {
      if (url === resume.url) return Response.json(resume, {headers: {ETag: '"old"'}});
      if (url === resume.url + '/state') return new Response(saved, {headers: {'Content-Length': 1}});
      return new Response(null, {status:404});
    }, resume, false, false, { webKitCore: 'mupen64plus_next', touchPoints: 5, isSafari: false });
  send({type:'init', id:'open', payload:{muted:true}});
  for (let i=0; i<6 && outbound.at(-1).type!=='startRequired'; i++) await settle();
  assert.equal(outbound.at(-1).type,'startRequired');
  assert.deepEqual(restored,[{bytes:saved,visibility:'hidden'}]);
  assert.equal(surface.style.visibility,'hidden');
  assert.equal(intervals.size,0);
  assert(!requests.some(([,options]) => options.method && options.method !== 'GET'));

  const activate = mounted.find(node => node.textContent==='Continue');
  assert(activate);
  activate.events.get('click')({isTrusted:false});
  await settle();
  assert.equal(outbound.at(-1).type,'startRequired');
  assert.equal(intervals.size,0);
  activate.events.get('click')({isTrusted:true});
  for (let i=0; i<6 && outbound.at(-1).type!=='ready'; i++) await settle();
  assert.equal(outbound.at(-1).type,'ready');
  assert.equal(surface.style.visibility,'');
  send({type:'controllerInput', payload:{slot:1,type:'standardButton',index:15,down:true}});
  assert.deepEqual(inputs,[[0,7,1]]);
  assert(intervals.has(15_000));
});

test('touch capability enables the touch pad even with a desktop user agent', async t => {
  const { send, settle, loaderOptions, outbound, canvasStyle, canvasClass, touchClass, mounted } =
    await player(t, true, undefined, undefined, false, false, { touchPoints: 5 });
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  assert.equal(loaderOptions()['virtual-gamepad'], 'enabled');
  assert.equal(Number(canvasStyle.get('--ether-canvas-aspect')), 160 / 144);
  assert(canvasClass.has('ether-contained-canvas'));
  assert(touchClass.has('ether-touch-controls'));
  assert(outbound.some(event => event.type === 'ready'));
  assert(!mounted.some(node=>node.name==='details'));
  send({type:'controllerInput',payload:{slot:1,type:'key',code:'ArrowRight',down:true}});
  assert(mounted.some(node=>node.name==='details'));
  await settle();
});

test('scoped preparation reports downloading before content becomes available', async () => {
  const { readScopedContent } = await import('../assets/player.mjs');
  let requests = 0;
  let notices = 0;
  const payload = await readScopedContent(async (_,options) => {
    assert.equal(options.signal.aborted,false);
    if (++requests === 1) return new Response(null,{status:503,headers:{'Retry-After':'1'}});
    return new Response('ready');
  },'https://ether.example/launch/payload','GET','text',()=>{ notices++; });
  assert.equal(payload.data,'ready');
  assert.equal(notices,1);
  assert.equal(requests,2);
});

test('preparation waits are bounded but a successful transfer keeps flowing', async t => {
  const { readScopedContent } = await import('../assets/player.mjs');
  t.mock.timers.enable({apis:['setTimeout']});
  const nextTurn = () => new Promise(resolve=>setImmediate(resolve));
  const url = 'https://ether.example/launch/payload';
  const prepare = () => new Response(null,{status:503,headers:{'Retry-After':'1'}});
  let stream;
  let activeSignal;
  let attempts = 0;
  const answer = readScopedContent(async (_, {signal}) => {
    if (++attempts === 1) return prepare();
    activeSignal = signal;
    return new Response(new ReadableStream({ start(controller) { stream = controller; } }));
  }, url, 'GET', 'text');
  await nextTurn();
  t.mock.timers.tick(1000);
  await nextTurn();
  assert(stream);
  t.mock.timers.tick(45_000);
  assert.equal(activeSignal.aborted,false);
  stream.enqueue(new TextEncoder().encode('payload'));
  stream.close();
  assert.equal((await answer).data,'payload');

  attempts = 0;
  const stalled = readScopedContent(async (_, {signal}) => {
    if (++attempts === 1) return prepare();
    return new Promise((_, reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }, url, 'GET', 'text');
  const timeout = assert.rejects(stalled,{code:'source_download_timeout'});
  await nextTurn();
  t.mock.timers.tick(1000);
  await nextTurn();
  t.mock.timers.tick(44_000);
  await timeout;
});

test('scoped preparation distinguishes the provider queue from active downloading', async t => {
  const {readScopedContent} = await import('../assets/player.mjs');
  t.mock.timers.enable({apis:['setTimeout']});
  const phases = [];
  const answers = [
    Response.json({error:{code:'source_queued'}},{status:503,headers:{'Retry-After':'1'}}),
    Response.json({error:{code:'preparing'}},{status:503,headers:{'Retry-After':'1'}}),
    new Response('ready'),
  ];
  const result = readScopedContent(async () => answers.shift(), 'https://ether.example/launch/payload', 'GET', 'text', phase => phases.push(phase));
  for (let i=0; i<2; i++) {
    await new Promise(resolve=>setImmediate(resolve));
    t.mock.timers.tick(1000);
  }
  assert.deepEqual(phases,['queued','downloading']);
  assert.equal((await result).data,'ready');
});

test('a core factory failure reaches launch as a device capability error without leaking exception text', async t => {
  const failure = new Error('WebAssembly.instantiate(): Out of memory: https://example.invalid/private');
  const {send, settle, outbound, intervals} = await player(t, true, undefined, undefined, false, false, {moduleFailure:failure});
  send({type:'init', id:'launch', payload:{muted:true}});
  await settle();
  assert.equal(outbound.at(-1).type,'error');
  assert.equal(outbound.at(-1).payload.code,'core_memory');
  assert.match(outbound.at(-1).payload.message,/enough memory/);
  assert.doesNotMatch(outbound.at(-1).payload.message,/example\.invalid/);
  assert.equal(intervals.size,0);
});

test('a cartridge graphics initialization failure keeps its actionable error', async t => {
  const failure = new Error('Could not create a WebGL rendering context');
  const {send, settle, outbound} = await player(t, true, undefined, undefined, false, false, {cartridgeFailure:failure});
  send({type:'init', id:'launch', payload:{muted:true}});
  await settle();
  assert.equal(outbound.at(-1).payload.code,'core_graphics');
  assert(!outbound.some(event=>event.type==='ready'));
});

test('an interrupted cartridge response is distinguished from a core failure', async t => {
  const {send, settle, outbound} = await player(t, true, async url => {
    if (url.endsWith('/rom/fixture.bin')) throw new TypeError('Failed to fetch');
    return new Response(null,{status:404});
  }, undefined, false, true);
  send({type:'init', id:'launch', payload:{muted:true}});
  await settle();
  assert.equal(outbound.at(-1).payload.code,'rom_transfer_failed');
  assert.match(outbound.at(-1).payload.message,/cartridge from Ether/);
});
