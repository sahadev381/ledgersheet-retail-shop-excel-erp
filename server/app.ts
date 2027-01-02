import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { DatabaseSync } from 'node:sqlite';
import {
  authUser,
  buildAuthUser,
  clearSessionCookie,
  createSession,
  createStaff,
  deleteStaff,
  destroySession,
  getSessionToken,
  getSubscriptionState,
  getUserFromRequest,
  hashPassword,
  isSubscriptionLocked,
  listStaff,
  requireAuth,
  requireRole,
  setOwnPin,
  setSessionCookie,
  updateStaffRole,
  consumeApproval,
  verifyManagerPin,
  verifyPassword,
} from './auth.ts';
import { closeShift, getCurrentShift, openShift } from './posRepo.ts';
import { createBatch, deleteBatch, getInventoryAlerts, listBatches } from './inventoryRepo.ts';
import { convertEstimate, createEstimate, deleteEstimate, listEstimates, updateEstimateStatus } from './estimatesRepo.ts';
import { createChallan, deleteChallan, listChallans, updateChallanStatus } from './challansRepo.ts';
import { createCheque, deleteCheque, listCheques, updateChequeStatus } from './chequesRepo.ts';
import { applyDeposit, createDeposit, deleteDeposit, listDeposits, refundDeposit } from './depositsRepo.ts';
import { createRecurring, deleteRecurring, listRecurring, updateRecurring } from './recurringRepo.ts';
import { listAuditLog, recordAudit, revertAuditEntry } from './auditRepo.ts';
import {
  addSaasAdmin,
  BOOTSTRAP_SUPER_ADMIN_EMAIL,
  createSaasTenant,
  deleteSaasPayment,
  deleteSaasTenant,
  isSuperAdminRequest,
  listSaasAdmins,
  listSaasPayments,
  listSaasTenants,
  recordSaasPayment,
  removeSaasAdmin,
  requireSaasAdmin,
  updateSaasTenant,
} from './saasRepo.ts';
import { createMoneyAccount, listMoneyAccounts, listMoneyMovements, recordMoneyPayment, transferBetweenMoneyAccounts } from './moneyRepo.ts';
import { bookkeeperSourcePath, getImportJob, startBookkeeperImport } from './importJob.ts';
import { db, DB_PATH, getBackupDir, nowIso, ROOT_DIR, runDailyBackup, withTx } from './db.ts';
import {
  batchImportExpenses,
  batchImportProducts,
  batchImportSales,
  createCustomer,
  createExpense,
  createProduct,
  createPurchase,
  createSale,
  createSupplier,
  deleteCustomer,
  deleteExpense,
  deleteProduct,
  deletePurchase,
  deleteSale,
  deleteSupplier,
  ensureShopProfile,
  fetchAllWorkbookData,
  publishFrontpage,
  fetchBillTemplate,
  saveBillTemplate,
  saveScratchCell,
  seedSampleRetailData,
  updateCustomer,
  updateExpense,
  updateProduct,
  updatePurchaseStatus,
  updateSaleStatus,
  updateShopSettings,
  updateSupplier,
} from './erpRepo.ts';
import { createCoupon, createStoreOrder, deleteCoupon, getStoreCatalog, listCoupons, listStoreOrders, trackStoreOrder, updateStoreOrderStatus, validateCouponPublic } from './storeRepo.ts';
import { HttpError } from './errors.ts';
import { LIMITS } from '../src/types/erp.ts';
import type { CurrencyCode } from '../src/types/erp.ts';
import {
  createCreditNote,
  createDebitNote,
  createManualJournalEntry,
  recordSaleReceipt,
  recordSupplierPayment,
  recordTaxPayment,
} from './accountingRepo.ts';
import {
  dateParam,
  getAccountingSummary,
  getAgingReport,
  getBalanceSheetReport,
  getDocumentContinuity,
  getFilingCalendar,
  isFiscalYearLocked,
  listFiscalLocks,
  markTaxFiled,
  setFiscalLock,
  getCashBookReport,
  getCashFlowReport,
  getJournalEntry,
  getJournalReport,
  getLedgerReport,
  getProfitLossReport,
  getPurchaseRegisterReport,
  getSalesRegisterReport,
  getItemProfitReport,
  getStockValuationReport,
  getTdsRegisterReport,
  getTdsSections,
  getTrialBalanceReport,
  getVatReturnReport,
  listAccountBalances,
  updateTdsSection,
} from './accountingReports.ts';

function queryStr(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Validates an optional `YYYY-MM-DD` query parameter; throws 400 when malformed. */
function queryDate(value: unknown, label: string): string | null {
  const raw = queryStr(value);
  if (!raw) return null;
  const parsed = dateParam(raw);
  if (!parsed) throw new HttpError(400, `Invalid ${label} date.`);
  return parsed;
}

// Usernames may be names with spaces, email-like strings, or Nepali/Unicode text.
// \p{M} = combining marks (Devanagari matras), \u200c/\u200d = ZWNJ/ZWJ used in conjuncts.
const USERNAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._@\u200c\u200d-]*$/u;
const MIN_USERNAME_LEN = 3;
const MAX_USERNAME_LEN = 32;
const MIN_PASSWORD_LEN = 6;
const MAX_PASSWORD_LEN = 128;

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
}

function normalizeUsername(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Returns a specific error message for the first failed username rule, or null when valid. */
function validateUsername(username: string): string | null {
  const length = [...username].length;
  if (length === 0) return 'Please enter a username.';
  if (length < MIN_USERNAME_LEN) return `Username must be at least ${MIN_USERNAME_LEN} characters.`;
  if (length > MAX_USERNAME_LEN) return `Username must be ${MAX_USERNAME_LEN} characters or fewer.`;
  if (!USERNAME_RE.test(username)) {
    return 'Username must start with a letter or number and can only contain letters, numbers, spaces, dots, dashes, underscores or @.';
  }
  return null;
}

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');

    // Browser cross-site CSRF check for mutating requests. Native/cURL clients
    // have no Origin and remain supported. Same-origin/cross-domain storefront
    // requests must be explicitly allowlisted in a future public-API layer.
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = String(req.headers.origin ?? '').trim();
      if (origin) {
        try {
          const originUrl = new URL(origin);
          const host = String(req.headers.host ?? '').toLowerCase();
          if (originUrl.host.toLowerCase() !== host) {
            res.status(403).json({ error: 'Cross-site origin rejected.' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'Invalid Origin header.' });
          return;
        }
      }
    }
    next();
  });

  const loginAttempts = new Map<string, { count: number; resetAt: number }>();
  const authLimiter = (req: Request, res: Response, next: NextFunction) => {
    if (process.env.NODE_ENV === 'test' || process.env.SMOKE_TEST === '1') {
      next();
      return;
    }
    const key = String(req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const current = loginAttempts.get(key);
    if (!current || current.resetAt <= now) {
      loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
      next();
      return;
    }
    if (current.count >= 8) {
      res.setHeader('Retry-After', '900');
      res.status(429).json({ error: 'Too many login attempts. Try again later.' });
      return;
    }
    current.count += 1;
    next();
  };

  app.use(express.json({ limit: '2mb' }));

  // ---------- Health ----------
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'ledgersheet-api' });
  });

  // ---------- Auth ----------
  app.post('/api/auth/register', (req: Request, res: Response) => {
    const username = normalizeUsername(req.body?.username);
    const password = String(req.body?.password ?? '');
    const shopNameRaw = String(req.body?.shopName ?? '').trim();

    const usernameError = validateUsername(username);
    if (usernameError) throw new HttpError(400, usernameError);
    if (password.length < MIN_PASSWORD_LEN || password.length > MAX_PASSWORD_LEN) {
      throw new HttpError(400, `Password must be between ${MIN_PASSWORD_LEN} and ${MAX_PASSWORD_LEN} characters.`);
    }
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) throw new HttpError(409, 'That username is already taken.');

    const uid = `usr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = nowIso();
    const passwordHash = hashPassword(password);
    const shopName = (shopNameRaw || `${username}'s Shop`).slice(0, LIMITS.shopName);

    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    withTx(() => {
      db.prepare(
        'INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(uid, username, username, passwordHash, now);
      db.prepare(
        `INSERT INTO shops (owner_id, shop_name, currency, tax_rate, plan_status, trial_ends_at, sample_seeded, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'trial', ?, 0, ?, ?)`
      ).run(uid, shopName, 'NPR', 13, trialEndsAt, now, now);
    });

    const { token, maxAgeSec } = createSession(uid);
    setSessionCookie(res, token, maxAgeSec);
    res.status(201).json({ user: buildAuthUser({ id: uid, username, display_name: username }) });
  });

  app.post('/api/auth/login', authLimiter, (req: Request, res: Response) => {
    const username = normalizeUsername(req.body?.username);
    const password = String(req.body?.password ?? '');
    const row = db
      .prepare('SELECT id, username, display_name, password_hash FROM users WHERE username = ?')
      .get(username) as unknown as UserRow | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new HttpError(401, 'Invalid username or password.');
    }

    const { token, maxAgeSec } = createSession(row.id);
    setSessionCookie(res, token, maxAgeSec);
    res.json({ user: buildAuthUser(row) });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = getSessionToken(req);
    if (token) destroySession(token);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: Request, res: Response) => {
    res.json({ user: authUser(req) });
  });

  // ---------- Public storefront (no login; shop identified by ?shop=<username>) ----------
  app.get('/api/store/catalog', (req: Request, res: Response) => {
    res.json(getStoreCatalog(req.query.shop));
  });
  app.post('/api/store/orders', (req: Request, res: Response) => {
    res.status(201).json(createStoreOrder(req.body?.shop ?? req.query.shop, req.body?.order ?? req.body));
  });
  app.post('/api/store/coupons/validate', (req: Request, res: Response) => {
    res.json(validateCouponPublic(req.body?.shop ?? req.query.shop, req.body ?? {}));
  });
  app.get('/api/store/track', (req: Request, res: Response) => {
    res.json(trackStoreOrder(req.query.shop, req.query.orderNo, req.query.phone));
  });

  // ---------- SaaS operator: manual subscription activation (Phase 5c) ----------
  // Protected by the LEDGERSHEET_ADMIN_TOKEN env var (operator only, never
  // exposed to shops). Disabled entirely when the env var is unset.
  app.get('/api/admin/shops', (req: Request, res: Response) => {
    const expected = process.env.LEDGERSHEET_ADMIN_TOKEN?.trim();
    if (!expected) throw new HttpError(403, 'Admin is disabled (LEDGERSHEET_ADMIN_TOKEN not set).');
    const provided = String(req.headers['x-admin-token'] ?? '');
    if (provided !== expected) throw new HttpError(403, 'Invalid admin token.');
    const rows = db.prepare(
      "SELECT owner_id, shop_name, plan_status, trial_ends_at, subscription_ends_at, created_at FROM shops ORDER BY created_at DESC"
    ).all() as unknown as { owner_id: string; shop_name: string; plan_status: string; trial_ends_at: string; subscription_ends_at: string; created_at: string }[];
    res.json(rows.map((r) => ({
      shopOwnerId: r.owner_id,
      shopName: r.shop_name,
      planStatus: r.plan_status,
      trialEndsAt: r.trial_ends_at,
      subscriptionEndsAt: r.subscription_ends_at,
      createdAt: r.created_at,
    })));
  });

  app.post('/api/admin/subscriptions/:shopOwnerId/activate', (req: Request, res: Response) => {
    const expected = process.env.LEDGERSHEET_ADMIN_TOKEN?.trim();
    if (!expected) throw new HttpError(403, 'Admin activation is disabled (LEDGERSHEET_ADMIN_TOKEN not set).');
    const provided = String(req.headers['x-admin-token'] ?? '');
    if (provided !== expected) throw new HttpError(403, 'Invalid admin token.');
    const days = Math.round(Number(req.body?.days ?? 30));
    if (!Number.isFinite(days) || days < 1 || days > 366) throw new HttpError(400, 'Days must be between 1 and 366.');
    const shopOwnerId = req.params.shopOwnerId;
    const endsAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const result = db.prepare("UPDATE shops SET plan_status = 'active', subscription_ends_at = ? WHERE owner_id = ?")
      .run(endsAt, shopOwnerId);
    if (Number(result.changes) === 0) throw new HttpError(404, 'Shop not found.');
    res.json({ ok: true, shopOwnerId, planStatus: 'active', subscriptionEndsAt: endsAt });
  });

  // SaaS super-admin console (Karobar parity): platform token OR super-admin session.
  app.get('/api/admin/me', (req: Request, res: Response) => {
    res.json({ isSuperAdmin: isSuperAdminRequest(req) });
  });
  app.get('/api/admin/saas', requireSaasAdmin, (_req: Request, res: Response) => {
    res.json({ tenants: listSaasTenants(), payments: listSaasPayments(), admins: listSaasAdmins() });
  });
  app.post('/api/admin/saas/tenants', requireSaasAdmin, (req: Request, res: Response) => {
    res.status(201).json(createSaasTenant(req.body ?? {}));
  });
  app.patch('/api/admin/saas/tenants/:id', requireSaasAdmin, (req: Request, res: Response) => {
    res.json(updateSaasTenant(req.params.id, req.body ?? {}));
  });
  app.delete('/api/admin/saas/tenants/:id', requireSaasAdmin, (req: Request, res: Response) => {
    deleteSaasTenant(req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/admin/saas/payments', requireSaasAdmin, (req: Request, res: Response) => {
    res.status(201).json(recordSaasPayment(req.body ?? {}));
  });
  app.delete('/api/admin/saas/payments/:id', requireSaasAdmin, (req: Request, res: Response) => {
    deleteSaasPayment(req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/admin/saas/admins', requireSaasAdmin, (req: Request, res: Response) => {
    addSaasAdmin(String(req.body?.uid ?? ''), String(req.body?.email ?? ''), String(req.body?.addedBy ?? ''));
    res.status(201).json({ ok: true });
  });
  app.delete('/api/admin/saas/admins/:id', requireSaasAdmin, (req: Request, res: Response) => {
    removeSaasAdmin(req.params.id);
    res.json({ ok: true });
  });

  // ---------- BookKeeper backup import (one-shot migration) ----------
  // Upload the BookKeeper SQLite backup as the raw request body; the server
  // runs scripts/import-bookkeeper.ts as a child process against the same
  // database, flushing the target shop's old rows first. Progress and the
  // post-import invariant checks are readable via the status endpoint.
  app.post(
    '/api/admin/import-bookkeeper',
    requireSaasAdmin,
    express.raw({ type: 'application/octet-stream', limit: '64mb' }),
    (req: Request, res: Response) => {
      const body = req.body as Buffer | undefined;
      if (!body || body.length < 512) throw new HttpError(400, 'Upload the BookKeeper backup file as the raw body with Content-Type: application/octet-stream.');
      const sourcePath = bookkeeperSourcePath();
      fs.writeFileSync(sourcePath, body);
      const username = String(req.query.username ?? BOOTSTRAP_SUPER_ADMIN_EMAIL).trim();
      startBookkeeperImport(sourcePath, username);
      res.status(202).json({ uploaded: true, bytes: body.length, sourcePath, username, job: getImportJob() });
    }
  );
  // Re-run the import with the previously uploaded source file (retry).
  app.post('/api/admin/import-bookkeeper/run', requireSaasAdmin, (req: Request, res: Response) => {
    const sourcePath = bookkeeperSourcePath();
    if (!fs.existsSync(sourcePath)) throw new HttpError(404, 'No uploaded BookKeeper source file — POST it first.');
    const username = String(req.body?.username ?? BOOTSTRAP_SUPER_ADMIN_EMAIL).trim();
    startBookkeeperImport(sourcePath, username);
    res.status(202).json({ started: true, sourcePath, username });
  });
  app.get('/api/admin/import-bookkeeper/status', requireSaasAdmin, (_req: Request, res: Response) => {
    res.json(getImportJob());
  });

  // ---------- Database backup / restore (admin only) ----------
  app.post('/api/admin/db/backup', requireSaasAdmin, (req: Request, res: Response) => {
    const daily = runDailyBackup();
    if (!daily) throw new HttpError(400, 'In-memory databases cannot be backed up.');
    const stat = fs.statSync(daily);
    const actor = authUser(req);
    recordAudit(actor.uid, { action: 'BACKUP_CREATED', entityType: 'database', refNo: path.basename(daily), summary: `Database backup created (${stat.size} bytes)`, actorRole: 'superadmin' });
    res.json({ ok: true, file: path.basename(daily), size: stat.size, createdAt: new Date(stat.mtimeMs).toISOString(), path: daily });
  });
  app.get('/api/admin/db/backups', requireSaasAdmin, (_req: Request, res: Response) => {
    const dir = getBackupDir();
    const rows = fs.readdirSync(dir)
      .filter((name) => /^ledgersheet-.+\.db$/.test(name))
      .map((name) => {
        const full = path.join(dir, name);
        const stat = fs.statSync(full);
        return { name, size: stat.size, modifiedAt: new Date(stat.mtimeMs).toISOString() };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    res.json({ backups: rows, dbPath: DB_PATH });
  });
  app.get('/api/admin/db/backup/:name', requireSaasAdmin, (req: Request, res: Response) => {
    const name = path.basename(req.params.name);
    const full = path.join(getBackupDir(), name);
    if (!/^ledgersheet-.+\.db$/.test(name) || !fs.existsSync(full)) throw new HttpError(404, 'Backup not found.');
    res.download(full, name);
  });
  app.post('/api/admin/db/restore', requireSaasAdmin, express.raw({ type: 'application/octet-stream', limit: '64mb' }), (req: Request, res: Response) => {
    const body = req.body as Buffer | undefined;
    if (!body || body.length < 512) throw new HttpError(400, 'Upload a LedgerSheet SQLite backup as application/octet-stream.');
    if (DB_PATH === ':memory:' || !DB_PATH) throw new HttpError(400, 'Cannot restore an in-memory database.');

    const dir = getBackupDir();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const staging = path.join(dir, `restore-upload-${timestamp}.db`);
    fs.writeFileSync(staging, body);

    // Validate SQLite structure before replacing the live database.
    let check: DatabaseSync | undefined;
    try {
      check = new DatabaseSync(staging, { readOnly: true });
      check.prepare('SELECT id FROM users LIMIT 1').get();
      check.prepare('SELECT owner_id FROM shops LIMIT 1').get();
      check.close();
    } catch (err) {
      try { check?.close(); } catch { /* noop */ }
      try { fs.unlinkSync(staging); } catch { /* noop */ }
      throw new HttpError(400, `Invalid LedgerSheet SQLite backup: ${String(err).slice(0, 180)}`);
    }

    // Preserve current live DB first, then stage the restore for startup.
    // This process is exited after the response; db.ts applies the pending file
    // before opening SQLite, so live WAL handles never replace an open DB.
    const safety = runDailyBackup() || path.join(dir, `pre-restore-${timestamp}.db`);
    fs.copyFileSync(staging, path.join(path.dirname(DB_PATH), '.restore-pending.db'));

    const actor = authUser(req);
    recordAudit(actor.uid, { action: 'RESTORE_STAGED', entityType: 'database', refNo: path.basename(staging), summary: `Database restore staged; safety backup ${path.basename(safety)}`, actorRole: 'superadmin' });
    res.json({ ok: true, restored: true, safetyBackup: path.basename(safety), restartRequired: true });
    setTimeout(() => process.exit(0), 250);
  });

  // ---------- Everything below requires a signed-in session ----------
  app.use('/api', requireAuth);

  // Phase 5c: expired trial/subscription -> read-only (GETs still work).
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.path === '/auth/logout') {
      next();
      return;
    }
    const user = getUserFromRequest(req);
    if (user && isSubscriptionLocked(getSubscriptionState(user.uid))) {
      res.status(403).json({
        error: 'Your LedgerSheet trial/subscription has ended — this shop is read-only. Contact support to activate.',
      });
      return;
    }
    next();
  });

  // Fiscal-year lock: block financial mutations dated in a locked FY.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.path === '/auth/logout' || req.path.startsWith('/accounting/fiscal-locks')) {
      next();
      return;
    }
    const user = getUserFromRequest(req);
    if (!user) { next(); return; }
    const dates: string[] = [];
    const collect = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(collect); return; }
      for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
        if (['date', 'dateAd', 'date_ad', 'chequeDate', 'issueDate'].includes(key) && typeof v === 'string' && v) dates.push(v);
        else collect(v);
      }
    };
    collect(req.body);
    if (dates.some((d) => isFiscalYearLocked(user.uid, d))) {
      res.status(403).json({ error: 'This fiscal year is locked. Unlock it from Settings → Fiscal & VAT before posting into it.' });
      return;
    }
    next();
  });

  // Shop profile
  app.get('/api/profile', (req: Request, res: Response) => {
    const user = authUser(req);
    res.json(ensureShopProfile(user.uid, user.displayName));
  });

  app.put('/api/profile', (req: Request, res: Response) => {
    const user = authUser(req);
    const currentProfile = ensureShopProfile(user.uid, user.displayName);
    const body = req.body ?? {};
    if (user.role === 'cashier') throw new HttpError(403, 'Cashiers cannot change shop settings.');
    // Phase 5 (Q21): managers may edit day-to-day settings, but VAT/PAN/tax
    // settings are owner-only. Block only actual changes to those fields.
    if (user.role === 'manager') {
      const panChanged = body.pan !== undefined && String(body.pan).replace(/[\s-]/g, '') !== currentProfile.pan;
      const taxChanged =
        (body.taxRate !== undefined && Number(body.taxRate) !== currentProfile.taxRate) ||
        panChanged ||
        (body.vatRegistered !== undefined && Boolean(body.vatRegistered) !== currentProfile.vatRegistered) ||
        (body.vatReturnFrequency !== undefined && body.vatReturnFrequency !== currentProfile.vatReturnFrequency) ||
        (body.priceIncludesVat !== undefined && Boolean(body.priceIncludesVat) !== currentProfile.priceIncludesVat);
      if (taxChanged) throw new HttpError(403, 'VAT/PAN tax settings can only be changed by the shop owner.');
    }
    updateShopSettings(user.uid, {
      shopName: body.shopName,
      currency: (body.currency ?? 'NPR') as CurrencyCode,
      taxRate: body.taxRate,
      pan: body.pan,
      vatRegistered: body.vatRegistered,
      address: body.address,
      vatReturnFrequency: body.vatReturnFrequency,
      priceIncludesVat: body.priceIncludesVat,
      invoicePrefix: body.invoicePrefix,
      storeEnabled: body.storeEnabled,
      storeSlug: body.storeSlug,
      frontpage: body.frontpage,
      phone: body.phone,
      customDomain: body.customDomain,
      fiscalYearStartMonth: body.fiscalYearStartMonth,
      webPriceTier: body.webPriceTier,
    });
    res.json({ ok: true });
  });

  // Integrations: EkMessage (SMS/WhatsApp), email, webhook and public API.
  // Secrets are write-once/masked: blank fields keep the existing secret.
  app.get('/api/integrations', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const uid = authUser(req).uid;
    let row = db.prepare('SELECT * FROM integration_settings WHERE owner_id = ?').get(uid) as Record<string, unknown> | undefined;
    if (!row) {
      db.prepare('INSERT INTO integration_settings (owner_id, updated_at) VALUES (?, ?)').run(uid, nowIso());
      row = db.prepare('SELECT * FROM integration_settings WHERE owner_id = ?').get(uid) as Record<string, unknown>;
    }
    const masked = (value: unknown) => {
      const s = String(value ?? '');
      if (!s) return '';
      return s.length <= 8 ? '••••••••' : `${s.slice(0, 4)}••••${s.slice(-4)}`;
    };
    res.json({
      ekmessageApiKey: masked(row.ekmessage_api_key), ekmessageSenderId: row.ekmessage_sender_id,
      ekmessageWhatsapp: Boolean(row.ekmessage_whatsapp),
      emailProvider: row.email_provider, smtpHost: row.smtp_host, smtpPort: row.smtp_port,
      smtpUsername: row.smtp_username, smtpPassword: masked(row.smtp_password), smtpFromName: row.smtp_from_name,
      smtpFromEmail: row.smtp_from_email, webhookUrl: row.webhook_url, webhookSecret: masked(row.webhook_secret),
      apiPublicEnabled: Boolean(row.api_public_enabled), apiPublicToken: masked(row.api_public_token), updatedAt: row.updated_at,
    });
  });
  app.put('/api/integrations', requireRole('owner'), (req: Request, res: Response) => {
    const uid = authUser(req).uid;
    const body = req.body ?? {};
    const existing = db.prepare('SELECT * FROM integration_settings WHERE owner_id = ?').get(uid) as Record<string, unknown> | undefined;
    if (!existing) db.prepare('INSERT INTO integration_settings (owner_id, updated_at) VALUES (?, ?)').run(uid, nowIso());
    const keepSecret = (bodyValue: unknown, existingValue: unknown) => {
      const input = String(bodyValue ?? '').trim();
      if (!input || input.includes('••••')) return String(existingValue ?? '');
      return input;
    };
    const ekKey = keepSecret(body.ekmessageApiKey, existing?.ekmessage_api_key);
    const smtpPass = keepSecret(body.smtpPassword, existing?.smtp_password);
    const webhookSecret = keepSecret(body.webhookSecret, existing?.webhook_secret);
    const apiToken = keepSecret(body.apiPublicToken, existing?.api_public_token);
    db.prepare(`UPDATE integration_settings SET
      ekmessage_api_key=?, ekmessage_sender_id=?, ekmessage_whatsapp=?, email_provider=?, smtp_host=?, smtp_port=?, smtp_username=?, smtp_password=?, smtp_from_name=?, smtp_from_email=?, webhook_url=?, webhook_secret=?, api_public_enabled=?, api_public_token=?, updated_at=?
      WHERE owner_id=?`).run(
      ekKey, String(body.ekmessageSenderId ?? existing?.ekmessage_sender_id ?? '').trim(), body.ekmessageWhatsapp ? 1 : 0,
      String(body.emailProvider ?? existing?.email_provider ?? 'none').trim().slice(0, 30),
      String(body.smtpHost ?? existing?.smtp_host ?? '').trim().slice(0, 120),
      Math.max(1, Math.min(65535, Number(body.smtpPort ?? existing?.smtp_port ?? 587))),
      String(body.smtpUsername ?? existing?.smtp_username ?? '').trim().slice(0, 120), smtpPass,
      String(body.smtpFromName ?? existing?.smtp_from_name ?? '').trim().slice(0, 120),
      String(body.smtpFromEmail ?? existing?.smtp_from_email ?? '').trim().slice(0, 180),
      String(body.webhookUrl ?? existing?.webhook_url ?? '').trim().slice(0, 240), webhookSecret,
      body.apiPublicEnabled ? 1 : 0, apiToken, nowIso(), uid,
    );
    recordAudit(uid, { action: 'INTEGRATIONS_UPDATED', entityType: 'integrations', summary: 'Integration settings updated', actorRole: 'owner' });
    res.json({ ok: true });
  });

  app.post('/api/profile/frontpage/publish', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(publishFrontpage(authUser(req).uid));
  });

  // Full workbook load
  app.get('/api/workbook', (req: Request, res: Response) => {
    const data = fetchAllWorkbookData(authUser(req).uid) as unknown as Record<string, unknown>;
    data.challans = listChallans(authUser(req).uid);
    data.cheques = listCheques(authUser(req).uid);
    data.deposits = listDeposits(authUser(req).uid);
    data.recurring = listRecurring(authUser(req).uid);
    res.json(data);
  });

  // Bill designer template
  app.get('/api/bill-template', (req: Request, res: Response) => {
    const user = authUser(req);
    const profile = ensureShopProfile(user.uid, user.displayName);
    res.json(fetchBillTemplate(user.uid, profile.shopName));
  });

  app.put('/api/bill-template', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(saveBillTemplate(authUser(req).uid, req.body));
  });

  // Products
  app.post('/api/products', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createProduct(authUser(req).uid, req.body));
  });
  app.patch('/api/products/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const user = authUser(req);
    const before = db.prepare('SELECT * FROM products WHERE owner_id = ? AND id = ?').get(user.uid, req.params.id) as Record<string, unknown> | undefined;
    if (!before) throw new HttpError(404, 'Product not found.');
    updateProduct(user.uid, req.params.id, req.body ?? {});
    const after = db.prepare('SELECT * FROM products WHERE owner_id = ? AND id = ?').get(user.uid, req.params.id) as Record<string, unknown>;
    const auditId = recordAudit(user.uid, {
      action: 'UPDATE_PRODUCT', entityType: 'product', refNo: String(after.sku ?? ''),
      summary: `Updated product ${String(after.name ?? after.sku ?? req.params.id)}`,
      actorRole: user.role, beforeData: before, afterData: after, reversible: true,
    });
    res.json({ ok: true, auditId });
  });
  app.delete('/api/products/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const user = authUser(req);
    const before = db.prepare('SELECT * FROM products WHERE owner_id = ? AND id = ?').get(user.uid, req.params.id) as Record<string, unknown> | undefined;
    if (!before) throw new HttpError(404, 'Product not found.');
    deleteProduct(user.uid, req.params.id);
    const auditId = recordAudit(user.uid, {
      action: 'DELETE_PRODUCT', entityType: 'product', refNo: String(before.sku ?? ''),
      summary: `Deleted product ${String(before.name ?? before.sku ?? req.params.id)}`,
      actorRole: user.role, beforeData: {
        id: before.id, sku: before.sku, name: before.name, category: before.category, supplierName: before.supplier_name,
        unit: before.unit, costPrice: before.cost_price, sellPrice: before.sell_price, stockQty: before.stock_qty,
        reorderLevel: before.reorder_level, taxTreatment: before.tax_treatment, vatRate: before.vat_rate,
        imageUrl: before.image_url, wholesalePrice: before.wholesale_price, mrpPrice: before.mrp_price,
        showOnline: Boolean(before.show_online), isFeatured: Boolean(before.is_featured), createdAt: before.created_at,
      }, afterData: {}, reversible: true,
    });
    res.json({ ok: true, auditId });
  });

  // Sales
  app.post('/api/sales', (req: Request, res: Response) => {
    const user = authUser(req);
    const input = req.body?.input ?? req.body;
    // Phase 5b (Q20/Q30): cashiers may discount up to 5% per line themselves;
    // anything above needs a fresh manager PIN approval token.
    if (user.role === 'cashier') {
      const gross = Number(input?.qty ?? 0) * Number(input?.unitPrice ?? 0);
      const discountPct = gross > 0 ? (Number(input?.discount ?? 0) / gross) * 100 : 0;
      if (discountPct > 5) {
        const token = String(req.body?.approvalToken ?? '');
        if (!token || !consumeApproval(user.uid, token)) {
          throw new HttpError(403, 'Discount above 5% needs manager PIN approval.');
        }
      }
    }
    res.status(201).json(createSale(user.uid, input));
  });
  app.patch('/api/sales/:id/status', (req: Request, res: Response) => {
    updateSaleStatus(authUser(req).uid, req.params.id, req.body?.status, req.body?.paymentMethod);
    res.json({ ok: true });
  });
  app.delete('/api/sales/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteSale(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // Store coupons (admin side; public validation is above the auth wall)
  app.get('/api/store/coupons', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(listCoupons(authUser(req).uid));
  });
  app.post('/api/store/coupons', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createCoupon(authUser(req).uid, req.body ?? {}));
  });
  app.delete('/api/store/coupons/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteCoupon(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // Online store orders (admin side; public creation is above the auth wall)
  app.get('/api/orders', (req: Request, res: Response) => {
    res.json(listStoreOrders(authUser(req).uid));
  });
  app.patch('/api/orders/:id/status', (req: Request, res: Response) => {
    const user = authUser(req);
    // Cashier may mark deliveries; confirming/cancelling creates/voids sales -> manager+.
    if (user.role === 'cashier' && req.body?.status !== 'delivered') {
      throw new HttpError(403, 'Cashiers can only mark orders as delivered.');
    }
    res.json(updateStoreOrderStatus(user.uid, req.params.id, req.body?.status));
  });

  // Purchases
  app.post('/api/purchases', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const input = req.body?.input ?? req.body;
    res.status(201).json(createPurchase(authUser(req).uid, input));
  });
  app.patch('/api/purchases/:id/status', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    updatePurchaseStatus(authUser(req).uid, req.params.id, req.body?.status, req.body?.paymentStatus, {
      batchNo: req.body?.batchNo, expiryDate: req.body?.expiryDate,
    });
    res.json({ ok: true });
  });
  app.delete('/api/purchases/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deletePurchase(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // Expenses
  app.post('/api/expenses', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createExpense(authUser(req).uid, req.body));
  });
  app.patch('/api/expenses/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    updateExpense(authUser(req).uid, req.params.id, req.body ?? {});
    res.json({ ok: true });
  });
  app.delete('/api/expenses/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteExpense(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // Customers
  app.post('/api/customers', (req: Request, res: Response) => {
    res.status(201).json(createCustomer(authUser(req).uid, req.body));
  });
  app.patch('/api/customers/:id', (req: Request, res: Response) => {
    updateCustomer(authUser(req).uid, req.params.id, req.body ?? {});
    res.json({ ok: true });
  });
  app.delete('/api/customers/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const user = authUser(req);
    const before = db.prepare('SELECT * FROM customers WHERE owner_id=? AND id=?').get(user.uid, req.params.id) as Record<string, unknown> | undefined;
    if (!before) throw new HttpError(404, 'Customer not found.');
    deleteCustomer(user.uid, req.params.id);
    const auditId = recordAudit(user.uid, {
      action: 'DELETE_CUSTOMER', entityType: 'customer', refNo: String(before.name ?? ''),
      summary: `Deleted customer ${String(before.name ?? req.params.id)}`, actorRole: user.role,
      beforeData: before, afterData: {}, reversible: true,
    });
    res.json({ ok: true, auditId });
  });

  // Suppliers
  app.post('/api/suppliers', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createSupplier(authUser(req).uid, req.body));
  });
  app.patch('/api/suppliers/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    updateSupplier(authUser(req).uid, req.params.id, req.body ?? {});
    res.json({ ok: true });
  });
  app.delete('/api/suppliers/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const user = authUser(req);
    const before = db.prepare('SELECT * FROM suppliers WHERE owner_id=? AND id=?').get(user.uid, req.params.id) as Record<string, unknown> | undefined;
    if (!before) throw new HttpError(404, 'Supplier not found.');
    deleteSupplier(user.uid, req.params.id);
    const auditId = recordAudit(user.uid, {
      action: 'DELETE_SUPPLIER', entityType: 'supplier', refNo: String(before.name ?? ''),
      summary: `Deleted supplier ${String(before.name ?? req.params.id)}`, actorRole: user.role,
      beforeData: {
        id: before.id, name: before.name, contactPerson: before.contact_person, phone: before.phone,
        email: before.email, pan: before.pan, address: before.address,
        isVatRegistered: Boolean(before.is_vat_registered), leadTimeDays: before.lead_time_days,
        balanceOwed: before.balance_owed, notes: before.notes, createdAt: before.created_at,
      }, afterData: {}, reversible: true,
    });
    res.json({ ok: true, auditId });
  });

  // Formula scratchpad cells
  app.put('/api/scratch-cells/:cellKey', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const body = req.body ?? {};
    saveScratchCell(authUser(req).uid, req.params.cellKey, body.row, body.col, body.raw ?? '');
    res.json({ ok: true });
  });

  // Batch Excel import
  app.post('/api/import/products', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(batchImportProducts(authUser(req).uid, req.body?.rows));
  });
  app.post('/api/import/sales', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(batchImportSales(authUser(req).uid, req.body?.rows));
  });
  app.post('/api/import/expenses', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(batchImportExpenses(authUser(req).uid, req.body?.rows));
  });

  // One-time sample data seed
  app.post('/api/seed-sample', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    seedSampleRetailData(authUser(req).uid);
    res.json({ ok: true });
  });

  // ---------- Staff & roles (Phase 5) ----------
  app.get('/api/staff', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(listStaff(authUser(req).uid));
  });
  app.post('/api/staff', requireRole('owner'), (req: Request, res: Response) => {
    const user = authUser(req);
    const body = req.body ?? {};
    const username = normalizeUsername(body.username);
    const password = String(body.password ?? '');
    const usernameError = validateUsername(username);
    if (usernameError) throw new HttpError(400, usernameError);
    if (password.length < MIN_PASSWORD_LEN || password.length > MAX_PASSWORD_LEN) {
      throw new HttpError(400, `Password must be between ${MIN_PASSWORD_LEN} and ${MAX_PASSWORD_LEN} characters.`);
    }
    const pin = body.pin === undefined || body.pin === '' ? undefined : String(body.pin);
    if (pin !== undefined && !/^\d{4}$/.test(pin)) throw new HttpError(400, 'PIN must be exactly 4 digits.');
    res.status(201).json(createStaff(user.uid, {
      username,
      password,
      displayName: String(body.displayName ?? username).trim() || username,
      role: String(body.role ?? 'cashier'),
      pin,
    }));
  });
  app.patch('/api/staff/:id', requireRole('owner'), (req: Request, res: Response) => {
    const body = req.body ?? {};
    const pin = body.pin === undefined ? undefined : String(body.pin);
    if (pin !== undefined && pin !== '' && !/^\d{4}$/.test(pin)) throw new HttpError(400, 'PIN must be exactly 4 digits.');
    res.json(updateStaffRole(authUser(req).uid, req.params.id, String(body.role ?? ''), pin === '' ? '' : pin));
  });
  app.delete('/api/staff/:id', requireRole('owner'), (req: Request, res: Response) => {
    deleteStaff(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/me/pin', (req: Request, res: Response) => {
    setOwnPin(authUser(req), String(req.body?.pin ?? ''));
    res.json({ ok: true });
  });
  // POS (Phase 5b) asks a manager to enter their PIN for approvals
  // (discount > cashier limit, returns). Returns a 2-minute approval token.
  app.post('/api/pos/manager-approve', (req: Request, res: Response) => {
    const user = authUser(req);
    const token = verifyManagerPin(user.uid, String(req.body?.pin ?? ''));
    if (!token) throw new HttpError(403, 'Incorrect manager PIN.');
    res.json({ ok: true, approvalToken: token, expiresInSec: 120 });
  });

  // ---------- POS cash shifts (Phase 5b) ----------
  app.get('/api/pos/shift/current', (req: Request, res: Response) => {
    res.json(getCurrentShift(authUser(req).uid));
  });
  app.post('/api/pos/shift/open', (req: Request, res: Response) => {
    const user = authUser(req);
    res.status(201).json(openShift(user.uid, user.displayName, req.body?.openingCash));
  });
  app.post('/api/pos/shift/close', (req: Request, res: Response) => {
    res.json(closeShift(authUser(req).uid, req.body?.countedCash));
  });

  // ---------- Inventory batches & alerts (Phase 5d) ----------
  app.get('/api/inventory/batches', (req: Request, res: Response) => {
    res.json(listBatches(authUser(req).uid, queryStr(req.query.productId)));
  });
  app.post('/api/inventory/batches', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createBatch(authUser(req).uid, req.body ?? {}));
  });
  app.delete('/api/inventory/batches/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteBatch(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });
  app.get('/api/inventory/alerts', (req: Request, res: Response) => {
    res.json(getInventoryAlerts(authUser(req).uid));
  });

  // ---------- Estimates (Phase 5g) ----------
  app.get('/api/estimates', (req: Request, res: Response) => {
    res.json(listEstimates(authUser(req).uid));
  });
  app.post('/api/estimates', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createEstimate(authUser(req).uid, req.body ?? {}));
  });
  app.patch('/api/estimates/:id/status', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(updateEstimateStatus(authUser(req).uid, req.params.id, req.body?.status));
  });
  app.post('/api/estimates/:id/convert', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(convertEstimate(authUser(req).uid, req.params.id, req.body ?? {}));
  });
  app.delete('/api/estimates/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteEstimate(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // ---------- Delivery challans (Phase 6) ----------
  app.get('/api/challans', (req: Request, res: Response) => {
    res.json(listChallans(authUser(req).uid));
  });
  app.post('/api/challans', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createChallan(authUser(req).uid, req.body ?? {}));
  });
  app.patch('/api/challans/:id/status', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(updateChallanStatus(authUser(req).uid, req.params.id, req.body?.status));
  });
  app.delete('/api/challans/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteChallan(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // ---------- Cheques (PDC) ----------
  app.get('/api/cheques', (req: Request, res: Response) => {
    res.json(listCheques(authUser(req).uid));
  });
  app.post('/api/cheques', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createCheque(authUser(req).uid, req.body ?? {}));
  });
  app.patch('/api/cheques/:id/status', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(updateChequeStatus(authUser(req).uid, req.params.id, req.body?.status, req.body?.clearedDate, req.body?.notes));
  });
  app.delete('/api/cheques/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteCheque(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // ---------- Deposits / Advances ----------
  app.get('/api/deposits', (req: Request, res: Response) => {
    res.json(listDeposits(authUser(req).uid));
  });
  app.post('/api/deposits', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createDeposit(authUser(req).uid, req.body ?? {}));
  });
  app.post('/api/deposits/:id/apply', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(applyDeposit(authUser(req).uid, req.params.id, req.body?.amount, req.body?.notes));
  });
  app.post('/api/deposits/:id/refund', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(refundDeposit(authUser(req).uid, req.params.id, req.body?.notes));
  });
  app.delete('/api/deposits/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteDeposit(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // ---------- Recurring invoices ----------
  app.get('/api/recurring', (req: Request, res: Response) => {
    res.json(listRecurring(authUser(req).uid));
  });
  app.post('/api/recurring', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createRecurring(authUser(req).uid, req.body ?? {}));
  });
  app.patch('/api/recurring/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(updateRecurring(authUser(req).uid, req.params.id, req.body ?? {}));
  });
  app.delete('/api/recurring/:id', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    deleteRecurring(authUser(req).uid, req.params.id);
    res.json({ ok: true });
  });

  // ---------- Audit log ----------
  app.get('/api/audit-log', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(listAuditLog(authUser(req).uid));
  });
  app.post('/api/audit-log/:id/revert', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(revertAuditEntry(authUser(req).uid, req.params.id));
  });

  // ---------- Money accounts & party payments (Phase 5g) ----------
  app.get('/api/money/accounts', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(listMoneyAccounts(authUser(req).uid));
  });
  app.post('/api/money/accounts', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(createMoneyAccount(authUser(req).uid, req.body ?? {}));
  });
  app.get('/api/money/payments', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json(listMoneyMovements(authUser(req).uid));
  });
  app.post('/api/money/payments', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(recordMoneyPayment(authUser(req).uid, req.body ?? {}));
  });
  app.post('/api/money/transfer', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.status(201).json(transferBetweenMoneyAccounts(authUser(req).uid, req.body ?? {}));
  });

  // ---------- Accounting (Phase 2 double-entry engine & reports) ----------
  // Phase 5: cashiers never see accounting.
  app.use('/api/accounting', requireRole('owner', 'manager'));

  app.get('/api/accounting/summary', (req: Request, res: Response) => {
    res.json(
      getAccountingSummary(authUser(req).uid, {
        from: queryDate(req.query.from, 'from'),
        to: queryDate(req.query.to, 'to'),
        asOf: queryDate(req.query.asOf, 'asOf'),
      })
    );
  });

  app.get('/api/accounting/accounts', (req: Request, res: Response) => {
    res.json(listAccountBalances(authUser(req).uid, queryDate(req.query.asOf, 'asOf')));
  });

  app.get('/api/accounting/journal', (req: Request, res: Response) => {
    res.json(
      getJournalReport(authUser(req).uid, {
        from: queryDate(req.query.from, 'from'),
        to: queryDate(req.query.to, 'to'),
        accountId: queryStr(req.query.accountId),
        sourceType: queryStr(req.query.sourceType),
        limit: Number(req.query.limit) || undefined,
      })
    );
  });

  app.get('/api/accounting/journal/:id', (req: Request, res: Response) => {
    res.json(getJournalEntry(authUser(req).uid, req.params.id));
  });

  app.post('/api/accounting/journal', (req: Request, res: Response) => {
    const result = createManualJournalEntry(authUser(req).uid, req.body ?? {});
    res.status(201).json(getJournalEntry(authUser(req).uid, result.id));
  });

  app.get('/api/accounting/ledger/:accountId', (req: Request, res: Response) => {
    res.json(
      getLedgerReport(authUser(req).uid, req.params.accountId, {
        from: queryDate(req.query.from, 'from'),
        to: queryDate(req.query.to, 'to'),
      })
    );
  });

  app.get('/api/accounting/trial-balance', (req: Request, res: Response) => {
    res.json(getTrialBalanceReport(authUser(req).uid, queryDate(req.query.asOf, 'asOf')));
  });

  app.get('/api/accounting/profit-loss', (req: Request, res: Response) => {
    res.json(
      getProfitLossReport(authUser(req).uid, {
        from: queryDate(req.query.from, 'from'),
        to: queryDate(req.query.to, 'to'),
      })
    );
  });

  app.get('/api/accounting/balance-sheet', (req: Request, res: Response) => {
    res.json(getBalanceSheetReport(authUser(req).uid, queryDate(req.query.asOf, 'asOf')));
  });

  app.get('/api/accounting/fiscal-locks', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    res.json({ locks: listFiscalLocks(authUser(req).uid), continuity: getDocumentContinuity(authUser(req).uid) });
  });
  app.post('/api/accounting/fiscal-locks', requireRole('owner'), (req: Request, res: Response) => {
    const user = authUser(req);
    res.json(setFiscalLock(user.uid, Number(req.body?.fiscalYear), Boolean(req.body?.locked), user.username));
  });

  app.get('/api/accounting/filing-calendar', (req: Request, res: Response) => {
    res.json(getFilingCalendar(authUser(req).uid, Number(req.query.fy) || undefined));
  });
  app.post('/api/accounting/filing-calendar/mark-filed', requireRole('owner', 'manager'), (req: Request, res: Response) => {
    const user = authUser(req);
    res.json(markTaxFiled(user.uid, String(req.body?.periodBs ?? ''), String(req.body?.taxType ?? ''), user.username));
  });

  app.get('/api/accounting/cash-flow', (req: Request, res: Response) => {
    res.json(getCashFlowReport(authUser(req).uid, {
      from: queryDate(req.query.from, 'from'),
      to: queryDate(req.query.to, 'to'),
    }));
  });

  app.get('/api/accounting/cash-book', (req: Request, res: Response) => {
    res.json(
      getCashBookReport(authUser(req).uid, queryStr(req.query.accountId), {
        from: queryDate(req.query.from, 'from'),
        to: queryDate(req.query.to, 'to'),
      })
    );
  });

  app.get('/api/accounting/aging', (req: Request, res: Response) => {
    const partyType = queryStr(req.query.partyType) === 'supplier' ? 'supplier' : 'customer';
    res.json(getAgingReport(authUser(req).uid, partyType, queryDate(req.query.asOf, 'asOf')));
  });

  app.get('/api/accounting/item-profit', (req: Request, res: Response) => {
    res.json(getItemProfitReport(authUser(req).uid, {
      from: queryDate(req.query.from, 'from'),
      to: queryDate(req.query.to, 'to'),
    }));
  });

  app.get('/api/accounting/stock-valuation', (req: Request, res: Response) => {
    res.json(getStockValuationReport(authUser(req).uid, queryDate(req.query.asOf, 'asOf')));
  });

  app.post('/api/accounting/receipts', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const saleId = String(body.saleId ?? '').trim();
    if (!saleId) throw new HttpError(400, 'A sale invoice is required for a receipt.');
    res.status(201).json(recordSaleReceipt(authUser(req).uid, saleId, body));
  });

  app.post('/api/accounting/supplier-payments', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const purchaseId = String(body.purchaseId ?? '').trim();
    if (!purchaseId) throw new HttpError(400, 'A purchase order is required for a supplier payment.');
    res.status(201).json(recordSupplierPayment(authUser(req).uid, purchaseId, body));
  });

  // ---------- Phase 3: VAT, credit/debit notes, TDS ----------

  app.get('/api/accounting/sales-register', (req: Request, res: Response) => {
    res.json(getSalesRegisterReport(authUser(req).uid, {
      from: queryDate(req.query.from, 'from'),
      to: queryDate(req.query.to, 'to'),
    }));
  });

  app.get('/api/accounting/purchase-register', (req: Request, res: Response) => {
    res.json(getPurchaseRegisterReport(authUser(req).uid, {
      from: queryDate(req.query.from, 'from'),
      to: queryDate(req.query.to, 'to'),
    }));
  });

  app.get('/api/accounting/vat-return', (req: Request, res: Response) => {
    const from = queryDate(req.query.from, 'from');
    const to = queryDate(req.query.to, 'to');
    if (!from || !to) throw new HttpError(400, 'VAT return requires valid from and to dates.');
    if (from > to) throw new HttpError(400, 'VAT return from date cannot be after to date.');
    res.json(getVatReturnReport(authUser(req).uid, {
      from,
      to,
      periodType: queryStr(req.query.periodType) === 'quarterly' ? 'quarterly' : 'monthly',
    }));
  });

  app.post('/api/accounting/credit-notes', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const saleId = String(body.saleId ?? '').trim();
    if (!saleId) throw new HttpError(400, 'A sale invoice is required for a credit note.');
    res.status(201).json(createCreditNote(authUser(req).uid, {
      saleId,
      qty: Number(body.qty) || 0,
      date: body.date,
      reason: body.reason,
      refundMode: body.refundMode,
    }));
  });

  app.post('/api/accounting/debit-notes', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const purchaseId = String(body.purchaseId ?? '').trim();
    if (!purchaseId) throw new HttpError(400, 'A purchase order is required for a debit note.');
    res.status(201).json(createDebitNote(authUser(req).uid, {
      purchaseId,
      qty: Number(body.qty) || 0,
      date: body.date,
      reason: body.reason,
      refundMode: body.refundMode,
    }));
  });

  app.get('/api/accounting/tds-register', (req: Request, res: Response) => {
    res.json(getTdsRegisterReport(authUser(req).uid, {
      from: queryDate(req.query.from, 'from'),
      to: queryDate(req.query.to, 'to'),
    }));
  });

  app.get('/api/accounting/tds-sections', (req: Request, res: Response) => {
    res.json(getTdsSections(authUser(req).uid, queryDate(req.query.asOf, 'asOf')));
  });

  app.put('/api/accounting/tds-sections/:id', (req: Request, res: Response) => {
    res.json(updateTdsSection(authUser(req).uid, req.params.id, req.body ?? {}));
  });

  app.post('/api/accounting/tax-payments', (req: Request, res: Response) => {
    res.status(201).json(recordTaxPayment(authUser(req).uid, req.body ?? {}));
  });

  // Voucher/account reconciliation search. Finds the same voucher number across
  // sales, purchases, receipts/payments, and journal entries — read-only.
  app.get('/api/accounting/reconcile/voucher', (req: Request, res: Response) => {
    const uid = authUser(req).uid;
    const voucher = String(req.query.voucher ?? '').trim().slice(0, 80);
    if (!voucher) throw new HttpError(400, 'Enter a voucher or invoice number.');
    const like = `%${voucher}%`;
    const sales = db.prepare(`SELECT id, invoice_no AS voucher_no, date, customer_name AS party, total_amount AS amount, status, paid_amount, due_amount
      FROM sales WHERE owner_id=? AND (invoice_no LIKE ? OR id LIKE ?) ORDER BY date DESC LIMIT 100`).all(uid, like, like);
    const purchases = db.prepare(`SELECT id, po_no AS voucher_no, date, supplier_name AS party, total_cost AS amount, status, payment_status, paid_amount, due_amount
      FROM purchases WHERE owner_id=? AND (po_no LIKE ? OR supplier_invoice_no LIKE ? OR id LIKE ?) ORDER BY date DESC LIMIT 100`).all(uid, like, like, like);
    const payments = db.prepare(`SELECT id, source_id, kind, date_ad AS date, date_bs, amount, mode, reference
      FROM payments WHERE owner_id=? AND (reference LIKE ? OR source_id LIKE ? OR id LIKE ?) ORDER BY date_ad DESC LIMIT 100`).all(uid, like, like, like);
    const journals = db.prepare(`SELECT id, voucher_no, date_ad AS date, entry_type, source_type, source_id, narration
      FROM journal_entries WHERE owner_id=? AND (voucher_no LIKE ? OR source_id LIKE ? OR narration LIKE ?) ORDER BY date_ad DESC LIMIT 100`).all(uid, like, like, like);
    res.json({ voucher, sales, purchases, payments, journals,
      matchCount: (sales as unknown[]).length + (purchases as unknown[]).length + (payments as unknown[]).length + (journals as unknown[]).length,
    });
  });

  // Unknown API routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // ---------- Production static hosting (after `vite build`) ----------
  const distDir = path.join(ROOT_DIR, 'dist');
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req: Request, res: Response) => {
      res.sendFile(indexHtml);
    });
  }

  // Final 404
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Central error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON body.' });
      return;
    }
    if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Request body is too large.' });
      return;
    }
    console.error('[api] Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
