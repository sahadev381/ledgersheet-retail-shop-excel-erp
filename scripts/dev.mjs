// Starts the SQLite API server and the Vite dev server together.
// Usage: bun run dev   (or: node scripts/dev.mjs)
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const node = process.execPath;
const children = [];
let shuttingDown = false;

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill();
      } catch {
        // process may already have exited
      }
    }
  }
  // Give children a brief moment to close, then exit with the right code.
  setTimeout(() => process.exit(code), 250).unref();
}

function run(label, args) {
  const child = spawn(node, args, { cwd: root, stdio: 'inherit', env: process.env });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.log(`\n[dev] ${label} exited (${signal ?? code}). Shutting down the other process...`);
    shutdown(typeof code === 'number' ? code : 1);
  });
  child.on('error', (err) => {
    console.error(`[dev] Failed to start ${label}:`, err);
    shutdown(1);
  });
  return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

// API server (Express + node:sqlite). Node's --watch restarts it when server code changes.
run('api', ['--watch', 'server/index.ts']);
// Vite dev server for the React frontend (proxies /api to the API server).
run('web', [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--port=3003', '--strictPort', '--host=0.0.0.0']);
