class VFS {
  // Returns [{ path: string, sha?: string }]
  // path is absolute for LocalVFS, repo-relative for GitHubVFS
  async listFiles(extensions, ignoreList) {
    throw new Error('VFS.listFiles() not implemented');
  }

  // path must match what listFiles returned
  async readFile(filePath) {
    throw new Error('VFS.readFile() not implemented');
  }

  getRoot() {
    throw new Error('VFS.getRoot() not implemented');
  }
}

module.exports = { VFS };
