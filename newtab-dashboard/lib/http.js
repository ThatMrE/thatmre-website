export class HttpError extends Error {
  constructor(status, reason, message) {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.reason = reason || '';
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isRateLimit = (e) => e.status === 429 || /rateLimitExceeded/i.test(e.reason);

export async function request(url, { token, method = 'GET', body, as = 'json', tries = 3 } = {}) {
  for (let i = 1; ; i++) {
    const res = await fetch(url, {
      method,
      credentials: 'omit',
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    if (res.ok) return as === 'text' ? res.text() : res.json();
    const err = (await res.json().catch(() => ({}))) || {};
    const detail = err.error || {};
    const e = new HttpError(res.status, detail.errors?.[0]?.reason || detail.status, detail.message || err.message || err.errors?.[0]?.message);
    if (i >= tries || !(isRateLimit(e) || res.status >= 500)) throw e;
    await sleep(1000 * 2 ** i);
  }
}

export async function mapLimit(items, limit, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}
