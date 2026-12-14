(() => {
  if (globalThis.museTimerInstalled) return;
  globalThis.museTimerInstalled = true;
  let current;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function visible(el) {
    return el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  }

  function findInput() {
    let best, score = -1;
    for (const el of document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"],input[type="text"]')) {
      const r = el.getBoundingClientRect();
      if (r.width < 100 || r.height < 15 || !visible(el) || el.disabled || el.readOnly) continue;
      if (!el.isContentEditable && !('value' in el)) continue;
      const label = ['placeholder', 'aria-label', 'data-placeholder'].map(a => el.getAttribute(a)).join(' ');
      if (/搜索|search/i.test(label)) continue;
      const rank = r.bottom + (/消息|message/i.test(label) ? 10000 : 0);
      if (rank > score) { best = el; score = rank; }
    }
    return best;
  }

  function buttonMatching(pattern, root = document) {
    return [...root.querySelectorAll('button')].find(b => {
      const label = b.getAttribute('aria-label') || b.title || b.textContent;
      return pattern.test(label.trim()) && visible(b);
    });
  }
  const busy = () => !!buttonMatching(/^(stop\b|停止)/i);
  const read = el => (el.value ?? el.innerText).replace(/\u200b/g, '').trim();

  function wakeInput(el) {
    // 已经聚焦的输入框再调用 focus() 不会触发新一轮焦点事件。
    if (document.activeElement === el) el.blur();
    const r = el.getBoundingClientRect();
    const point = { bubbles: true, cancelable: true, composed: true, view: window,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerType: 'mouse', isPrimary: true };
    const down = { ...point, buttons: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', down));
    el.dispatchEvent(new MouseEvent('mousedown', down));
    el.focus({ preventScroll: true });
    el.dispatchEvent(new PointerEvent('pointerup', point));
    el.dispatchEvent(new MouseEvent('mouseup', point));
    el.dispatchEvent(new PointerEvent('click', { ...point, detail: 1 }));
  }

  function fill(el, text) {
    if (el.isContentEditable) {
      window.getSelection().selectAllChildren(el);
      document.execCommand('insertText', false, text);
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  // 只比较本轮启动之后新增的提示，避免旧聊天记录导致每次启动都暂停。
  function notices() {
    const text = document.body.innerText;
    return {
      delivery: (text.match(/^\s*(?:未确认送达|发送失败|未能发送|not delivered|failed to send)\s*$/gim) || []).length,
      browser: (text.match(/本地\s*(?:Chrome|浏览器)[^\n，。]{0,12}(?:离线|未连接|没连上|已断开)|local chrome (?:is )?(?:still )?offline/gi) || []).length
    };
  }

  function cancel() {
    if (!current) return;
    clearInterval(current.monitor);
    current = null;
  }

  function halt(job, reason) {
    if (job !== current) return;
    cancel();
    if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'halt', runId: job.id, reason }).catch(() => {});
  }

  function check(job) {
    if (job !== current) return false;
    if (!chrome.runtime?.id) { cancel(); return false; }
    if (job.recovery) return false;
    const now = notices();
    const reason = now.delivery > job.previous.delivery ? '未确认送达' :
      now.browser > job.previous.browser ? '本地 Chrome 离线' : '';
    job.previous = now;
    if (!reason) return true;
    if (job.enhanced && job.clicked) job.recovery = recover(job, reason);
    else halt(job, reason + '，请核对会话和连接');
    return false;
  }

  // 提交完成和异常监测可能同时触发，同一轮只请求一次点击。
  function wakeAfterSend(job) {
    return job.postWake ??= browserClick(job, findInput(), 'postSend').catch(() => false);
  }

  // 错误文字消失不能证明服务器已接收。只唤醒一次，不补发。
  async function recover(job, reason) {
    const ok = await wakeAfterSend(job);
    if (ok) await wait(2000);
    const message = reason + (ok ? '，已点击输入框，请核对' : '，请检查连接，未重发');
    halt(job, message);
    return { halt: message };
  }

  // 优先使用页面暴露的会话标识。通用首页没有标识时只信任当前文档。
  const documentKey = crypto.randomUUID();
  function target() {
    const node = findInput()?.closest('[data-conversation-id],[data-chat-id],[data-thread-id]');
    const key = node?.dataset.conversationId || node?.dataset.chatId || node?.dataset.threadId;
    const route = location.pathname + location.search + location.hash;
    const specific = /\/(?:chats?|c|conversations?|threads?|sessions?)\/(?!new(?:[/?#]|$))[^/?#]+|[?&](?:chatId|conversationId|threadId|sessionId)=[^&#]+|\/[\w-]{12,}(?:[/?#]|$)/i.test(route);
    return { url: location.href, key: key || (specific ? route : documentKey) };
  }

  function matches(job) {
    const page = target();
    return page.url === job.target.url && page.key === job.target.key;
  }

  function inputPoint(job, stage) {
    const el = job.input;
    if (!el || !el.isConnected || job.stage !== stage || !matches(job) || findInput() !== el ||
        document.visibilityState !== 'visible' || !document.hasFocus()) return null;
    const text = read(el);
    if (stage === 'before' ? text : stage === 'after' ? text !== job.text : text && text !== job.text) return null;
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !el.contains(hit) || hit.closest('button,a,[role="button"]')) return null;
    return { x, y };
  }

  async function browserClick(job, el, stage) {
    if (!el || job !== current || !matches(job)) return false;
    job.input = el;
    job.stage = stage;
    let clicked = false;
    const observe = event => { if (event.isTrusted) clicked = true; };
    el.addEventListener('click', observe, true);
    try {
      const ok = await chrome.runtime.sendMessage({ type: 'clickInput', runId: job.id, roundId: job.roundId, stage });
      return ok && clicked && job === current && matches(job) && el.contains(document.activeElement);
    } finally {
      el.removeEventListener('click', observe, true);
      job.stage = null;
      job.input = null;
    }
  }

  async function submit(job) {
    const ask = type => chrome.runtime.sendMessage({ type, runId: job.id, roundId: job.roundId });
    if (!navigator.onLine) return { retry: '网络离线，等待恢复' };
    if (location.href !== job.target.url) return { halt: '会话地址已改变，请核对' };
    if (busy()) return { retry: '等待 Muse 回复完成' };
    const el = findInput();
    if (!el) return { retry: '等待输入框恢复' };
    if (!matches(job)) return { halt: '无法确认原会话，请核对后重新开始' };
    if (read(el)) return { halt: '输入框有草稿，请核对后重新开始' };
    if (job.enhanced) {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return { retry: '等待 Muse 窗口获得焦点' };
      if (!await browserClick(job, el, 'before')) return { halt: '唤醒失败，请检查调试权限和输入框' };
    } else wakeInput(el);
    await wait(1100);
    if (!check(job) || !await ask('prepare') || !check(job)) return;
    if (!navigator.onLine || busy()) return { retry: '等待网络或页面恢复' };
    if (!el.isConnected || !el.contains(document.activeElement)) return { retry: '等待输入框就绪' };
    if (!matches(job) || read(el)) return { halt: '会话或草稿已变，请检查' };
    fill(el, job.text);
    await wait(500);
    if (job.enhanced && !await browserClick(job, el, 'after')) return { halt: '再次唤醒失败，请检查草稿' };
    const intact = () => check(job) && el.isConnected && el.contains(document.activeElement)
      && (!job.enhanced || (document.hasFocus() && document.visibilityState === 'visible'))
      && read(el) === job.text && matches(job) && navigator.onLine && !busy();
    if (!intact()) return { halt: '页面状态已变，请检查草稿' };
    const send = buttonMatching(/^(发送(?:消息|信息)?|send(?: message)?)(?:$|[\s(（])/i, el.closest('form') || document);
    const disabled = () => send && (!send.isConnected || send.disabled || send.getAttribute('aria-disabled') === 'true');
    for (let i = 0; disabled() && i < 10 && intact(); i++) await wait(500);
    if (disabled() || !intact()) return { halt: '无法提交，请检查连接和草稿' };
    if (!await ask('commit') || !intact() || disabled()) return;
    job.clicked = true;
    if (send) {
      send.click();
    } else {
      for (const type of ['keydown', 'keypress', 'keyup']) {
        el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    }

    // 提交后不再补按回车，避免网络慢时同一条消息发两次。
    if (job.enhanced) {
      await wait(500);
      if (job !== current) return;
      await wakeAfterSend(job);
      await wait(2000);
    } else await wait(2500);
    if (!check(job)) return;
    const input = findInput();
    if (!navigator.onLine || (!busy() && (!input || read(input) === job.text))) {
      if (job.enhanced) return job.recovery = recover(job, '提交结果不明');
      return halt(job, '提交结果不明，请检查会话，未重发');
    }
    return { submitted: true };
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg.type === 'inputPoint') {
      respond(current?.roundId === msg.roundId ? inputPoint(current, msg.stage) : null);
      return;
    }
    if (msg.type === 'ping') respond({ ok: !!findInput(), target: target() });
    if (msg.type === 'stopTimer' && current?.id === msg.runId) cancel();
    if (msg.type !== 'sendOnce') return;
    if (current?.roundId === msg.roundId) return;
    if (current?.id === msg.runId && !check(current)) return;
    cancel();
    const job = current = { ...msg, id: msg.runId, previous: notices() };
    job.monitor = setInterval(() => check(job), 3000);
    submit(job).then(result => job.recovery || result).then(result => respond(result ?? null), () => respond({ halt: '页面异常，请检查会话和草稿' }));
    return true;
  });
  const ready = () => chrome.runtime.sendMessage({ type: 'ready' }).catch(() => {});
  window.addEventListener('online', ready);
  ready();
})();
