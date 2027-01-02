import { randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { getUserFromRequest, hashPassword } from './auth.ts';
import type { SaasPayment, SaasPlan, SaasStatus, SaasTenant } from '../src/types/saas.ts';

// SaaS super-admin backend (Karobar parity). Data lives in `shops` (real
// accounts) plus `saas_tenant_overrides` / `saas_payments` / `saas_admins`.

export const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'nirsana3854@gmail.com';

const PLANS: SaasPlan[] = ['Trial', 'Starter', 'Pro', 'Enterprise'];
const STATUSES: SaasStatus[] = ['Active', 'Trial', 'Suspended', 'Expired'];
const DEFAULT_FEE: Record<SaasPlan, number> = { Trial: 0, Starter: 500, Pro: 1200, Enterprise: 2500 };

function clampStr(val: unknown, max: number, fallback = ''): string {
  return String(val ?? fallback).trim().slice(0, max);
}
function clampNum(val: unknown, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}
function safeDate(val: unknown, fallback = ''): string {
  const s = String(val ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}
function todayIsoLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addMonthsIso(baseIso: string, months: number): string {
  const parts = baseIso.split('-').map(Number);
  const d = parts.length === 3 && parts.every((n) => Number.isFinite(n))
    ? new Date(parts[0], parts[1] - 1, parts[2])
    : new Date();
  d.setMonth(d.getMonth() + Math.max(1, Math.round(months)));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDaysIso(baseIso: string, days: number): string {
  const parts = baseIso.split('-').map(Number);
  const d = parts.length === 3 && parts.every((n) => Number.isFinite(n))
    ? new Date(parts[0], parts[1] - 1, parts[2])
    : new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isoToDateOnly(v: string): string {
  return v ? v.slice(0, 10) : '';
}
function dateOnlyToIsoEnd(v: string): string {
  return v ? `${v}T23:59:59.000Z` : '';
}

// ---------- authorization ----------

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  if (e === BOOTSTRAP_SUPER_ADMIN_EMAIL) return true;
  const row = db.prepare('SELECT id FROM saas_admins WHERE lower(email) = ?').get(e) as
    | { id: string }
    | undefined;
  return Boolean(row);
}

export function isSuperAdminRequest(req: Request): boolean {
  const expected = process.env.LEDGERSHEET_ADMIN_TOKEN?.trim();
  if (expected && String(req.headers['x-admin-token'] ?? '') === expected) return true;
  const user = getUserFromRequest(req);
  return isSuperAdminEmail(user?.username);
}

/** Admin gate: platform token header OR a signed-in super-admin account. */
export function requireSaasAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!isSuperAdminRequest(req)) throw new HttpError(403, 'SaaS admin access required.');
  next();
}

// ---------- tenants ----------

interface TenantRow {
  owner_id: string;
  shop_name: string;
  username: string;
  phone: string;
  store_slug: string;
  plan_status: string;
  trial_ends_at: string;
  subscription_ends_at: string;
  created_at: string;
  updated_at: string;
  sku_count: number;
  invoice_count: number;
  ov_plan: string | null;
  ov_status: string | null;
  ov_monthly_fee: number | null;
  ov_expires_at: string | null;
  ov_feature_storefront: number | null;
  ov_feature_whatsapp: number | null;
  ov_feature_offline_pos: number | null;
  ov_feature_barcode_print: number | null;
  ov_notes: string | null;
}

function rowToTenant(r: TenantRow): SaasTenant {
  const plan: SaasPlan = PLANS.includes(r.ov_plan as SaasPlan)
    ? (r.ov_plan as SaasPlan)
    : r.plan_status === 'trial'
      ? 'Trial'
      : 'Starter';
  let status: SaasStatus;
  if (STATUSES.includes(r.ov_status as SaasStatus)) status = r.ov_status as SaasStatus;
  else if (r.plan_status === 'trial') status = 'Trial';
  else if (r.plan_status === 'suspended') status = 'Suspended';
  else if (r.plan_status === 'cancelled') status = 'Expired';
  else status = 'Active';
  const expiresAt =
    safeDate(r.ov_expires_at, '') ||
    isoToDateOnly(r.subscription_ends_at || r.trial_ends_at || addDaysIso(todayIsoLocal(), 30));
  return {
    id: r.owner_id,
    ownerId: r.owner_id,
    shopName: r.shop_name,
    ownerEmail: r.username,
    ownerPhone: r.phone ?? '',
    storefrontSlug: r.store_slug ?? '',
    plan,
    status,
    monthlyFee: r.ov_monthly_fee != null ? Number(r.ov_monthly_fee) : DEFAULT_FEE[plan],
    expiresAt,
    featureStorefront: r.ov_feature_storefront == null ? true : r.ov_feature_storefront !== 0,
    featureWhatsapp: r.ov_feature_whatsapp == null ? true : r.ov_feature_whatsapp !== 0,
    featureOfflinePos: r.ov_feature_offline_pos == null ? true : r.ov_feature_offline_pos !== 0,
    featureBarcodePrint: r.ov_feature_barcode_print == null ? true : r.ov_feature_barcode_print !== 0,
    skuCount: Number(r.sku_count ?? 0),
    invoiceCount: Number(r.invoice_count ?? 0),
    lastActiveAt: isoToDateOnly(r.updated_at || r.created_at),
    notes: r.ov_notes ?? '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const TENANT_SELECT = `
  SELECT s.owner_id, s.shop_name, u.username, s.phone, s.store_slug, s.plan_status,
         s.trial_ends_at, s.subscription_ends_at, s.created_at, s.updated_at,
         (SELECT COUNT(*) FROM products p WHERE p.owner_id = s.owner_id) AS sku_count,
         (SELECT COUNT(*) FROM sales sa WHERE sa.owner_id = s.owner_id) AS invoice_count,
         o.plan AS ov_plan, o.status AS ov_status, o.monthly_fee AS ov_monthly_fee,
         o.expires_at AS ov_expires_at,
         o.feature_storefront AS ov_feature_storefront, o.feature_whatsapp AS ov_feature_whatsapp,
         o.feature_offline_pos AS ov_feature_offline_pos, o.feature_barcode_print AS ov_feature_barcode_print,
         o.notes AS ov_notes
    FROM shops s
    JOIN users u ON u.id = s.owner_id
    LEFT JOIN saas_tenant_overrides o ON o.tenant_id = s.owner_id
`;

export function listSaasTenants(): SaasTenant[] {
  const rows = db.prepare(`${TENANT_SELECT} ORDER BY s.shop_name COLLATE NOCASE ASC`).all() as unknown as TenantRow[];
  return rows.map(rowToTenant);
}

function getTenantRow(tenantId: string): TenantRow | undefined {
  return db.prepare(`${TENANT_SELECT} WHERE s.owner_id = ?`).get(tenantId) as unknown as TenantRow | undefined;
}

function shopPlanStatusFor(status: SaasStatus): string {
  if (status === 'Trial') return 'trial';
  if (status === 'Suspended') return 'suspended';
  return 'active'; // Active / Expired (Expired is backed by a past subscription end)
}

function syncShopFromTenant(tenantId: string, patch: Partial<SaasTenant>): void {
  const sets: string[] = ['updated_at = ?'];
  const vals: unknown[] = [nowIso()];
  if (patch.shopName !== undefined) { sets.push('shop_name = ?'); vals.push(clampStr(patch.shopName, 100, 'Retail Shop')); }
  if (patch.ownerPhone !== undefined) { sets.push('phone = ?'); vals.push(clampStr(patch.ownerPhone, 30)); }
  if (patch.storefrontSlug !== undefined) { sets.push('store_slug = ?'); vals.push(clampStr(patch.storefrontSlug, 48)); }
  if (patch.status !== undefined) { sets.push('plan_status = ?'); vals.push(shopPlanStatusFor(patch.status)); }
  if (patch.expiresAt !== undefined) {
    const iso = dateOnlyToIsoEnd(patch.expiresAt);
    if (patch.status === 'Trial') { sets.push('trial_ends_at = ?'); vals.push(iso); }
    else { sets.push('subscription_ends_at = ?'); vals.push(iso); }
  }
  vals.push(tenantId);
  db.prepare(`UPDATE shops SET ${sets.join(', ')} WHERE owner_id = ?`).run(...(vals as never[]));
}

function upsertOverride(tenantId: string, patch: Partial<SaasTenant>): void {
  const now = nowIso();
  const existing = db.prepare('SELECT tenant_id FROM saas_tenant_overrides WHERE tenant_id = ?').get(tenantId);
  const fields: Record<string, unknown> = {};
  if (patch.plan !== undefined) fields.plan = patch.plan;
  if (patch.status !== undefined) fields.status = patch.status;
  if (patch.monthlyFee !== undefined) fields.monthly_fee = clampNum(patch.monthlyFee, 0, 1000000);
  if (patch.expiresAt !== undefined) fields.expires_at = patch.expiresAt;
  if (patch.featureStorefront !== undefined) fields.feature_storefront = patch.featureStorefront ? 1 : 0;
  if (patch.featureWhatsapp !== undefined) fields.feature_whatsapp = patch.featureWhatsapp ? 1 : 0;
  if (patch.featureOfflinePos !== undefined) fields.feature_offline_pos = patch.featureOfflinePos ? 1 : 0;
  if (patch.featureBarcodePrint !== undefined) fields.feature_barcode_print = patch.featureBarcodePrint ? 1 : 0;
  if (patch.notes !== undefined) fields.notes = clampStr(patch.notes, 300);
  if (!existing) {
    db.prepare(
      `INSERT INTO saas_tenant_overrides
         (tenant_id, plan, status, monthly_fee, expires_at, feature_storefront, feature_whatsapp,
          feature_offline_pos, feature_barcode_print, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      tenantId,
      (fields.plan as string) ?? '',
      (fields.status as string) ?? '',
      (fields.monthly_fee as number) ?? null,
      (fields.expires_at as string) ?? '',
      (fields.feature_storefront as number) ?? null,
      (fields.feature_whatsapp as number) ?? null,
      (fields.feature_offline_pos as number) ?? null,
      (fields.feature_barcode_print as number) ?? null,
      (fields.notes as string) ?? '',
      now
    );
    return;
  }
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const sets = [...keys.map((k) => `${k} = ?`), 'updated_at = ?'];
  db.prepare(`UPDATE saas_tenant_overrides SET ${sets.join(', ')} WHERE tenant_id = ?`).run(
    ...keys.map((k) => fields[k] as never),
    now as never,
    tenantId as never
  );
}

export interface UpsertTenantInput {
  id?: string;
  shopName?: string;
  ownerEmail?: string;
  ownerPhone?: string;
  storefrontSlug?: string;
  plan?: SaasPlan;
  status?: SaasStatus;
  monthlyFee?: number;
  expiresAt?: string;
  featureStorefront?: boolean;
  featureWhatsapp?: boolean;
  featureOfflinePos?: boolean;
  featureBarcodePrint?: boolean;
  notes?: string;
}

function uniqueUsername(base: string): string {
  let candidate = base || `shop${randomBytes(3).toString('hex')}`;
  let n = 1;
  while (db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(candidate)) {
    n += 1;
    candidate = `${base}${n}`.slice(0, 60);
  }
  return candidate;
}

export function createSaasTenant(input: UpsertTenantInput): SaasTenant {
  return withTx(() => {
    const wantedId = clampStr(input.id, 128).replace(/[^a-zA-Z0-9_-]/g, '');
    const email = clampStr(input.ownerEmail, 120).toLowerCase();
    let tenantId = '';
    const byId = wantedId
      ? (db.prepare('SELECT id, username FROM users WHERE id = ?').get(wantedId) as { id: string; username: string } | undefined)
      : undefined;
    const byEmail = email
      ? (db.prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE').get(email) as { id: string; username: string } | undefined)
      : undefined;
    const existingUser = byId ?? byEmail;
    const now = nowIso();
    if (existingUser) {
      tenantId = existingUser.id;
      if (!db.prepare('SELECT owner_id FROM shops WHERE owner_id = ?').get(tenantId)) {
        db.prepare(
          `INSERT INTO shops (owner_id, shop_name, currency, tax_rate, plan_status, trial_ends_at, created_at, updated_at)
           VALUES (?, ?, 'NPR', 13, 'trial', ?, ?, ?)`
        ).run(tenantId, clampStr(input.shopName, 100, 'Retail Shop'), new Date(Date.now() + 14 * 86400000).toISOString(), now, now);
      }
    } else {
      tenantId = wantedId || `usr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const username = uniqueUsername(email || clampStr(input.storefrontSlug, 48) || tenantId);
      const randomPassword = randomBytes(24).toString('hex');
      db.prepare('INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(tenantId, username, clampStr(input.shopName, 60, 'Retail Shop'), hashPassword(randomPassword), now);
      db.prepare(
        `INSERT INTO shops (owner_id, shop_name, currency, tax_rate, plan_status, trial_ends_at, created_at, updated_at)
         VALUES (?, ?, 'NPR', 13, 'trial', ?, ?, ?)`
      ).run(tenantId, clampStr(input.shopName, 100, 'Retail Shop'), new Date(Date.now() + 14 * 86400000).toISOString(), now, now);
    }
    const patch: Partial<SaasTenant> = {
      shopName: input.shopName,
      ownerPhone: input.ownerPhone,
      storefrontSlug: input.storefrontSlug,
      plan: input.plan,
      status: input.status,
      monthlyFee: input.monthlyFee,
      expiresAt: safeDate(input.expiresAt, addDaysIso(todayIsoLocal(), 30)),
      featureStorefront: input.featureStorefront,
      featureWhatsapp: input.featureWhatsapp,
      featureOfflinePos: input.featureOfflinePos,
      featureBarcodePrint: input.featureBarcodePrint,
      notes: input.notes,
    };
    upsertOverride(tenantId, patch);
    syncShopFromTenant(tenantId, patch);
    const row = getTenantRow(tenantId);
    if (!row) throw new HttpError(500, 'Tenant creation failed.');
    return rowToTenant(row);
  });
}

export function updateSaasTenant(tenantId: string, patchRaw: UpsertTenantInput): SaasTenant {
  return withTx(() => {
    if (!getTenantRow(tenantId)) throw new HttpError(404, 'Tenant not found.');
    const patch: Partial<SaasTenant> = {
      shopName: patchRaw.shopName,
      ownerPhone: patchRaw.ownerPhone,
      storefrontSlug: patchRaw.storefrontSlug,
      plan: patchRaw.plan && PLANS.includes(patchRaw.plan) ? patchRaw.plan : undefined,
      status: patchRaw.status && STATUSES.includes(patchRaw.status) ? patchRaw.status : undefined,
      monthlyFee: patchRaw.monthlyFee,
      expiresAt: patchRaw.expiresAt !== undefined ? safeDate(patchRaw.expiresAt) : undefined,
      featureStorefront: patchRaw.featureStorefront,
      featureWhatsapp: patchRaw.featureWhatsapp,
      featureOfflinePos: patchRaw.featureOfflinePos,
      featureBarcodePrint: patchRaw.featureBarcodePrint,
      notes: patchRaw.notes,
    };
    upsertOverride(tenantId, patch);
    syncShopFromTenant(tenantId, patch);
    if (patchRaw.ownerEmail !== undefined && patchRaw.ownerEmail.trim()) {
      db.prepare('UPDATE users SET username = ? WHERE id = ?').run(clampStr(patchRaw.ownerEmail, 120), tenantId);
    }
    const row = getTenantRow(tenantId);
    if (!row) throw new HttpError(404, 'Tenant not found.');
    return rowToTenant(row);
  });
}

export function deleteSaasTenant(tenantId: string): void {
  withTx(() => {
    if (!getTenantRow(tenantId)) throw new HttpError(404, 'Tenant not found.');

    // Delete every owner-scoped table, not only the SaaS/profile rows.
    // This prevents a deleted tenant's sales, stock, journals, staff, and
    // integration data from surviving in the shared SQLite database.
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    ).all() as unknown as { name: string }[];
    for (const { name } of tables) {
      const safeName = name.replace(/[^a-zA-Z0-9_]/g, '');
      if (!safeName) continue;
      const columns = db.prepare(`PRAGMA table_info('${safeName}')`).all() as unknown as { name: string }[];
      if (columns.some((c) => c.name === 'owner_id')) {
        db.prepare(`DELETE FROM ${safeName} WHERE owner_id = ?`).run(tenantId);
      }
    }

    db.prepare('DELETE FROM saas_payments WHERE tenant_id = ?').run(tenantId);
    db.prepare('DELETE FROM saas_tenant_overrides WHERE tenant_id = ?').run(tenantId);
    db.prepare('DELETE FROM shop_members WHERE owner_id = ? OR user_id = ?').run(tenantId, tenantId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(tenantId);
    db.prepare('DELETE FROM users WHERE id = ?').run(tenantId);
  });
}

// ---------- payments ----------

interface PaymentRow {
  id: string; tenant_id: string; shop_name: string; ref_no: string; date: string;
  plan: string; months: number; amount: number; payment_method: string; status: string;
  notes: string; recorded_by: string; created_at: string; updated_at: string;
}

function rowToPayment(r: PaymentRow): SaasPayment {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    shopName: r.shop_name,
    refNo: r.ref_no,
    date: r.date,
    plan: PLANS.includes(r.plan as SaasPlan) ? (r.plan as SaasPlan) : 'Starter',
    months: Number(r.months ?? 1),
    amount: Number(r.amount ?? 0),
    paymentMethod: (r.payment_method || 'Cash') as SaasPayment['paymentMethod'],
    status: (['Paid', 'Pending', 'Refunded'].includes(r.status) ? r.status : 'Paid') as SaasPayment['status'],
    notes: r.notes,
    recordedBy: r.recorded_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listSaasPayments(): SaasPayment[] {
  const rows = db.prepare('SELECT * FROM saas_payments ORDER BY date DESC, created_at DESC LIMIT 200').all() as unknown as PaymentRow[];
  return rows.map(rowToPayment);
}

export interface RecordPaymentInput {
  tenantId?: string;
  refNo?: string;
  date?: string;
  plan?: SaasPlan;
  months?: number;
  amount?: number;
  paymentMethod?: string;
  status?: string;
  notes?: string;
  recordedBy?: string;
  extendSubscription?: boolean;
}

export function recordSaasPayment(input: RecordPaymentInput): {
  payment: SaasPayment;
  nextExpiresAt: string;
  nextStatus: SaasStatus;
  nextPlan: SaasPlan;
} {
  return withTx(() => {
    const tenantId = clampStr(input.tenantId, 128);
    const tRow = tenantId ? getTenantRow(tenantId) : undefined;
    if (!tRow) throw new HttpError(404, 'Tenant not found for payment.');
    const tenant = rowToTenant(tRow);
    const months = Math.max(1, Math.min(36, Math.round(Number(input.months) || 1)));
    const amount = clampNum(input.amount, 0.01, 10000000);
    const plan: SaasPlan = input.plan && PLANS.includes(input.plan) ? input.plan : tenant.plan;
    const status = (input.status === 'Pending' || input.status === 'Refunded' ? input.status : 'Paid') as SaasPayment['status'];
    const extend = Boolean(input.extendSubscription) && status === 'Paid';
    const today = todayIsoLocal();
    const baseDate = tenant.expiresAt > today ? tenant.expiresAt : today;
    const nextExpiresAt = extend ? addMonthsIso(baseDate, months) : tenant.expiresAt;
    const nextStatus: SaasStatus = extend ? 'Active' : tenant.status;
    const nextPlan: SaasPlan = extend ? plan : tenant.plan;
    const id = `spay_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = nowIso();
    db.prepare(
      `INSERT INTO saas_payments
         (id, tenant_id, shop_name, ref_no, date, plan, months, amount, payment_method, status, notes, recorded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, tenantId, clampStr(tenant.shopName, 100, 'Retail Shop'),
      clampStr(input.refNo, 40) || `SUB-${Date.now().toString().slice(-5)}`,
      safeDate(input.date, today), plan, months, amount,
      clampStr(input.paymentMethod, 30) || 'Cash', status,
      clampStr(input.notes, 240), clampStr(input.recordedBy, 128), now, now
    );
    if (extend) {
      const monthlyFee = clampNum(amount / months, 0, 1000000);
      upsertOverride(tenantId, { plan: nextPlan, status: nextStatus, expiresAt: nextExpiresAt, monthlyFee });
      syncShopFromTenant(tenantId, { plan: nextPlan, status: nextStatus, expiresAt: nextExpiresAt });
    }
    const row = db.prepare('SELECT * FROM saas_payments WHERE id = ?').get(id) as unknown as PaymentRow;
    return { payment: rowToPayment(row), nextExpiresAt, nextStatus, nextPlan };
  });
}

export function deleteSaasPayment(paymentId: string): void {
  withTx(() => {
    const res = db.prepare('DELETE FROM saas_payments WHERE id = ?').run(paymentId);
    if (res.changes === 0) throw new HttpError(404, 'Payment not found.');
  });
}

// ---------- admins ----------

export function listSaasAdmins(): { id: string; email: string; addedBy: string; createdAt: string | null }[] {
  const rows = db
    .prepare('SELECT id, email, added_by, created_at FROM saas_admins ORDER BY created_at ASC')
    .all() as unknown as { id: string; email: string; added_by: string; created_at: string }[];
  return rows.map((r) => ({ id: r.id, email: r.email, addedBy: r.added_by, createdAt: r.created_at }));
}

export function addSaasAdmin(uid: string, email: string, addedBy: string): void {
  const safeUid = clampStr(uid, 128).replace(/[^a-zA-Z0-9_-]/g, '') || `adm_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  db.prepare('INSERT OR REPLACE INTO saas_admins (id, email, added_by, created_at) VALUES (?, ?, ?, ?)')
    .run(safeUid, clampStr(email, 120).toLowerCase(), clampStr(addedBy, 128), nowIso());
}

export function removeSaasAdmin(uid: string): void {
  db.prepare('DELETE FROM saas_admins WHERE id = ?').run(uid);
}
