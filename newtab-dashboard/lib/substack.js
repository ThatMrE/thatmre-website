import { request } from './http.js';

// The public profile behind substack.com/@handle. Undocumented, so it may change.
export async function substackFollowers(handle) {
  const p = await request(`https://substack.com/api/v1/user/${encodeURIComponent(handle)}/public_profile`);
  if (!Number.isFinite(p.followerCount)) throw new Error('Substack did not return a follower count');
  return { count: p.followerCount, approx: false };
}
