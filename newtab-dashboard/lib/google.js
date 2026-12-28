import { HttpError, mapLimit, request } from './http.js';
import { addDays, dayKey } from './dates.js';

export const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.metadata',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/youtube.readonly',
];

// Google's token flow. Access tokens last an hour and are renewed silently while you stay signed in to Google.
export async function authorize(clientId, { email, interactive }) {
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPES.join(' '),
    state,
    prompt: interactive ? 'select_account consent' : 'none',
    ...(email && { login_hint: email }),
  });
  const back = await chrome.identity.launchWebAuthFlow({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    interactive,
    // Google redirects by script on the silent path, so do not stop at the first page load.
    ...(!interactive && { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 15000 }),
  });
  const res = new URLSearchParams(new URL(back).hash.slice(1));
  if (res.get('state') !== state) throw new Error('Google sign-in returned an unexpected response');
  if (!res.get('access_token')) throw new Error(res.get('error') || 'Google sign-in failed');
  return { token: res.get('access_token'), expires: Date.now() + (Number(res.get('expires_in')) - 120) * 1000 };
}

export const whoAmI = (token) => request('https://www.googleapis.com/oauth2/v3/userinfo', { token });

// Sent mail. The metadata scope cannot read message bodies.
// `state`: { ids: { messageId: day }, from } where `from` is set once everything back to that day is counted.
const MAX_NEW_MESSAGES = 250; // per run, to stay inside Gmail's per-minute quota
export async function sentMail(token, state, { start }) {
  const base = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
  const from = dayKey(start);
  const ids = (state.ids ??= {});
  const complete = Boolean(state.from && state.from <= from);
  state.from = null; // a run that stops half way leaves a gap, so the next one must look at everything
  let pageToken = '', budget = MAX_NEW_MESSAGES, more = false;
  do {
    const list = await request(`${base}?labelIds=SENT&maxResults=100${pageToken && `&pageToken=${pageToken}`}`, { token });
    const page = (list.messages || []).map((m) => m.id);
    let fresh = page.filter((id) => !ids[id]);
    // Newest first: with no gaps behind us, a page of known messages means the rest are known too.
    const caughtUp = complete && !fresh.length;
    if (fresh.length > budget) { fresh = fresh.slice(0, budget); more = true; }
    budget -= fresh.length;
    await mapLimit(fresh, 4, async (id) => {
      try {
        const m = await request(`${base}/${id}?format=minimal&fields=id,internalDate`, { token });
        ids[id] = dayKey(Number(m.internalDate));
      } catch (e) {
        if (e.status !== 404) throw e; // deleted since we listed it
      }
    });
    const done = caughtUp || page.some((id) => ids[id] && ids[id] < from);
    pageToken = done || more ? '' : list.nextPageToken || '';
  } while (pageToken);
  const days = {};
  for (const [id, d] of Object.entries(ids)) {
    if (d >= from) days[d] = (days[d] || 0) + 1;
    else if (!more) delete ids[id];
  }
  if (!more) state.from = from;
  return { days, more };
}

// A meeting is a timed event you have not declined with at least one other person on it.
export const isMeeting = (e) => {
  if (e.status === 'cancelled' || !e.start?.dateTime) return false;
  const people = (e.attendees || []).filter((a) => !a.resource);
  if (people.some((a) => a.self && a.responseStatus === 'declined')) return false;
  return people.some((a) => !a.self);
};

// Returns { eventKey: day }, so the same meeting on two of your calendars counts once.
export async function meetings(token, { start, end }) {
  const out = {};
  let pageToken = '';
  do {
    const p = new URLSearchParams({
      timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', maxResults: '2500', eventTypes: 'default',
      fields: 'nextPageToken,items(iCalUID,status,start,attendees(self,resource,responseStatus))',
      ...(pageToken && { pageToken }),
    });
    const res = await request(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${p}`, { token });
    for (const e of res.items || []) {
      const at = Date.parse(e.start?.dateTime);
      if (isMeeting(e) && at >= +start) out[`${e.iCalUID}|${at}`] = dayKey(at);
    }
    pageToken = res.nextPageToken || '';
  } while (pageToken);
  return out;
}

export const countWords = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu) || []).length;

// Google Docs keeps no word history, so this compares each changed doc with the count from the last sync and
// credits the growth to the day of the edit. The first sync only records starting counts.
// `state`: { since, cursor, words: { docId: { n, modified } } }
export async function docWords(token, state, now) {
  state.since ??= new Date(now).toISOString();
  state.cursor ??= addDays(now, -90).toISOString();
  state.words ??= {};
  const p = new URLSearchParams({
    q: `mimeType='application/vnd.google-apps.document' and trashed=false and modifiedTime >= '${state.cursor}'`,
    orderBy: 'modifiedTime', pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    fields: 'nextPageToken,files(id,createdTime,modifiedTime,ownedByMe,lastModifyingUser(me))',
  });
  const res = await request(`https://www.googleapis.com/drive/v3/files?${p}`, { token });
  const files = res.files || [];
  const written = {};
  await mapLimit(files.filter((f) => state.words[f.id]?.modified !== f.modifiedTime), 4, async (f) => {
    let text;
    try {
      text = await request(`https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=text/plain`, { token, as: 'text' });
    } catch (e) {
      // Too large, copying disabled, or gone: skip this doc, keep the rest.
      if (e instanceof HttpError && (e.status === 404 || /exportSizeLimitExceeded|cannotExportFile|cannotDownloadFile/.test(e.reason))) return;
      throw e;
    }
    const n = countWords(text);
    const mine = Boolean(f.lastModifyingUser?.me);
    const before = state.words[f.id]?.n ?? (mine && f.ownedByMe && f.createdTime > state.since ? 0 : n);
    state.words[f.id] = { n, modified: f.modifiedTime };
    if (mine && n > before) {
      const day = dayKey(f.modifiedTime);
      written[day] = (written[day] || 0) + n - before;
    }
  }).catch((e) => { e.written = written; throw e; }); // counts already taken must still be saved
  const last = files.at(-1)?.modifiedTime;
  const advanced = Boolean(last && last !== state.cursor);
  if (last) state.cursor = last;
  return { written, more: Boolean(res.nextPageToken && advanced) };
}

export async function youtubeSubscribers(token, handle) {
  const p = new URLSearchParams({ part: 'statistics', forHandle: `@${handle}` });
  const res = await request(`https://www.googleapis.com/youtube/v3/channels?${p}`, { token });
  const stats = res.items?.[0]?.statistics;
  if (!stats) throw new Error(`No YouTube channel found for @${handle}`);
  if (stats.hiddenSubscriberCount) throw new Error('This channel hides its subscriber count');
  const count = Number(stats.subscriberCount);
  return { count, approx: count >= 1000 }; // YouTube rounds public counts to three digits
}
