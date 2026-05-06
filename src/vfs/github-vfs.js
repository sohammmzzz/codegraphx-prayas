const path = require('path');
const { VFS } = require('./vfs');
const { getRepo, getTree, getFileContent } = require('../github/client');
const { BlobCache } = require('../github/cache');

// Directories that are always ignored regardless of config — mirrors utils.findFiles hardcoded set
const HARDCODED_IGNORE = new Set([
  '.git', 'node_modules', '__pycache__', '.venv', 'venv', 'ENV',
  'dist', 'build', '.next', '.nuxt', 'coverage', '.nyc_output',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.DS_Store',
  '.codegraphx',
]);

class GitHubVFS extends VFS {
  constructor({ owner, repo, branch, token, cacheBaseDir }) {
    super();
    this.owner = owner;
    this.repo = repo;
    this.branch = branch || null;
    this.token = token;
    this.isRemote = true;
    this._treeCache = null;

    const safeDir = `${owner}-${repo}-${branch || 'default'}`.replace(/[/\\:*?"<>|]/g, '_');
    const cacheDir = path.join(cacheBaseDir || path.join(process.cwd(), '.codegraphx', 'github-cache'), safeDir);
    this.blobCache = new BlobCache(cacheDir);
  }

  async init() {
    if (!this.branch) {
      const repoData = await getRepo(this.owner, this.repo, this.token);
      this.branch = repoData.default_branch;
      process.stderr.write(`[CodeGraphX] Using default branch: ${this.branch}\n`);
    }
  }

  getRoot() {
    return `github:${this.owner}/${this.repo}@${this.branch || 'HEAD'}`;
  }

  async _getTree() {
    if (this._treeCache) return this._treeCache;
    const tree = await getTree(this.owner, this.repo, this.branch, this.token);
    this._treeCache = tree;
    return tree;
  }

  async listFiles(extensions, ignoreList = []) {
    const tree = await this._getTree();
    const extSet = new Set(extensions.map(e => e.toLowerCase()));
    const userIgnore = (ignoreList || []).map(i => i.toLowerCase());

    return tree.filter(entry => {
      if (entry.type !== 'blob') return false;

      const filePath = entry.path;
      const dotIdx = filePath.lastIndexOf('.');
      if (dotIdx < 0) return false;
      const ext = filePath.slice(dotIdx).toLowerCase();
      if (!extSet.has(ext)) return false;

      // Check each path segment against ignore lists
      const parts = filePath.split('/');
      return !parts.some(part => {
        const lower = part.toLowerCase();
        if (HARDCODED_IGNORE.has(lower)) return true;
        if (lower.endsWith('.egg-info')) return true;

        for (const pattern of userIgnore) {
          if (pattern.startsWith('*.')) {
            if (lower.endsWith(pattern.slice(1))) return true;
          } else {
            if (lower === pattern) return true;
          }
        }
        return false;
      });
    }).map(entry => ({ path: entry.path, sha: entry.sha }));
  }

  async readFile(filePath) {
    const tree = await this._getTree();
    const entry = tree.find(e => e.path === filePath);
    const sha = entry ? entry.sha : null;

    if (sha && this.blobCache.has(sha)) {
      return this.blobCache.get(sha);
    }

    const contents = await getFileContent(this.owner, this.repo, filePath, this.branch, this.token);

    if (sha) this.blobCache.set(sha, contents);

    return contents;
  }
}

module.exports = { GitHubVFS };
