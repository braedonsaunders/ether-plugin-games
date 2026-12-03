import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QuickResume } from '../assets/quick-resume.mjs';

const config = {
  url: 'https://ether.example/launch/resume', format: 'core', compatibilityKey: 'build-a', maxStateBytes: 32,
};
const info = { format: config.format, compatibilityKey: config.compatibilityKey };
const oldTag = '"old"';
const oldState = [1, 2, 3];
const empty = async () => null;

function fixture(t, options = {}) {
  let staged;
  let active = options.active === undefined ? { ...info, bytes: oldState, tag: oldTag } : options.active;
  const requests = [];
  const notices = [];
  const fetch = async (url, request) => {
    requests.push({ url, ...request });
    if (url === config.url) {
      if (!active) return new Response(null, {status: 404});
      return Response.json({ format: active.format, compatibilityKey: active.compatibilityKey }, {headers:{ETag: active.tag}});
    }
    if (url.endsWith('/state')) {
      assert.equal(request.headers['If-Match'], active.tag);
      return new Response(Uint8Array.from(active.bytes), {headers: {'Content-Length': active.bytes.length}});
    }
    if (url.includes('/staging/')) {
      assert.equal(request.method, 'PUT');
      const { format, compatibilityKey, deviceName } = JSON.parse(request.body.get('metadata'));
      assert.deepEqual({ format, compatibilityKey }, info);
      assert.equal(deviceName, 'Living room TV');
      const generation = url.split('/').at(-1);
      assert.match(generation, /^[a-f0-9]{32}$/);
      staged = { generation, bytes: [...new Uint8Array(await request.body.get('state').arrayBuffer())] };
      return new Response(null, {status: 204});
    }
    if (options.beforeCommit && !request.keepalive) await options.beforeCommit();
    const {generation} = JSON.parse(request.body);
    assert.equal(generation, staged.generation);
    if (active?.generation === generation) return new Response(null, {status: 204, headers:{ETag: active.tag}});
    const match = active ? request.headers['If-Match'] === active.tag : request.headers['If-None-Match'] === '*';
    if (!match || options.conflict) return new Response(null, {status: 412});
    active = { ...staged, ...info, tag: '"' + generation + '"' };
    return new Response(null, {status: 204, headers:{ETag: active.tag}});
  };
  const session = () => new QuickResume({
    getConfig: () => config, fetch, deviceName: 'Living room TV',
    notice: (code, message) => notices.push({code, message}),
  });
  return { session, active: () => active, requests, notices };
}

test('changed checkpoints commit shared state and keep an unchanged state idle', async t => {
  const server = fixture(t);
  const first = server.session();
  assert.deepEqual([...(await first.restore())], oldState);
  const manager = { getState: () => Uint8Array.from(oldState) };
  await first.checkpoint(manager, empty);
  assert.equal(server.requests.length, 2);
  manager.getState = () => Uint8Array.of(6, 8);
  await first.checkpoint(manager, empty);
  assert.deepEqual(server.active().bytes, [6, 8]);
  assert.deepEqual([...(await server.session().restore())], [6, 8]);
});

test('starting over retains the old checkpoint until commit and notices a competing write', async t => {
  const server = fixture(t, { conflict: true });
  const session = server.session();
  assert.equal(await session.restore('restart'), null);
  assert.equal(server.requests.length, 1);
  await assert.rejects(session.checkpoint({getState: () => Uint8Array.of(4)}, empty));
  assert.deepEqual(server.active().bytes, oldState);
  assert.equal(server.notices[0].code, 'checkpoint_failed');
  await session.checkpoint({getState: () => Uint8Array.of(5)}, empty);
  assert.equal(server.requests.filter(request => request.method === 'POST').length, 1);
});

test('pagehide commits already staged bytes with keepalive and never uploads state', async t => {
  let release;
  let reachedCommit;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { reachedCommit = resolve; });
  const server = fixture(t, { active: null, beforeCommit: () => { reachedCommit(); return gate; } });
  const session = server.session();
  await session.restore();
  await session.pagehide();
  assert.equal(server.requests.length, 1);
  const manager = {getState: () => Uint8Array.of(42)};
  const pending = session.checkpoint(manager, empty);
  try {
    await started;
    assert.equal(session.checkpoint(manager, empty), pending);
    assert.equal(server.active(), null);
    await session.pagehide();
    assert.deepEqual(server.active().bytes, [42]);
    const keepalive = server.requests.find(request => request.keepalive);
    assert.equal(keepalive.method, 'POST');
    assert(keepalive.body.length < 64);
    assert.equal(server.requests.filter(request => request.method === 'PUT').length, 1);
  } finally {
    release();
  }
  await pending;
});

test('incompatible checkpoints fall back without fetching opaque state', async t => {
  const server = fixture(t, { active: { ...info, compatibilityKey: 'older build', tag: oldTag, bytes: oldState } });
  assert.equal(await server.session().restore(), null);
  assert.equal(server.requests.length, 1);
  assert.equal(server.notices[0].code, 'resume_incompatible');
});
