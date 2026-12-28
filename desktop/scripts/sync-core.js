'use strict';

const fs = require('fs');
const path = require('path');

const SRC_DIR = path.resolve(__dirname, '..', '..', 'web');
const DEST_DIR = path.resolve(__dirname, '..', 'app-core');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.rmSync(DEST_DIR, { recursive: true, force: true });
fs.mkdirSync(DEST_DIR, { recursive: true });
fs.copyFileSync(path.join(SRC_DIR, 'server.js'), path.join(DEST_DIR, 'server.js'));
copyDir(path.join(SRC_DIR, 'public'), path.join(DEST_DIR, 'public'));

console.log('Synced web -> desktop/app-core');
