import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { DeliveryChallan, ChallanItem, ChallanStatus } from '../src/types/erp.ts';
import { adToBs } from '../src/lib/nepaliDate.ts';

// ---- Phase 6: delivery challans (delivery slips before invoice) ----

interface ChallanRow {
  id: string;
  owner_id: string;
  challan_no: string;
  date_ad: string;
  date_bs: string;
  customer_id: string;
  customer_name: string;
  delivery_address: string;
  discount: number;
  tax_amount: number;
  total_amount: number;
  status: string;
  invoiced_no: string;
  notes: string;
}

interface ChallanItemRow {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  qty: number;
  unit: string;
  unit_price: number;
  unit_cost: number;
  discount: number;
  line_total: number;
}

export interface ChallanItemInput {
  productId?: string;
  sku?: string;
  productName?: string;
  qty: number;
  unitPrice: number;
  unitCost?: number;
  unit?: string;
  discount?: number;
}

export interface ChallanInput {
  date?: string;
  customerId?: string;
  customerName?: string;
  deliveryAddress?: string;
  notes?: string;
  discountAmount?: number;
  items: ChallanItemInput[];
}

export type ChallanStatusRaw = 'Draft' | 'Delivered' | 'Invoiced' | 'Cancelled';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function safeDate(val: unknown, fallback: string): string {
  const s = String(val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function loadChallanItems(uid: string, challanId: string): ChallanItem[] {
  const rows = db
    .prepare('SELECT * FROM delivery_challan_items WHERE owner_id = ? AND challan_id = ? ORDER BY rowid ASC')
    .all(uid, challanId) as unknown as ChallanItemRow[];
  return rows.map((r) => ({
    productId: r.product_id,
    sku: r.sku,
    productName: r.product_name,
    qty: r.qty,
    unit: r.unit,
    unitPrice: r.unit_price,
    unitCost: r.unit_cost,
    discount: r.discount,
  }));
}

function rowToChallan(row: ChallanRow, items: ChallanItem[]): DeliveryChallan {
  return {
    id: row.id,
    ownerId: row.owner_id ?? '',
    challanNo: row.challan_no,
    date: row.date_ad,
    dateBs: row.date_bs || adToBs(row.date_ad),
    customerId: row.customer_id,
    customerName: row.customer_name,
    deliveryAddress: row.delivery_address,
    items,
    discount: row.discount,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    status: (row.status as ChallanStatus) ?? 'Draft',
    invoicedNo: row.invoiced_no,
    notes: row.notes,
  };
}

function loadChallan(uid: string, challanId: string): DeliveryChallan {
  const row = db
    .prepare('SELECT * FROM delivery_challans WHERE owner_id = ? AND id = ?')
    .get(uid, challanId) as unknown as ChallanRow | undefined;
  if (!row) throw new HttpError(404, 'Delivery challan not found.');
  return rowToChallan(row, loadChallanItems(uid, challanId));
}

export function listChallans(uid: string): DeliveryChallan[] {
  const rows = db
    .prepare('SELECT * FROM delivery_challans WHERE owner_id = ? ORDER BY date_ad DESC, created_at DESC')
    .all(uid) as unknown as ChallanRow[];
  return rows.map((r) => rowToChallan(r, loadChallanItems(uid, r.id)));
}

export function createChallan(uid: string, input: ChallanInput): DeliveryChallan {
  if (!Array.isArray(input?.items) || input.items.length === 0) {
    throw new HttpError(400, 'Add at least one line item.');
  }
  if (input.items.length > 100) throw new HttpError(400, 'Too many items in one challan.');

  const date = safeDate(input?.date, todayIso());
  const customerName = clampStr(input?.customerName, 120) || 'Walk-in Customer';
  const items: ChallanItem[] = [];
  let subtotal = 0;

  for (const raw of input.items) {
    const qty = Math.round(Number(raw?.qty) * 100) / 100;
    const unitPrice = Math.max(0, Math.round(Number(raw?.unitPrice) * 100) / 100 || 0);
    const discount = Math.max(0, Math.round(Number(raw?.discount ?? 0) * 100) / 100 || 0);
    if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Every item needs a positive quantity.');
    const lineTotal = round2(Math.max(0, qty * unitPrice - discount));
    const productId = clampStr(raw?.productId, 128);
    let sku = clampStr(raw?.sku, 40);
    let productName = clampStr(raw?.productName, 160);
    let unit = clampStr(raw?.unit, 24) || 'pcs';
    let unitCost = Math.max(0, Math.round(Number(raw?.unitCost ?? 0) * 100) / 100 || 0);
    if (productId) {
      const p = db
        .prepare('SELECT sku, name, unit, cost_price FROM products WHERE owner_id = ? AND id = ?')
        .get(uid, productId) as unknown as { sku: string; name: string; unit: string; cost_price: number } | undefined;
      if (!p) throw new HttpError(404, 'A product in this challan no longer exists.');
      sku = p.sku;
      productName = p.name;
      unit = p.unit;
      unitCost = p.cost_price;
    }
    if (!productName) throw new HttpError(400, 'Every item needs a name.');
    items.push({
      productId,
      sku: sku || 'MANUAL',
      productName,
      qty,
      unit,
      unitPrice,
      unitCost,
      discount,
    });
    subtotal = round2(subtotal + qty * unitPrice);
  }

  const discountAmount = Math.min(subtotal, Math.max(0, round2(Number(input?.discountAmount) || 0)));
  const taxableBase = round2(subtotal - discountAmount);
  // Challans are pre-tax delivery documents: tax is booked when converted to a sale.
  const totalAmount = taxableBase;

  return withTx(() => {
    const id = makeSafeId('chal');
    const challanNo = `CH-${id.slice(-4).toUpperCase()}`;
    const now = nowIso();
    db.prepare(
      `INSERT INTO delivery_challans
        (id, owner_id, challan_no, date_ad, date_bs, customer_id, customer_name, delivery_address,
         discount, tax_amount, total_amount, status, invoiced_no, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'Draft', '', ?, ?, ?)`
    ).run(
      id, uid, challanNo, date, adToBs(date) || '', clampStr(input?.customerId, 128),
      customerName, clampStr(input?.deliveryAddress, 300), discountAmount, totalAmount,
      clampStr(input?.notes, 300), now, now
    );
    for (const item of items) {
      const lineTotal = round2(Math.max(0, item.qty * item.unitPrice - item.discount));
      db.prepare(
        `INSERT INTO delivery_challan_items
          (id, owner_id, challan_id, product_id, sku, product_name, qty, unit, unit_price, unit_cost, discount, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        makeSafeId('chai'), uid, id, item.productId, item.sku, item.productName, item.qty, item.unit,
        item.unitPrice, item.unitCost, item.discount, lineTotal
      );
    }
    return loadChallan(uid, id);
  });
}

export function updateChallanStatus(
  uid: string,
  challanId: string,
  statusRaw: unknown
): DeliveryChallan {
  const status = String(statusRaw ?? '') as ChallanStatusRaw;
  if (!['Draft', 'Delivered', 'Invoiced', 'Cancelled'].includes(status)) {
    throw new HttpError(400, 'Status must be Draft, Delivered, Invoiced or Cancelled.');
  }
  return withTx(() => {
    const current = loadChallan(uid, challanId);
    if (current.status === 'Cancelled') throw new HttpError(409, 'A cancelled challan cannot change status.');
    db.prepare('UPDATE delivery_challans SET status = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
      .run(status, nowIso(), uid, challanId);
    return loadChallan(uid, challanId);
  });
}

export function deleteChallan(uid: string, challanId: string): void {
  withTx(() => {
    const current = loadChallan(uid, challanId);
    if (current.status === 'Invoiced') {
      throw new HttpError(409, 'An invoiced challan cannot be deleted — void the sale instead.');
    }
    db.prepare('DELETE FROM delivery_challan_items WHERE owner_id = ? AND challan_id = ?').run(uid, challanId);
    db.prepare('DELETE FROM delivery_challans WHERE owner_id = ? AND id = ?').run(uid, challanId);
  });
}