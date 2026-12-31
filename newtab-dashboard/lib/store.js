// Everything lives in chrome.storage.local on this computer.
export const DEFAULTS = {
  settings: {
    clientId: '',
    accounts: [], // Google account emails
    weekStart: 1,
    github: { token: '', extraEmails: '', maxCommitLines: 10000 },
    buffer: { token: '' },
    social: { linkedin: '', x: '', substack: '', instagram: '', youtube: '' },
    autoRead: { x: false, instagram: false },
  },
  series: { words: {}, emails: {}, meetings: {}, code: {} }, // metric -> source -> { day: count }
  manual: { words: {}, emails: {}, meetings: {}, code: {} }, // metric -> { day: count }
  followers: {}, // network -> { count, approx, at, history: { day: count } }
  posts: {}, // network -> { posts, impressions, reactions, comments } over the last 30 days, from Buffer
  todos: [], // { id, text, created: day, done: day | null }
  goals: [], // { id, month, title, target, current, metric }
  status: {}, // source -> { ok, at, error, more }
  cache: { mail: {}, docs: {}, calendar: {}, code: {} }, // per Google account, except code
  lastSync: 0,
};

const withDefaults = (key, value) => {
  const base = structuredClone(DEFAULTS[key]);
  if (value === undefined) return base;
  if (Array.isArray(base) || typeof base !== 'object') return value;
  const out = { ...base, ...value };
  if (key === 'settings') for (const k of ['github', 'buffer', 'social', 'autoRead']) out[k] = { ...base[k], ...value[k] };
  return out;
};

export async function load(...keys) {
  const wanted = keys.length ? keys : Object.keys(DEFAULTS);
  const raw = await chrome.storage.local.get(wanted);
  return Object.fromEntries(wanted.map((k) => [k, withDefaults(k, raw[k])]));
}

// Read, change, write under a lock, so two open tabs and the background sync never lose each other's edits.
// fn may mutate its argument or return a replacement.
export function update(key, fn) {
  return navigator.locks.request(`store:${key}`, async () => {
    const value = (await load(key))[key];
    const next = (await fn(value)) ?? value;
    await chrome.storage.local.set({ [key]: next });
    return next;
  });
}

export const NETWORKS = {
  linkedin: { name: 'LinkedIn', url: (h) => `https://www.linkedin.com/in/${h}/` },
  x: { name: 'X', url: (h) => `https://x.com/${h}` },
  substack: { name: 'Substack', url: (h) => `https://substack.com/@${h}` },
  instagram: { name: 'Instagram', url: (h) => `https://www.instagram.com/${h}/` },
  youtube: { name: 'YouTube', url: (h) => `https://www.youtube.com/@${h}` },
};

export const hasSources = (s) => Boolean(s.accounts.length || s.github.token || s.buffer.token || s.social.substack);

export const METRICS = {
  words: { name: 'Words written', unit: 'words' },
  emails: { name: 'Emails sent', unit: 'emails' },
  meetings: { name: 'Meetings', unit: 'meetings' },
  code: { name: 'Lines of code', unit: 'lines' },
};

// Accepts "@name", "name" or a full profile URL.
export const cleanHandle = (s) => {
  let h = String(s || '').trim();
  if (/^https?:\/\/|^[\w.-]+\.\w+\//.test(h)) {
    h = h.replace(/^https?:\/\//, '').split(/[?#]/)[0].replace(/\/+$/, '').replace(/^[^/]+\//, '').replace(/^in\//, '').split('/')[0];
  }
  try { h = decodeURIComponent(h); } catch { /* keep as typed */ }
  return h.replace(/^@/, '').replace(/[/\s]/g, '');
};

export const recordFollowers = (network, count, approx = false, day) =>
  update('followers', (f) => {
    const prev = f[network] || { history: {} };
    f[network] = { count, approx, at: Date.now(), history: { ...prev.history, [day]: count } };
  });
