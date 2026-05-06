const fs = require('fs');
const path = require('path');

function ensureDirSync(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

class BlobCache {
  constructor(cacheDir) {
    this.cacheDir = cacheDir;
    ensureDirSync(cacheDir);
  }

  _filePath(sha) {
    return path.join(this.cacheDir, sha + '.txt');
  }

  has(sha) {
    return fs.existsSync(this._filePath(sha));
  }

  get(sha) {
    try {
      return fs.readFileSync(this._filePath(sha), 'utf8');
    } catch {
      return null;
    }
  }

  set(sha, contents) {
    fs.writeFileSync(this._filePath(sha), contents, 'utf8');
  }
}

module.exports = { BlobCache };
