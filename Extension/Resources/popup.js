const $ = id => document.getElementById(id);
let tabId, tabUrl;

function renderTask(task) {
  $('status').textContent = task ? `${task.status} · ${task.steps.length} steps${task.message ? ' · ' + task.message : ''}` : 'No task in this tab.';
  $('log').innerHTML = '';
  for (const s of task?.steps || []) {
    const li = document.createElement('li');
    li.textContent = `${s.action} ${s.label || ''}${s.value ? ' = "' + s.value + '"' : ''} → ${s.outcome || '…'} (${s.ms ?? '…'} ms)`;
    $('log').appendChild(li);
  }
}

function logText(task) {
  if (!task) return '';
  const lines = [`Goal: ${task.goal}`, `Status: ${task.status}`, `Message: ${task.message}`, `UA: ${navigator.userAgent}`, ''];
  for (const s of task.steps) lines.push(`${s.n}\t${s.action}\t${s.label || ''}\t${s.value || ''}\t${s.outcome || ''}\t${s.ms} ms\tmodel ${s.modelMs ?? 0} ms\t${s.url}`);
  return lines.join('\n');
}

(async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id; tabUrl = tab.url;
  renderTask(await browser.runtime.sendMessage({ type: 'getTask', tabId }));
  try {
    const a = await browser.runtime.sendMessage({ type: 'availability' });
    $('model').textContent = a?.available ? '· on-device model ready' : '· model unavailable: ' + (a?.reason || '?');
    if (a?.available) browser.runtime.sendMessage({ type: 'prewarm' }).catch(() => {});
  } catch (e) { $('model').textContent = '· native error: ' + e.message; }

  const profile = await browser.runtime.sendMessage({ type: 'getProfile' });
  for (const [k, v] of Object.entries(profile)) {
    $('profile').insertAdjacentHTML('beforeend', `<label>${k}<input data-k="${k}"></label>`);
    $('profile').querySelector(`[data-k="${k}"]`).value = v;
  }
})();

$('start').onclick = async () => {
  const goal = $('goal').value.trim(); if (!goal) return;
  await browser.runtime.sendMessage({ type: 'start', tabId, goal, url: tabUrl });
  window.close();
};
$('stop').onclick = () => browser.runtime.sendMessage({ type: 'stop', tabId });
$('copy').onclick = async () => {
  const t = await browser.runtime.sendMessage({ type: 'getTask', tabId });
  await navigator.clipboard.writeText(logText(t));
  $('copy').textContent = 'Copied';
};
$('save').onclick = async () => {
  const p = {};
  document.querySelectorAll('[data-k]').forEach(i => { p[i.dataset.k] = i.value; });
  await browser.runtime.sendMessage({ type: 'setProfile', profile: p });
  $('save').textContent = 'Saved';
};
$('demo').onclick = async () => {
  await browser.tabs.create({ url: browser.runtime.getURL('demo.html') });
  window.close();
};
browser.runtime.onMessage.addListener(m => { if (m.type === 'taskUpdated' && m.tabId === tabId) renderTask(m.task); });
