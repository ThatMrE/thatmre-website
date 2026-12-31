// Loads the real extension in Chromium with Google, GitHub and Substack replaced by stand-ins.
// Needs Playwright: node test/e2e.mjs [screenshot folder]
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ext = path.resolve(import.meta.dirname, '..');
const shots = process.argv[2];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-'));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
ctx.setDefaultTimeout(6000);
const until = async (fn, what) => {
  for (let i = 0; i < 80; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`Timed out: ${what}`);
};
try {
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  await until(() => ctx.pages().some((p) => p.url().endsWith('options.html')), 'settings open on install');
  const id = new URL(sw.url()).host;

  await sw.evaluate(() => {
    const now = Date.now(), H = 36e5, D = 24 * H;
    const mail = Array.from({ length: 1400 }, (_, i) => ({ id: `m${i}`, at: now - (i * (now - new Date(new Date().getFullYear(), 0, 1))) / 1400 }));
    let docSize = 1000, docTime = now - 5 * D;
    self.bumpDoc = (n) => { docSize += n; docTime = Date.now(); };
    self.failGitHub = false;
    chrome.identity.launchWebAuthFlow = async ({ url }) => {
      const q = new URL(url).searchParams;
      return `${q.get('redirect_uri')}#access_token=tok&expires_in=3600&state=${q.get('state')}`;
    };
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
    self.fetch = async (url, init) => {
      const u = new URL(url), p = u.pathname;
      if (p.includes('userinfo')) return json({ email: 'me@example.com' });
      if (p.includes('/messages/')) { const m = mail.find((x) => p.endsWith(`/${x.id}`)); return json({ id: m.id, internalDate: String(m.at) }); }
      if (p.endsWith('/messages')) { const o = Number(u.searchParams.get('pageToken') || 0); return json({ messages: mail.slice(o, o + 100), nextPageToken: o + 100 < mail.length ? String(o + 100) : undefined }); }
      if (p.includes('/events')) return json({ items: Array.from({ length: 40 }, (_, i) => ({ iCalUID: `e${i}`, start: { dateTime: new Date(now + (i - 28) * 11 * H).toISOString() }, attendees: [{ self: true }, {}] })) });
      if (p.endsWith('/export')) return new Response('word '.repeat(docSize));
      if (p.endsWith('/drive/v3/files')) return json({ files: [{ id: 'd', createdTime: '2020-01-01T00:00:00Z', modifiedTime: new Date(docTime).toISOString(), ownedByMe: true, lastModifyingUser: { me: true } }] });
      if (p.includes('/channels')) return json({ items: [{ statistics: { subscriberCount: '1840' } }] });
      if (u.host === 'substack.com') return json({ followerCount: 2315 });
      if (u.host === 'api.buffer.com') {
        self.bufferCalls = (self.bufferCalls || 0) + 1;
        const { query } = JSON.parse(init.body);
        if (query.includes('organizations')) return json({ data: { account: { organizations: [{ id: 'o' }] } } });
        if (query.includes('channels(')) return json({ data: { channels: [{ id: 'a', service: 'twitter' }, { id: 'b', service: 'linkedin' }] } });
        const m = (posts, impressions, reactions, comments) => ({ metrics: Object.entries({ postCount: posts, impressions, reactions, comments }).map(([type, value]) => ({ type, value })) });
        return json({ data: { m0: m(31, 48210, 905, 1), m1: m(4, 3890, 61, 5) } });
      }
      if (u.host === 'api.github.com') {
        if (self.failGitHub) return json({ message: 'Bad credentials' }, 401);
        if (!JSON.parse(init.body).variables.name) return json({ data: { viewer: { id: 'u', repositories: { pageInfo: {}, nodes: [{ name: 'r', owner: { login: 'me' }, pushedAt: new Date().toISOString() }] } } } });
        return json({ data: { repository: { defaultBranchRef: { target: { history: { pageInfo: {}, nodes: Array.from({ length: 30 }, (_, i) => ({ oid: `c${i}`, committedDate: new Date(now - i * 17 * H).toISOString(), additions: 60 + ((i * 97) % 340), parents: { totalCount: 1 } })) } } } } } });
      }
      throw new Error(`Unexpected request ${url}`);
    };
  });

  // An actual new tab shows the dashboard, with empty states.
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('chrome://newtab');
  await page.getByText('Nothing on the list yet.').waitFor();
  assert.equal(await page.getByText('Enter count').count(), 5);
  if (shots) await page.screenshot({ path: path.join(shots, 'empty.png') });

  const opt = ctx.pages().find((p) => p.url().endsWith('options.html'));
  opt.on('pageerror', (e) => errors.push(e.message));
  assert.equal(await opt.locator('#redirect').inputValue(), `https://${id}.chromiumapp.org/`);
  const set = async (name, value) => { const f = opt.locator(`[name="${name}"]`); await f.fill(value); await f.blur(); };
  await set('social.linkedin', 'https://www.linkedin.com/in/someone/');
  await set('social.x', '@someone');
  await set('social.substack', '@someone');
  await set('social.youtube', '@someone');
  await set('github.token', 'fake');
  await set('buffer.token', 'fake');
  await set('clientId', 'fake.apps.googleusercontent.com');
  await opt.getByRole('button', { name: 'Connect a Google account' }).click();
  await opt.getByRole('button', { name: 'Disconnect me@example.com' }).waitFor();
  if (shots) await opt.screenshot({ path: path.join(shots, 'settings.png'), fullPage: true });

  const metric = (m) => page.locator(`[data-metric="${m}"] .today b`);
  const stored = (key) => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
  await until(async () => { await page.locator('#sync').click({ timeout: 500 }).catch(() => {}); return (await stored('status'))?.['words:me@example.com']?.ok; }, 'first sync');
  assert.equal(await metric('words').textContent(), '0'); // baseline only
  await sw.evaluate(() => self.bumpDoc(750));
  await page.locator('#sync').click();
  await until(async () => (await metric('words').textContent()) === '750', 'words after an edit');

  // The year is backfilled in steps, then later code syncs keep the older days.
  const year = (m) => page.locator(`[data-metric="${m}"] .periods dd`).nth(2);
  await page.locator('[data-metric="emails"]').getByText('Still counting earlier this year').waitFor();
  await until(async () => {
    await page.locator('#sync').click({ timeout: 500 }).catch(() => {});
    return (await stored('status'))['emails:me@example.com'].more === false;
  }, 'mail backfill');
  await page.getByText('Still counting earlier this year').waitFor({ state: 'detached' });
  const thisYear = new Date().getFullYear();
  const sum = (days) => Object.entries(days).reduce((n, [d, v]) => n + (d.startsWith(thisYear) ? v : 0), 0).toLocaleString('en-US');
  await until(async () => (await year('emails').textContent()) === sum((await stored('series')).emails['me@example.com']), 'emails this year');
  await sw.evaluate(async () => {
    const { series } = await chrome.storage.local.get('series');
    series.code.github[`${new Date().getFullYear() - 1}-01-05`] = 7; // older than any refresh reaches
    await chrome.storage.local.set({ series });
  });
  await page.locator('#sync').click();
  await until(async () => page.locator('#sync').isEnabled(), 'sync finished');
  assert.equal((await stored('series')).code.github[`${thisYear - 1}-01-05`], 7);

  // Hand-entered numbers.
  const words = page.locator('[data-metric="words"]');
  await words.getByRole('button', { name: /Log words/ }).click();
  await page.keyboard.type('250');
  await page.keyboard.press('Enter');
  await until(async () => (await metric('words').textContent()) === '1,000', 'manual words added');
  for (const [name, n] of [['LinkedIn', '5120'], ['X', '3308'], ['Instagram', '1276']]) {
    await page.getByTitle(`Edit ${name} count`).click();
    await page.keyboard.type(n);
    await page.keyboard.press('Enter');
    await page.getByText(Number(n).toLocaleString('en-US'), { exact: true }).waitFor();
  }
  await page.getByText('2,315', { exact: true }).waitFor(); // Substack
  await page.getByText('1,840', { exact: true }).waitFor(); // YouTube

  await page.getByText('31 posts, 48.2K impressions').waitFor(); // Buffer
  await page.getByText('905 reactions, 1 comment', { exact: true }).waitFor();
  assert.equal(await sw.evaluate(() => self.bufferCalls), 3); // several syncs so far, one Buffer fetch

  // To-dos, including carry-over and yesterday's finished ones leaving.
  for (const t of ['Draft chapter four', 'Send the cohort update', '<img src=x onerror=alert(1)>']) {
    await page.getByLabel('New to-do').fill(t);
    await page.keyboard.press('Enter');
    await page.getByLabel(t, { exact: true }).waitFor();
  }
  await page.getByRole('button', { name: 'Remove <img' }).click();
  await page.getByLabel('Draft chapter four', { exact: true }).check();
  await page.getByText('1 of 2 done').waitFor();
  await sw.evaluate(async () => {
    const { todos } = await chrome.storage.local.get('todos');
    todos.push({ id: 'a', text: 'Left over', created: '2020-01-01', done: null }, { id: 'b', text: 'Long finished', created: '2020-01-01', done: '2020-01-02' });
    await chrome.storage.local.set({ todos });
  });
  await page.getByText('Left over').waitFor();
  assert.equal(await page.getByText('Long finished').count(), 0);

  // Goals: tracked, by hand, and copied from an earlier month.
  await sw.evaluate(() => chrome.storage.local.set({ goals: [{ id: 'g', month: '2020-01', title: 'Write 20,000 words', target: 20000, current: 9, metric: 'words' }] }));
  await page.getByRole('button', { name: 'Copy goals from January' }).click();
  await page.locator('#goals').getByText('Write 20,000 words').waitFor();
  const goal = async (title, target, m) => {
    await page.getByLabel('New goal').fill(title);
    await page.getByLabel('Target').fill(target);
    await page.getByLabel('Track with').selectOption(m);
    await page.locator('#add-goal button').click();
    await page.locator('#goals').getByText(title).waitFor();
  };
  await goal('Reach 5,000 on LinkedIn', '5000', 'followers:linkedin');
  await goal('Finish three songs', '3', '');
  await page.getByLabel('Progress on Finish three songs').fill('2');
  await page.keyboard.press('Enter');
  await until(async () => (await page.getByRole('progressbar', { name: 'Finish three songs' }).getAttribute('aria-valuenow')) === '67', 'goal bar');
  await page.getByText('1 of 3 met').waitFor();

  await page.locator('[data-metric="emails"] .bar').nth(12).hover();
  assert.match(await page.locator('#tip').textContent(), /: \d+$/);
  if (shots) {
    await page.screenshot({ path: path.join(shots, 'dashboard.png') });
    await page.setViewportSize({ width: 500, height: 900 });
    await page.screenshot({ path: path.join(shots, 'narrow.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // A failing source is reported and keeps its last numbers.
  const lines = await metric('code').textContent();
  await sw.evaluate(() => { self.failGitHub = true; });
  await page.locator('#sync').click();
  await page.getByText('GitHub did not sync: Bad credentials').waitFor();
  assert.equal(await metric('code').textContent(), lines);
  assert.notEqual(lines, '0');

  // Disconnecting Google keeps words, drops mail.
  await opt.getByRole('button', { name: 'Disconnect me@example.com' }).click();
  await until(async () => (await metric('emails').textContent()) === '0', 'mail cleared');
  assert.equal(await metric('words').textContent(), '1,000');

  // The page readers, against pages shaped like the real ones.
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    settings.autoRead = { x: true, instagram: true };
    settings.social.instagram = 'someone';
    await chrome.storage.local.set({ settings });
  });
  const reader = async (url, html) => {
    const p = await ctx.newPage();
    await p.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: html }));
    await p.goto(url);
    // Run the content scripts by hand with a stand-in chrome object: granting site access needs a real click.
    await p.evaluate(() => {
      window.sent = [];
      const settings = { social: { x: 'someone', instagram: 'someone' }, autoRead: { x: true, instagram: true } };
      window.chrome = { runtime: { id: 'x', sendMessage: async (m) => { window.sent.push(m); } }, storage: { local: { get: async () => ({ settings }) } } };
    });
    for (const f of ['parse.js', 'reader.js']) await p.addScriptTag({ content: fs.readFileSync(path.join(ext, 'content', f), 'utf8') });
    await p.waitForTimeout(2600);
    const sent = await p.evaluate(() => window.sent);
    await p.close();
    return sent;
  };
  const xPage = '<a href="/other/followers">9 Followers</a><a href="/Someone/verified_followers"><span>3,411</span> <span>Followers</span></a>';
  assert.deepEqual(await reader('https://x.com/Someone', xPage), [{ type: 'followersSeen', network: 'x', count: 3411, approx: false }]);
  assert.deepEqual(await reader('https://x.com/other', xPage), []);
  assert.deepEqual(await reader('https://www.instagram.com/someone/', '<header><ul><li>12 posts</li><li><a><span title="12,345"><span>12.3K</span></span> followers</a></li></ul></header>'),
    [{ type: 'followersSeen', network: 'instagram', count: 12345, approx: false }]);

  assert.deepEqual(errors, []);
  console.log(`e2e passed (extension ${id})`);
} finally {
  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
