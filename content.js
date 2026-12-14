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
    clearTimeout(current.timer);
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
    const now = notices();
    if (now.delivery > job.previous.delivery) halt(job, '未确认送达，请核对消息后再开始');
    else if (now.browser > job.previous.browser) halt(job, '本地 Chrome 离线，请检查 Muse 官方扩展');
    job.previous = now;
    return job === current;
  }

  async function submit(job, cfg) {
    if (!navigator.onLine) return '网络离线，跳过本轮';
    if (busy()) return '上一轮还在执行，已跳过';
    if (!cfg.text) return halt(job, '请填写发送文字');
    const el = findInput();
    if (!el) return '未找到输入框，稍后再试';
    if (read(el)) return '输入框有草稿，已跳过';

    wakeInput(el);
    await wait(1100);
    if (!check(job)) return;
    if (!navigator.onLine || busy()) return '网络离线或页面忙，已跳过';
    if (!el.isConnected || !el.contains(document.activeElement) || read(el)) return '焦点或草稿已变，已跳过';
    fill(el, cfg.text);
    await wait(500);
    if (!check(job)) return;
    if (!el.isConnected || read(el) !== cfg.text || !el.contains(document.activeElement)) {
      return halt(job, '输入框内容或焦点已变，请检查草稿');
    }
    if (!navigator.onLine || busy()) return halt(job, '网络离线或页面忙，未提交，请检查草稿');
    const send = buttonMatching(/^(发送(?:消息|信息)?|send(?: message)?)(?:$|[\s(（])/i, el.closest('form') || document);
    if (send) {
      if (send.disabled || send.getAttribute('aria-disabled') === 'true') return halt(job, '发送按钮不可用，请检查连接和草稿');
      send.click();
    } else {
      for (const type of ['keydown', 'keypress', 'keyup']) {
        el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
    }

    // 提交后不再补按回车，避免网络慢时同一条消息发两次。
    await wait(2500);
    if (!check(job)) return;
    const input = findInput();
    if (!navigator.onLine || (!busy() && (!input || read(input) === cfg.text))) {
      return halt(job, '提交结果不明，请检查会话，未重发');
    }
    return { result: '已提交，送达以 Muse 为准', submittedText: cfg.text };
  }

  async function tick(job) {
    try {
      if (!check(job)) return;
      const cfg = await chrome.runtime.sendMessage({ type: 'prepare', runId: job.id });
      if (job !== current) return;
      if (!cfg) return halt(job, '无法连接插件后台，请刷新页面');
      if (cfg.error) return halt(job, cfg.error);
      const lastAt = Date.now();
      const outcome = await submit(job, cfg);
      if (!check(job)) return;
      const report = typeof outcome === 'string' ? { result: outcome } : outcome;
      const delay = (cfg.interval + (cfg.random ? 1 + Math.random() * 4 : 0)) * 1000;
      const nextAt = Math.max(lastAt + delay, Date.now() + 1000);
      const accepted = await chrome.runtime.sendMessage({ type: 'tickReport', runId: job.id, lastAt, nextAt, ...report });
      if (job !== current) return;
      if (!accepted) return cancel();
      job.timer = setTimeout(() => tick(job), Math.max(0, nextAt - Date.now()));
    } catch {
      halt(job, '页面异常，请刷新并检查会话');
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg.type === 'ping') respond({ ok: !!findInput() });
    if (msg.type === 'stopTimer' && current?.id === msg.runId) cancel();
    if (msg.type === 'startTimer') {
      cancel();
      const job = current = { id: msg.runId, previous: notices() };
      job.monitor = setInterval(() => check(job), 3000);
      respond({ ok: true });
      tick(job);
    }
  });
})();
