// Loaded as a plain content script (and by the tests), so it attaches to globalThis instead of exporting.
globalThis.parseFollowers = (text) => {
  const m = /(\d[\d.,\u00a0\u202f ]*)([KMB])?\+?\s*followers\b/i.exec(text || '');
  if (!m) return null;
  let n = m[1].replace(/[\s\u00a0\u202f]/g, '').replace(/[.,]+$/, '');
  if (m[2]) n = Number(n.replace(',', '.')) * { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()];
  else n = Number(n.replace(/[.,]/g, ''));
  return Number.isFinite(n) ? { count: Math.round(n), approx: Boolean(m[2]) } : null;
};
