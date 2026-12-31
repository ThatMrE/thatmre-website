import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addSeries, dayKey, recentWindow, startOfWeek, syncWindow, totals } from '../lib/dates.js';
import { countWords, docWords, isMeeting, meetings, sentMail } from '../lib/google.js';
import { postMetrics } from '../lib/buffer.js';
import { linesAdded } from '../lib/github.js';
import { cleanHandle } from '../lib/store.js';
import '../content/parse.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const stubFetch = (t, fn) => t.mock.method(globalThis, 'fetch', async (url, init) => fn(new URL(url), init));
const now = new Date(2026, 6, 15, 12); // Wednesday

test('totals split day, week and month', () => {
  const days = { '2026-07-15': 5, '2026-07-13': 3, '2026-07-12': 7, '2026-07-01': 1, '2026-06-30': 100, '2026-07-31': 2, '2026-08-01': 50, '2026-01-01': 1, '2025-12-31': 9 };
  assert.deepEqual(totals(days, now, 1), { day: 5, week: 8, month: 18, year: 119, monthToDate: 16 });
  assert.equal(totals(days, now, 0).week, 15);
});

test('weeks start correctly on a Sunday, and the window covers week, month and chart', () => {
  assert.equal(dayKey(startOfWeek(new Date(2026, 6, 19), 1)), '2026-07-13');
  assert.equal(dayKey(startOfWeek(new Date(2026, 6, 19), 0)), '2026-07-19');
  const w = recentWindow(new Date(2026, 6, 31), 1); // week runs into August
  assert.equal(dayKey(w.start), '2026-07-01');
  assert.equal(dayKey(w.end), '2026-08-03');
  assert.equal(dayKey(recentWindow(new Date(2026, 6, 2)).start), '2026-06-19');
  assert.equal(dayKey(syncWindow(now).start), '2026-01-01');
  assert.equal(dayKey(syncWindow(new Date(2026, 0, 2)).start), '2025-12-20');
  assert.equal(dayKey(addDays(new Date(2026, 11, 31), 1)), '2027-01-01');
  assert.deepEqual(addSeries({ a: 1 }, { a: 2, b: 1 }, undefined), { a: 3, b: 1 });
});

test('follower text parsing', () => {
  assert.deepEqual(parseFollowers('1,234 Followers'), { count: 1234, approx: false });
  assert.deepEqual(parseFollowers('12.3K Followers'), { count: 12300, approx: true });
  assert.deepEqual(parseFollowers('1.2M followers'), { count: 1200000, approx: true });
  assert.deepEqual(parseFollowers('987 followers'), { count: 987, approx: false });
  assert.equal(parseFollowers('56 Following'), null);
});

test('handles from names and URLs', () => {
  for (const s of ['@me', 'me', 'https://x.com/me', 'https://www.linkedin.com/in/me/?a=1', 'instagram.com/me/', 'https://substack.com/@me/notes']) assert.equal(cleanHandle(s), 'me');
});

test('word counting', () => {
  assert.equal(countWords("\uFEFFDon't count - dashes; it’s well-made. 3 más"), 7);
});

test('what counts as a meeting', () => {
  const start = { dateTime: '2026-07-15T10:00:00Z' };
  const me = { self: true, responseStatus: 'accepted' };
  assert.equal(isMeeting({ start, attendees: [me, {}] }), true);
  assert.equal(isMeeting({ start, attendees: [{ ...me, responseStatus: 'declined' }, {}] }), false);
  assert.equal(isMeeting({ start, attendees: [me, { resource: true }] }), false);
  assert.equal(isMeeting({ start }), false);
  assert.equal(isMeeting({ start: { date: '2026-07-15' }, attendees: [me, {}] }), false);
});

test('meetings follow pages', async (t) => {
  const ev = (id) => ({ iCalUID: id, start: { dateTime: now.toISOString() }, attendees: [{}] });
  stubFetch(t, (u) => json(u.searchParams.get('pageToken') ? { items: [ev('b')] } : { items: [ev('a')], nextPageToken: 'p' }));
  assert.deepEqual(Object.values(await meetings('t', syncWindow(now))), ['2026-07-15', '2026-07-15']);
});

test('sent mail stops at the window, caches, and catches up over several runs', async (t) => {
  const all = Array.from({ length: 700 }, (_, i) => ({ id: `m${i}`, at: +now - i * 36e5 * 2 })); // 12 a day
  let gets = 0, lists = 0;
  stubFetch(t, (u) => {
    const id = u.pathname.split('/messages/')[1];
    if (id) { gets++; return json({ id, internalDate: String(all.find((m) => m.id === id).at) }); }
    lists++;
    const from = Number(u.searchParams.get('pageToken') || 0);
    return json({ messages: all.slice(from, from + 100).map(({ id }) => ({ id })), nextPageToken: from + 100 < 700 ? String(from + 100) : undefined });
  });
  const cache = {};
  const window = { start: new Date(2026, 5, 20) }; // about 300 messages back
  assert.equal((await sentMail('t', cache, window)).more, true);
  assert.equal(gets, 250);
  const second = await sentMail('t', cache, window);
  assert.equal(second.more, false);
  const expected = all.filter((m) => m.at >= +window.start).length;
  assert.equal(Object.values(second.days).reduce((a, b) => a + b), expected);
  gets = lists = 0;
  all.unshift({ id: 'new', at: +now + 1000 });
  const third = await sentMail('t', cache, window);
  assert.deepEqual([gets, lists], [1, 2]); // the new one, then a page of known messages ends it
  assert.equal(Object.values(third.days).reduce((a, b) => a + b), expected + 1);

  // An interrupted run may leave a gap, so the next one must not stop at the first known page.
  cache.from = null;
  delete cache.ids.m250;
  await sentMail('t', cache, window);
  assert.ok(cache.ids.m250);
});

test('doc words: first sync is a baseline, then growth counts on the day of the edit', async (t) => {
  let files, texts;
  stubFetch(t, (u) => {
    const id = u.pathname.match(/files\/(.+)\/export/)?.[1];
    if (!id) return json({ files });
    return texts[id] === null ? json({ error: { errors: [{ reason: 'exportSizeLimitExceeded' }] } }, 403) : new Response(texts[id]);
  });
  const doc = (id, modified, extra) => ({ id, createdTime: '2026-01-01T00:00:00Z', modifiedTime: modified.toISOString(), ownedByMe: true, lastModifyingUser: { me: true }, ...extra });
  const state = {};
  files = [doc('novel', new Date(2026, 6, 14)), doc('huge', new Date(2026, 6, 14))];
  texts = { novel: 'one two three', huge: null };
  assert.deepEqual((await docWords('t', state, now)).written, {});

  const later = new Date(2026, 6, 15, 18);
  files = [
    doc('novel', later), // +2
    doc('fresh', later, { createdTime: later.toISOString() }), // new doc, all 4 count
    doc('theirs', later, { createdTime: later.toISOString(), lastModifyingUser: { me: false } }), // not mine
  ];
  texts = { novel: 'one two three four five', fresh: 'a b c d', theirs: 'x y z' };
  assert.deepEqual((await docWords('t', state, later)).written, { '2026-07-15': 6 });
  assert.deepEqual((await docWords('t', state, later)).written, {}); // unchanged: nothing again

  files = [doc('novel', new Date(2026, 6, 16))];
  texts.novel = 'one two';
  assert.deepEqual((await docWords('t', state, now)).written, {}); // cutting text never subtracts
});

test('lines of code skip merges, duplicates, huge commits and idle repositories', async (t) => {
  const c = (oid, additions, parents = 1) => ({ oid, additions, committedDate: now.toISOString(), parents: { totalCount: parents } });
  const asked = [];
  stubFetch(t, (u, init) => {
    const { variables: v } = JSON.parse(init.body);
    if (!v.name) return json({ data: { viewer: { id: 'ME', repositories: { pageInfo: { hasNextPage: true, endCursor: 'x' }, nodes: [
      { name: 'a', owner: { login: 'me' }, pushedAt: now.toISOString() }, { name: 'empty', owner: { login: 'me' }, pushedAt: now.toISOString() }, { name: 'old', owner: { login: 'me' }, pushedAt: '2020-01-01T00:00:00Z' }] } } } });
    asked.push(v.name);
    if (v.name === 'empty') return json({ data: { repository: { defaultBranchRef: null } } });
    const nodes = v.author.id ? [c('1', 10), c('2', 500, 2), c('3', 99999)] : [c('1', 10), c('4', 5)];
    return json({ data: { repository: { defaultBranchRef: { target: { history: { pageInfo: { hasNextPage: false }, nodes } } } } } });
  });
  const days = await linesAdded('t', syncWindow(now), { extraEmails: ['bot@example.com'], maxCommitLines: 10000 });
  assert.deepEqual(days, { '2026-07-15': 15 });
  assert.ok(!asked.includes('old'));
});

test('Buffer posts add up per network and stay inside the free 31 days', async (t) => {
  const asked = [];
  stubFetch(t, (u, init) => {
    const { query, variables: v } = JSON.parse(init.body);
    asked.push(query);
    if (query.includes('organizations')) return json({ data: { account: { organizations: [{ id: 'o' }] } } });
    if (query.includes('channels(')) return json({ data: { channels: [{ id: 'a', service: 'twitter' }, { id: 'b', service: 'mastodon' }, { id: 'c', service: 'twitter' }] } });
    assert.ok(now - Date.parse(v.start) < 31 * 864e5);
    assert.deepEqual([v.c0, v.c1, v.c2], ['a', 'c', undefined]);
    return json({ data: {
      m0: { metrics: [{ type: 'postCount', value: 2 }, { type: 'impressions', value: 100 }, { type: 'clicks', value: 9 }] },
      m1: { metrics: [{ type: 'postCount', value: 1 }, { type: 'reactions', value: 0 }] } } });
  });
  assert.deepEqual(await postMetrics('t', now), { x: { posts: 3, impressions: 100, reactions: 0 } });
  assert.equal(asked.length, 3);
});

test('Buffer errors inside a 200 response are reported', async (t) => {
  stubFetch(t, () => json({ data: null, errors: [{ message: 'Not authorized' }] }));
  await assert.rejects(postMetrics('t', now), /Not authorized/);
});
