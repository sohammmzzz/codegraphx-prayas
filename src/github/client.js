const https = require('https');

function request(hostname, urlPath, { method = 'GET', token, body, extraHeaders = {} } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {
      'User-Agent': 'CodeGraphX/1.0',
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...extraHeaders,
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';

    const bodyStr = body ? JSON.stringify(body) : null;
    if (bodyStr) headers['Content-Length'] = Buffer.byteLength(bodyStr);

    const req = https.request({ hostname, path: urlPath, method, headers }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, data: raw });
        }
      });
    });

    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function getRepo(owner, repo, token) {
  const { status, data } = await request('api.github.com', `/repos/${owner}/${repo}`, { token });
  if (status === 404) throw new Error(`Repository "${owner}/${repo}" not found or not accessible`);
  if (status === 401) throw new Error('Not authenticated. Run `cgx github auth` first.');
  if (status === 403) throw new Error('Access denied. Check your token scopes or repository permissions.');
  if (status !== 200) throw new Error(`GitHub API error ${status}: ${data.message || JSON.stringify(data)}`);
  return data;
}

async function getTree(owner, repo, ref, token) {
  // First resolve the ref to a commit tree SHA
  const { status: cStatus, data: cData } = await request(
    'api.github.com',
    `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(ref)}`,
    { token }
  );

  let treeSha;
  if (cStatus === 200) {
    // Get commit to find tree SHA
    const commitSha = cData.object.sha;
    const { status: tStatus, data: tData } = await request(
      'api.github.com',
      `/repos/${owner}/${repo}/git/commits/${commitSha}`,
      { token }
    );
    if (tStatus !== 200) throw new Error(`Failed to resolve commit: ${tData.message || tStatus}`);
    treeSha = tData.tree.sha;
  } else {
    // Fall back to treating ref as a tree SHA directly (or tag/sha)
    treeSha = ref;
  }

  const { status, data } = await request(
    'api.github.com',
    `/repos/${owner}/${repo}/git/trees/${treeSha}?recursive=1`,
    { token }
  );
  if (status !== 200) throw new Error(`Failed to fetch repository tree: ${data.message || status}`);
  if (data.truncated) {
    process.stderr.write('[CodeGraphX] Warning: repository tree was truncated (repo > 7MB). Some files may be missing.\n');
  }
  return data.tree;
}

async function getFileContent(owner, repo, filePath, ref, token) {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  const { status, data } = await request(
    'api.github.com',
    `/repos/${owner}/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`,
    { token }
  );
  if (status === 404) throw new Error(`File not found in repository: ${filePath}`);
  if (status === 403) throw new Error(`File too large to fetch via Contents API: ${filePath}`);
  if (status !== 200) throw new Error(`Failed to fetch ${filePath}: ${data.message || status}`);
  return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
}

async function getUser(token) {
  const { status, data } = await request('api.github.com', '/user', { token });
  if (status !== 200) throw new Error(`Failed to fetch user info: ${data.message || status}`);
  return data;
}

async function exchangeCodeForToken(code, redirectUri, clientId, clientSecret) {
  const { status, data } = await request('github.com', '/login/oauth/access_token', {
    method: 'POST',
    extraHeaders: { Accept: 'application/json' },
    body: { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri },
  });
  if (status !== 200) throw new Error(`Token exchange failed (${status}): ${JSON.stringify(data)}`);
  if (data.error) throw new Error(`GitHub OAuth error: ${data.error_description || data.error}`);
  if (!data.access_token) throw new Error('No access_token in GitHub response');
  return data.access_token;
}

module.exports = { getRepo, getTree, getFileContent, getUser, exchangeCodeForToken };
