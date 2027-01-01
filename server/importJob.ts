// One-shot BookKeeper backup import job, triggered from the SaaS admin API.
// The migration logic lives in scripts/import-bookkeeper.ts (the same tested
// CLI used locally); this module runs it as a child process against the SAME
// database the API uses, captures its output, and verifies the accounting
// invariants once it finishes. Only one job may run at a time.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { db, DB_PATH, ROOT_DIR, nowIso } from './db.ts';

const SCRIPT = 'scripts/import-bookkeeper.ts';
const SOURCE_FILE = 'bookkeeper-source.db';

export function bookkeeperSourcePath(): string {
  if (DB_PATH !== ':memory:') return path.join(path.dirname(DB_PATH), SOURCE_FILE);
  return path.join(os.tmpdir(), SOURCE_FILE);
}

export interface ImportJobState {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  exitCode: number | null;
  lines: string[];
  result: Record<string, unknown> | null;
  error: string | null;
}

const MAX_LINES = 400;
const job: ImportJobState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  exitCode: null,
  lines: [],
  result: null,
  error: null,
};

export function getImportJob(): ImportJobState {
  return { ...job, lines: [...job.lines] };
}

const pushLine = (line: string) => {
  const clean = line.replace(/\r$/, '');
  if (!clean) return;
  if (job.lines.length < MAX_LINES) job.lines.push(clean);
  else if (job.lines.length === MAX_LINES) job.lines.push('… (output truncated)');
};

// Same invariant checks as scripts/verify-migration.ts, ported so the result
// is visible from the admin API without shell access.
function verifyInvariants(username: string): Record<string, unknown> {
  const one = (sql: string, ...args: unknown[]) => db.prepare(sql).get(...(args as never[])) as Record<string, unknown>;
  const uidRow = one('SELECT id FROM users WHERE username = ? COLLATE NOCASE', username) as { id: string } | undefined;
  if (!uidRow) return { error: `user not found after import: ${username}` };
  const uid = uidRow.id;
  const counts = one(`SELECT
    (SELECT COUNT(*) FROM products WHERE owner_id = ?) AS products,
    (SELECT COUNT(*) FROM customers WHERE owner_id = ?) AS customers,
    (SELECT COUNT(*) FROM suppliers WHERE owner_id = ?) AS suppliers,
    (SELECT COUNT(*) FROM sales WHERE owner_id = ?) AS sales,
    (SELECT COUNT(*) FROM purchases WHERE owner_id = ?) AS purchases,
    (SELECT COUNT(*) FROM journal_entries WHERE owner_id = ?) AS journals,
    (SELECT COUNT(*) FROM payments WHERE owner_id = ?) AS payments`, uid, uid, uid, uid, uid, uid, uid);
  const tb = one('SELECT ROUND(SUM(debit),2) AS td, ROUND(SUM(credit),2) AS tc, ROUND(SUM(debit)-SUM(credit),2) AS diff FROM journal_lines WHERE owner_id = ?', uid);
  const invGl = one(`SELECT ROUND(SUM(l.debit)-SUM(l.credit),2) AS bal FROM journal_lines l
    JOIN accounts a ON a.id = l.account_id WHERE l.owner_id = ? AND a.system_key = 'inventory'`, uid);
  const stockVal = one('SELECT ROUND(SUM(stock_qty * cost_price),2) AS v FROM products WHERE owner_id = ?', uid);
  const ar = one("SELECT ROUND(SUM(due_amount),2) AS due, COUNT(*) AS n FROM sales WHERE owner_id = ? AND status IN ('Pending','Partial')", uid);
  const arGl = one(`SELECT ROUND(SUM(l.debit)-SUM(l.credit),2) AS bal FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.owner_id=? AND a.system_key='ar'`, uid);
  const ap = one("SELECT ROUND(SUM(due_amount),2) AS due, COUNT(*) AS n FROM purchases WHERE owner_id = ? AND payment_status IN ('Unpaid','Partial')", uid);
  const apGl = one(`SELECT ROUND(SUM(l.credit)-SUM(l.debit),2) AS bal FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.owner_id=? AND a.system_key='ap'`, uid);
  return {
    uid,
    counts,
    trialBalance: { ...tb, balanced: Math.abs(Number(tb.diff ?? 1)) < 0.01 },
    inventory: { gl: invGl.bal, stockValue: stockVal.v, matches: Math.abs(Number(invGl.bal ?? 0) - Number(stockVal.v ?? 0)) < 0.01 },
    receivables: { openDues: ar.due, openCount: ar.n, gl: arGl.bal, matches: Math.abs(Number(ar.due ?? 0) - Number(arGl.bal ?? 0)) < 0.01 },
    payables: { openDues: ap.due, openCount: ap.n, gl: apGl.bal, matches: Math.abs(Number(ap.due ?? 0) - Number(apGl.bal ?? 0)) < 0.01 },
  };
}

export function startBookkeeperImport(srcPath: string, username: string): { started: true } {
  if (job.running) throw new HttpError(409, 'An import is already running — check the status endpoint.');
  if (!fs.existsSync(srcPath)) throw new HttpError(404, `Source file not found: ${srcPath}`);
  const owner = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username) as { id: string } | undefined;
  if (!owner) throw new HttpError(404, `Target user not found in this database: ${username}`);

  job.running = true;
  job.startedAt = nowIso();
  job.finishedAt = null;
  job.exitCode = null;
  job.lines = [];
  job.result = null;
  job.error = null;
  pushLine(`[job] started: source=${srcPath} user=${username} db=${DB_PATH}`);

  // Run the tested CLI script as a child process (same repo, same DB file).
  // Under Bun: `bun run scripts/import-bookkeeper.ts ...`; under plain Node
  // the .ts entry runs through type stripping, same as `node server/index.ts`.
  const isBun = Boolean((globalThis as { Bun?: unknown }).Bun);
  const args = isBun
    ? ['run', SCRIPT, srcPath, username]
    : [SCRIPT, srcPath, username];
  const child = spawn(process.execPath, args, {
    cwd: ROOT_DIR,
    env: { ...process.env, LEDGERSHEET_DB: DB_PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d: string) => d.split('\n').forEach(pushLine));
  child.stderr.on('data', (d: string) => d.split('\n').forEach(pushLine));
  child.on('error', (err: Error) => {
    job.running = false;
    job.error = `Failed to start import process: ${err.message}`;
    pushLine(`[job] ${job.error}`);
  });
  child.on('close', (code: number | null) => {
    job.exitCode = code;
    job.running = false;
    job.finishedAt = nowIso();
    if (code === 0) {
      pushLine('[job] import finished, verifying invariants…');
      try {
        job.result = verifyInvariants(username);
        pushLine('[job] verification done');
      } catch (err) {
        job.error = `Verification failed: ${String(err).slice(0, 300)}`;
        pushLine(`[job] ${job.error}`);
      }
    } else {
      job.error = `Import process exited with code ${code}`;
      pushLine(`[job] ${job.error}`);
    }
  });
  return { started: true };
}
