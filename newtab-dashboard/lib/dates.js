// All day keys are local calendar days, "YYYY-MM-DD". They sort and compare as strings.
const pad = (n) => String(n).padStart(2, '0');

export const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
};
export const monthKey = (d) => dayKey(d).slice(0, 7);
export const startOfDay = (d) => {
  const x = new Date(d);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate());
};
export const addDays = (d, n) => {
  const x = new Date(d);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate() + n);
};
// weekStart: 0 = Sunday, 1 = Monday
export const startOfWeek = (d, weekStart = 1) => addDays(d, -((new Date(d).getDay() - weekStart + 7) % 7));
export const startOfMonth = (d) => new Date(new Date(d).getFullYear(), new Date(d).getMonth(), 1);
export const startOfNextMonth = (d) => new Date(new Date(d).getFullYear(), new Date(d).getMonth() + 1, 1);

export const startOfYear = (d) => new Date(new Date(d).getFullYear(), 0, 1);

export const CHART_DAYS = 14;

// Covers this week, this month and the 14-day chart. End is exclusive.
export const recentWindow = (now, weekStart = 1) => ({
  start: new Date(Math.min(startOfWeek(now, weekStart), startOfMonth(now), addDays(now, 1 - CHART_DAYS))),
  end: new Date(Math.max(addDays(startOfWeek(now, weekStart), 7), startOfNextMonth(now))),
});

// The same, reaching back to January 1.
export const syncWindow = (now, weekStart = 1) => {
  const { start, end } = recentWindow(now, weekStart);
  return { start: new Date(Math.min(start, startOfYear(now))), end };
};

const sumBetween = (days, from, to) => {
  const a = dayKey(from), b = dayKey(to);
  let n = 0;
  for (const [k, v] of Object.entries(days)) if (k >= a && k < b) n += v;
  return n;
};

export const totals = (days, now, weekStart = 1) => {
  const week = startOfWeek(now, weekStart);
  return {
    day: days[dayKey(now)] || 0,
    week: sumBetween(days, week, addDays(week, 7)),
    month: sumBetween(days, startOfMonth(now), startOfNextMonth(now)),
    // Ends with this month, like the month total, so it is never the smaller of the two.
    year: sumBetween(days, startOfYear(now), startOfNextMonth(now)),
    monthToDate: sumBetween(days, startOfMonth(now), addDays(now, 1)),
  };
};

export const addSeries = (...maps) => {
  const out = {};
  for (const m of maps) for (const [k, v] of Object.entries(m || {})) out[k] = (out[k] || 0) + v;
  return out;
};
