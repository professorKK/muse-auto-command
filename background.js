importScripts('keepalive.js');

const museUrl = 'https://muse.ai/*';
const runKeys = ['running', 'runId', 'tabId', 'enhanced', 'lastRound', 'pendingText', 'activate', 'interval', 'options', 'random', 'avoidRepeat', 'lastSubmitted', 'target', 'attempt', 'nextAt', 'retryCount'];
let commands = Promise.resolve();

// 串行处理开始、停止和页面回报，防止旧任务覆盖新任务。
function enqueue(work) {
  const result = commands.then(work);
  commands = result.catch(error => console.warn('定时任务异常', error));
  return result;
}

const reasons = {
  E01: '调试连接失败', E02: '输入框被遮挡或不在视口内', E03: '未找到唯一可用的消息输入框',
  E04: '点击后输入框未获得焦点', E05: '标签页不可见或未激活', E06: '输入内容变化或存在草稿',
  E07: '发送按钮不可用', E08: '网络离线', E09: '无法确认送达', E10: 'Muse 提示本地 Chrome 离线',
  E11: '浏览器点击执行失败', E12: '页面加载或通信中断', E13: '目标会话发生变化',
  E14: '未检测到可信点击', E15: '等待 Muse 回复', E16: '任务状态异常', E17: '尝试上次成功的输入框位置'
};

function classify(reason) {
  const rules = [
    [/未确认送达|提交结果不明/, 'E09'], [/本地 Chrome/, 'E10'], [/草稿|内容已变/, 'E06'],
    [/会话|关闭/, 'E13'], [/输入框.*焦点|焦点/, 'E04'], [/输入框/, 'E03'], [/按钮/, 'E07'],
    [/离线|网络/, 'E08'], [/加载|重连|连接页面|唤醒|响应超时/, 'E12'], [/回复完成/, 'E15']
  ];
  return rules.find(([pattern]) => pattern.test(reason))?.[1] || 'E16';
}

// 日志仅保存在本地。每轮的重试和降级共用同一条记录。
async function diagnose(state, issue, outcome = '') {
  try {
    const { diagnostics = [] } = await chrome.storage.local.get('diagnostics');
    const round = state.attempt?.id;
    const latest = diagnostics[0];
    if (issue) {
      const code = issue.code || classify(issue.reason);
      const entry = {
        run: state.runId, round, time: Date.now(), code, reason: issue.reason || reasons[code],
        stage: issue.stage || (state.attempt?.committing ? '提交后检查' : '任务检查'),
        raw: String(issue.raw || '').replace(/https?:\/\/\S+/gi, '[网址]').slice(0, 400),
        retries: issue.retries ?? state.retryCount ?? 0, action: issue.action || '', outcome
      };
      if (round && latest?.round === round && latest.stage === entry.stage && latest.code === code)
        diagnostics.shift();
      diagnostics.unshift(entry);
    }
    let changed = !!issue;
    if (outcome && state.runId) {
      for (const item of diagnostics) {
        if (item.run === state.runId && !item.outcome) {
          changed = true;
          item.outcome = outcome;
        }
      }
    }
    if (changed) await chrome.storage.local.set({ diagnostics: diagnostics.slice(0, 30) });
  } catch (err) {
    console.warn('诊断记录写入失败', err);
  }
}

async function finish(reason, warning = false, raw = '') {
  const state = await chrome.storage.local.get(runKeys);
  const { tabId, runId } = state;
  await diagnose(state, warning ? { reason, raw } : null, warning ? '已暂停' : '手动停止');
  await chrome.storage.local.set({
    attempt: null, pendingText: null, target: null, running: false, tabId: null, runId: null, nextAt: 0, lastResult: reason, warning
  });
  clearTimeout(timer);
  await chrome.alarms.clear(alarmName);
  await chrome.storage.session.remove('activeRun');
  if (tabId != null) {
    chrome.tabs.sendMessage(tabId, { type: 'stopTimer', runId }).catch(() => {});
  }
  await chrome.action.setBadgeBackgroundColor({ color: '#b33221' });
  await chrome.action.setBadgeText({ text: warning ? '!' : '' });
}

function config(msg) {
  return {
    interval: Math.max(1, parseInt(msg.interval, 10) || 120),
    random: !!msg.random, activate: !!msg.activate, enhanced: msg.enhanced !== false, avoidRepeat: msg.avoidRepeat !== false,
    options: (msg.options ?? []).slice(0, 8).map(item => ({
      enabled: !!item.enabled, text: item.text.trim()
    }))
  };
}

function validationError(cfg) {
  const selected = cfg.options.filter(item => item.enabled);
  if (!selected.length) return '请至少勾选一条回复';
  if (selected.some(item => !item.text)) return '请填写或取消勾选空白项';
  return '';
}

function chooseText(cfg, lastSubmitted) {
  const selected = cfg.options.filter(item => item.enabled).map(item => item.text);
  const alternatives = cfg.avoidRepeat ? selected.filter(text => text !== lastSubmitted) : selected;
  // 只勾选一条或所有内容相同时，仍然发送选中的文案。
  const choices = alternatives.length ? alternatives : selected;
  return choices[Math.floor(Math.random() * choices.length)];
}

async function start(msg) {
  const old = await chrome.storage.local.get(runKeys);
  if (old.running) return;
  const cfg = config(msg);
  const error = validationError(cfg);
  if (error) return finish(error, true);
  const tabs = await chrome.tabs.query({ url: museUrl });
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, url: museUrl });
  const tab = active || (tabs.length === 1 && tabs[0]);
  if (!tab || tab.discarded || tab.frozen) return finish('请先切到要运行的 Muse 聊天页', true);

  const runId = crypto.randomUUID();
  try {
    const page = await contact(tab.id, { type: 'ping' });
    if (!page?.ok || page.target?.url !== tab.url) return finish('请先打开 Muse 会话，确认只有一个可用的消息输入框', true);
    await chrome.action.setBadgeText({ text: '' });
    await chrome.storage.session.set({ activeRun: runId });
    await saveAndArm({
      ...cfg, running: true, tabId: tab.id, runId, target: page.target, attempt: null,
      lastRound: null, pendingText: null, lastAt: 0, nextAt: Date.now(), retryCount: 0, lastResult: '准备发送', warning: false
    });
  } catch (error) {
    await finish('无法连接 Muse 页面，请刷新后重新开始', true, error.message);
  }
}

const alarmName = 'muse-send';
const uncertain = '提交结果不明，请核对会话，未重发';
let timer;
const stateOfRun = () => chrome.storage.local.get(runKeys);

async function contact(id, message) {
  try {
    const page = await chrome.tabs.sendMessage(id, { type: 'ping' });
    if (message.type === 'ping') return page;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
  }
  return chrome.tabs.sendMessage(id, message);
}

// 短计时器提高精度。后台被回收后，闹钟重新读取持久化的到期时间。
async function arm(at) {
  clearTimeout(timer);
  const delay = Math.max(0, at - Date.now());
  timer = setTimeout(() => enqueue(() => wake()), Math.min(delay, 2147483647));
  const when = Math.max(at, Date.now() + 30000);
  const alarm = await chrome.alarms.get(alarmName);
  if (!alarm || alarm.scheduledTime > when || alarm.scheduledTime < at || alarm.scheduledTime <= Date.now()) {
    await chrome.alarms.create(alarmName, { when });
  }
}

async function saveAndArm(changes) {
  await chrome.storage.local.set(changes);
  await arm(changes.attempt?.deadline ?? changes.nextAt);
}

async function retry(state, reason, pendingText = state.pendingText, raw = '') {
  const count = state.retryCount || 0;
  if (!reason.startsWith('点击未成功')) {
    await diagnose(state, { reason, raw, action: '等待恢复', retries: count + 1 });
  }
  const delay = [3, 5, 10, 30][Math.min(count, 3)];
  await saveAndArm({ attempt: null, pendingText: pendingText || null, retryCount: count + 1, nextAt: Date.now() + delay * 1000,
    lastResult: reason, lastIssue: reason, issueAt: Date.now() });
}

async function wake(id, ready = false) {
  const state = await stateOfRun();
  if (!state.running || (id != null && id !== state.tabId)) return;
  if (!state.target || (await chrome.storage.session.get('activeRun')).activeRun !== state.runId)
    return finish('浏览器或扩展已重启，请确认会话', true);
  const attempt = state.attempt;
  if (attempt) {
    if (attempt.deadline > Date.now()) return arm(attempt.deadline);
    if (attempt.committing) return finish(uncertain, true);
    return retry(state, '页面响应超时，正在重连');
  }
  if (state.nextAt > Date.now() && !(ready && state.retryCount)) return arm(state.nextAt);
  const cfg = config(state);
  const error = validationError(cfg);
  if (error) return finish(error, true);
  const tab = await chrome.tabs.get(state.tabId).catch(() => null);
  if (!tab) return finish('目标标签页已关闭', true);
  if (!tab.discarded && tab.status === 'loading') return retry(state, '页面加载中，等待恢复');
  if (tab.url !== state.target.url) return finish('会话地址已改变，请确认会话', true);
  if ((cfg.activate || cfg.enhanced) && !tab.active) await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  if (tab.discarded || tab.frozen) {
    if (tab.discarded) await chrome.tabs.reload(tab.id).catch(() => {});
    return retry(state, '等待标签页唤醒');
  }
  if (state.pendingText && !cfg.options.some(o => o.enabled && o.text === state.pendingText))
    return finish('待发送内容配置已变，请核对草稿', true);
  const now = Date.now();
  const round = { enhanced: cfg.enhanced, id: crypto.randomUUID(), deadline: now + 60000, text: state.pendingText || chooseText(cfg, state.lastSubmitted),
    delay: (cfg.interval + (cfg.random ? 1 + Math.random() * 4 : 0)) * 1000 };
  await saveAndArm({ attempt: round, lastAt: now, lastResult: '正在检查发送状态' });
  // 不占用命令队列，允许停止指令和点击前的授权请求进入。
  contact(tab.id, { type: 'sendOnce', runId: state.runId, roundId: round.id,
    target: state.target, text: round.text, enhanced: round.enhanced }).catch(error => ({ raw: error.message }))
    .then(report => enqueue(() => complete(round.id, report)));
}

async function complete(id, report) {
  const state = await stateOfRun();
  const round = state.attempt;
  if (!state.running || round?.id !== id) return;
  if (report?.halt) return finish(report.halt, true, report.raw);
  if (!round.committing) return retry(state, report?.retry || '正在重新连接页面', report?.pendingText, report?.raw);
  if (!report?.submitted) return finish(uncertain, true);
  await diagnose(state, null, report.degraded ? '普通点击兜底，已提交' : '已提交');
  await saveAndArm({ attempt: null, retryCount: 0, pendingText: null, lastRound: round.id, lastSubmitted: round.text,
    lastResult: '已提交，送达以 Muse 为准', nextAt: Math.max(round.clickedAt + round.delay, Date.now() + 1000) });
}

// 只接受当前主文档的请求。调试提示条可能改变布局，连接后再向原文档取坐标。
async function clickInput(state, sender, msg) {
  const round = state.attempt;
  const postSend = msg.stage === 'postSend';
  const active = round && round.id === msg.roundId && round.enhanced &&
    Date.now() < round.deadline && !!round.committing === postSend;
  const late = postSend && !round && state.lastRound === msg.roundId;
  if (state.enhanced === false || !(active || late) || sender.frameId !== 0 || !sender.documentId ||
      sender.url !== state.target.url || !sender.url.startsWith('https://muse.ai/')) return false;
  const target = { tabId: state.tabId };
  let attached = false;
  let code = 'E05';
  try {
    const tab = await chrome.tabs.get(state.tabId);
    if (tab.url !== sender.url) return { code: 'E13' };
    if (tab.status !== 'complete') return { code: 'E12' };
    if (!tab.active) return { code: 'E05' };
    code = 'E01';
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    code = 'E12';
    const point = await chrome.tabs.sendMessage(state.tabId, {
      type: 'inputPoint', roundId: msg.roundId, stage: msg.stage
    }, { documentId: sender.documentId });
    if (point?.code) return point;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    code = 'E11';
    const { x, y } = point;
    const mouse = (type, buttons) => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      { type, x, y, button: 'left', buttons, clickCount: 1 });
    await mouse('mousePressed', 1);
    await mouse('mouseReleased', 0);
    return true;
  } catch (error) {
    return { code, raw: error.message };
  } finally {
    if (attached) await chrome.debugger.detach(target).catch(() => {});
  }
}

async function handle(msg, sender) {
  if (msg.type === 'clearDiagnostics' && (!sender.tab || sender.url === chrome.runtime.getURL('popup.html'))) {
    await chrome.storage.local.set({ diagnostics: [], issueAt: 0, lastIssue: '' });
    return true;
  }
  if (msg.type === 'start') return start(msg);
  if (msg.type === 'stop') return finish('已停止');
  if (msg.type === 'updateCfg') return chrome.storage.local.set(config(msg));
  if (msg.type === 'ready') return wake(sender.tab.id, true);
  const state = await stateOfRun();
  if (!state.running || msg.runId !== state.runId || sender.tab?.id !== state.tabId) return false;
  if (msg.type === 'diagnostic') {
    if (!state.attempt || state.attempt.id !== msg.roundId) return false;
    if (msg.resolved) {
      const { diagnostics = [] } = await chrome.storage.local.get('diagnostics');
      const item = diagnostics[0];
      if (item?.round === msg.roundId && item.stage === msg.resolved) {
        item.action = '增强点击重试成功';
        item.retries = msg.retries;
        await chrome.storage.local.set({ diagnostics });
      }
    } else await diagnose(state, msg.issue);
    return true;
  }
  if (msg.type === 'clickInput') return clickInput(state, sender, msg);
  if (msg.type === 'halt') return finish(msg.reason, true);
  const round = state.attempt;
  if (!round || round.id !== msg.roundId || round.committing || Date.now() >= round.deadline) return false;
  if (msg.type === 'commit') {
    // 先持久化再允许点击。此后即使页面消失，也不能重试该轮。
    await chrome.storage.local.set({ attempt: { ...round, committing: true, clickedAt: Date.now() } });
  }
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!['start', 'stop', 'updateCfg', 'diagnostic', 'clearDiagnostics', 'ready', 'clickInput', 'prepare', 'commit', 'halt'].includes(msg.type)) return;
  enqueue(() => handle(msg, sender)).then(value => respond(value ?? null), () => respond(null));
  return true;
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === alarmName) enqueue(() => wake());
});
chrome.tabs.onRemoved.addListener(id => enqueue(async () => {
  const state = await stateOfRun();
  if (state.running && state.tabId === id) await finish(state.attempt?.committing ? uncertain : '目标标签页已关闭', true);
}));
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === 'complete' || info.frozen === false) enqueue(() => wake(id, true));
});
enqueue(() => wake());

// Chrome 对标签页的防回收设置以 tabId 为单位。仅还原本插件改过的标签页。
const ownershipKey = id => 'keepAliveTab:' + id;
let queue = Promise.resolve();

function schedule(work) {
  queue = queue.then(work).catch(error => console.warn('标签页防回收更新失败', error));
}

async function applyProtection(id, enabled) {
  const key = ownershipKey(id);
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab) {
    await chrome.storage.session.remove(key);
    return;
  }
  if (enabled && protectedSite(tab)) {
    if (tab.autoDiscardable) {
      await chrome.storage.session.set({ [key]: true });
      await chrome.tabs.update(id, { autoDiscardable: false });
    }
    return;
  }
  if ((await chrome.storage.session.get(key))[key]) {
    if (!tab.autoDiscardable) await chrome.tabs.update(id, { autoDiscardable: true });
    await chrome.storage.session.remove(key);
  }
}

function refreshTab(id) {
  schedule(async () => {
    const { keepAlive } = await chrome.storage.local.get({ keepAlive: true });
    await applyProtection(id, keepAlive);
  });
}

function refreshAll() {
  schedule(async () => {
    const [{ keepAlive }, tabs, owned] = await Promise.all([
      chrome.storage.local.get({ keepAlive: true }),
      chrome.tabs.query({}),
      chrome.storage.session.get(null)
    ]);
    for (const tab of tabs) {
      if (!protectedSite(tab) && !owned[ownershipKey(tab.id)]) continue;
      try {
        await applyProtection(tab.id, keepAlive);
      } catch (error) {
        console.warn('无法更新标签页', tab.id, error);
      }
    }
  });
}

chrome.runtime.onInstalled.addListener(refreshAll);
chrome.runtime.onStartup.addListener(refreshAll);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.keepAlive) refreshAll();
});
chrome.tabs.onCreated.addListener(tab => refreshTab(tab.id));
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.url || info.status === 'complete' || info.autoDiscardable === true) refreshTab(id);
});
chrome.tabs.onRemoved.addListener(id => schedule(() => chrome.storage.session.remove(ownershipKey(id))));
chrome.tabs.onReplaced.addListener((added, removed) => {
  schedule(() => chrome.storage.session.remove(ownershipKey(removed)));
  refreshTab(added);
});
refreshAll();

