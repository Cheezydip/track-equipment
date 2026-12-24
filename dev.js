const { spawn } = require('node:child_process');
const path = require('node:path');

const nodemonBin = path.resolve(__dirname, 'node_modules/nodemon/bin/nodemon.js');
const viteBin = path.resolve(__dirname, 'frontend/node_modules/vite/bin/vite.js');

const procs = [
  spawn(process.execPath, [nodemonBin, '--watch', 'backend', '--watch', '.env', 'backend/server.js'], {
    cwd: __dirname,
    stdio: 'inherit',
  }),
  spawn(process.execPath, [viteBin], {
    cwd: path.resolve(__dirname, 'frontend'),
    stdio: 'inherit',
  }),
];

const alive = new Set(procs);
let stopping = false;
let exitCode = 0;

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  exitCode = code;

  for (const child of alive) {
    if (!child.pid) continue;
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  }
}

function handleDone(child, code) {
  alive.delete(child);
  if (!stopping) {
    stopAll(code);
  }
  if (alive.size === 0) {
    process.exit(exitCode);
  }
}

for (const child of procs) {
  child.on('error', (err) => {
    console.error(err.message);
    handleDone(child, 1);
  });
  child.on('exit', (code) => handleDone(child, code ?? 0));
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
