import 'dotenv/config';
import { createApp } from './app.ts';
import { db, DB_PATH, runDailyBackup } from './db.ts';

const port = Number(process.env.PORT || process.env.API_PORT) || 8787;
const host = process.env.HOST?.trim() || '0.0.0.0';

const app = createApp();

// Daily automatic DB backup (Q7/Q15): snapshot on startup + every 24h.
try {
  const backupPath = runDailyBackup();
  if (backupPath) console.log(`[api] Daily backup ready: ${backupPath}`);
} catch (err) {
  console.error('[api] Daily backup failed:', err);
}
setInterval(() => {
  try { runDailyBackup(); } catch (err) { console.error('[api] Daily backup failed:', err); }
}, 24 * 60 * 60 * 1000).unref();

const server = app.listen(port, host, () => {
  console.log(`[api] LedgerSheet SQLite API listening on http://${host}:${port}`);
  console.log(`[api] Database file: ${DB_PATH}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[api] Port ${port} is already in use. Set API_PORT to a free port (Vite's /api proxy reads the same env var).`);
  } else {
    console.error('[api] Server error:', err);
  }
  process.exit(1);
});

let closing = false;
function shutdown(): void {
  if (closing) return;
  closing = true;
  server.close(() => {
    try {
      db.close();
    } catch {
      // database may already be closed
    }
    process.exit(0);
  });
  // Do not hang forever on keep-alive connections.
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
