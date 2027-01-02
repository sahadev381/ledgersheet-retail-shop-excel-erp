import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId } from '../src/types/erp.ts';

function safeJson(value: string): unknown {
  try { return JSON.parse(value || '{}'); } catch { return {}; }
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entityType: string;
  refNo: string;
  summary: string;
  actorRole: string;
  amount: number;
  date: string;
  reversible: boolean;
  revertedAt: string;
  beforeData: unknown;
  afterData: unknown;
}

export function listAuditLog(uid: string, limit = 200): AuditLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_log WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(uid, limit) as unknown as {
      id: string; action: string; entity_type: string; ref_no: string; summary: string;
      actor_role: string; amount: number; created_at: string; reversible: number; reverted_at: string; before_json: string; after_json: string;
    }[];
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    entityType: r.entity_type,
    refNo: r.ref_no,
    summary: r.summary,
    actorRole: r.actor_role,
    amount: r.amount,
    date: r.created_at,
    reversible: Boolean(r.reversible),
    revertedAt: r.reverted_at,
    beforeData: safeJson(r.before_json),
    afterData: safeJson(r.after_json),
  }));
}

export function recordAudit(uid: string, entry: {
  action: string;
  entityType: string;
  refNo?: string;
  summary: string;
  actorRole?: string;
  amount?: number;
  beforeData?: unknown;
  afterData?: unknown;
  reversible?: boolean;
}): string {
  // Audit is part of the control trail; security-sensitive operations must
  // fail closed if their audit row cannot be persisted.
  const id = makeSafeId('aud');
  db.prepare(
    `INSERT INTO audit_log (id, owner_id, action, entity_type, ref_no, summary, actor_role, amount, created_at, before_json, after_json, reversible, reverted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`
  ).run(
    id, uid, entry.action, entry.entityType, entry.refNo ?? '', entry.summary,
    entry.actorRole ?? '', entry.amount ?? 0, nowIso(),
    JSON.stringify(entry.beforeData ?? {}), JSON.stringify(entry.afterData ?? {}), entry.reversible ? 1 : 0
  );
  return id;
}

export function revertAuditEntry(uid: string, auditId: string): AuditLogEntry {
  const row = db.prepare('SELECT * FROM audit_log WHERE owner_id = ? AND id = ?').get(uid, auditId) as
    | { id: string; entity_type: string; reversible: number; reverted_at: string; before_json: string }
    | undefined;
  if (!row) throw new HttpError(404, 'Audit entry not found.');
  if (!row.reversible) throw new HttpError(409, 'This action cannot be reverted.');
  if (row.reverted_at) throw new HttpError(409, 'This action was already reverted.');

  const before = safeJson(row.before_json) as Record<string, unknown> | null;
  if (!before || !before.id) throw new HttpError(409, 'No snapshot is available to revert.');

  withTx(() => {
    if (row.entity_type === 'product') {
      const id = String(before.id);
      const sku = String(before.sku ?? '');
      const name = String(before.name ?? '');
      const category = String(before.category ?? '');
      const supplierName = String(before.supplierName ?? before.supplier_name ?? '');
      const unit = String(before.unit ?? '');
      const costPrice = Number(before.costPrice ?? before.cost_price) || 0;
      const sellPrice = Number(before.sellPrice ?? before.sell_price) || 0;
      const stockQty = Number(before.stockQty ?? before.stock_qty) || 0;
      const reorderLevel = Number(before.reorderLevel ?? before.reorder_level) || 0;
      const taxTreatment = String(before.taxTreatment ?? before.tax_treatment ?? 'taxable');
      const vatRate = before.vatRate == null && before.vat_rate == null ? null : Number(before.vatRate ?? before.vat_rate);
      const imageUrl = String(before.imageUrl ?? before.image_url ?? '');
      const wholesalePrice = Number(before.wholesalePrice ?? before.wholesale_price) || 0;
      const mrpPrice = Number(before.mrpPrice ?? before.mrp_price) || 0;
      const showOnline = before.showOnline ?? before.show_online ? 1 : 0;
      const isFeatured = before.isFeatured ?? before.is_featured ? 1 : 0;
      const createdAt = String(before.createdAt ?? before.created_at ?? nowIso());

      db.prepare(`INSERT INTO products (
        id, owner_id, sku, name, category, supplier_name, unit, cost_price, sell_price, stock_qty,
        reorder_level, tax_treatment, vat_rate, image_url, wholesale_price, mrp_price, show_online,
        is_featured, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_id, id) DO UPDATE SET
        sku=excluded.sku, name=excluded.name, category=excluded.category, supplier_name=excluded.supplier_name,
        unit=excluded.unit, cost_price=excluded.cost_price, sell_price=excluded.sell_price,
        stock_qty=excluded.stock_qty, reorder_level=excluded.reorder_level, tax_treatment=excluded.tax_treatment,
        vat_rate=excluded.vat_rate, image_url=excluded.image_url, wholesale_price=excluded.wholesale_price,
        mrp_price=excluded.mrp_price, show_online=excluded.show_online, is_featured=excluded.is_featured,
        updated_at=excluded.updated_at`).run(
        id, uid, sku, name, category, supplierName, unit, costPrice, sellPrice, stockQty,
        reorderLevel, taxTreatment, vatRate, imageUrl, wholesalePrice, mrpPrice, showOnline,
        isFeatured, createdAt, nowIso()
      );
    } else if (row.entity_type === 'supplier') {
      const id = String(before.id);
      db.prepare(`INSERT INTO suppliers (
        id, owner_id, name, contact_person, phone, email, pan, address, is_vat_registered,
        lead_time_days, balance_owed, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_id, id) DO UPDATE SET
        name=excluded.name, contact_person=excluded.contact_person, phone=excluded.phone,
        email=excluded.email, pan=excluded.pan, address=excluded.address,
        is_vat_registered=excluded.is_vat_registered, lead_time_days=excluded.lead_time_days,
        balance_owed=excluded.balance_owed, notes=excluded.notes, updated_at=excluded.updated_at`).run(
        id, uid,
        String(before.name ?? ''), String(before.contactPerson ?? before.contact_person ?? ''),
        String(before.phone ?? ''), String(before.email ?? ''), String(before.pan ?? ''),
        String(before.address ?? ''), (before.isVatRegistered ?? before.is_vat_registered) ? 1 : 0,
        Number(before.leadTimeDays ?? before.lead_time_days) || 0,
        Number(before.balanceOwed ?? before.balance_owed) || 0,
        String(before.notes ?? ''), String(before.createdAt ?? before.created_at ?? nowIso()), nowIso()
      );
    } else if (row.entity_type === 'customer') {
      const id = String(before.id);
      db.prepare(`INSERT INTO customers (
        id, owner_id, name, phone, email, pan, address, is_vat_registered, balance_due, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_id, id) DO UPDATE SET
        name=excluded.name, phone=excluded.phone, email=excluded.email, pan=excluded.pan,
        address=excluded.address, is_vat_registered=excluded.is_vat_registered,
        balance_due=excluded.balance_due, notes=excluded.notes, updated_at=excluded.updated_at`).run(
        id, uid,
        String(before.name ?? ''), String(before.phone ?? ''), String(before.email ?? ''),
        String(before.pan ?? ''), String(before.address ?? ''),
        (before.isVatRegistered ?? before.is_vat_registered) ? 1 : 0,
        Number(before.balanceDue ?? before.balance_due) || 0,
        String(before.notes ?? ''), String(before.createdAt ?? before.created_at ?? nowIso()), nowIso()
      );
    } else {
      throw new HttpError(409, `Revert is not implemented for ${row.entity_type}.`);
    }
    db.prepare('UPDATE audit_log SET reverted_at = ? WHERE owner_id = ? AND id = ?').run(nowIso(), uid, auditId);
  });

  const updated = db.prepare('SELECT * FROM audit_log WHERE owner_id = ? AND id = ?').get(uid, auditId) as {
    id: string; action: string; entity_type: string; ref_no: string; summary: string; actor_role: string;
    amount: number; created_at: string; reversible: number; reverted_at: string; before_json: string; after_json: string;
  };
  return {
    id: updated.id, action: updated.action, entityType: updated.entity_type, refNo: updated.ref_no,
    summary: updated.summary, actorRole: updated.actor_role, amount: updated.amount, date: updated.created_at,
    reversible: Boolean(updated.reversible), revertedAt: updated.reverted_at,
    beforeData: safeJson(updated.before_json), afterData: safeJson(updated.after_json),
  };
}