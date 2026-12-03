import assert from 'node:assert/strict';
import { test } from 'node:test';

const nonce = 'a'.repeat(32);
const parentOrigin = 'https://client.example';
const protocol = 'ether.clientLaunch';

async function player(t, framed, handleFetch) {
  const outbound = [];
  const inputs = [];
  const requests = [];
  const listeners = new Map();
  let state = new Uint8Array([1]);
  const manager = {
    getSaveFile: () => Uint8Array.of(1),
    getState: () => state,
    loadState() {},
    simulateInput: (...input) => inputs.push(input),
  };
  const emulator = {
    gameManager: manager,
    startGameError() {},
    startGame: () => window.EJS_onGameStart(),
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
    runtime: { playerUrl: 'https://ether.example/launch/player/', loaderUrl: 'https://ether.example/loader.js' },
    saves: {
      sramUrl: 'https://ether.example/sram',
      stateUrlTemplate: 'https://ether.example/states/{slot}',
      compatibilityKey: 'fixture', firstSlot: 1, lastSlot: 2,
    },
    controller: { players: 4, buttons: ['A'] },
  };
  const window = {
    ETHER_LAUNCH: launch, ETHER_PARENT_ORIGIN: parentOrigin,
    EJS_emulator: emulator, EJS_GameManager: class {}, EJS_COMPRESSION: class {},
    postMessage, fetch,
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  const parent = framed ? { postMessage } : window;
  const startButton = {
    setAttribute() {}, addEventListener() {},
    click: () => emulator.startGame(),
  };
  const document = {
    documentElement: { style: {} }, body: { style: {} },
    getElementById: id => id === 'player' ? { id, style: {} } : null,
    createElement: name => ({ name }),
    head: { append: element => {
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
    navigator: { getGamepads() { throw new DOMException('Denied by embedder', 'SecurityError'); } },
    setInterval: () => 1, clearInterval() {},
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
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { outbound, inputs, requests, launch, send, settle, startButton, setState: bytes => { state = bytes; } };
}

test('framed launch trusts only its parent and waits for the start gesture', async t => {
  const { outbound, inputs, send, settle, startButton } = await player(t, true);
  assert.deepEqual(outbound.map(event => event.type), ['hello']);
  send({type: 'init', id: 'wrong-origin'}, {origin: 'https://wrong.example'});
  send({type: 'init', id: 'wrong-source'}, {source: {}});
  await settle();
  assert.deepEqual(outbound.map(event => event.type), ['hello']);
  send({type: 'init', id: 'init', payload: {muted: true}});
  await settle();
  assert.equal(outbound.at(-1).type, 'startRequired');
  assert.equal(startButton.tabIndex, 0);
  startButton.click();
  await settle();
  assert.deepEqual(outbound.slice(-2).map(event => [event.type, event.id]), [['ack', 'init'], ['ready', undefined]]);
  const button = {slot: 1, type: 'standardButton', index: 0, down: true};
  send({type: 'controllerInput', nonce: 'b'.repeat(32), payload: button});
  send({type: 'controllerInput', id: 'not-an-input', payload: button});
  send({type: 'controllerInput', payload: button});
  assert.deepEqual(inputs, [[0, 0, 1]]);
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
