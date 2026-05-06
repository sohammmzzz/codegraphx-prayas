const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const { getUser, exchangeCodeForToken } = require('./client');

const AUTH_DIR = path.join(os.homedir(), '.config', 'codegraphx');
const AUTH_FILE = path.join(AUTH_DIR, 'auth.json');

// Minimal .env loader — reads GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET without
// requiring the dotenv package.
function loadDotEnv() {
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && !process.env[key]) process.env[key] = val;
    }
  } catch { /* ignore unreadable .env */ }
}

function loadGitHubConfig() {
  loadDotEnv();

  // Also read from .codegraphxrc github section
  let rcConfig = {};
  const rcPath = path.join(process.cwd(), '.codegraphxrc');
  if (fs.existsSync(rcPath)) {
    try { rcConfig = JSON.parse(fs.readFileSync(rcPath, 'utf8')); } catch {}
  }
  const gh = rcConfig.github || {};

  const clientId = process.env.GITHUB_CLIENT_ID || gh.clientId;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET || gh.clientSecret;

  if (!clientId) {
    throw new Error(
      'GITHUB_CLIENT_ID not found.\n' +
      '  • Set it in a .env file: GITHUB_CLIENT_ID=your_id\n' +
      '  • Or in .codegraphxrc under "github": { "clientId": "..." }\n' +
      'Register your OAuth App at https://github.com/settings/developers'
    );
  }
  if (!clientSecret) {
    throw new Error(
      'GITHUB_CLIENT_SECRET not found.\n' +
      '  • Set it in a .env file: GITHUB_CLIENT_SECRET=your_secret\n' +
      '  • Or in .codegraphxrc under "github": { "clientSecret": "..." }'
    );
  }
  return { clientId, clientSecret };
}

function getStoredToken() {
  try {
    if (!fs.existsSync(AUTH_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    return data.token || null;
  } catch {
    return null;
  }
}

function getStoredAuth() {
  try {
    if (!fs.existsSync(AUTH_FILE)) return null;
    return JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function saveToken(token, username, scope) {
  if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.writeFileSync(
    AUTH_FILE,
    JSON.stringify({ token, username, scope, createdAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
}

function deleteToken() {
  if (fs.existsSync(AUTH_FILE)) fs.unlinkSync(AUTH_FILE);
}

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin' ? `open "${url}"` :
    process.platform === 'win32'  ? `start "" "${url}"` :
                                    `xdg-open "${url}"`;
  exec(cmd, (err) => { if (err) { /* browser open is best-effort */ } });
}

// Parse the registered callback URL into { port, pathname }
// Reads GITHUB_REDIRECT_URI from env/.env, defaults to http://localhost:3000/github-callback
function getCallbackConfig() {
  loadDotEnv();
  const raw = process.env.GITHUB_REDIRECT_URI || 'http://localhost:3000/github-callback';
  try {
    const u = new URL(raw);
    const port = parseInt(u.port, 10) || (u.protocol === 'https:' ? 443 : 80);
    return { port, pathname: u.pathname, redirectUri: raw };
  } catch {
    throw new Error(`Invalid GITHUB_REDIRECT_URI: "${raw}"`);
  }
}

async function authenticate() {
  const { clientId, clientSecret } = loadGitHubConfig();
  const { port, pathname, redirectUri } = getCallbackConfig();
  const state = crypto.randomBytes(16).toString('hex');

  const authUrl =
    `https://github.com/login/oauth/authorize` +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=repo` +
    `&state=${state}`;

  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, `http://localhost:${port}`);
      if (url.pathname !== pathname) {
        res.writeHead(404); res.end('Not found'); return;
      }

      const returnedState = url.searchParams.get('state');
      const code = url.searchParams.get('code');
      const oauthError = url.searchParams.get('error');

      if (oauthError) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body><h2>Authentication cancelled.</h2><p>You can close this tab.</p></body></html>');
        server.close(() => reject(new Error(`GitHub OAuth cancelled: ${oauthError}`)));
        return;
      }

      if (returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end('<html><body><h2>State mismatch — possible CSRF attack.</h2></body></html>');
        server.close(() => reject(new Error('OAuth state mismatch')));
        return;
      }

      try {
        const token = await exchangeCodeForToken(code, redirectUri, clientId, clientSecret);
        const user = await getUser(token);
        saveToken(token, user.login, 'repo');

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          `<html><body style="font-family:sans-serif;padding:2em;">` +
          `<h2>✅ Authenticated as @${user.login}</h2>` +
          `<p>You can close this tab and return to the terminal.</p>` +
          `</body></html>`
        );
        server.close(() => resolve({ token, username: user.login }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html' });
        res.end(`<html><body><h2>Error</h2><p>${err.message}</p></body></html>`);
        server.close(() => reject(err));
      }
    });

    server.listen(port, '127.0.0.1', () => {
      console.log('\nOpening GitHub in your browser...');
      console.log(`If the browser doesn't open automatically, visit:\n  ${authUrl}\n`);
      openBrowser(authUrl);
    });

    server.on('error', reject);
  });
}

module.exports = { getStoredToken, getStoredAuth, saveToken, deleteToken, authenticate, loadGitHubConfig };
