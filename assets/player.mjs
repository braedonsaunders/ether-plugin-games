import { attachControllers } from './controller.mjs';
import { touchControlLayout } from './touch-layout.mjs';
import { keepShortTouchPresses } from './touch-input.mjs';
import { QuickResume, checkpointThumbnail } from './quick-resume.mjs';

// Ether serves this module inside the scoped Games player document.
const protocol = 'ether.clientLaunch';
const headers = { 'Content-Type': 'application/octet-stream' };

class LaunchResourceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const playRequired = () => new LaunchResourceError('play_required', 'Start playback to load this content.');
const saveUnavailable = () => new LaunchResourceError('save_unavailable', 'Could not access the save slot. Try again.');
const incompatibleSave = () => new LaunchResourceError('save_incompatible', 'This slot contains a save from a different game or runtime. Choose another slot.');


const bytesEqual = (a, b) => a && b && a.length === b.length && a.every((byte, index) => byte === b[index]);

export class SaveConflict extends Error {
  constructor(key, revision) {
    super('Another device updated this save. Your local copy is still open.');
    this.key = key;
    this.revision = revision;
  }
}

/** Keep local copies and revisions by slot across ticket renewals. */
export class SaveSync {
  #revisions = new Map();
  #synced = new Map();
  #pending = new Map();
  #conflicts = new Map();

  constructor(fetch) {
    this.fetch = fetch;
  }

  async #request(url, options, ticketStatusURL) {
    try {
      return await this.fetch(url, { credentials: 'omit', redirect: 'error', ...options });
    } catch (error) {
      throw ticketStatusURL ? saveUnavailable() : error;
    }
  }

  async #validateTicket(url) {
    const response = await this.#request(url, {}, url);
    if (response.status === 404) {
      throw new LaunchResourceError('ticket_expired', 'The playback session expired. Reopen the player to access your saves.');
    }
    if (!response.ok) throw saveUnavailable();
  }

  async #read(url, ticketStatusURL) {
    const response = await this.#request(url, {}, ticketStatusURL);
    if (response.status === 404) {
      if (ticketStatusURL) await this.#validateTicket(ticketStatusURL);
      return { bytes: null, revision: null };
    }
    if (ticketStatusURL && response.status === 409) throw incompatibleSave();
    if (!response.ok) throw ticketStatusURL ? saveUnavailable() : new Error('Could not read the saved game');
    const revision = response.headers.get('ETag');
    if (!revision) throw ticketStatusURL ? saveUnavailable() : new Error('Save revision is missing');
    return { bytes: new Uint8Array(await response.arrayBuffer()), revision };
  }

  async read(key, url, ticketStatusURL) {
    const { bytes, revision } = await this.#read(url, ticketStatusURL);
    this.#revisions.set(key, revision);
    this.#synced.set(key, bytes);
    return bytes;
  }

  async write(key, url, bytes, { compatibility, overwrite = false, ticketStatusURL } = {}) {
    // A previously conflicted slot keeps the original pending copy until the viewer decides.
    const conflict = this.#conflicts.get(key);
    if (conflict && !overwrite) throw conflict;
    const local = (conflict ? this.#pending.get(key) : bytes)?.slice();
    if (!local || (!conflict && bytesEqual(local, this.#synced.get(key)))) return;
    this.#pending.set(key, local);
    const revision = conflict ? conflict.revision : this.#revisions.get(key);
    const response = await this.#request(url, {
      method: 'PUT',
      headers: {
        ...headers,
        ...(revision ? { 'If-Match': revision } : { 'If-None-Match': '*' }),
        ...(compatibility ? { 'X-Ether-State-Compatibility': compatibility } : {}),
      },
      body: local,
    }, ticketStatusURL);
    if (ticketStatusURL && response.status === 404) await this.#validateTicket(ticketStatusURL);
    if (ticketStatusURL && response.status === 409) throw incompatibleSave();
    if (response.status === 412) {
      // Read the competing revision but never replace the local copy or retry without a decision.
      const { revision } = await this.#read(url, ticketStatusURL);
      const next = new SaveConflict(key, revision);
      this.#conflicts.set(key, next);
      throw next;
    }
    if (response.status !== 204) throw ticketStatusURL ? saveUnavailable() : new Error('Could not write the saved game');
    const updated = response.headers.get('ETag');
    if (!updated) throw ticketStatusURL ? saveUnavailable() : new Error('Save acknowledgment has no revision');
    this.#revisions.set(key, updated);
    this.#synced.set(key, local);
    this.#pending.delete(key);
    this.#conflicts.delete(key);
  }
}

/** RetroPad numbering used by the pinned EmulatorJS core. */
export function controllerInput(input, players, buttons) {
  if (!input || !Number.isInteger(input.slot) || input.slot < 1 || input.slot > players) return [];
  const port = input.slot - 1;
  const labels = ['B', 'Y', 'Select', 'Start', 'Up', 'Down', 'Left', 'Right', 'A', 'X', 'L', 'R', 'L2', 'R2', 'L3', 'R3'];
  const axes = { lx: [16, 17], ly: [18, 19], rx: [20, 21], ry: [22, 23] };
  if (input.type === 'button' && typeof input.down === 'boolean' && buttons.includes(input.button)) {
    const index = labels.indexOf(input.button);
    return index === -1 ? [] : [[port, index, input.down ? 1 : 0]];
  }
  const axis = input.type === 'axis' && Object.hasOwn(axes, input.axis) && axes[input.axis];
  if (!axis || !Number.isFinite(input.value) || Math.abs(input.value) > 1) return [];
  return axis.map((index, i) => [port, index, Math.round(32767 * Math.max(0, input.value * (i === 0 ? 1 : -1)))]);
}

export async function waitForGameFrames(manager, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  let previous = manager.getFrameNum();
  let advancing = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    await wait(250);
    const current = manager.getFrameNum();
    // A suspended audio clock can let the core draw a short burst and then stall.
    advancing = current > previous ? advancing + 1 : 0;
    if (advancing === 3) return;
    previous = current;
  }
  throw new LaunchResourceError('runtime_stalled', 'The game stopped while starting.');
}

export async function readScopedContent(fetchAsset, url, method, responseType, progress) {
  const maxWait = 45_000;
  const controller = new AbortController();
  let retryDeadline = 0;
  let phase;
  let timer;
  try {
    for (;;) {
      const response = await fetchAsset(url, { method, credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (response.ok) {
        clearTimeout(timer); // bytes are flowing, so preparation is over
        return {
          data: method === 'HEAD' ? null : responseType === 'arraybuffer' ? await response.arrayBuffer() : await response.text(),
          headers: { 'content-length': response.headers.get('Content-Length') },
        };
      }
      if (response.status === 503 && method === 'GET') {
        if (!retryDeadline) {
          retryDeadline = performance.now() + maxWait;
          timer = setTimeout(() => controller.abort(), maxWait);
        }
        const queued = (await response.json().catch(() => null))?.error?.code === 'source_queued';
        const next = queued ? 'queued' : 'downloading';
        if (next !== phase) {
          phase = next;
          progress?.(phase);
        }
        const remaining = retryDeadline - performance.now();
        if (remaining <= 0) break;
        const delay = Math.min(5, Math.max(1, Number(response.headers.get('Retry-After')) || 3));
        await new Promise(resolve => setTimeout(resolve, Math.min(remaining, delay * 1000)));
        if (controller.signal.aborted) break;
        continue;
      }
      const error = method === 'HEAD' ? {} : (await response.json().catch(() => ({})))?.error;
      if (response.status === 409 && (error?.code === 'play_required' || method === 'HEAD')) throw playRequired();
      if (error?.code === 'no_alternate_source') {
        throw new LaunchResourceError('no_alternate_source', 'No ready alternate source is available. If the original release is queued, it can finish after you go back.');
      }
      if (error?.code === 'source_queue_busy' || error?.code === 'no_alternate_source') {
        throw new LaunchResourceError(error.code, error.message);
      }
      if (error?.code === 'no_matching_file') {
        throw new LaunchResourceError('no_matching_file', 'No matching file was found in the release.');
      }
      if (response.status === 507) {
        throw new LaunchResourceError('source_too_large', 'The selected file does not fit in the media cache budget.');
      }
      if (response.status === 503) {
        throw new LaunchResourceError('preparing', 'The configured source is still preparing the release.');
      }
      throw new LaunchResourceError('source_unavailable', 'The selected release could not be opened. Try again or check your configured sources.');
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
  throw new LaunchResourceError('source_download_timeout', phase === 'queued'
    ? 'The source is still queued behind other downloads. You can go back and try again later.'
    : 'The download is taking longer than expected. Retry or go back.');
}

function coreStartError(cause, stage) {
  if (cause instanceof LaunchResourceError) return cause;
  const detail = cause?.message ?? (typeof cause === 'string' ? cause : '');
  if (/out of memory|cannot (?:allocate|enlarge).*memory|could not allocate memory|memory allocation|insufficient memory/i.test(detail)) {
    return new LaunchResourceError('core_memory', 'This device does not have enough memory to start the game core. Close other apps and retry, or use another device.');
  }
  if (/webgl|graphics context|egl context/i.test(detail)) {
    return new LaunchResourceError('core_graphics', 'This device could not create the graphics context needed by the game core. Try another device.');
  }
  if (stage === 'module') {
    return new LaunchResourceError('core_init_failed', 'The game core could not initialize on this device. Retry or use another device.');
  }
  return new LaunchResourceError('core_start_failed', 'The game core loaded but could not start the cartridge. Retry or use another device.');
}

async function installCore(launch, emulator) {
  const folder = new URL('cores/', launch.runtime.dataUrl);
  const read = async (path) => {
    const response = await fetch(new URL(path, folder), { credentials: 'omit', redirect: 'error' }).catch(() => null);
    if (!response?.ok) throw new LaunchResourceError('core_unavailable', 'Could not load the game core from Ether. Try reopening the player.');
    return response;
  };
  const report = await read('reports/' + launch.core + '.json').then(response => response.json()).catch(() => ({}));
  const needsWebGL2 = emulator.requiresWebGL2(launch.core);
  if (emulator.requiresThreads(launch.core) || (needsWebGL2 && !emulator.supportsWebgl2)) {
    throw new LaunchResourceError('unsupported_runtime', needsWebGL2 && !emulator.supportsWebgl2
      ? 'This game requires WebGL 2. Try a browser or device with graphics acceleration enabled.'
      : 'This game requires browser features unavailable in this player. Try another device.');
  }
  emulator.webgl2Enabled = emulator.supportsWebgl2 && (needsWebGL2 || report.options?.defaultWebGL2 === true);
  const variant = launch.core + (emulator.webgl2Enabled ? '' : '-legacy');
  const { files } = await read(variant + '-wasm.data').then(response => response.json());
  if (!Array.isArray(files) || files.length > 16 ||
      files.some(name => typeof name !== 'string' || !/^[\w.-]+$/.test(name) || name === '.' || name === '..')) {
    throw new Error('Invalid game core manifest');
  }
  const extracted = await Promise.all(files.map(async name => [name, await read('extracted/' + variant + '/' + name)]));
  const assets = new Map(extracted);
  const js = extracted.find(([name]) => name.endsWith('.js') && !name.endsWith('.worker.js'))?.[1];
  const wasm = extracted.find(([name]) => name.endsWith('.wasm'))?.[1];
  if (!js || !wasm || !assets.has('core.json') || !assets.has('build.json')) throw new Error('Incomplete game core');
  const core = await assets.get('core.json').json();
  emulator.checkCoreCompatibility(await assets.get('build.json').json());
  emulator.extensions = core.extensions;
  emulator.coreName = core.name;
  emulator.repository = core.repo;
  emulator.defaultCoreOpts = core.options || {};
  emulator.enableMouseLock = false;
  emulator.retroarchOpts = core.retroarchOpts;
  emulator.saveFileExt = core.save;
  emulator.license = await assets.get('license.txt')?.text();
  emulator.initGameCore(new Uint8Array(await js.arrayBuffer()), new Uint8Array(await wasm.arrayBuffer()));
}

// Map DOM codes to standard, physical slot-1 positions. Labels describe the
// common layout while individual cores decide each button's in-game action.
const keyboard = [
  { code: 'ArrowUp', key: '↑', label: 'Up', index: 12 },
  { code: 'ArrowDown', key: '↓', label: 'Down', index: 13 },
  { code: 'ArrowLeft', key: '←', label: 'Left', index: 14 },
  { code: 'ArrowRight', key: '→', label: 'Right', index: 15 },
  { code: 'KeyZ', key: 'Z', label: 'Primary button', index: 0 },
  { code: 'KeyX', key: 'X', label: 'Secondary button', index: 1 },
  { code: 'KeyA', key: 'A', label: 'West button', index: 2 },
  { code: 'KeyS', key: 'S', label: 'North button', index: 3 },
  { code: 'KeyQ', key: 'Q', label: 'Left shoulder', index: 4 },
  { code: 'KeyW', key: 'W', label: 'Right shoulder', index: 5 },
  { code: 'ShiftRight', key: 'Right Shift', label: 'Select', index: 8 },
  { code: 'Enter', key: 'Enter', label: 'Start', index: 9 },
];
const keyboardByCode = new Map(keyboard.map(binding => [binding.code, binding]));

function showKeyboardHelp() {
  const help = document.createElement('details');
  Object.assign(help.style, {
    position: 'fixed', bottom: '12px', right: '12px', zIndex: '30',
    borderRadius: '8px', padding: '6px 10px', background: '#171717e8',
    color: '#fff', font: '14px system-ui, sans-serif', maxWidth: 'calc(100% - 24px)',
  });
  const summary = document.createElement('summary');
  summary.textContent = 'Keyboard controls';
  summary.style.cursor = 'pointer';
  const list = document.createElement('dl');
  Object.assign(list.style, {
    display: 'grid', gridTemplateColumns: 'max-content auto', columnGap: '12px',
    rowGap: '4px', margin: '8px 0 2px', maxHeight: '55vh', overflowY: 'auto',
  });
  for (const binding of keyboard) {
    const key = document.createElement('dt');
    const action = document.createElement('dd');
    key.textContent = binding.key;
    action.textContent = binding.label;
    action.style.margin = '0';
    list.append(key, action);
  }
  help.append(summary, list);
  document.body.append(help);
  return help;
}

function startBridge() {
  let launch = window.ETHER_LAUNCH;
  const parentOrigin = window.ETHER_PARENT_ORIGIN;
  const native = parent === window;
  if (!launch || (!native && !parentOrigin)) return;
  let nonce;
  let ready = false;
  let paused = false;
  let releaseTouch;
  let timer;
  let checkpointTimer;
  let expiryTimer;
  let quickResume;
  let thumbnailInFlight;
  let keyboardHelp;
  let layoutObserver;
  const touch = navigator.maxTouchPoints > 0 || window.matchMedia?.('(any-pointer: coarse)').matches;
  let touchAspect = 0;
  const layout = touchControlLayout(() => emulator, () => keyboardHelp, () => touchAspect);
  function revealKeyboardHelp() {
    if (keyboardHelp) return;
    keyboardHelp = showKeyboardHelp();
    keyboardHelp.addEventListener('toggle', layout.schedule);
    layout.schedule();
  }
  const heldKeys = new Set();
  let queue = Promise.resolve();
  const saves = new SaveSync((url, init) => fetch(url, init));
  const send = (type, id, payload) => {
    const packet = JSON.stringify({ protocol, version: 1, type, nonce, id, payload });
    (native ? window : parent).postMessage(packet, native ? '*' : parentOrigin);
  };
  const controllers = attachControllers({
    getDescriptor: () => launch,
    getGameManager: () => emulator?.gameManager,
    emit: (type, payload) => send(type, undefined, payload),
  });
  let confirmation;
  const operationKey = (type, payload) => JSON.stringify([type, payload?.actionId, payload?.value, payload?.background === true, payload?.reason, payload?.close]);
  const fail = (id, error, request) => {
    const conflict = error instanceof SaveConflict;
    if (conflict && request) {
      const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
      confirmation = { token, key: operationKey(request.type, request.payload) };
    }
    send('error', id, {
      code: conflict ? 'save_conflict' : error instanceof LaunchResourceError ? error.code : 'game_failed',
      message: conflict || error instanceof LaunchResourceError ? error.message : 'The game operation failed.',
      ...(conflict && request && { confirmation: { label: 'Overwrite remote save', token: confirmation.token } }),
    });
  };

  function containCanvas(emulator) {
    const canvas = emulator.canvas;
    if (!canvas) return;
    const update = () => {
      const aspect = emulator.gameManager.getVideoDimensions?.('aspect') || canvas.width / canvas.height;
      if (!Number.isFinite(aspect) || aspect <= 0) return;
      canvas.style.setProperty('--ether-canvas-aspect', String(aspect));
      canvas.classList.add('ether-contained-canvas');
      if (touch && emulator.virtualGamepad) {
        touchAspect = aspect;
        canvas.classList.add('ether-touch-frame');
        layout.schedule();
      }
    };
    update();
    canvas.addEventListener('resize', update);
  }

  function boot(sram, muted, resumeState) {
    return new Promise((resolve, reject) => {
      const fetchAsset = window.fetch.bind(window);
      window.fetch = (url, init) => {
        // A loopback preview makes EmulatorJS check the upstream version. Ether owns the pinned release.
        if (url === 'https://cdn.emulatorjs.org/stable/data/version.json') return Promise.resolve(new Response(null, { status: 404 }));
        return fetchAsset(url, { ...init, credentials: 'omit' });
      };
      // EmulatorJS 4.2.3 probes these even with its persistence settings disabled.
      Object.defineProperty(window, 'localStorage', { value: undefined });
      Object.defineProperty(window, 'indexedDB', { value: undefined });
      Object.defineProperty(navigator, 'wakeLock', { value: undefined });
      // The embedder owns physical controllers. The pinned loader probes the
      // Gamepad API in its constructor, which throws in a policy-denied frame.
      Object.defineProperty(navigator, 'getGamepads', { value: () => [] });
      Object.assign(document.documentElement.style, { width: '100%', height: '100%' });
      Object.assign(document.body.style, { width: '100%', height: '100%', margin: '0', overflow: 'hidden', backgroundColor: '#000' });
      const display = document.getElementById('player') ?? document.getElementById('game');
      if (!display) { reject(new Error('Game surface is missing')); return; }
      Object.assign(display.style, { width: '100%', height: '100%' });
      if (resumeState) display.style.visibility = 'hidden';
      if (!touch && (!native || window.matchMedia?.('(pointer: fine)').matches)) revealKeyboardHelp();
      // The pinned loader constructs its own Start control. Hide it before
      // loading the script, then invoke it after installing our core hooks.
      const stylesheet = document.createElement('style');
      stylesheet.textContent = `
        .ejs_start_button { display: none !important; }
        .ejs_menu_bar, .ejs_virtualGamepad_open { display: none !important; }
        .ejs_virtualGamepad_parent.ether-touch-controls {
          display: block !important;
          opacity: 1 !important;
          left: var(--ether-pad-x, 0px);
          top: var(--ether-pad-y);
          width: var(--ether-pad-width, 100%);
          height: var(--ether-pad-height);
          pointer-events: none;
        }
        .ether-touch-controls > div > * { pointer-events: auto; }
        .ether-touch-controls > div > .ether-stick-zone {
          position: absolute;
          inset: 0;
          pointer-events: none;
        }
        .ether-stick-zone .nipple > .back { pointer-events: auto; }
        .ejs_canvas_parent { position: relative; }
        .ejs_canvas.ether-contained-canvas {
          position: absolute;
          top: 50%;
          left: 50%;
          width: min(100%, calc(100vh * var(--ether-canvas-aspect)));
          width: min(100%, calc(100dvh * var(--ether-canvas-aspect)));
          height: auto;
          aspect-ratio: var(--ether-canvas-aspect);
          object-fit: contain;
          object-position: center;
          transform: translate(-50%, -50%);
        }
        .ejs_canvas.ether-contained-canvas.ether-touch-frame {
          left: var(--ether-frame-x);
          top: var(--ether-frame-y);
          width: var(--ether-frame-width);
          height: var(--ether-frame-height);
          max-width: 100%;
          max-height: 100%;
          transform: none;
        }
      `;
      document.head.append(stylesheet);
      const bios = Object.fromEntries(launch.bios.filter(file => file.url).map(file => ['/data/system/' + file.name, file.url]));
      Object.assign(window, {
        EJS_player: '#' + display.id,
        EJS_core: launch.core,
        EJS_gameUrl: launch.romUrl,
        EJS_gameName: launch.name ?? 'Game',
        EJS_pathtodata: launch.runtime.dataUrl,
        EJS_defaultOptions: touch
          ? { ...launch.coreOptions, 'virtual-gamepad': 'enabled' }
          : launch.coreOptions,
        EJS_externalFiles: bios,
        EJS_disableAutoLang: false,
        EJS_disableDatabases: true,
        EJS_disableLocalStorage: true,
        EJS_hideSettings: true,
        EJS_noAutoFocus: true,
        EJS_threads: false,
        EJS_volume: muted || resumeState ? 0 : 0.5,
        EJS_Buttons: Object.fromEntries(['playPause', 'restart', 'mute', 'settings', 'fullscreen', 'saveState', 'loadState',
          'saveSavFiles', 'loadSavFiles', 'screenRecord', 'screenshot', 'exitEmulation', 'netplay', 'cacheManager'].map(key => [key, false])),
        EJS_ready() {
          const emulator = window.EJS_emulator;
          let stage = 'module';
          let startupCause;
          const originalError = emulator.startGameError.bind(emulator);
          emulator.startGameError = (text) => {
            reject(coreStartError(startupCause ?? text, stage));
            originalError(text);
          };
          if (typeof emulator.initModule === 'function') {
            const initModule = emulator.initModule.bind(emulator);
            emulator.initModule = (...args) => {
              const factory = window.EJS_Runtime;
              if (typeof factory !== 'function') return initModule(...args);
              // EmulatorJS catches the factory rejection and replaces its detail.
              window.EJS_Runtime = (...options) => Promise.resolve()
                .then(() => factory.apply(window, options))
                .catch(error => {
                  startupCause = error;
                  throw error;
                });
              try {
                return initModule(...args);
              } finally {
                window.EJS_Runtime = factory;
              }
            };
          }
          window.EJS_GameManager.prototype.mountFileSystems = async function () {
            this.mkdir('/data');
            this.mkdir('/data/saves');
            this.FS.mount(this.FS.filesystems.MEMFS, {}, '/data/saves');
          };
          // ROM files and any arcade ZIP are already in the format the selected core consumes.
          window.EJS_COMPRESSION.prototype.decompress = async (data, _progress, onFile) => {
            onFile?.('!!notCompressedData', data);
            return { '!!notCompressedData': data };
          };
          const download = emulator.downloadFile?.bind(emulator);
          if (download) emulator.downloadFile = async (url, progress, absolute, options) => {
            if (url !== launch.romUrl) return download(url, progress, absolute, options);
            try {
              return await readScopedContent(fetchAsset, url, options.method, options.responseType, phase => {
                // Older embedders only recognize the downloading phase.
                if (phase === 'queued') send('startupProgress', undefined, { phase: 'downloading' });
                send('startupProgress', undefined, { phase });
              });
            } catch (error) {
              reject(error instanceof LaunchResourceError ? error : new LaunchResourceError(
                'rom_transfer_failed', 'Could not read the cartridge from Ether. Check your connection and retry.'));
              return -1;
            }
          };
          const start = emulator.startGame.bind(emulator);
          emulator.startGame = () => {
            stage = 'cartridge';
            send('startupProgress', undefined, { phase: 'starting' });
            if (sram) {
              const file = emulator.fileName.split('/').pop().replace(/\.[^.]+$/, '');
              const extension = emulator.saveFileExt || 'srm';
              emulator.gameManager.writeFile('/data/saves/' + file + '.' + extension, sram);
            }
            const module = emulator.Module;
            const callMain = module?.callMain;
            if (typeof callMain === 'function') {
              module.callMain = (...args) => {
                try {
                  return callMain.apply(module, args);
                } catch (error) {
                  startupCause = error;
                  throw error;
                }
              };
            }
            try {
              start();
            } catch (error) {
              reject(coreStartError(error, stage));
            } finally {
              if (typeof callMain === 'function') module.callMain = callMain;
            }
          };
          emulator.downloadGameCore = () => installCore(launch, emulator).catch(error => reject(coreStartError(error, 'module')));
          const startButton = document.querySelector('.ejs_start_button');
          if (!startButton) { reject(new Error('EmulatorJS did not create its start control')); return; }
          startButton.click();
        },
        EJS_onGameStart() {
          const emulator = window.EJS_emulator;
          emulator.gamepad?.terminate();
          if (sram) {
            // Some cores use a different SRAM filename than RetroArch's pre-start default.
            emulator.gameManager.writeFile(emulator.gameManager.getSaveFilePath(), sram);
            emulator.gameManager.loadSaveFiles();
          }
          const reveal = () => {
            // The pinned loader can hide this overlay after its desktop-UA
            // resize probe, even when the document exposes touch events.
            if (touch && emulator.virtualGamepad) {
              emulator.virtualGamepad.classList.add('ether-touch-controls');
              releaseTouch = keepShortTouchPresses(emulator.virtualGamepad, emulator.gameManager);
            }
            containCanvas(emulator);
            display.style.visibility = '';
            if (muted || resumeState) emulator.setVolume(muted ? 0 : 0.5);
            display.focus?.({ preventScroll: true });
            resolve(emulator);
          };
          if (resumeState) {
            try {
              emulator.gameManager.loadState(resumeState);
            } catch {
              quickResume.incompatible();
            }
          }
          // WebKit can stall after loading a checkpoint, even when it draws a frame.
          // An embedded browser can have a suspended clock without identifying as Safari.
          const audioClock = () => emulator.Module?.AL?.currentCtx;
          const needsResumeCheck = resumeState && (emulator.isSafari || audioClock()?.audioCtx?.state === 'suspended');
          if (needsResumeCheck || (emulator.isSafari && launch.core === 'gambatte')) {
            waitForGameFrames(emulator.gameManager).then(reveal, error => {
              if (!(error instanceof LaunchResourceError) || error.code !== 'runtime_stalled') { reject(error); return; }
              // The embedder's Play gesture cannot activate this sandboxed
              // document. Give WebKit a trusted gesture inside the player.
              const activate = document.createElement('button');
              activate.type = 'button';
              activate.textContent = 'Continue';
              activate.setAttribute('aria-label', 'Continue game in this player');
              Object.assign(activate.style, {
                position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
                zIndex: '40', padding: '12px 24px', borderRadius: '8px',
                border: '1px solid #fff', background: '#171717', color: '#fff',
                font: '600 16px system-ui, sans-serif', cursor: 'pointer',
              });
              activate.addEventListener('click', event => {
                if (!event.isTrusted || activate.disabled) return;
                activate.disabled = true;
                const audio = audioClock();
                const contexts = new Set([audio?.audioCtx]);
                audio?.sources?.forEach(source => contexts.add(source?.gain?.context));
                for (const context of contexts) {
                  if (context?.state === 'suspended') void context.resume().catch(() => {});
                }
                waitForGameFrames(emulator.gameManager).then(reveal, reject).finally(() => activate.remove());
              });
              document.body.append(activate);
              send('startRequired');
            });
            return;
          }
          if (!resumeState) {
            reveal();
            return;
          }
          // The start callback runs before the first presented frame. Give
          // the core a frame to draw restored pixels while still concealed.
          let revealed = false;
          const showOnce = () => {
            if (revealed) return;
            revealed = true;
            clearTimeout(maxWait);
            reveal();
          };
          const maxWait = setTimeout(showOnce, 250);
          window.requestAnimationFrame(() => window.requestAnimationFrame(showOnce));
        },
      });
      const script = document.createElement('script');
      script.src = launch.runtime.loaderUrl;
      script.crossOrigin = 'anonymous';
      script.onerror = () => reject(new LaunchResourceError('runtime_unavailable', 'Could not load the game player from Ether. Check your connection and retry.'));
      document.head.append(script);
    });
  }

  let emulator;
  const slotUrl = slot => launch.saves.stateUrlTemplate.replace('{slot}', String(slot));
  const flush = overwrite => {
    const sram = emulator.gameManager.getSaveFile();
    if (sram?.length) return saves.write('sram', launch.saves.sramUrl, sram, { overwrite });
  };

  const captureCheckpoint = () => {
    thumbnailInFlight ??= checkpointThumbnail(emulator).catch(() => null).finally(() => {
      thumbnailInFlight = undefined;
    });
    return thumbnailInFlight;
  };
  const checkpoint = () => quickResume?.checkpoint(emulator.gameManager, captureCheckpoint);
  const checkpointOnExit = thumbnail =>
    quickResume.checkpointOnExit(emulator.gameManager, () => thumbnail ?? captureCheckpoint());
  const backgroundCheckpoint = () => { if (ready) checkpoint()?.catch(() => {}); };

  function scheduleExpiry() {
    clearTimeout(expiryTimer);
    const expires = Date.parse(launch.expiresAt);
    if (launch.resume && Number.isFinite(expires)) {
      expiryTimer = setTimeout(backgroundCheckpoint, Math.max(0, expires - Date.now() - 20_000));
    }
  }

  function pausePlayer(background) {
    releaseTouch?.();
    physical({ type: 'reset' });
    if (background) controllers.close();
    emulator.pause();
    paused = true;
  }

  function closePlayer(id) {
    ready = false;
    clearInterval(timer);
    clearInterval(checkpointTimer);
    clearTimeout(expiryTimer);
    layoutObserver?.disconnect();
    layout.update([]);
    controllers.close();
    send('ack', id);
    send('quit');
  }

  async function run(command) {
    const { type, id, payload } = command;
    if (type === 'init') {
      layout.update(payload?.reserved);
      if (launch.prefetchOnly) throw playRequired();
      send('startupProgress', undefined, { phase: 'loading' });
      send('controls', undefined, { keyboard: keyboard.map(({code,key,label}) => ({code,key,label})) });
      quickResume = new QuickResume({
        getConfig: () => launch.resume,
        fetch: (url, options) => fetch(url, options),
        notice: (code, message) => send('notice', undefined, { code, message }),
        deviceName: payload?.deviceName,
      });
      const [sram, resumeState] = await Promise.all([
        saves.read('sram', launch.saves.sramUrl), quickResume.restore(payload?.resumeMode),
      ]);
      emulator = await boot(sram, payload?.muted === true, resumeState);
      ready = true;
      layout.schedule();
      if (emulator.virtualGamepad && typeof MutationObserver === 'function') {
        layoutObserver = new MutationObserver(layout.schedule);
        layoutObserver.observe(emulator.virtualGamepad, { attributes: true, attributeFilter: ['style'] });
      }
      timer = setInterval(() => {
        queue = queue.then(() => ready && flush(false)).catch(error => fail(undefined, error));
      }, 15_000);
      if (launch.resume) {
        checkpointTimer = setInterval(backgroundCheckpoint, 45_000);
        scheduleExpiry();
      }
      send('ack', id);
      send('ready');
      return;
    }
    if (!ready) throw new Error('The game is still starting');
    const manager = emulator.gameManager;
    const overwrite = confirmation !== undefined && confirmation.token === payload?.confirmationToken &&
      confirmation.key === operationKey(type, payload);
    if (overwrite) confirmation = undefined;
    switch (type) {
      case 'pause':
        pausePlayer(payload?.background === true);
        if (payload?.background === true) backgroundCheckpoint();
        await flush(overwrite);
        break;
      case 'suspend': {
        const reason = payload?.reason;
        if (!suspendReasons.has(reason) || typeof payload.close !== 'boolean') throw new Error('Invalid suspend command');
        if (reason === 'pagehide') {
          await quickResume.pagehide();
        } else {
          // Ask the core for its last rendered frame while it is still running.
          const thumbnail = launch.resume ? captureCheckpoint() : undefined;
          pausePlayer(true);
          await Promise.all([flush(overwrite), checkpointOnExit(thumbnail)]);
        }
        if (payload.close) { closePlayer(id); return; }
        break;
      }
      case 'resume':
        emulator.play();
        paused = false;
        break;
      case 'invoke': {
        const slot = payload?.value;
        if (!Number.isInteger(slot) || slot < launch.saves.firstSlot || slot > launch.saves.lastSlot) throw new Error('Invalid save slot');
        if (payload.actionId === 'save_state') {
          await saves.write('state:' + slot, slotUrl(slot), manager.getState(), {
            compatibility: launch.saves.compatibilityKey, overwrite,
            ticketStatusURL: launch.saves.statesUrl,
          });
        } else if (payload.actionId === 'load_state') {
          const state = await saves.read('state:' + slot, slotUrl(slot), launch.saves.statesUrl);
          if (!state) throw new LaunchResourceError('save_slot_empty', 'This save slot is empty.');
          manager.loadState(state);
        } else {
          throw new Error('Unknown player action');
        }
        break;
      }
      case 'renew':
        if (payload?.titleId !== launch.titleId || payload?.saves?.compatibilityKey !== launch.saves.compatibilityKey) {
          throw new Error('The running game has changed');
        }
        launch = payload;
        controllers.renew();
        scheduleExpiry();
        break;
      case 'quit': {
        const thumbnail = launch.resume ? captureCheckpoint() : undefined;
        pausePlayer(true);
        await Promise.all([flush(overwrite), checkpointOnExit(thumbnail)]);
        closePlayer(id);
        return;
      }
      case 'reserveController':
      case 'revokeController':
        await controllers.command(type, payload);
        break;
      default:
        throw new Error('Unknown game command');
    }
    send('ack', id);
  }

  const suspendReasons = new Set(['quit', 'back', 'background', 'hidden', 'pagehide']);
  const commands = new Set(['init', 'pause', 'suspend', 'resume', 'invoke', 'renew', 'quit', 'reserveController', 'revokeController']);
  const physicalButtons = [0,8,1,9,10,11,12,13,2,3,14,15,4,5,6,7];
  function keyboardInput(code, down) {
    const binding = keyboardByCode.get(code);
    if (!binding || typeof down !== 'boolean' || heldKeys.has(code) === down) return;
    if (down) {
      heldKeys.add(code);
      if (touch) revealKeyboardHelp();
    }
    else heldKeys.delete(code);
    physical({ type: 'standardButton', index: binding.index, down });
  }

  function releaseKeyboard() {
    for (const code of heldKeys) keyboardInput(code, false);
  }

  function physical(input) {
    const manager = emulator.gameManager;
    if (input.type === 'reset') {
      heldKeys.clear();
      for (let index = 0; index < 24; index++) manager.simulateInput(0, index, 0);
    } else if (paused) {
      return;
    } else if (input.type === 'key') {
      keyboardInput(input.code, input.down);
    } else if (input.type === 'standardButton' && Number.isInteger(input.index) && typeof input.down === 'boolean') {
      const mapped = input.index >= 0 && input.index < physicalButtons.length ? physicalButtons[input.index] : undefined;
      if (mapped !== undefined) manager.simulateInput(0, mapped, Number(input.down));
    } else if (input.type === 'axis') {
      for (const [port, index, value] of controllerInput(input, launch.controller.players, launch.controller.buttons)) {
        manager.simulateInput(port, index, value);
      }
    }
  }

  function receive(raw) {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (message?.protocol !== protocol || message.version !== 1) return;
    if (nonce && message.nonce === nonce && message.type === 'layout' && message.id === undefined) {
      if (Array.isArray(message.payload?.reserved)) layout.update(message.payload.reserved);
      return;
    }
    if (ready && nonce && message.nonce === nonce && message.type === 'controllerInput' && message.id === undefined) {
      if (message.payload?.slot === 1) physical(message.payload);
      else controllers.inject(message.payload);
      return;
    }
    if (typeof message.id !== 'string' || !commands.has(message.type)) return;
    if (!nonce && message.type === 'init' && typeof message.nonce === 'string' && /^[a-f\d]{32}$/.test(message.nonce)) {
      nonce = message.nonce;
      clearInterval(hello);
    } else if (!nonce || message.nonce !== nonce || message.type === 'init') {
      return;
    }
    queue = queue.then(() => run(message)).catch(error => fail(message.id, error, message));
  }
  window.addEventListener('message', event => {
    const trusted = native ? event.source === window : event.source === parent && event.origin === parentOrigin;
    if (trusted && typeof event.data === 'string') receive(event.data);
  });
  function onKey(event) {
    if (!ready || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Escape' && event.type === 'keydown') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) send('menu');
      return;
    }
    if (paused ||
      !keyboardByCode.has(event.code) || event.target?.closest?.('button, summary, input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) keyboardInput(event.code, event.type === 'keydown');
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', releaseKeyboard);
  window.addEventListener('resize', layout.schedule);
  window.visualViewport?.addEventListener('resize', layout.schedule);
  window.visualViewport?.addEventListener('scroll', layout.schedule);
  document.addEventListener?.('visibilitychange', () => {
    if (!document.hidden) return;
    releaseTouch?.();
    backgroundCheckpoint();
  });
  window.addEventListener('pagehide', () => {
    releaseTouch?.();
    if (ready) void quickResume.pagehide();
  });

  const hello = setInterval(() => send('hello'), 350);
  send('hello');
}

if (typeof window !== 'undefined') startBridge();
