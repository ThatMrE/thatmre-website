import { request } from './http.js';
import { addDays, startOfDay } from './dates.js';

const SERVICES = { twitter: 'x', linkedin: 'linkedin', substack: 'substack', instagram: 'instagram', youtube: 'youtube' };
const MAX_CHANNELS = 25; // Buffer allows 30 aliases in one query
export const POST_DAYS = 30; // Buffer's free plan looks back 31 days at most

const gql = async (token, query, variables) => {
  const res = await request('https://api.buffer.com', { token, method: 'POST', body: { query, variables } });
  if (!res.data || res.errors?.length) throw new Error(res.errors?.[0]?.message || 'Buffer returned no data');
  return res.data;
};

const ORGANIZATIONS = 'query { account { organizations { id } } }';
const CHANNELS = 'query($org: OrganizationId!) { channels(input: { organizationId: $org }) { id service } }';
// One request for every channel, because Buffer's monthly request allowance is small.
export const metricsQuery = (count) => `query($org: OrganizationId!, $start: DateTime!, $end: DateTime!, ${Array.from({ length: count }, (_, i) => `$c${i}: ChannelId!`).join(', ')}) {
${Array.from({ length: count }, (_, i) => `  m${i}: aggregatedPostMetrics(input: { organizationId: $org, startDateTime: $start, endDateTime: $end, channelIds: [$c${i}] }) { metrics { type value } }`).join('\n')}
}`;

// Posts sent through or tracked by Buffer in the last 30 days: network -> { posts, impressions, reactions, comments }.
// A network leaves out what Buffer does not report for it.
export async function postMetrics(token, now) {
  const out = {};
  const { account } = await gql(token, ORGANIZATIONS);
  for (const { id: org } of account.organizations) {
    const all = (await gql(token, CHANNELS, { org })).channels;
    const channels = all.filter((c) => SERVICES[c.service]).slice(0, MAX_CHANNELS);
    if (!channels.length) continue;
    const data = await gql(token, metricsQuery(channels.length), {
      org, start: addDays(startOfDay(now), 1 - POST_DAYS).toISOString(), end: new Date(now).toISOString(),
      ...Object.fromEntries(channels.map((c, i) => [`c${i}`, c.id])),
    });
    channels.forEach((c, i) => {
      const net = (out[SERVICES[c.service]] ??= {});
      for (const { type, value } of data[`m${i}`]?.metrics || []) {
        const key = type === 'postCount' ? 'posts' : type;
        if (['posts', 'impressions', 'reactions', 'comments'].includes(key)) net[key] = (net[key] || 0) + value;
      }
    });
  }
  return out;
}
