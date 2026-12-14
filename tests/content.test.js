const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function page(path, draft = '', trusted = true, failure = true, options = {}) {
  let listener, clicks = 0;
  const stages = [], issues = [];
  const body = { innerText: '' };
  let observe;
  const input = {
    addEventListener(type, fn) { if (type === 'click') observe = fn; }, removeEventListener() { observe = null; },
    value: draft, getClientRects: () => [1], getAttribute: key => (options.attrs || { 'aria-label': '消息' })[key] ?? null,
    getBoundingClientRect: () => ({ left: 0, top: 360, width: 300, height: 40, bottom: 400 }),
    closest: () => null, isConnected: true, contains: () => true,
    dispatchEvent() {}, focus() {}, tagName: 'TEXTAREA'
  };
  const button = { isConnected: true, getClientRects: () => [1],
    getAttribute: () => '发送', click() { clicks++; input.value = ''; if (failure && stages.length) body.innerText = '未确认送达'; } };
  class TextArea { set value(text) { this.value = text; } }
  const runtime = { id: 'test', onMessage: { addListener(fn) { listener = fn; } },
    async sendMessage(msg) {
      if (msg.type === 'diagnostic') issues.push(msg.issue);
      if (msg.type === 'clickInput') {
        stages.push(msg.stage);
        if (options.failOnce && stages.length === 1) return { code: 'E01', raw: 'test error' };
        if (msg.stage === 'lastPoint') {
          const point = await new Promise(resolve => listener({ ...msg, type: 'inputPoint' }, {}, resolve));
          if (point.code) return point;
          assert.equal(point.x, 150);
          assert.equal(point.y, 380);
          if (options.dismiss) options.hidden = false;
        } else observe({ isTrusted: trusted, clientX: 150, clientY: 380 });
      }
      return true;
    } };
  vm.runInNewContext(fs.readFileSync('content.js', 'utf8'), {
    chrome: { runtime }, crypto, location: new URL(path, 'https://muse.ai'),
    window: { get innerWidth() { return options.width || 800; }, addEventListener() {} }, navigator: { onLine: true },
    document: { body, elementFromPoint: x => options.cover?.(x) ? null : input, visibilityState: 'visible', hasFocus: () => false, querySelectorAll: q => q === 'button' ? [button] : q === 'textarea' ?
      (options.hidden ? [] : [input, ...(options.extra || [])]) : [] },
    getComputedStyle: () => ({}), setInterval() {}, clearInterval() {}, setTimeout: queueMicrotask,
    PointerEvent: Event, MouseEvent: Event, InputEvent: Event, Event, HTMLTextAreaElement: TextArea
  });
  return { stages, issues, button, input, request: msg => new Promise(resolve => listener(msg, {}, resolve)), clicks: () => clicks };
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
    assert.deepEqual(site.stages, trusted ? ['before', 'after', 'postSend'] : ['before', 'before', 'before']);
    assert.equal(site.clicks(), 1);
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

async function attempt(site, roundId = 'two') {
  const { target } = await site.request({ type: 'ping' });
  return site.request({ type: 'sendOnce', enhanced: true, runId: 'one', roundId, target, text: 'test' });
}

test('covered center uses another point, transient debugger error retries once', async () => {
  const site = page('/chat/123', '', true, false, { cover: x => x === 150, failOnce: true });
  assert.ok((await attempt(site)).submitted);
  assert.deepEqual(site.stages, ['before', 'before', 'after', 'postSend']);
  assert.equal(site.issues[0].code, 'E01');
  assert.equal(site.clicks(), 1);
});

test('full obstruction never clicks through the overlay', async () => {
  const site = page('/chat/123', '', true, false, { cover: () => true });
  assert.ok((await attempt(site)).retry);
  assert.equal(site.issues.at(-1).code, 'E02');
  assert.equal(site.stages.length, 0);
  assert.equal(site.clicks(), 0);
});

for (const changed of [true, false]) {
  test('resume owned draft after disabled button, modified=' + changed, async () => {
    const site = page('/chat/123', '', true, false);
    site.button.disabled = true;
    assert.equal((await attempt(site)).pendingText, 'test');
    if (changed) site.input.value = 'new draft';
    site.button.disabled = false;
    const report = await attempt(site, 'three');
    assert.ok(changed ? report.halt : report.submitted);
    assert.equal(site.clicks(), changed ? 0 : 1);
  });
}

test('Muse composer marker wins over another message textarea', async () => {
  const marker = 'data-hatch-composer-prehydration-input';
  const other = page('/chat/123').input;
  const attrs = { [marker]: 'true', 'aria-label': '消息', placeholder: '消息' };
  const site = page('/chat/123', '', true, false, { attrs, extra: [other] });
  assert.ok((await attempt(site)).submitted);
  assert.equal(other.value, '');
  delete attrs[marker];
  assert.equal((await site.request({ type: 'ping' })).ok, false);
});

test('unmarked, unrelated or duplicate fields never receive text', async () => {
  const attrs = { 'data-hatch-composer-prehydration-input': 'true' };
  const duplicate = page('/chat/123', '', true, false, { attrs }).input;
  for (const options of [{ attrs: {} }, { attrs: { 'aria-label': '搜索消息' } }, { attrs, extra: [duplicate] }]) {
    const site = page('/chat/123', '', true, false, options);
    assert.ok((await attempt(site)).retry);
    assert.equal(site.input.value, '');
    assert.equal(site.clicks(), 0);
  }
});

test('placeholder remains usable without the prehydration attribute', async () => {
  const site = page('/chat/123', '', true, false, { attrs: { placeholder: '消息' } });
  assert.ok((await attempt(site)).submitted);
});


for (const mode of ['dismiss', 'blocked', 'resized']) {
  test('last successful position is single-use and requires re-discovery: ' + mode, async () => {
    const options = { dismiss: mode === 'dismiss' };
    const site = page('/chat/123', '', true, false, options);
    assert.ok((await attempt(site)).submitted);
    options.hidden = true;
    if (mode === 'resized') options.width = 600;
    const result = await attempt(site, 'next');
    if (options.dismiss) assert.ok(result.submitted);
    else {
      assert.ok(result.retry);
      assert.ok((await attempt(site, 'again')).retry);
    }
    assert.equal(site.stages.filter(s => s === 'lastPoint').length, 1);
    assert.equal(site.clicks(), options.dismiss ? 2 : 1);
    assert.equal(site.issues[0].code, 'E17');
    if (mode === 'resized') assert.match(site.issues[0].action, /视口变化/);
  });
}
