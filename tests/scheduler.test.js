const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function setup() {
  const state = {}, session = {}, sent = [];
  const tab = { id: 1, url: 'https://muse.ai/chat/123', status: 'complete' };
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
  async function start() {
    await api.drain();
    await api.handle({ type: 'start', options: [{ enabled: true, text: 'test' }], interval: 180, random: true });
    await api.wake();
    await new Promise(resolve => setImmediate(resolve));
  }
  const commit = () => api.handle({ ...sent[0], type: 'commit' }, { tab });
  return { state, session, tab, api, sent, start, boot, commit };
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
