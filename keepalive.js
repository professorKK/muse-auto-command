// 仅用于判断标签页是否需要防回收，不向页面注入脚本。
const protectedSites = ['muse.ai', 'douyin.com'];

function protectedSite(tab) {
  if (!tab.url) return;
  const url = new URL(tab.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  const host = url.hostname.replace(/\.$/, '');
  return protectedSites.find(domain => host === domain || host.endsWith('.' + domain));
}
