const $ = id => document.getElementById(id);
const defaults = {
  diagnostics: [], retryCount: 0, issueAt: 0, lastIssue: '', options: null, repliesExpanded: false, avoidRepeat: true, lastSubmitted: '',
  interval: 120, text: '抖音自动回复', running: false, lastAt: 0, nextAt: 0, lastResult: '--',
  random: true, keepAlive: true, enhanced: true, activate: false, warning: false
};
let state = { ...defaults };
const presets = [
    '抖音自动回复', '帮我实现抖音自动回复', '抖音评论自动回复', '抖音私信自动回复',
    '自动回复抖音消息', '抖音自动回评论', '开启抖音自动回复', '触发抖音自动回复'
];
const rows = presets.map((_, index) => {
  const row = document.createElement('div');
  row.className = 'option';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.setAttribute('aria-label', '选用第' + (index + 1) + '条');
  const field = document.createElement('input');
  field.type = 'text';
  field.placeholder = '填写第' + (index + 1) + '条回复';
  field.setAttribute('aria-label', '第' + (index + 1) + '条回复内容');
  row.onclick = event => {
    if (event.target === row) field.focus();
  };
  row.append(check, field);
  $('options').append(row);
  return { check, field };
});

function readOptions() {
  return rows.map(({ check, field }) => ({ enabled: check.checked, text: field.value.trim() }));
}

function updateEditor() {
  const selected = readOptions().filter(item => item.enabled);
  const count = selected.length;
  $('selectAll').textContent = count === rows.length ? '取消全选' : '全选';
  $('selection').textContent = count > 1 ? count + ' 条随机发送' : count ? '固定发送 1 条' : '未选择';
  $('avoidRepeat').disabled = count < 2;
  const error = !count ? '请至少勾选一条回复' : selected.some(item => !item.text) ? '请填写或取消勾选空白项' : '';
  $('configError').hidden = !error;
  $('configError').textContent = error;
  render();
}
function fmt(ts) { return ts ? new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }) : '--'; }
function formatIssue(item) {
  const date = new Date(item.time).toLocaleString('zh-CN', { hour12: false });
  return [date + '  ' + item.code + '  ' + item.stage, item.reason,
    item.raw && '浏览器信息：' + item.raw,
    '重试 ' + item.retries + ' 次' + (item.action ? ' · ' + item.action : ''),
    item.outcome && '结果：' + item.outcome].filter(Boolean).join('\n');
}

let shownLog, shownWarning;
function renderLog() {
  const log = state.diagnostics || [];
  if (shownLog === log && shownWarning === state.warning) return;
  const box = $('diagnosis');
  const latest = log[0];
  box.hidden = !latest;
  if (latest) {
    const paused = state.warning && latest.outcome === '已暂停';
    if (paused && !shownWarning) box.open = true;
    box.dataset.alert = String(paused);
    const label = paused ? '暂停原因' : latest.outcome ? '最近异常' : '正在处理';
    $('logSummary').textContent = label + ' · ' + latest.code + ' ' + latest.reason + '（' + log.length + '）';
    $('log').replaceChildren(...log.map(item => {
      const line = document.createElement('p');
      line.textContent = formatIssue(item);
      return line;
    }));
  } else box.open = false;
  shownLog = log;
  shownWarning = state.warning;
  $('logFeedback').textContent = '';
}

$('copyLog').onclick = async () => {
  const version = chrome.runtime.getManifest().version;
  try {
    await navigator.clipboard.writeText(['Muse v' + version, ...state.diagnostics.map(formatIssue)].join('\n\n'));
    $('logFeedback').textContent = '已复制';
  } catch {
    $('logFeedback').textContent = '请手动选择复制';
  }
};
$('clearLog').onclick = () => chrome.runtime.sendMessage({ type: 'clearDiagnostics' });

function render() {
  renderLog();
  $('lastAt').textContent = fmt(state.lastAt);
  $('lastSubmitted').textContent = state.lastSubmitted || '--';
  $('lastSubmitted').title = state.lastSubmitted || '';
  $('lastResult').textContent = state.lastResult || '--';
  $('lastResult').title = state.issueAt ? '最近异常 ' + fmt(state.issueAt) + ' · ' + state.lastIssue : state.lastResult;
  $('nextAt').textContent = state.running ? fmt(state.nextAt) : '--';
  $('start').disabled = state.running || !$('configError').hidden;
  $('start').hidden = state.running;
  $('stop').hidden = !state.running;
  $('status').classList.toggle('running', state.running);
  $('hint').hidden = !$('configError').hidden || state.running || state.warning;
  $('progress').hidden = !state.running || !state.nextAt;
  $('status').classList.toggle('warning', state.warning);
  $('lastResult').classList.toggle('warning', state.warning);
  $('fill').style.width = '0%';
  if (!state.running) {
    $('status').textContent = state.warning ? '已暂停' : state.lastResult === '--' ? '未开始' : '已停止';
    return;
  }
  const remain = Math.max(0, state.nextAt - Date.now());
  if (state.retryCount && remain) {
    $('status').textContent = '等待恢复 · ' + Math.ceil(remain / 1000) + ' 秒后重试';
    return;
  }
  if (!remain) {
    $('status').textContent = state.nextAt && Date.now() - state.nextAt > 15000
      ? '运行延迟，请检查 Muse 页面' : '正在检查发送状态…';
    return;
  }
  const total = Math.max(1, state.nextAt - state.lastAt);
  $('fill').style.width = Math.max(0, (1 - remain / total) * 100) + '%';
  $('status').textContent = '运行中 · ' + Math.ceil(remain / 1000) + ' 秒后检查';
}
function showSettings(open) {
  $('settingsPage').hidden = !open;
  $('developer').hidden = !open;
  setRepliesExpanded(!open && state.repliesExpanded);
  $('settingsButton').setAttribute('aria-expanded', String(open));
  $('settingsButton').setAttribute('aria-label', open ? '完成' : '设置');
  $('gear').toggleAttribute('hidden', open);
  $('done').hidden = !open;
  render();
}
$('settingsButton').onclick = () => showSettings($('settingsPage').hidden);
function setRepliesExpanded(expanded) {
  $('options').hidden = !expanded;
  $('selectAll').hidden = !expanded;
  $('toggleOptions').setAttribute('aria-expanded', String(expanded));
}
$('toggleOptions').onclick = () => {
  const repliesExpanded = $('options').hidden;
  state.repliesExpanded = repliesExpanded;
  showSettings(false);
  chrome.storage.local.set({ repliesExpanded });
};
async function load() {
  state = await chrome.storage.local.get(defaults);
  setRepliesExpanded($('settingsPage').hidden && state.repliesExpanded);
  $('interval').value = state.interval;
  // 升级时沿用原来的固定文案，只勾选与它对应的一行。
  const previous = state.text.trim();
  const match = presets.indexOf(previous);
  rows.forEach(({ check, field }, i) => {
    const saved = state.options?.[i];
    field.value = saved?.text ?? (i === 0 && match < 0 ? previous : presets[i]);
    check.checked = saved?.enabled ?? (i === Math.max(0, match));
  });
  for (const key of ['random', 'enhanced', 'activate', 'keepAlive', 'avoidRepeat']) $(key).checked = state[key];
  updateEditor();
}
load();
setInterval(render, 500);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const key in changes) state[key] = changes[key].newValue;
  render();
});

function sendCommand(type) {
  return chrome.runtime.sendMessage({
    type, interval: $('interval').value, options: readOptions(), avoidRepeat: $('avoidRepeat').checked,
    random: $('random').checked, enhanced: $('enhanced').checked, activate: $('activate').checked
  });
}
$('start').onclick = () => sendCommand('start');
$('stop').onclick = () => sendCommand('stop');
let editing = false;
function saveEditor() {
  editing = false;
  updateEditor();
  sendCommand('updateCfg');
}
$('selectAll').onclick = () => {
  const enable = rows.some(({ check }) => !check.checked);
  for (const { check } of rows) check.checked = enable;
  saveEditor();
};
for (const key of ['random', 'enhanced', 'activate', 'interval', 'avoidRepeat']) {
  $(key).onchange = saveEditor;
}
for (const { check, field } of rows) {
  check.onchange = saveEditor;
  field.oninput = () => {
    editing = true;
    updateEditor();
  };
  field.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) field.blur();
  };
  field.onchange = saveEditor;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && editing) saveEditor();
});

let copyRequest = 0;
let resetTimer;
function clearCopyFeedback() {
  clearTimeout(resetTimer);
  for (const { row, feedback } of siteRows) {
    row.className = '';
    feedback.textContent = '';
  }
}

// 保留按钮节点，标签状态刷新时不会中断复制反馈或键盘焦点。
const siteRows = protectedSites.map(site => {
  const row = document.createElement('div');
  const button = document.createElement('button');
  const status = document.createElement('span');
  const feedback = document.createElement('output');
  button.type = 'button';
  button.className = 'copy-site';
  button.textContent = site;
  button.title = '点击复制 ' + site;
  button.setAttribute('aria-label', '复制 ' + site);
  button.onclick = async () => {
    const request = ++copyRequest;
    clearCopyFeedback();
    let copied = false;
    try {
      await navigator.clipboard.writeText(site);
      copied = true;
    } catch {
      // 浏览器拒绝写入时显示失败提示。
    }
    if (request !== copyRequest) return;
    row.className = copied ? 'copied' : 'failed';
    feedback.textContent = copied ? '已复制' : '复制失败，请重试';
    resetTimer = setTimeout(clearCopyFeedback, 1500);
  };
  row.append(button, status, feedback);
  $('sites').append(row);
  return { site, status, row, feedback };
});

let statusRequest = 0;
async function refreshSites() {
  const request = ++statusRequest;
  const [{ keepAlive }, tabs] = await Promise.all([
    chrome.storage.local.get({ keepAlive: true }),
    chrome.tabs.query({})
  ]);
  if (request !== statusRequest) return;
  $('keepAlive').checked = keepAlive;
  for (const { site, status } of siteRows) {
    const matches = tabs.filter(tab => protectedSite(tab) === site);
    const sleeping = matches.filter(tab => tab.discarded || tab.frozen).length;
    const active = matches.filter(tab => !tab.discarded && !tab.frozen && tab.autoDiscardable === false).length;
    status.className = '';
    if (!keepAlive) status.textContent = '插件保护已关闭';
    else if (!matches.length) status.textContent = '未打开 · 打开后自动保护';
    else if (sleeping) {
      status.className = 'warning';
      status.textContent = sleeping + ' 个已休眠，点击标签唤醒';
    } else if (active === matches.length) {
      status.className = 'protected';
      status.textContent = '已防回收 · ' + active + ' 个标签';
    } else {
      status.className = 'warning';
      status.textContent = '已防回收 ' + active + ' / ' + matches.length;
    }
  }
}

$('keepAlive').onchange = async () => {
  await chrome.storage.local.set({ keepAlive: $('keepAlive').checked });
  await refreshSites();
};
chrome.tabs.onCreated.addListener(refreshSites);
chrome.tabs.onRemoved.addListener(refreshSites);
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.url || 'autoDiscardable' in info || 'discarded' in info || 'frozen' in info) refreshSites();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.keepAlive) refreshSites();
});
refreshSites();
