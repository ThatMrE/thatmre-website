import { request } from './http.js';
import { dayKey } from './dates.js';

const gql = async (token, query, variables) => {
  const res = await request('https://api.github.com/graphql', { token, method: 'POST', body: { query, variables } });
  // Some organisations block a token from their repositories; use whatever did come back.
  if (!res.data) throw new Error(res.errors?.[0]?.message || 'GitHub returned no data');
  return res.data;
};

const REPOS = `query($after: String) {
  viewer { id repositories(first: 50, after: $after, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
    ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], orderBy: { field: PUSHED_AT, direction: DESC }) {
    pageInfo { hasNextPage endCursor } nodes { name pushedAt owner { login } } } } }`;

const COMMITS = `query($owner: String!, $name: String!, $since: GitTimestamp!, $author: CommitAuthor!, $after: String) {
  repository(owner: $owner, name: $name) { defaultBranchRef { target { ... on Commit {
    history(first: 100, after: $after, since: $since, author: $author) {
      pageInfo { hasNextPage endCursor } nodes { oid committedDate additions parents { totalCount } } } } } } } }`;

// Lines added in commits on default branches. Merge commits are left out so work is not counted twice,
// and so are commits above maxCommitLines (vendored libraries, generated files).
export async function linesAdded(token, { start }, { extraEmails = [], maxCommitLines = 0 } = {}) {
  const since = start.toISOString();
  const repos = [];
  let me, after = null;
  do {
    const { viewer } = await gql(token, REPOS, { after });
    me = viewer.id;
    const nodes = viewer.repositories.nodes.filter(Boolean);
    const recent = nodes.filter((r) => r.pushedAt >= since);
    repos.push(...recent);
    after = recent.length === nodes.length && viewer.repositories.pageInfo.hasNextPage ? viewer.repositories.pageInfo.endCursor : null;
  } while (after);

  const authors = [{ id: me }, ...(extraEmails.length ? [{ emails: extraEmails }] : [])];
  const days = {};
  const seen = new Set();
  for (const repo of repos) {
    for (const author of authors) {
      let cursor = null;
      do {
        const data = await gql(token, COMMITS, { owner: repo.owner.login, name: repo.name, since, author, after: cursor });
        const history = data.repository?.defaultBranchRef?.target?.history;
        for (const c of history?.nodes || []) {
          if (seen.has(c.oid) || c.parents.totalCount > 1) continue;
          seen.add(c.oid);
          if (maxCommitLines && c.additions > maxCommitLines) continue;
          const day = dayKey(c.committedDate);
          days[day] = (days[day] || 0) + c.additions;
        }
        cursor = history?.pageInfo.hasNextPage ? history.pageInfo.endCursor : null;
      } while (cursor);
    }
  }
  return days;
}
