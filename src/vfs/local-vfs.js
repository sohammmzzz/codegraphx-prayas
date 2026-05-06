const fs = require('fs');
const { findFiles } = require('../utils');
const { VFS } = require('./vfs');

class LocalVFS extends VFS {
  constructor(projectRoot, config) {
    super();
    this.projectRoot = projectRoot;
    this.config = config;
    this.isRemote = false;
  }

  async listFiles(extensions, ignoreList) {
    const files = [];
    for (const ext of extensions) {
      files.push(...findFiles(this.projectRoot, ext, [], ignoreList));
    }
    // Return absolute paths — store.updateFile handles path.relative() internally
    return files.map(f => ({ path: f }));
  }

  async readFile(filePath) {
    return fs.readFileSync(filePath, 'utf8');
  }

  getRoot() {
    return this.projectRoot;
  }
}

module.exports = { LocalVFS };
