const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function setup() {
  const state = {}, session = {}, sent = [];
  const tab = { active: true, id: 1, url: 'https://muse.ai/chat/123', status: 'complete' };
  const event = { addListener() {} };
  const store = data => ({
    async get() { return structuredClone(data); },
    async set(update) { Object.assign(data, structuredClone(update)); },
    async remove(key) { delete data[key]; }
  });
  const chrome = {
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    storage: { local: store(state), session: store(session), onChanged: event },
    alarms: { get() {}, create() {}, clear() {}, onAlarm: event },
    runtime: { onMessage: event, onStartup: event, onInstalled: event },
    tabs: {
      onCreated: event, onRemoved: event, onUpdated: event, onReplaced: event,
      async query() { return [tab]; }, async get() { return tab; },
      async sendMessage(id, msg) {
        if (msg.type === 'ping') return { ok: true, target: { url: tab.url } };
        if (msg.type === 'sendOnce') {
          sent.push(msg);
          return new Promise(() => {});
        }
      }
    }
  };
  function boot() {
    const ctx = vm.createContext({ chrome, crypto, console, protectedSite() {}, importScripts() {},
      setTimeout() {}, clearTimeout() {} });
    vm.runInContext(fs.readFileSync('background.js', 'utf8'), ctx);
    return vm.runInContext('({wake, handle, complete, drain: () => commands})', ctx);
  }
  const api = boot();
  async function start(enhanced) {
    await api.drain();
    await api.handle({ type: 'start', enhanced, options: [{ enabled: true, text: 'test' }], interval: 180, random: true });
    await api.wake();
    await new Promise(resolve => setImmediate(resolve));
  }
  const commit = () => api.handle({ ...sent[0], type: 'commit' }, { tab });
  return { chrome, state, session, tab, api, sent, start, boot, commit };
}

test('refresh and worker restart preserve deadline, overdue wakes dispatch once', async () => {
  const { state, api, sent, start, boot, commit } = setup();
  await start();
  assert.equal(await commit(), true);
  assert.equal(await commit(), false);
  const expected = state.attempt.clickedAt + state.attempt.delay;
  await api.complete(sent[0].roundId, { submitted: true });
  for (let i = 0; i < 10; i++) await api.wake(1, true);
  const worker = boot();
  await worker.drain();
  assert.equal(state.nextAt, expected);
  state.nextAt = Date.now() - 1800000;
  await worker.wake();
  await worker.wake();
  assert.equal(sent.length, 2);
});

test('lost response after click authorization pauses', async () => {
  const { state, api, sent, start, commit } = setup();
  await start();
  await commit();
  await api.complete(sent[0].roundId, null);
  await api.wake();
  assert.equal(state.running, false);
  assert.match(state.lastResult, /结果不明/);
  assert.equal(sent.length, 1);
});

test('loading before click recovers and stop rejects stale requests', async () => {
  const { state, tab, api, sent, start, commit } = setup();
  await start();
  await api.complete(sent[0].roundId, null);
  tab.status = 'loading';
  await api.wake(1, true);
  assert.equal(state.retryCount, 2);
  tab.status = 'complete';
  await api.wake(1, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.length, 2);
  assert.equal(await commit(), false);
  await api.handle({ type: 'stop' });
  await api.wake(1, true);
  assert.equal(state.running, false);
  assert.equal(sent.length, 2);
});

test('changed address pauses before sending', async () => {
  const { state, tab, api, sent, start } = setup();
  await start();
  await api.complete(sent[0].roundId, { retry: 'offline' });
  tab.url += '4';
  await api.wake(1, true);
  assert.equal(state.running, false);
  assert.equal(sent.length, 1);
});

test('browser clicks stay scoped to the live document and always detach', async () => {
  const { chrome, api, sent, tab, start, commit } = setup();
  tab.active = true;
  await start(true);
  const calls = [];
  chrome.debugger = {
    async attach(target) { assert.equal(target.tabId, tab.id); calls.push('attach'); },
    async sendCommand(target, command, point) {
      assert.equal(command, 'Input.dispatchMouseEvent');
      calls.push(point.type);
    },
    async detach() { calls.push('detach'); }
  };
  const sender = { tab, frameId: 0, url: tab.url, documentId: 'doc' };
  const request = { ...sent[0], type: 'clickInput', stage: 'before' };
  chrome.tabs.sendMessage = async (id, msg, options) => {
    assert.equal(options.documentId, sender.documentId);
    return { x: 120, y: 20 };
  };
  assert.equal(await api.handle(request, { ...sender, frameId: 1 }), false);
  assert.equal(await api.handle(request, { ...sender, url: 'https://example.org/' }), false);
  assert.equal(calls.length, 0);
  assert.equal(await api.handle(request, sender), true);
  assert.deepEqual(calls, ['attach', 'mousePressed', 'mouseReleased', 'detach']);
  await commit();
  assert.equal(await api.handle(request, sender), false);
  chrome.tabs.sendMessage = async () => null;
  assert.equal(await api.handle({ ...request, stage: 'postSend' }, sender), false);
  assert.deepEqual(calls.slice(4), ['attach', 'detach']);
});

test('enhanced wake defaults on and respects explicit opt-out', async () => {
  for (const value of [undefined, false]) {
    const { start, sent } = setup();
    await start(value);
    assert.equal(sent[0].enhanced, value !== false);
  }
});

test('diagnostics cap history, redact URLs, persist after fallback and clear', async () => {
  const { state, api, sent, start, tab, commit } = setup();
  await start();
  const msg = { ...sent[0], type: 'diagnostic' };
  for (let i = 0; i < 33; i++) {
    await api.handle({ ...msg, issue: { code: 'E01', stage: String(i), raw: 'error https://muse.ai/chat/123' } }, { tab });
  }
  assert.equal(state.diagnostics.length, 30);
  assert.equal(state.diagnostics[0].raw, 'error [网址]');
  await commit();
  await api.complete(sent[0].roundId, { submitted: true, degraded: true });
  assert.match(state.diagnostics[0].outcome, /兜底/);
  await api.handle({ type: 'clearDiagnostics' }, {});
  assert.equal(state.diagnostics.length, 0);
});
