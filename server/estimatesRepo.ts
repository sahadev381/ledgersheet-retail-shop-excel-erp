import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { createSale, nextDocNumber } from './erpRepo.ts';
import { ensureLedgerReady } from './accountingRepo.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { Estimate, EstimateItem, EstimateStatus } from '../src/types/erp.ts';
import { adToBs } from '../src/lib/nepaliDate.ts';

// ---- Phase 5g: estimates / quotations (convert -> sales) ----

interface EstimateRow {
  id: string;
  estimate_no: string;
  date_ad: string;
  date_bs: string;
  customer_name: string;
  customer_phone: string;
  valid_until: string;
  status: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  notes: string;
  sale_ids_json: string;
}

interface EstimateItemRow {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  qty: number;
  unit_price: number;
  discount: number;
  line_total: number;
}

export interface EstimateItemInput {
  productId?: string;
  sku?: string;
  productName?: string;
  qty: number;
  unitPrice: number;
  discount?: number;
}

export interface EstimateInput {
  date?: string;
  customerName?: string;
  customerPhone?: string;
  validUntil?: string;
  discountAmount?: number;
  notes?: string;
  items: EstimateItemInput[];
}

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

function effectiveStatus(row: EstimateRow): EstimateStatus {
  if (row.status === 'Converted') return 'Converted';
  if (row.status === 'Expired') return 'Expired';
  if (row.valid_until && row.valid_until < todayIso()) return 'Expired';
  return 'Open';
}

function rowToEstimate(row: EstimateRow, items: EstimateItem[]): Estimate {
  return {
    id: row.id,
    estimateNo: row.estimate_no,
    date: row.date_ad,
    dateBs: row.date_bs || adToBs(row.date_ad),
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    validUntil: row.valid_until,
    status: effectiveStatus(row),
    subtotal: row.subtotal,
    discountAmount: row.discount_amount,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    notes: row.notes,
    saleIds: JSON.parse(row.sale_ids_json || '[]') as string[],
    items,
  };
}

function loadItems(uid: string, estimateId: string): EstimateItem[] {
  const rows = db
    .prepare('SELECT * FROM estimate_items WHERE owner_id = ? AND estimate_id = ? ORDER BY rowid ASC')
    .all(uid, estimateId) as unknown as EstimateItemRow[];
  return rows.map((r) => ({
    id: r.id,
    productId: r.product_id,
    sku: r.sku,
    productName: r.product_name,
    qty: r.qty,
    unitPrice: r.unit_price,
    discount: r.discount,
    lineTotal: r.line_total,
  }));
}

function loadEstimate(uid: string, estimateId: string): Estimate {
  const row = db.prepare('SELECT * FROM estimates WHERE owner_id = ? AND id = ?').get(uid, estimateId) as unknown as
    | EstimateRow
    | undefined;
  if (!row) throw new HttpError(404, 'Estimate not found.');
  return rowToEstimate(row, loadItems(uid, estimateId));
}

export function listEstimates(uid: string): Estimate[] {
  const rows = db
    .prepare('SELECT * FROM estimates WHERE owner_id = ? ORDER BY date_ad DESC, created_at DESC')
    .all(uid) as unknown as EstimateRow[];
  return rows.map((r) => rowToEstimate(r, loadItems(uid, r.id)));
}

export function createEstimate(uid: string, input: EstimateInput): Estimate {
  ensureLedgerReady(uid);
  if (!Array.isArray(input?.items) || input.items.length === 0) throw new HttpError(400, 'Add at least one item.');
  if (input.items.length > 100) throw new HttpError(400, 'Too many items in one estimate.');

  const date = safeDate(input?.date, todayIso());
  const shop = db.prepare('SELECT tax_rate, vat_registered, price_includes_vat FROM shops WHERE owner_id = ?').get(uid) as unknown as
    | { tax_rate: number; vat_registered: number; price_includes_vat: number }
    | undefined;
  const vatRate = Number(shop?.tax_rate ?? 13);
  const vatRegistered = Boolean(shop?.vat_registered);
  const priceIncludesVat = Boolean(shop?.price_includes_vat ?? true);

  const items: EstimateItem[] = [];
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
    if (productId) {
      const p = db.prepare('SELECT sku, name FROM products WHERE owner_id = ? AND id = ?').get(uid, productId) as unknown as
        | { sku: string; name: string } | undefined;
      if (!p) throw new HttpError(404, 'A product in this estimate no longer exists.');
      sku = p.sku;
      productName = p.name;
    }
    if (!productName) throw new HttpError(400, 'Every item needs a name.');
    items.push({
      id: makeSafeId('esti'), productId, sku: sku || 'MANUAL', productName, qty, unitPrice, discount, lineTotal,
    });
    subtotal = round2(subtotal + qty * unitPrice);
  }

  const discountAmount = Math.min(subtotal, Math.max(0, round2(Number(input?.discountAmount) || 0)));
  const taxableBase = round2(subtotal - discountAmount);
  let taxAmount = 0;
  let totalAmount = taxableBase;
  if (vatRegistered && taxableBase > 0) {
    if (priceIncludesVat) {
      taxAmount = round2((taxableBase * vatRate) / (100 + vatRate));
    } else {
      taxAmount = round2((taxableBase * vatRate) / 100);
      totalAmount = round2(taxableBase + taxAmount);
    }
  }
  const validUntil = String(input?.validUntil ?? '').trim();
  if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) throw new HttpError(400, 'Valid-until must be YYYY-MM-DD.');

  return withTx(() => {
    const id = makeSafeId('est');
    const estimateNo = nextDocNumber(uid, 'estimate', date, 'EST');
    const now = nowIso();
    db.prepare(
      `INSERT INTO estimates (id, owner_id, estimate_no, date_ad, date_bs, customer_name, customer_phone, valid_until, status, subtotal, discount_amount, tax_amount, total_amount, notes, sale_ids_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?, ?, ?, ?, '[]', ?, ?)`
    ).run(
      id, uid, estimateNo, date, adToBs(date) || '', clampStr(input?.customerName, 120) || 'Walk-in Customer',
      clampStr(input?.customerPhone, 30), validUntil, subtotal, discountAmount, taxAmount, totalAmount,
      clampStr(input?.notes, 300), now, now
    );
    for (const item of items) {
      db.prepare(
        'INSERT INTO estimate_items (id, owner_id, estimate_id, product_id, sku, product_name, qty, unit_price, discount, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(item.id, uid, id, item.productId, item.sku, item.productName, item.qty, item.unitPrice, item.discount, item.lineTotal);
    }
    return loadEstimate(uid, id);
  });
}

export function updateEstimateStatus(uid: string, estimateId: string, statusRaw: unknown): Estimate {
  const status = statusRaw === 'Open' || statusRaw === 'Expired' ? statusRaw : null;
  if (!status) throw new HttpError(400, 'Status must be Open or Expired (use Convert to turn it into a sale).');
  return withTx(() => {
    const current = loadEstimate(uid, estimateId);
    if (current.status === 'Converted') throw new HttpError(409, 'A converted estimate cannot change status.');
    db.prepare('UPDATE estimates SET status = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
      .run(status, nowIso(), uid, estimateId);
    return loadEstimate(uid, estimateId);
  });
}

export function deleteEstimate(uid: string, estimateId: string): void {
  withTx(() => {
    const current = loadEstimate(uid, estimateId);
    if (current.status === 'Converted') throw new HttpError(409, 'A converted estimate cannot be deleted — void its sales instead.');
    db.prepare('DELETE FROM estimate_items WHERE owner_id = ? AND estimate_id = ?').run(uid, estimateId);
    db.prepare('DELETE FROM estimates WHERE owner_id = ? AND id = ?').run(uid, estimateId);
  });
}

/**
 * Converts an estimate into sale(s) — one normal Sale per line item (our
 * sales are single-line documents), prorating the bill-level discount.
 */
export function convertEstimate(
  uid: string,
  estimateId: string,
  input?: { paymentMethod?: string; date?: string }
): Estimate {
  ensureLedgerReady(uid);
  return withTx(() => {
    const estimate = loadEstimate(uid, estimateId);
    if (estimate.status === 'Converted') throw new HttpError(409, 'This estimate was already converted.');
    if (estimate.status === 'Expired') throw new HttpError(409, 'This estimate has expired — reopen it first.');

    const saleIds: string[] = [];
    for (const item of estimate.items) {
      const lineGross = round2(item.qty * item.unitPrice);
      const billShare = estimate.subtotal > 0 ? (lineGross / estimate.subtotal) * estimate.discountAmount : 0;
      const lineDiscount = round2(item.discount + billShare);
      let unitCost = 0;
      if (item.productId) {
        const p = db.prepare('SELECT cost_price FROM products WHERE owner_id = ? AND id = ?').get(uid, item.productId) as unknown as
          | { cost_price: number } | undefined;
        unitCost = p?.cost_price ?? 0;
      }
      const sale = createSale(uid, {
        invoiceNo: '',
        date: safeDate(input?.date, todayIso()),
        customerName: estimate.customerName,
        productId: item.productId,
        sku: item.sku,
        productName: item.productName,
        qty: item.qty,
        unitPrice: item.unitPrice,
        unitCost,
        discount: lineDiscount,
        paymentMethod: (['Cash', 'Card', 'Bank Transfer', 'Digital Wallet', 'Credit'].includes(String(input?.paymentMethod))
          ? input?.paymentMethod : 'Cash') as 'Cash',
        status: input?.paymentMethod === 'Credit' ? 'Pending' : 'Paid',
      });
      saleIds.push(sale.id);
    }

    db.prepare("UPDATE estimates SET status = 'Converted', sale_ids_json = ?, updated_at = ? WHERE owner_id = ? AND id = ?")
      .run(JSON.stringify(saleIds), nowIso(), uid, estimateId);
    return loadEstimate(uid, estimateId);
  });
}
