import { addDays, addSeries, CHART_DAYS, dayKey, monthKey, startOfDay, totals } from './lib/dates.js';
import { hasSources, load, METRICS, NETWORKS, recordFollowers, update } from './lib/store.js';

const STALE_MS = 10 * 60 * 1000;
const $ = (id) => document.getElementById(id);
const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 });
const short = (n) => (Math.abs(n) >= 1e6 ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 }) : num(n));
const when = (d, opts) => new Date(d).toLocaleDateString('en-US', opts);
const fromKey = (k) => new Date(`${k}T00:00`);

// el('li', { class: 'x', onclick }, child, 'text') - text is always set as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') || k === 'checked' || k === 'value') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

let editing = null; // 'network:x' or 'log:words' while that small form is open

function edit(key) {
  editing = key;
  render().then(() => document.querySelector('[data-editing] input')?.focus());
}

function miniForm(label, props, save) {
  const input = el('input', { type: 'number', step: '1', required: true, 'aria-label': label, ...props });
  const close = () => { editing = null; render(); };
  const form = el('form', { 'data-editing': true, class: 'log' }, input, el('button', {}, 'Save'));
  form.onsubmit = async (e) => {
    e.preventDefault();
    await save(Number(input.value));
    close();
  };
  form.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  return form;
}

const count = (n, one) => `${n >= 10000 ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) : num(n)} ${one}${n === 1 ? '' : 's'}`;

// Post performance from Buffer, under the follower count.
function postLines(p) {
  const line = (...keys) => keys.filter(([k]) => p[k] != null).map(([k, one]) => count(p[k], one)).join(', ');
  return el('div', { class: 'posts' },
    el('div', { class: 'note' }, 'Last 30 days'),
    el('div', {}, line(['posts', 'post'], ['impressions', 'impression'])),
    el('div', {}, line(['reactions', 'reaction'], ['comments', 'comment'])));
}

function renderFollowers({ settings, followers, posts }, now) {
  $('followers').replaceChildren(...Object.entries(NETWORKS).map(([id, net]) => {
    const f = followers[id];
    const handle = settings.social[id];
    const box = el('div', { class: 'network' },
      handle ? el('a', { href: net.url(encodeURIComponent(handle)) }, net.name) : el('span', { class: 'name' }, net.name));
    if (editing === `network:${id}`) {
      box.append(miniForm(`${net.name} followers`, { min: 0, value: f?.count ?? '' }, (n) => recordFollowers(id, n, false, dayKey(new Date()))));
      return box;
    }
    box.append(el('button', { type: 'button', class: f ? 'count' : 'count empty', title: `Edit ${net.name} count`, onclick: () => edit(`network:${id}`) },
      f ? short(f.count) : 'Enter count'));
    if (f) {
      // Compare with the newest count that is at least a week old, or the oldest one we have.
      const old = Object.keys(f.history).sort();
      const weekAgo = dayKey(addDays(now, -7));
      const ref = old.filter((k) => k <= weekAgo).at(-1) || old[0];
      const diff = f.count - f.history[ref];
      const daysOld = Math.floor((startOfDay(now) - startOfDay(f.at)) / 864e5);
      box.append(el('div', { class: 'note' }, daysOld > 7 ? `Last updated ${when(f.at, { month: 'short', day: 'numeric' })}`
        : ref === dayKey(f.at) ? 'Tracking from today'
        : `${diff > 0 ? '+' : diff < 0 ? '\u2212' : ''}${diff ? num(Math.abs(diff)) : 'No change'} since ${when(fromKey(ref), { month: 'short', day: 'numeric' })}`));
    }
    if (settings.buffer.token && posts[id]) box.append(postLines(posts[id]));
    return box;
  }));
}

const tip = $('tip');
function showTip(e, text) {
  const r = e.currentTarget.getBoundingClientRect();
  tip.textContent = text;
  tip.hidden = false;
  const half = tip.offsetWidth / 2;
  tip.style.left = `${Math.min(innerWidth - half - 8, Math.max(half + 8, r.left + r.width / 2))}px`;
  tip.style.top = `${r.top}px`;
}

const connected = (metric, settings) => (metric === 'code' ? Boolean(settings.github.token) : settings.accounts.length > 0);

function metricDays(metric, { series, manual }) {
  return addSeries(...Object.values(series[metric]), manual[metric]);
}

function renderMetrics(data, now) {
  $('metrics').replaceChildren(...Object.entries(METRICS).map(([id, m]) => {
    const days = metricDays(id, data);
    const t = totals(days, now, data.settings.weekStart);
    const recent = Array.from({ length: CHART_DAYS }, (_, i) => dayKey(addDays(now, i + 1 - CHART_DAYS)));
    const max = Math.max(1, ...recent.map((k) => days[k] || 0));
    const log = editing === `log:${id}`
      ? miniForm(`${m.name}: add to today`, { placeholder: 'Add' }, (n) => update('manual', (all) => {
        const k = dayKey(new Date());
        all[id][k] = (all[id][k] || 0) + n;
      }))
      : el('button', { type: 'button', class: 'plain', 'aria-label': `Log ${m.unit} by hand`, onclick: () => edit(`log:${id}`) }, '+ Log');
    const catchingUp = Object.entries(data.status).some(([key, s]) => key.startsWith(`${id}:`) && s.more);
    const off = !connected(id, data.settings);
    return el('div', { class: 'card', 'data-metric': id },
      el('div', { class: 'head' }, el('h2', {}, m.name), log),
      el('div', { class: 'today' }, el('b', {}, num(t.day)), el('span', { class: 'note' }, 'today')),
      el('div', { class: 'bars', 'aria-hidden': 'true', onmouseleave: () => { tip.hidden = true; } }, ...recent.map((k) => {
        const n = days[k] || 0;
        const bar = el('i');
        bar.style.height = n > 0 ? `max(3px, ${(n / max) * 100}%)` : '0';
        return el('div', { class: 'bar', onmouseenter: (e) => showTip(e, `${when(fromKey(k), { weekday: 'short', month: 'short', day: 'numeric' })}: ${num(n)}`) }, bar);
      })),
      el('table', { class: 'sr' }, el('caption', {}, `${m.name}, last ${CHART_DAYS} days`),
        ...recent.map((k) => el('tr', {}, el('th', {}, k), el('td', {}, num(days[k] || 0))))),
      el('dl', { class: 'periods' },
        el('div', {}, el('dt', {}, 'This week'), el('dd', {}, num(t.week))),
        el('div', {}, el('dt', {}, 'This month'), el('dd', {}, num(t.month))),
        el('div', {}, el('dt', {}, 'This year'), el('dd', {}, num(t.year)))),
      catchingUp && el('div', { class: 'note' }, 'Still counting earlier this year'),
      off && el('div', { class: 'note' }, el('a', { href: 'options.html' }, id === 'code' ? 'Connect GitHub' : 'Connect Google'), ' to fill this in automatically'));
  }));
}

// Unfinished to-dos carry over to the next day. Finished ones leave the list the day after.
const visibleTodos = (todos, today) => todos.filter((t) => !t.done || t.done === today);

function renderTodos({ todos }, now) {
  const today = dayKey(now);
  const list = visibleTodos(todos, today);
  $('todo-count').textContent = list.length ? `${list.filter((t) => t.done).length} of ${list.length} done` : '';
  $('todos').replaceChildren(...(list.length ? list.map((t) => el('li', { class: t.done && 'done' },
    el('label', {},
      el('input', { type: 'checkbox', checked: Boolean(t.done), onchange: (e) => {
        const done = e.target.checked ? dayKey(new Date()) : null;
        update('todos', (all) => { const it = all.find((x) => x.id === t.id); if (it) it.done = done; });
      } }),
      el('span', {}, t.text),
      t.created < today && !t.done && el('span', { class: 'note' }, `from ${when(fromKey(t.created), { month: 'short', day: 'numeric' })}`)),
    el('button', { type: 'button', class: 'plain remove', 'aria-label': `Remove ${t.text}`, onclick: () => update('todos', (all) => all.filter((x) => x.id !== t.id)) }, 'Remove'),
  )) : [el('li', { class: 'empty-list' }, 'Nothing on the list yet.')]));
}

function goalProgress(goal, data, now) {
  if (!goal.metric) return goal.current;
  const [kind, network] = goal.metric.split(':');
  if (kind === 'followers') return data.followers[network]?.count || 0;
  return totals(metricDays(kind, data), now).monthToDate;
}

function renderGoals(data, now) {
  const month = monthKey(now);
  const goals = data.goals.filter((g) => g.month === month);
  const last = data.goals.filter((g) => g.month < month).map((g) => g.month).sort().at(-1);
  $('goals-title').textContent = `Goals for ${when(now, { month: 'long' })}`;
  let met = 0;
  $('goals').replaceChildren(...(goals.length ? goals.map((g) => {
    const value = goalProgress(g, data, now);
    const share = Math.max(0, Math.min(1, value / g.target));
    if (value >= g.target) met++;
    const fill = el('i');
    fill.style.width = `${share * 100}%`;
    return el('li', { class: value >= g.target && 'met' },
      el('div', { class: 'goal' },
        el('span', {}, g.title),
        g.metric ? el('span', {}, num(value)) : el('input', { type: 'number', step: 'any', value: g.current, 'aria-label': `Progress on ${g.title}`, onchange: (e) => {
          e.target.blur(); // so the bar redraws after Enter
          const n = Number(e.target.value) || 0;
          update('goals', (all) => { const it = all.find((x) => x.id === g.id); if (it) it.current = n; });
        } }),
        el('span', { class: 'note' }, `of ${num(g.target)}${value >= g.target ? ', met' : ''}`),
        el('button', { type: 'button', class: 'plain remove', 'aria-label': `Remove ${g.title}`, onclick: () => update('goals', (all) => all.filter((x) => x.id !== g.id)) }, 'Remove')),
      el('div', { class: 'track', role: 'progressbar', 'aria-label': g.title, 'aria-valuenow': Math.round(share * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill));
  }) : [el('li', { class: 'empty-list' }, 'No goals for this month yet.')]));
  $('goal-count').textContent = goals.length ? `${met} of ${goals.length} met` : '';
  const copy = $('copy-goals');
  copy.hidden = Boolean(goals.length || !last);
  if (last) copy.textContent = `Copy goals from ${when(`${last}-01T00:00`, { month: 'long' })}`;
  copy.onclick = () => update('goals', (all) => [...all, ...all.filter((g) => g.month === last).map((g) => ({ ...g, id: crypto.randomUUID(), month, current: 0 }))]);
}

const SOURCE_NAMES = { emails: 'Sent mail', meetings: 'Calendar', words: 'Google Docs', code: 'GitHub', youtube: 'YouTube', substack: 'Substack', buffer: 'Buffer' };
function renderStatus({ settings, status, lastSync }, now) {
  const configured = hasSources(settings);
  $('sync').hidden = !configured;
  if (!$('sync').disabled) $('synced').textContent = lastSync && configured ? `Synced ${new Date(lastSync).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : '';
  const errors = new Map();
  for (const [key, s] of Object.entries(status)) if (!s.ok) {
    const name = SOURCE_NAMES[key.split(':')[0]] || key;
    errors.set(s.error, [...(errors.get(s.error) || []), name]);
  }
  $('problems').hidden = !errors.size;
  $('problems').replaceChildren(...[...errors].map(([msg, names]) => el('div', {}, `${[...new Set(names)].join(', ')} did not sync: ${msg}. `, el('a', { href: 'options.html' }, 'Open settings'))));
  $('date').textContent = when(now, { weekday: 'long', month: 'long', day: 'numeric' });
  $('clock').textContent = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

async function render() {
  const data = await load();
  const now = new Date();
  tip.hidden = true;
  renderStatus(data, now);
  // Do not redraw a small form while something is being typed into it.
  const typing = document.activeElement?.closest('[data-editing], #goals input[type=number]') && document.activeElement;
  const open = typing && (editing || typing.closest('#goals'));
  if (!(open && typing.closest('#followers'))) renderFollowers(data, now);
  if (!(open && typing.closest('#metrics'))) renderMetrics(data, now);
  renderTodos(data, now);
  if (!(open && typing.closest('#goals'))) renderGoals(data, now);
  return data;
}

async function sync() {
  $('sync').disabled = true;
  $('synced').textContent = 'Syncing';
  await chrome.runtime.sendMessage({ type: 'sync' }).catch(() => {});
  $('sync').disabled = false;
  render();
}

$('sync').onclick = sync;
$('open-settings').onclick = () => chrome.runtime.openOptionsPage();

$('add-todo').onsubmit = (e) => {
  e.preventDefault();
  const input = e.target.elements.text;
  const text = input.value.trim();
  input.value = '';
  if (text) update('todos', (all) => [...all, { id: crypto.randomUUID(), text, created: dayKey(new Date()), done: null }]);
};

const metricSelect = $('add-goal').elements.metric;
metricSelect.append(
  el('option', { value: '' }, 'Update by hand'),
  ...Object.entries(METRICS).map(([id, m]) => el('option', { value: id }, m.name)),
  ...Object.entries(NETWORKS).map(([id, n]) => el('option', { value: `followers:${id}` }, `${n.name} followers`)));

$('add-goal').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const goal = { id: crypto.randomUUID(), month: monthKey(new Date()), title: f.title.value.trim(), target: Number(f.target.value), current: 0, metric: f.metric.value };
  if (!goal.title || !(goal.target > 0)) return;
  e.target.reset();
  update('goals', (all) => [...all, goal]);
};

let queued;
chrome.storage.onChanged.addListener((_, area) => {
  if (area !== 'local') return;
  clearTimeout(queued);
  queued = setTimeout(render, 40);
});
// Keeps the clock right and rolls the page over at midnight.
setInterval(render, 30000);

const { settings, lastSync } = await render();
if (hasSources(settings) && Date.now() - lastSync > STALE_MS) sync();
