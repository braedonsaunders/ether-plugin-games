import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepShortTouchPresses } from '../assets/touch-input.mjs';

globalThis.requestAnimationFrame = callback => setTimeout(callback, 16);
globalThis.cancelAnimationFrame = id => clearTimeout(id);

function pad() {
  let frame = 10;
  const callbacks = new Map();
  const overlay = { addEventListener: (type, callback) => callbacks.set(type, callback) };
  const flush = keepShortTouchPresses(overlay, { getFrameNum: () => frame });
  let releases = 0;
  const target = {
    closest: () => target,
    dispatchEvent: event => {
      callbacks.get(event.type)({ ...event, isTrusted: false });
      releases++;
    },
  };
  function touch(type) {
    let stopped = false;
    callbacks.get(type)({
      type, target, isTrusted: true, preventDefault() {},
      stopImmediatePropagation() { stopped = true; },
    });
    if (!stopped && type === 'touchend') releases++;
    return stopped;
  }
  return { touch, flush, advance: (frames = 1) => { frame += frames; }, releases: () => releases };
}

test('a short tap remains pressed until the core has time to poll it', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { touch, advance, releases } = pad();
  touch('touchstart');
  assert.equal(touch('touchend'), true);
  for (let i = 0; i < 10; i++) t.mock.timers.tick(16);
  assert.equal(releases(), 0);
  advance(2);
  t.mock.timers.tick(16);
  assert.equal(releases(), 0);
  advance();
  t.mock.timers.tick(16);
  assert.equal(releases(), 1);
});

test('a normal hold releases immediately, and pausing flushes a pending release', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { touch, flush, advance, releases } = pad();
  touch('touchstart');
  advance(24);
  assert.equal(touch('touchend'), false);
  assert.equal(releases(), 1);
  touch('touchstart');
  assert.equal(touch('touchend'), true);
  flush();
  t.mock.timers.tick(16);
  assert.equal(releases(), 2);
});
