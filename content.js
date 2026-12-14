(() => {
  if (globalThis.museTimerInstalled) return;
  globalThis.museTimerInstalled = true;
  let current, draft, lastPoint;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function visible(el) {
    return el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  }

  // Muse 的预加载标记可能随页面初始化消失。只在没有该标记时使用明确的消息标签。
  function findInput() {
    const boxes = [...document.querySelectorAll('textarea')].filter(el =>
      visible(el) && !el.closest('[hidden],[inert],[aria-hidden="true"]'));
    const marked = boxes.filter(el => el.getAttribute('data-hatch-composer-prehydration-input') === 'true');
    const candidates = marked.length ? marked : boxes.filter(el => {
      const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || '';
      return /^(消息|message)$/i.test(label.trim());
    });
    if (candidates.length !== 1) return null;
    const [el] = candidates;
    return el.disabled || el.readOnly || el.getAttribute('aria-disabled') === 'true' ? null : el;
  }

  function buttonMatching(pattern, root = document) {
    return [...root.querySelectorAll('button')].find(b => {
      const label = b.getAttribute('aria-label') || b.title || b.textContent;
      return pattern.test(label.trim()) && visible(b);
    });
  }
  const busy = () => !!buttonMatching(/^(stop\b|停止)/i);
  const read = el => (el.value ?? el.innerText).replace(/\u200b/g, '').trim();

  function wakeInput(el, position) {
    // 已经聚焦的输入框再调用 focus() 不会触发新一轮焦点事件。
    if (document.activeElement === el) el.blur();
    const r = el.getBoundingClientRect();
    const point = { bubbles: true, cancelable: true, composed: true, view: window,
      clientX: position?.x ?? r.left + r.width / 2, clientY: position?.y ?? r.top + r.height / 2, pointerType: 'mouse', isPrimary: true };
    const down = { ...point, buttons: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', down));
    el.dispatchEvent(new MouseEvent('mousedown', down));
    el.focus({ preventScroll: true });
    el.dispatchEvent(new PointerEvent('pointerup', point));
    el.dispatchEvent(new MouseEvent('mouseup', point));
    el.dispatchEvent(new PointerEvent('click', { ...point, detail: 1 }));
  }

  function fill(el, text) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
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
    return job.postWake ??= wake(job, 'postSend').then(Boolean).catch(() => false);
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
    if (!el || !el.isConnected || job.stage !== stage || findInput() !== el) return { code: 'E03' };
    if (!matches(job)) return { code: 'E13' };
    if (document.visibilityState !== 'visible') return { code: 'E05' };
    const text = read(el);
    if (stage === 'before' ? text : stage === 'after' ? text !== job.text : text && text !== job.text)
      return { code: 'E06' };
    const rect = el.getBoundingClientRect();
    for (const row of [0.5, 0.25, 0.75]) {
      for (const col of [0.5, 0.75, 0.25, 0.9, 0.1]) {
        const x = rect.left + rect.width * col;
        const y = rect.top + rect.height * row;
        const hit = document.elementFromPoint(x, y);
        if (hit && el.contains(hit) && !hit.closest('button,a,[role="button"],[contenteditable="false"]'))
          return { x, y };
      }
    }
    return { code: 'E02' };
  }

  async function clickOnce(job, normal) {
    const el = job.input;
    const point = inputPoint(job, job.stage);
    if (point.code) return point;
    let clicked;
    const observe = event => {
      if (event.isTrusted) clicked = { x: event.clientX, y: event.clientY, view: viewport() };
    };
    el.addEventListener('click', observe, true);
    try {
      if (normal) wakeInput(el, point);
      else {
        const result = await chrome.runtime.sendMessage({
          type: 'clickInput', runId: job.id, roundId: job.roundId, stage: job.stage
        });
        if (result !== true) return result || { code: 'E12' };
        if (!clicked) return { code: 'E14' };
      }
      if (!el.isConnected || findInput() !== el) return { code: 'E03' };
      if (!el.contains(document.activeElement)) return { code: 'E04' };
      if (clicked && current === job && matches(job)) {
        lastPoint = { ...clicked, run: job.id, key: job.target.key, url: location.href, el };
      }
      return {};
    } catch (error) {
      return { code: 'E11', raw: error.message };
    } finally {
      el.removeEventListener('click', observe, true);
    }
  }

  // 调试器连接会改变可视区域，记录点击事件发生时的尺寸，连接后再比对。
  function viewport() {
    const v = window.visualViewport;
    return [window.innerWidth, window.innerHeight, window.devicePixelRatio,
      v?.width, v?.height, v?.scale, v?.offsetLeft, v?.offsetTop, window.scrollX, window.scrollY].join('/');
  }

  function recoveryPoint(job) {
    const p = job.recoveryPoint;
    if (!p || job.clicked || p.run !== job.id || p.key !== job.target.key ||
        p.url !== location.href || p.url !== job.target.url) return { code: 'E13' };
    if (document.visibilityState !== 'visible' || p.view !== viewport()) return { code: 'E05' };
    const hit = document.elementFromPoint(p.x, p.y);
    // 可以点击空白遮罩，但不能点击其他控件或用旧坐标提交。
    if (!hit || hit.closest('button,a,input,select,label,iframe,[role="button"],[role="link"],[contenteditable="true"]') ||
        (hit.closest('textarea') && hit !== p.el)) return { code: 'E02' };
    return { x: p.x, y: p.y };
  }

  async function tryLastPoint(job) {
    if (job !== current || !job.enhanced || job.clicked || job.usedPoint ||
        !lastPoint || lastPoint.run !== job.id || location.href !== job.target.url) return false;
    job.usedPoint = true;
    job.recoveryPoint = lastPoint;
    // 一次性使用，正常点击成功之前不反复点击旧位置。
    lastPoint = null;
    const result = await chrome.runtime.sendMessage({
      type: 'clickInput', runId: job.id, roundId: job.roundId, stage: 'lastPoint'
    }).catch(error => ({ raw: error.message }));
    job.recoveryPoint = null;
    if (result === true) await wait(500);
    if (current !== job) return false;
    const found = !!findInput();
    const action = result === true ? (found ? '点击后已重新找到输入框' : '点击后仍未找到输入框') :
      result?.code === 'E05' ? '视口变化或页面不可见，跳过旧坐标' : '旧坐标不可用，未继续点击';
    await chrome.runtime.sendMessage({ type: 'diagnostic', runId: job.id, roundId: job.roundId,
      issue: { code: 'E17', stage: '上次位置唤醒', action, raw: result?.raw }
    }).catch(() => {});
    return result === true;
  }

  const stages = { before: '填字前点击', after: '填字后点击', postSend: '发送后点击' };
  async function wake(job, stage) {
    // 普通点击只在本轮生效。发出消息后不重复点击或重发。
    const post = stage === 'postSend';
    const attempts = job.degraded || post ? 1 : 4;
    let recovered = false;
    for (let n = 1; n <= attempts; n++) {
      if (!recovered && (n === 2 || n === 3)) await wait(2000);
      if (job !== current || (!post && !check(job))) return null;
      if (n === 4) job.degraded = true;
      recovered = false;
      let el = findInput();
      if (!post && !el && await tryLastPoint(job)) el = findInput();
      if (job !== current) return null;
      if (stage === 'after' && (!draft || draft.el !== el || draft.changed)) return null;
      job.stage = stage;
      job.input = el;
      const issue = await clickOnce(job, job.degraded);
      job.input = null;
      job.stage = null;
      if (job !== current) return null;
      if (!issue.code) {
        if (n > 1 && !job.degraded) {
          await chrome.runtime.sendMessage({ type: 'diagnostic', runId: job.id, roundId: job.roundId,
            resolved: stages[stage], retries: n - 1 }).catch(() => {});
        }
        return el;
      }
      const unsafe = ['E13', 'E06'].includes(issue.code);
      const action = unsafe ? '停止点击' : post ? '不重复点击，核对提交结果' :
        n === attempts ? '等待恢复' : n === 3 ? '切换普通点击' : '2 秒后重试';
      await chrome.runtime.sendMessage({ type: 'diagnostic', runId: job.id, roundId: job.roundId,
        issue: { ...issue, stage: stages[stage], retries: Math.min(2, n - 1), action }
      }).catch(() => {});
      if (!post && ['E02', 'E03', 'E04', 'E14'].includes(issue.code)) recovered = await tryLastPoint(job);
      if (unsafe) {
        if (!post) halt(job, issue.code === 'E13' ? '会话已改变，请检查' : '内容已变，请检查草稿');
        return null;
      }
    }
    return null;
  }

  // 只有原文档、同一输入框、同一任务且未经编辑的插件草稿可以续发。
  function releaseDraft() {
    if (draft) draft.el.removeEventListener('input', draft.mark, true);
    draft = null;
  }

  async function submit(job) {
    const ask = type => chrome.runtime.sendMessage({ type, runId: job.id, roundId: job.roundId });
    if (!navigator.onLine) return { retry: '网络离线，等待恢复' };
    if (location.href !== job.target.url) return { halt: '会话地址已改变，请核对' };
    if (busy()) return { retry: '等待 Muse 回复完成' };
    let el = findInput();
    if (!el) {
      await tryLastPoint(job);
      if (!check(job)) return;
      el = findInput();
      if (!el) return { retry: '等待唯一可用的 Muse 消息输入框' };
    }
    if (!matches(job)) return { halt: '无法确认原会话，请核对后重新开始' };
    if (draft && draft.id !== job.id) releaseDraft();
    if (draft) {
      if (draft.el !== el || draft.changed || read(el) !== job.text || draft.text !== job.text)
        return { halt: '草稿或配置已变，请检查' };
    } else {
      if (read(el)) return { halt: '输入框有草稿，请核对后重新开始' };
      if (job.enhanced) {
        el = await wake(job, 'before');
        if (!el) return { retry: '点击未成功，等待恢复' };
      } else wakeInput(el);
      await wait(1100);
      if (!check(job) || !await ask('prepare') || !check(job)) return;
      if (!navigator.onLine || busy()) return { retry: navigator.onLine ? '等待 Muse 回复完成' : '网络离线，等待恢复' };
      if (!el.isConnected || findInput() !== el || !el.contains(document.activeElement)) return { retry: '等待输入框获得焦点' };
      if (!matches(job) || read(el)) return { halt: '会话或草稿已变，请检查' };
      fill(el, job.text);
      const owned = { id: job.id, el, text: job.text, changed: false };
      owned.mark = () => { owned.changed = true; };
      draft = owned;
      el.addEventListener('input', owned.mark, true);
      await wait(500);
    }
    const retryDraft = retry => ({ retry, pendingText: job.text });
    if (job.enhanced && !await wake(job, 'after')) {
      if (draft?.changed || !el.isConnected || read(el) !== job.text) return { halt: '请核对草稿' };
      return retryDraft('点击未成功，等待恢复');
    }
    const intact = () => check(job) && el.isConnected && findInput() === el && draft && !draft.changed &&
      el.contains(document.activeElement) && read(el) === job.text && matches(job) && navigator.onLine && !busy();
    function handleChange() {
      if (!el.isConnected || draft?.changed || read(el) !== job.text) return { halt: '输入内容已变，请检查草稿' };
      if (!matches(job)) return { halt: '会话地址已改变，请核对' };
      if (!navigator.onLine) return retryDraft('网络离线，等待恢复');
      return retryDraft(busy() ? '等待 Muse 回复完成' : '等待输入框获得焦点');
    }
    if (!intact()) return handleChange();
    const send = buttonMatching(/^(发送(?:消息|信息)?|send(?: message)?)(?:$|[\s(（])/i, el.closest('form') || document);
    const disabled = () => send && (!send.isConnected || send.disabled || send.getAttribute('aria-disabled') === 'true');
    for (let i = 0; disabled() && i < 10 && intact(); i++) await wait(500);
    if (disabled()) return retryDraft('发送按钮不可用，等待恢复');
    if (!intact()) return handleChange();
    if (!await ask('commit') || !intact() || disabled()) return;
    releaseDraft();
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
    if (location.href !== job.target.url) return { halt: '会话已变化，请核对提交结果' };
    const input = findInput();
    if (!navigator.onLine || (!busy() && (!input || read(input) === job.text))) {
      if (job.enhanced) return job.recovery = recover(job, '提交结果不明');
      return halt(job, '提交结果不明，请检查会话，未重发');
    }
    return { submitted: true, degraded: !!job.degraded };
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg.type === 'inputPoint') {
      if (!current || current.roundId !== msg.roundId) respond(null);
      else respond(msg.stage === 'lastPoint' ? recoveryPoint(current) : inputPoint(current, msg.stage));
      return;
    }
    if (msg.type === 'ping') respond({ ok: !!findInput(), target: target() });
    if (msg.type === 'stopTimer' && current?.id === msg.runId) { cancel(); releaseDraft(); }
    if (msg.type !== 'sendOnce') return;
    if (current?.roundId === msg.roundId) return;
    if (current?.id === msg.runId && !check(current)) return;
    cancel();
    const job = current = { ...msg, id: msg.runId, previous: notices() };
    job.monitor = setInterval(() => check(job), 3000);
    submit(job).then(result => job.recovery || result).then(result => respond(result ?? null), error => respond({ halt: '页面异常，请检查会话和草稿', raw: error.message }));
    return true;
  });
  const ready = () => chrome.runtime.sendMessage({ type: 'ready' }).catch(() => {});
  window.addEventListener('online', ready);
  ready();
})();
