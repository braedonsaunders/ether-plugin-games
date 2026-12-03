const maxThumbnailBytes = 256 * 1024;
const sameState = (a, b) => a && b && a.length === b.length && a.every((value, i) => value === b[i]);
const generationId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
  byte.toString(16).padStart(2, '0')).join('');

export class QuickResume {
  #getConfig;
  #fetch;
  #notice;
  #deviceName;
  #revision;
  #lastState;
  #pending;
  #staged;
  #conflicted = false;

  constructor({ getConfig, fetch, notice, deviceName }) {
    this.#getConfig = getConfig;
    this.#fetch = fetch;
    this.#notice = notice;
    this.#deviceName = typeof deviceName === 'string'
      ? Array.from(deviceName.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim()).slice(0, 80).join('')
      : '';
  }

  async #request(url, init = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      return await this.#fetch(url, {
        credentials: 'omit', redirect: 'error', signal: controller.signal, ...init,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async restore(mode) {
    const config = this.#getConfig();
    if (!config) return null;
    try {
      const response = await this.#request(config.url);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Could not check the last checkpoint');
      const revision = response.headers.get('ETag');
      if (!revision) throw new Error('Missing checkpoint revision');
      this.#revision = revision;
      if (mode === 'restart') return null;
      const stored = await response.json();
      if (stored.format !== config.format || stored.compatibilityKey !== config.compatibilityKey) {
        this.incompatible();
        return null;
      }
      const state = await this.#request(config.url + '/state', { headers: { 'If-Match': revision } });
      if (!state.ok) throw new Error('Could not read the last checkpoint');
      const size = Number(state.headers.get('Content-Length'));
      if (!Number.isInteger(size) || size <= 0 || size > config.maxStateBytes) throw new Error('Invalid checkpoint size');
      const bytes = new Uint8Array(await state.arrayBuffer());
      if (bytes.length !== size) throw new Error('Incomplete checkpoint');
      this.#lastState = bytes;
      return bytes;
    } catch {
      if (mode !== 'restart') this.incompatible();
      return null;
    }
  }

  incompatible() {
    this.#lastState = undefined;
    this.#notice('resume_incompatible', 'Could not resume this checkpoint. The game started with its regular save.');
  }

  checkpoint(manager, capture) {
    if (!this.#getConfig() || this.#conflicted) return Promise.resolve();
    if (this.#pending) return this.#pending;
    this.#pending = this.#checkpoint(manager, capture).catch(error => {
      this.#notice('checkpoint_failed', this.#conflicted
        ? 'A newer checkpoint was saved on another device.'
        : 'Could not update the checkpoint.');
      throw error;
    }).finally(() => { this.#pending = undefined; });
    return this.#pending;
  }

  async checkpointOnExit(manager, capture) {
    const pending = this.#pending;
    if (pending) await pending;
    return this.checkpoint(manager, capture);
  }

  async #checkpoint(manager, capture) {
    const config = this.#getConfig();
    const bytes = manager.getState();
    if (!bytes?.length || bytes.length > config.maxStateBytes) throw new Error('Invalid checkpoint size');
    if (sameState(bytes, this.#lastState)) return;
    const generation = generationId();
    const form = new FormData();
    form.set('metadata', JSON.stringify({
      format: config.format, compatibilityKey: config.compatibilityKey,
      ...(this.#deviceName && { deviceName: this.#deviceName }),
    }));
    form.set('state', new Blob([bytes], { type: 'application/octet-stream' }), 'state');
    const thumbnail = await capture().catch(() => null);
    if (thumbnail?.size > 0 && thumbnail.size <= maxThumbnailBytes) form.set('thumbnail', thumbnail, 'thumbnail.jpg');
    this.#staged = undefined;
    const staged = await this.#request(config.url + '/staging/' + generation, { method: 'PUT', body: form });
    if (staged.status !== 204) throw new Error('Could not stage the checkpoint');
    this.#staged = { generation, revision: this.#revision };
    const result = await this.#commit(false);
    if (result?.status === 412) this.#conflicted = true;
    const revision = result?.headers.get('ETag');
    if (result?.status !== 204 || !revision) throw new Error('Could not commit the checkpoint');
    this.#revision = revision;
    this.#lastState = bytes;
    this.#staged = undefined;
  }

  async #commit(keepalive) {
    const stage = this.#staged;
    const config = this.#getConfig();
    if (!stage || !config) return;
    return this.#request(config.url + '/commit', {
      method: 'POST',
      keepalive,
      headers: {
        'Content-Type': 'application/json',
        ...(stage.revision ? { 'If-Match': stage.revision } : { 'If-None-Match': '*' }),
      },
      body: JSON.stringify({ generation: stage.generation }),
    });
  }

  pagehide() {
    // The upload is already complete. Never send state bytes in an unload request.
    return this.#commit(true).catch(() => {});
  }
}

export async function checkpointThumbnail(emulator) {
  // RetroArch owns the framebuffer. Request its screenshot directly to avoid
  // reading an already discarded WebGL drawing buffer from the browser.
  const manager = emulator.gameManager;
  if (!manager.functions?.screenshot || !manager.FS) return null;
  const path = '/screenshot.png';
  try { manager.FS.unlink(path); } catch {}
  manager.functions.screenshot();
  for (let attempt = 0; attempt < 4; attempt++) {
    let screenshot;
    try { screenshot = manager.FS.readFile(path); } catch {}
    if (screenshot?.length) {
      const bitmap = await createImageBitmap(new Blob([screenshot], { type: 'image/png' }));
      try {
        const scale = Math.min(1, 640 / bitmap.width, 360 / bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(bitmap.width * scale));
        canvas.height = Math.max(1, Math.floor(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.7));
      } finally {
        bitmap.close();
      }
    }
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  return null;
}
