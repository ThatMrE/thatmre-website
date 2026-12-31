import { addSeries, dayKey, recentWindow, syncWindow } from './lib/dates.js';
import { authorize, docWords, meetings, sentMail, whoAmI, youtubeSubscribers } from './lib/google.js';
import { postMetrics } from './lib/buffer.js';
import { linesAdded } from './lib/github.js';
import { substackFollowers } from './lib/substack.js';
import { load, recordFollowers, update } from './lib/store.js';

const SYNC_MINUTES = 30;
// Buffer refreshes its numbers daily and allows few requests a month, so ask less often.
const BUFFER_MS = { ok: 6 * 36e5, failed: 36e5 };

// Google tokens stay in session storage: in memory only, gone when Chrome closes.
const tokenKey = (email) => `token:${email}`;
async function googleToken(clientId, email) {
  const key = tokenKey(email);
  const saved = (await chrome.storage.session.get(key))[key];
  if (saved && saved.expires > Date.now()) return saved.token;
  const fresh = await authorize(clientId, { email, interactive: false }).catch(() => {
    throw new Error(`Reconnect ${email} in settings`);
  });
  await chrome.storage.session.set({ [key]: fresh });
  return fresh.token;
}

const setStatus = (key, error, more = false) =>
  update('status', (s) => { s[key] = { ok: !error, at: Date.now(), error: error || '', more }; });

// fn returns true when there is older data still to fetch.
async function attempt(key, fn) {
  try {
    const more = await fn();
    await setStatus(key, '', more === true);
  } catch (e) {
    await setStatus(key, e.message || String(e));
  }
}

const saveSeries = (metric, source, days) => update('series', (s) => { s[metric][source] = days; });

async function syncAll() {
  const now = new Date();
  const { settings, status } = await load('settings', 'status');
  const window = syncWindow(now, settings.weekStart);
  let more = false;

  const google = settings.accounts.map(async (email) => {
    let token;
    const withToken = (fn) => async () => {
      token ??= googleToken(settings.clientId, email);
      try {
        return await fn(await token);
      } catch (e) {
        if (e.status === 401) await chrome.storage.session.remove(tokenKey(email)); // next sync gets a new one
        throw e;
      }
    };
    await Promise.all([
      attempt(`emails:${email}`, withToken(async (t) => {
        const saved = (await load('cache')).cache.mail[email] || {};
        const seen = saved.ids ? saved : { ids: saved }; // version 1.0 stored the ids alone
        try {
          const res = await sentMail(t, seen, window);
          more ||= res.more;
          await saveSeries('emails', email, res.days);
          return res.more;
        } finally {
          await update('cache', (c) => { c.mail[email] = seen; });
        }
      })),
      attempt(`meetings:${email}`, withToken(async (t) => {
        const found = await meetings(t, window);
        const { calendar } = await update('cache', (c) => { c.calendar[email] = found; });
        const days = {};
        for (const d of Object.values(Object.assign({}, ...Object.values(calendar)))) days[d] = (days[d] || 0) + 1;
        await saveSeries('meetings', 'google', days);
      })),
      attempt(`words:${email}`, withToken(async (t) => {
        const state = (await load('cache')).cache.docs[email] || {};
        let written = {};
        try {
          const res = await docWords(t, state, now);
          written = res.written;
          more ||= res.more;
        } catch (e) {
          written = e.written || {};
          throw e;
        } finally {
          await update('cache', (c) => { c.docs[email] = state; });
          await update('series', (s) => { s.words[email] = addSeries(s.words[email], written); });
        }
      })),
      email === settings.accounts[0] && settings.social.youtube && attempt('youtube', withToken(async (t) => {
        const r = await youtubeSubscribers(t, settings.social.youtube);
        await recordFollowers('youtube', r.count, r.approx, dayKey(now));
      })),
    ]);
  });

  await Promise.all([
    ...google,
    settings.github.token && attempt('code', async () => {
      const { token, extraEmails, maxCommitLines } = settings.github;
      const options = { extraEmails: extraEmails.split(/[\s,]+/).filter(Boolean), maxCommitLines: Number(maxCommitLines) || 0 };
      // Reading a whole year of commits is slow, so do it once a day and only refresh recent days in between.
      const done = JSON.stringify([dayKey(now), settings.weekStart, options]);
      const { cache, series } = await load('cache', 'series');
      const full = cache.code.done !== done || !series.code.github;
      const range = full ? window : recentWindow(now, settings.weekStart);
      const days = await linesAdded(token, range, options);
      if (!full) for (const [d, n] of Object.entries(series.code.github)) if (d < dayKey(range.start)) days[d] = n;
      await saveSeries('code', 'github', days);
      await update('cache', (c) => { c.code = { done }; });
    }),
    settings.buffer.token && !(now - status.buffer?.at < BUFFER_MS[status.buffer?.ok ? 'ok' : 'failed']) && attempt('buffer', async () => {
      await chrome.storage.local.set({ posts: await postMetrics(settings.buffer.token, now) });
    }),
    settings.social.substack && attempt('substack', async () => {
      const r = await substackFollowers(settings.social.substack);
      await recordFollowers('substack', r.count, r.approx, dayKey(now));
    }),
  ]);
  await chrome.storage.local.set({ lastSync: Date.now() });
  if (more) chrome.alarms.create('catch-up', { delayInMinutes: 1 });
}

// Only one sync at a time; extra requests while one runs are dropped.
const sync = () => navigator.locks.request('sync', { ifAvailable: true }, (lock) => lock && syncAll());

async function connectGoogle() {
  const { settings } = await load('settings');
  const fresh = await authorize(settings.clientId, { interactive: true });
  const { email } = await whoAmI(fresh.token);
  await chrome.storage.session.set({ [tokenKey(email)]: fresh });
  await update('settings', (s) => { if (!s.accounts.includes(email)) s.accounts.push(email); });
  sync();
  return email;
}

async function disconnectGoogle(email) {
  await chrome.storage.session.remove(tokenKey(email));
  await update('settings', (s) => { s.accounts = s.accounts.filter((a) => a !== email); });
  const cache = await update('cache', (c) => { for (const k of ['mail', 'docs', 'calendar']) delete c[k][email]; });
  await update('series', (s) => {
    delete s.emails[email]; // word history stays: it cannot be fetched again
    s.meetings.google = {};
    for (const d of Object.values(Object.assign({}, ...Object.values(cache.calendar)))) s.meetings.google[d] = (s.meetings.google[d] || 0) + 1;
  });
  await update('status', (s) => { for (const k of Object.keys(s)) if (k.endsWith(`:${email}`)) delete s[k]; });
}

// Reading X and Instagram counts is opt-in: the reader runs only on sites you switched on and granted.
const READERS = { x: 'https://x.com/*', instagram: 'https://www.instagram.com/*' };
async function applyReaders() {
  const { settings } = await load('settings');
  const old = await chrome.scripting.getRegisteredContentScripts();
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: old.map((s) => s.id) });
  for (const [network, match] of Object.entries(READERS)) {
    if (!settings.autoRead[network] || !(await chrome.permissions.contains({ origins: [match] }))) continue;
    await chrome.scripting.registerContentScripts([{
      id: `read-${network}`, matches: [match], js: ['content/parse.js', 'content/reader.js'], runAt: 'document_idle',
    }]);
  }
}

const HANDLERS = {
  sync,
  connectGoogle,
  disconnectGoogle: (m) => disconnectGoogle(m.email),
  applyReaders,
  followersSeen: async (m, sender) => {
    const { settings } = await load('settings');
    const match = READERS[m.network];
    if (!match || !sender.url?.startsWith(match.slice(0, -1)) || !settings.autoRead[m.network]) return;
    if (!Number.isFinite(m.count) || m.count < 0) return;
    await recordFollowers(m.network, m.count, Boolean(m.approx), dayKey(Date.now()));
  },
};

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const handler = HANDLERS[m?.type];
  if (!handler) return false;
  // Web pages we read from may only report a count.
  const fromExtension = sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!fromExtension && m.type !== 'followersSeen') return false;
  Promise.resolve(handler(m, sender)).then((value) => reply({ ok: true, value }), (e) => reply({ ok: false, error: e.message }));
  return true;
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.alarms.create('sync', { periodInMinutes: SYNC_MINUTES });
  await applyReaders();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(async () => {
  if (!(await chrome.alarms.get('sync'))) await chrome.alarms.create('sync', { periodInMinutes: SYNC_MINUTES });
});
chrome.alarms.onAlarm.addListener(() => sync());
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
