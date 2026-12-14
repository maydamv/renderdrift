/**
 * Thin Linear GraphQL client used by the Create Issue feature. We keep
 * this module small on purpose — only the operations needed to file
 * an issue from a visual regression and to resolve human-friendly
 * identifiers (team key, label name, assignee email) into the UUIDs
 * Linear's API actually requires.
 *
 * Lookups hit Linear once per process and are cached in-memory. A
 * process restart is the only way to refresh them — that's fine for
 * this use case (teams/labels/users change rarely; a Dokploy redeploy
 * already picks up the new state).
 */

const LINEAR_API = 'https://api.linear.app/graphql';
const UUID_RE = /^[0-9a-f-]{36}$/i;

export function isConfigured() {
  return Boolean(process.env.LINEAR_API_KEY);
}

async function gql(query, variables = {}) {
  if (!isConfigured()) {
    throw new Error('LINEAR_API_KEY is not configured');
  }

  const res = await fetch(LINEAR_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: process.env.LINEAR_API_KEY,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Linear API HTTP ${res.status}: ${text.slice(0, 500)}`);
  }

  const body = await res.json();
  if (body.errors?.length) {
    throw new Error(`Linear API error: ${body.errors.map((e) => e.message).join('; ')}`);
  }
  return body.data;
}

const cache = { teams: null, labelsByTeam: new Map(), users: null };

/**
 * Resolve a team identifier (UUID, team key like "ENG", or team name) to a UUID.
 */
export async function findTeamId(keyOrId) {
  if (!keyOrId) throw new Error('Team identifier is required');
  if (UUID_RE.test(keyOrId)) return keyOrId;

  if (!cache.teams) {
    const data = await gql(`query { teams { nodes { id key name } } }`);
    cache.teams = data.teams.nodes;
  }

  const needle = keyOrId.toLowerCase();
  const team = cache.teams.find(
    (t) => t.key.toLowerCase() === needle || t.name.toLowerCase() === needle,
  );
  if (!team) throw new Error(`Linear team "${keyOrId}" not found`);
  return team.id;
}

/**
 * Resolve a list of label names (or UUIDs) within a team to label UUIDs.
 * Unknown names are silently dropped — the call fails open so a typo in
 * LINEAR_DEFAULT_LABELS doesn't block issue creation.
 */
export async function findLabelIds(teamId, names) {
  if (!names?.length) return [];

  if (!cache.labelsByTeam.has(teamId)) {
    const data = await gql(
      `query($teamId: String!) { team(id: $teamId) { labels { nodes { id name } } } }`,
      { teamId },
    );
    cache.labelsByTeam.set(teamId, data.team.labels.nodes);
  }
  const labels = cache.labelsByTeam.get(teamId);

  const ids = [];
  for (const raw of names) {
    const name = String(raw).trim();
    if (!name) continue;
    if (UUID_RE.test(name)) { ids.push(name); continue; }
    const match = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (match) ids.push(match.id);
  }
  return ids;
}

/**
 * Resolve a user identifier (UUID, email, or display name) to a UUID, or
 * null if nothing matches. Returning null rather than throwing lets the
 * caller fall through to "no assignee" instead of blocking the issue.
 */
export async function findUserId(emailOrId) {
  if (!emailOrId) return null;
  if (UUID_RE.test(emailOrId)) return emailOrId;

  if (!cache.users) {
    const data = await gql(`query { users { nodes { id email name displayName } } }`);
    cache.users = data.users.nodes;
  }

  const needle = String(emailOrId).toLowerCase();
  const user = cache.users.find(
    (u) =>
      u.email?.toLowerCase() === needle ||
      u.name?.toLowerCase() === needle ||
      u.displayName?.toLowerCase() === needle,
  );
  return user?.id ?? null;
}

/**
 * Create a Linear issue and return { id, identifier, url, title }. Throws
 * on any Linear API failure — the caller is responsible for surfacing
 * the error to the user and not persisting a link.
 */
export async function createIssue({ title, description, teamId, labelIds = [], assigneeId = null, priority = null }) {
  if (!title) throw new Error('title is required');
  if (!teamId) throw new Error('teamId is required');

  const input: Record<string, any> = { title, description: description || '', teamId };
  if (labelIds.length) input.labelIds = labelIds;
  if (assigneeId) input.assigneeId = assigneeId;
  if (priority != null) input.priority = priority;

  const data = await gql(
    `mutation IssueCreate($input: IssueCreateInput!) {
       issueCreate(input: $input) {
         success
         issue { id identifier url title }
       }
     }`,
    { input },
  );

  if (!data.issueCreate?.success || !data.issueCreate.issue) {
    throw new Error('Linear issueCreate returned success=false');
  }
  return data.issueCreate.issue;
}

/**
 * Attach an arbitrary URL to an existing Linear issue so the screenshots
 * rendered from this service show up in the issue's Attachments panel.
 * Best-effort: failures are swallowed — the issue itself is already
 * created and the URLs are also in the issue body, so a broken
 * attachment shouldn't fail the request.
 */
export async function createAttachment({ issueId, url, title, subtitle }) {
  try {
    await gql(
      `mutation AttachmentCreate($input: AttachmentCreateInput!) {
         attachmentCreate(input: $input) { success }
       }`,
      { input: { issueId, url, title, subtitle } },
    );
  } catch (err) {
    // Intentionally swallowed — see jsdoc.
    console.warn(`[linear] attachmentCreate failed (${url}):`, err.message);
  }
}

/**
 * Upload a file to Linear's asset storage and return the public assetUrl
 * that can be embedded in markdown as ![alt](assetUrl). Two-step flow:
 *
 *   1. fileUpload mutation → pre-signed uploadUrl + headers + assetUrl
 *   2. PUT the raw bytes to uploadUrl with those headers
 *
 * Linear-hosted URLs render inline in issue descriptions; arbitrary
 * external URLs are not fetched by the renderer.
 */
export async function uploadFile({ buffer, contentType, filename }) {
  if (!buffer || !Buffer.isBuffer(buffer)) throw new Error('buffer is required');
  if (!contentType) throw new Error('contentType is required');
  if (!filename) throw new Error('filename is required');

  const data = await gql(
    `mutation FileUpload($contentType: String!, $filename: String!, $size: Int!) {
       fileUpload(contentType: $contentType, filename: $filename, size: $size) {
         success
         uploadFile {
           assetUrl
           uploadUrl
           headers { key value }
         }
       }
     }`,
    { contentType, filename, size: buffer.length },
  );

  const up = data.fileUpload?.uploadFile;
  if (!data.fileUpload?.success || !up?.uploadUrl || !up?.assetUrl) {
    throw new Error('Linear fileUpload returned no uploadUrl');
  }

  const headers = { 'Content-Type': contentType };
  for (const h of up.headers || []) headers[h.key] = h.value;

  const put = await fetch(up.uploadUrl, { method: 'PUT', headers, body: buffer as any });
  if (!put.ok) {
    const text = await put.text().catch(() => '');
    throw new Error(`Linear asset PUT ${put.status}: ${text.slice(0, 300)}`);
  }

  return up.assetUrl;
}
