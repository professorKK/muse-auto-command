importScripts('keepalive.js');

const museUrl = 'https://muse.ai/*';
const runKeys = ['running', 'runId', 'tabId', 'activate', 'interval', 'options', 'random', 'avoidRepeat', 'lastSubmitted'];
let commands = Promise.resolve();

// 串行处理开始、停止和页面回报，防止旧任务覆盖新任务。
function enqueue(work) {
  const result = commands.then(work);
  commands = result.catch(error => console.warn('定时任务异常', error));
  return result;
}

async function finish(reason, warning = false) {
  const { tabId, runId } = await chrome.storage.local.get(runKeys);
  await chrome.storage.local.set({
    running: false, tabId: null, runId: null, nextAt: 0, lastResult: reason, warning
  });
  if (tabId != null) {
    chrome.tabs.sendMessage(tabId, { type: 'stopTimer', runId }).catch(() => {});
  }
  await chrome.action.setBadgeBackgroundColor({ color: '#b33221' });
  await chrome.action.setBadgeText({ text: warning ? '!' : '' });
}

function config(msg) {
  return {
    interval: Math.max(1, parseInt(msg.interval, 10) || 120),
    random: !!msg.random, activate: !!msg.activate, avoidRepeat: msg.avoidRepeat !== false,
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
    const ping = () => chrome.tabs.sendMessage(tab.id, { type: 'ping' });
    const response = await ping().catch(async () => {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      return ping();
    });
    if (!response?.ok) return finish('请先打开 Muse 会话，确认能看到输入框', true);
    await chrome.action.setBadgeText({ text: '' });
    await chrome.storage.local.set({
      ...cfg, running: true, tabId: tab.id, runId, lastAt: 0, nextAt: 0,
      lastResult: '准备发送', warning: false
    });
    const reply = await chrome.tabs.sendMessage(tab.id, { type: 'startTimer', runId });
    if (!reply?.ok) throw new Error('无法启动计时');
  } catch {
    await finish('无法连接 Muse 页面，请刷新后重新开始', true);
  }
}

async function handle(msg, sender) {
  if (msg.type === 'start') return start(msg);
  if (msg.type === 'stop') return finish('已停止');
  if (msg.type === 'updateCfg') return chrome.storage.local.set(config(msg));

  const state = await chrome.storage.local.get(runKeys);
  if (!state.running || msg.runId !== state.runId || sender.tab?.id !== state.tabId) return null;
  if (msg.type === 'prepare') {
    const cfg = config(state);
    const error = validationError(cfg);
    if (error) return { error };
    if (state.activate && !sender.tab.active) await chrome.tabs.update(state.tabId, { active: true });
    return { interval: cfg.interval, random: cfg.random, text: chooseText(cfg, state.lastSubmitted) };
  }
  if (msg.type === 'halt') return finish(msg.reason, true);
  if (msg.type === 'tickReport') {
    const report = { lastAt: msg.lastAt, nextAt: msg.nextAt, lastResult: msg.result };
    if (msg.submittedText) report.lastSubmitted = msg.submittedText;
    await chrome.storage.local.set(report);
    return true;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!['start', 'stop', 'updateCfg', 'prepare', 'halt', 'tickReport'].includes(msg.type)) return;
  enqueue(() => handle(msg, sender)).then(value => respond(value ?? null), () => respond(null));
  return true;
});

function checkPage(id) {
  enqueue(async () => {
    const state = await chrome.storage.local.get(runKeys);
    if (state.running && (id == null || state.tabId === id)) {
      await finish('页面已刷新或关闭，请确认会话后重新开始', true);
    }
  });
}
chrome.tabs.onRemoved.addListener(id => checkPage(id));
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === 'loading' || info.discarded) checkPage(id);
});
chrome.runtime.onInstalled.addListener(() => checkPage());
chrome.runtime.onStartup.addListener(() => checkPage());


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

