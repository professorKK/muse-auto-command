const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function page(path, draft = '') {
  let listener, clicks = 0;
  const input = {
    value: draft, getClientRects: () => [1], getAttribute: () => '',
    getBoundingClientRect: () => ({ width: 300, height: 40, bottom: 400 }),
    closest: () => null, isConnected: true, contains: () => true,
    dispatchEvent() {}, focus() {}, tagName: 'TEXTAREA'
  };
  const button = { isConnected: true, getClientRects: () => [1],
    getAttribute: () => '发送', click() { clicks++; input.value = ''; } };
  class TextArea { set value(text) { this.value = text; } }
  const runtime = { id: 'test', onMessage: { addListener(fn) { listener = fn; } },
    async sendMessage() { return true; } };
  vm.runInNewContext(fs.readFileSync('content.js', 'utf8'), {
    chrome: { runtime }, crypto, location: new URL(path, 'https://muse.ai'),
    window: { addEventListener() {} }, navigator: { onLine: true },
    document: { body: { innerText: '' }, querySelectorAll: q => q === 'button' ? [button] : [input] },
    getComputedStyle: () => ({}), setInterval() {}, clearInterval() {}, setTimeout: queueMicrotask,
    PointerEvent: Event, MouseEvent: Event, InputEvent: Event, Event, HTMLTextAreaElement: TextArea
  });
  return { request: msg => new Promise(resolve => listener(msg, {}, resolve)), clicks: () => clicks };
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
