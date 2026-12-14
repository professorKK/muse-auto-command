const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function page(path, draft = '', trusted = true, failure = true) {
  let listener, clicks = 0;
  const stages = [];
  const body = { innerText: '' };
  let observe;
  const input = {
    addEventListener(type, fn) { observe = fn; }, removeEventListener() { observe = null; },
    value: draft, getClientRects: () => [1], getAttribute: () => '',
    getBoundingClientRect: () => ({ width: 300, height: 40, bottom: 400 }),
    closest: () => null, isConnected: true, contains: () => true,
    dispatchEvent() {}, focus() {}, tagName: 'TEXTAREA'
  };
  const button = { isConnected: true, getClientRects: () => [1],
    getAttribute: () => '发送', click() { clicks++; input.value = ''; if (failure && stages.length) body.innerText = '未确认送达'; } };
  class TextArea { set value(text) { this.value = text; } }
  const runtime = { id: 'test', onMessage: { addListener(fn) { listener = fn; } },
    async sendMessage(msg) {
      if (msg.type === 'clickInput') {
        stages.push(msg.stage);
        observe({ isTrusted: trusted });
      }
      return true;
    } };
  vm.runInNewContext(fs.readFileSync('content.js', 'utf8'), {
    chrome: { runtime }, crypto, location: new URL(path, 'https://muse.ai'),
    window: { addEventListener() {} }, navigator: { onLine: true },
    document: { body, visibilityState: 'visible', hasFocus: () => true, querySelectorAll: q => q === 'button' ? [button] : [input] },
    getComputedStyle: () => ({}), setInterval() {}, clearInterval() {}, setTimeout: queueMicrotask,
    PointerEvent: Event, MouseEvent: Event, InputEvent: Event, Event, HTMLTextAreaElement: TextArea
  });
  return { stages, request: msg => new Promise(resolve => listener(msg, {}, resolve)), clicks: () => clicks };
}

for (const [path, draft, allowed] of [['/chat/123', '', true], ['/chat/123', '草稿', false], ['/', '', false]]) {
  test('new document ' + path + ' ' + draft, async () => {
    const { target } = await page(path).request({ type: 'ping' });
    const next = page(path, draft);
    const result = await next.request({ type: 'sendOnce', runId: 'one', roundId: 'two', target, text: 'test' });
    assert.equal(next.clicks(), Number(allowed));
    assert.ok(allowed ? result.submitted : result.halt);
  });
}

for (const trusted of [true, false]) {
  test('enhanced wake checks trusted input and never resends on failure, trusted=' + trusted, async () => {
    const site = page('/chat/123', '', trusted);
    const { target } = await site.request({ type: 'ping' });
    const report = await site.request({ type: 'sendOnce', enhanced: true, runId: 'one', roundId: 'two', target, text: 'test' });
    assert.deepEqual(site.stages, trusted ? ['before', 'after', 'postSend'] : ['before']);
    assert.equal(site.clicks(), trusted ? 1 : 0);
    assert.ok(report.halt);
  });
}

test('successful enhanced send wakes the input once after submission', async () => {
  const site = page('/chat/123', '', true, false);
  const { target } = await site.request({ type: 'ping' });
  const report = await site.request({ type: 'sendOnce', enhanced: true, runId: 'one', roundId: 'two', target, text: 'test' });
  assert.equal(report.submitted, true);
  assert.deepEqual(site.stages, ['before', 'after', 'postSend']);
  assert.equal(site.clicks(), 1);
});
