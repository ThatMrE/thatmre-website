import { cleanHandle, DEFAULTS, load, update } from './lib/store.js';
import { dayKey } from './lib/dates.js';

const $ = (id) => document.getElementById(id);
const fields = [...document.querySelectorAll('[name]')];
const ORIGINS = { x: 'https://x.com/*', instagram: 'https://www.instagram.com/*' };

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 6000);
}

async function send(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (!res?.ok) throw new Error(res?.error || 'Something went wrong');
  return res.value;
}

async function show() {
  const { settings } = await load('settings');
  for (const f of fields) {
    const [a, b] = f.name.split('.');
    const v = b ? settings[a][b] : settings[a];
    if (f.type === 'checkbox') f.checked = v;
    else f.value = v;
  }
  $('accounts').replaceChildren(...settings.accounts.map((email) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.textContent = 'Disconnect';
    button.setAttribute('aria-label', `Disconnect ${email}`);
    button.onclick = async () => { await send({ type: 'disconnectGoogle', email }); show(); };
    li.append(email, button);
    return li;
  }));
}

async function saveField(f) {
  const [a, b] = f.name.split('.');
  if (a === 'autoRead' && f.checked && !(await chrome.permissions.request({ origins: [ORIGINS[b]] }))) {
    f.checked = false;
    return;
  }
  let value = f.type === 'checkbox' ? f.checked : f.value.trim();
  if (a === 'social') value = f.value = cleanHandle(value);
  if (a === 'weekStart' || b === 'maxCommitLines') value = Number(value) || 0;
  const before = (await load('settings')).settings;
  await update('settings', (s) => { if (b) s[a][b] = value; else s[a] = value; });
  // A different handle is a different audience, so its history starts over.
  if (a === 'social' && before.social[b] && before.social[b] !== value) await update('followers', (all) => { delete all[b]; });
  const source = { 'github.token': 'code', 'buffer.token': 'buffer' }[f.name] || (a === 'social' && b);
  if (source) await update('status', (s) => { delete s[source]; });
  if (f.name === 'github.token' && !value) await update('series', (s) => { s.code = {}; });
  if (f.name === 'buffer.token') await chrome.storage.local.remove('posts');
  if (a === 'autoRead') await send({ type: 'applyReaders' });
  toast('Saved');
  if (a === 'github' || a === 'buffer' || a === 'social' || a === 'weekStart') send({ type: 'sync' }).catch(() => {});
}
for (const f of fields) f.onchange = () => saveField(f).catch((e) => toast(e.message));

$('redirect').value = chrome.identity.getRedirectURL();
$('copy').onclick = async () => { await navigator.clipboard.writeText($('redirect').value); toast('Copied'); };

$('connect').onclick = async (e) => {
  const clientId = document.querySelector('[name=clientId]').value.trim();
  if (!clientId) return toast('Paste your client ID first');
  e.target.disabled = true;
  try {
    await update('settings', (s) => { s.clientId = clientId; });
    toast(`Connected ${await send({ type: 'connectGoogle' })}`);
  } catch (err) {
    toast(err.message);
  }
  e.target.disabled = false;
  show();
};

const BACKUP = ['settings', 'series', 'manual', 'followers', 'todos', 'goals'];
$('export').onclick = async () => {
  const data = await load(...BACKUP);
  data.settings.github.token = '';
  data.settings.buffer.token = '';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = `dashboard-backup-${dayKey(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};
$('import').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const keep = {};
    for (const k of BACKUP) {
      const v = data?.[k];
      if (v && typeof v === 'object' && Array.isArray(v) === Array.isArray(DEFAULTS[k])) keep[k] = v;
    }
    if (!Object.keys(keep).length) throw new Error();
    if (!confirm('Restore this backup? It replaces what is on the dashboard now.')) return;
    if (keep.settings) {
      // Keep the keys already here, and leave page reading off until it is granted again.
      const { settings } = await load('settings');
      keep.settings.github = { ...keep.settings.github, token: settings.github.token };
      keep.settings.buffer = settings.buffer;
      keep.settings.autoRead = {};
    }
    await chrome.storage.local.set(keep);
    await send({ type: 'applyReaders' });
    toast('Backup restored');
    show();
  } catch {
    toast('That file is not a dashboard backup');
  }
};

show();
