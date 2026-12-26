import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { recordStockAdjustment } from './accountingRepo.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { InventoryAlerts, ProductBatch } from '../src/types/erp.ts';

// ---- Phase 5d: batches, expiry + inventory alerts ----
// Batches are a tracking layer over products.stock_qty: creating a batch
// stocks in (via the same stock-adjustment posting product edits use),
// sales consume earliest-expiry batches first, voiding a sale restocks them.

export interface BatchInput {
  productId: string;
  batchNo?: string;
  expiryDate?: string;
  qty: number;
  unitCost?: number;
}

interface BatchRow {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  batch_no: string;
  expiry_date: string;
  qty_on_hand: number;
  unit_cost: number;
  created_at: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function rowToBatch(r: BatchRow): ProductBatch {
  return {
    id: r.id,
    productId: r.product_id,
    sku: r.sku,
    productName: r.product_name,
    batchNo: r.batch_no,
    expiryDate: r.expiry_date,
    qtyOnHand: r.qty_on_hand,
    unitCost: r.unit_cost,
    createdAt: r.created_at,
  };
}

const BATCH_SELECT = `
  SELECT b.id, b.product_id, p.sku AS sku, p.name AS product_name, b.batch_no, b.expiry_date,
         b.qty_on_hand, b.unit_cost, b.created_at
    FROM product_batches b JOIN products p ON p.owner_id = b.owner_id AND p.id = b.product_id`;

export function listBatches(uid: string, productId?: string | null): ProductBatch[] {
  const rows = (
    productId
      ? db.prepare(`${BATCH_SELECT} WHERE b.owner_id = ? AND b.product_id = ? ORDER BY (b.expiry_date = '') ASC, b.expiry_date ASC, b.created_at ASC`).all(uid, productId)
      : db.prepare(`${BATCH_SELECT} WHERE b.owner_id = ? ORDER BY (b.expiry_date = '') ASC, b.expiry_date ASC, b.created_at ASC`).all(uid)
  ) as unknown as BatchRow[];
  return rows.map(rowToBatch);
}

export function createBatch(uid: string, input: BatchInput): ProductBatch {
  const productId = String(input?.productId ?? '').trim();
  const qty = Math.round(Number(input?.qty) * 100) / 100;
  if (!productId) throw new HttpError(400, 'Product is required.');
  if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Batch quantity must be positive.');
  const expiryDate = String(input?.expiryDate ?? '').trim();
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) throw new HttpError(400, 'Expiry date must be YYYY-MM-DD.');

  return withTx(() => {
    const p = db.prepare('SELECT id, name, sku, cost_price, stock_qty FROM products WHERE owner_id = ? AND id = ?')
      .get(uid, productId) as unknown as { id: string; name: string; sku: string; cost_price: number; stock_qty: number } | undefined;
    if (!p) throw new HttpError(404, 'Product not found.');
    const unitCost = Math.max(0, Math.round(Number(input?.unitCost ?? p.cost_price) * 100) / 100 || 0);
    const id = makeSafeId('bat');
    const now = nowIso();
    db.prepare(
      'INSERT INTO product_batches (id, owner_id, product_id, batch_no, expiry_date, qty_on_hand, unit_cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, uid, productId, String(input?.batchNo ?? '').trim().slice(0, 60), expiryDate, qty, unitCost, now);
    db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
      .run(round2(p.stock_qty + qty), now, uid, productId);
    recordStockAdjustment(uid, {
      productId,
      productName: p.name,
      dateAd: todayIso(),
      deltaQty: qty,
      unitCost,
    });
    const row = db.prepare(`${BATCH_SELECT} WHERE b.owner_id = ? AND b.id = ?`).get(uid, id) as unknown as BatchRow;
    return rowToBatch(row);
  });
}

/**
 * Creates a batch row for stock that a purchase receipt already added to
 * products.stock_qty — no stock adjustment here (the purchase posting owns it).
 * Runs inside the caller's transaction. No-op without batch details.
 */
export function createBatchFromPurchase(
  uid: string,
  input: { productId: string; batchNo?: string; expiryDate?: string; qty: number; unitCost: number }
): void {
  const batchNo = String(input.batchNo ?? '').trim().slice(0, 60);
  const expiryDate = String(input.expiryDate ?? '').trim();
  if (!batchNo && !expiryDate) return;
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) throw new HttpError(400, 'Expiry date must be YYYY-MM-DD.');
  db.prepare(
    'INSERT INTO product_batches (id, owner_id, product_id, batch_no, expiry_date, qty_on_hand, unit_cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(makeSafeId('bat'), uid, input.productId, batchNo, expiryDate, round2(input.qty), round2(input.unitCost), nowIso());
}

export function deleteBatch(uid: string, batchId: string): void {
  withTx(() => {
    const row = db.prepare(`${BATCH_SELECT} WHERE b.owner_id = ? AND b.id = ?`).get(uid, batchId) as unknown as BatchRow | undefined;
    if (!row) throw new HttpError(404, 'Batch not found.');
    const p = db.prepare('SELECT stock_qty FROM products WHERE owner_id = ? AND id = ?').get(uid, row.product_id) as unknown as
      | { stock_qty: number }
      | undefined;
    if (p && row.qty_on_hand > 0) {
      if (p.stock_qty < row.qty_on_hand) {
        throw new HttpError(409, 'Product stock is lower than this batch quantity — record the sale/stock first.');
      }
      db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
        .run(round2(p.stock_qty - row.qty_on_hand), nowIso(), uid, row.product_id);
      recordStockAdjustment(uid, {
        productId: row.product_id,
        productName: row.product_name,
        dateAd: todayIso(),
        deltaQty: -row.qty_on_hand,
        unitCost: row.unit_cost,
      });
    }
    db.prepare('DELETE FROM product_batches WHERE owner_id = ? AND id = ?').run(uid, batchId);
  });
}

/**
 * Consumes sale quantity from batches, earliest expiry first.
 * Runs inside the caller's transaction (createSale). No-op when the product
 * has no batches (stock then lives only on the product row, as before).
 */
export function deductBatchesForSale(uid: string, productId: string, qty: number): void {
  let remaining = qty;
  const rows = db
    .prepare(
      `SELECT id, qty_on_hand FROM product_batches WHERE owner_id = ? AND product_id = ? AND qty_on_hand > 0
        ORDER BY (expiry_date = '') ASC, expiry_date ASC, created_at ASC`
    )
    .all(uid, productId) as unknown as { id: string; qty_on_hand: number }[];
  for (const b of rows) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, b.qty_on_hand);
    db.prepare('UPDATE product_batches SET qty_on_hand = ? WHERE owner_id = ? AND id = ?')
      .run(round2(b.qty_on_hand - take), uid, b.id);
    remaining = round2(remaining - take);
  }
}

/** Restocks a voided sale back into batches, earliest expiry first. */
export function restockBatchesForSale(uid: string, productId: string, qty: number): void {
  let remaining = qty;
  const rows = db
    .prepare(
      `SELECT id, qty_on_hand FROM product_batches WHERE owner_id = ? AND product_id = ?
        ORDER BY (expiry_date = '') ASC, expiry_date ASC, created_at ASC`
    )
    .all(uid, productId) as unknown as { id: string; qty_on_hand: number }[];
  for (const b of rows) {
    if (remaining <= 0) break;
    const add = remaining;
    db.prepare('UPDATE product_batches SET qty_on_hand = ? WHERE owner_id = ? AND id = ?')
      .run(round2(b.qty_on_hand + add), uid, b.id);
    remaining = 0;
  }
}

export function getInventoryAlerts(uid: string, deadStockDays = 90): InventoryAlerts {
  const today = todayIso();
  const products = db
    .prepare('SELECT id, sku, name, stock_qty, reorder_level, supplier_name FROM products WHERE owner_id = ? ORDER BY name')
    .all(uid) as unknown as { id: string; sku: string; name: string; stock_qty: number; reorder_level: number; supplier_name: string }[];

  const lastSaleRows = db
    .prepare(
      `SELECT product_id, MAX(date) AS last_sale_date FROM sales
        WHERE owner_id = ? AND product_id != '' AND status != 'Voided' GROUP BY product_id`
    )
    .all(uid) as unknown as { product_id: string; last_sale_date: string }[];
  const lastSaleByProduct = new Map(lastSaleRows.map((r) => [r.product_id, r.last_sale_date]));

  const cutoff = new Date(Date.parse(today) - deadStockDays * 86400000).toISOString().slice(0, 10);

  const lowStock: InventoryAlerts['lowStock'] = [];
  const outOfStock: InventoryAlerts['outOfStock'] = [];
  const deadStock: InventoryAlerts['deadStock'] = [];
  for (const p of products) {
    const item = { productId: p.id, sku: p.sku, name: p.name, stockQty: p.stock_qty, reorderLevel: p.reorder_level, supplierName: p.supplier_name || undefined };
    if (p.stock_qty <= 0) outOfStock.push(item);
    else if (p.stock_qty <= p.reorder_level) lowStock.push(item);
    if (p.stock_qty > 0) {
      const last = lastSaleByProduct.get(p.id) ?? '';
      if (!last || last < cutoff) {
        deadStock.push({ productId: p.id, sku: p.sku, name: p.name, stockQty: p.stock_qty, lastSaleDate: last });
      }
    }
  }

  const soonLimit = new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10);
  const expiringRows = db
    .prepare(
      `${BATCH_SELECT} WHERE b.owner_id = ? AND b.qty_on_hand > 0 AND b.expiry_date != '' AND b.expiry_date <= ?
        ORDER BY b.expiry_date ASC`
    )
    .all(uid, soonLimit) as unknown as BatchRow[];
  const expiringBatches = expiringRows.map((r) => ({
    batchId: r.id,
    productId: r.product_id,
    sku: r.sku,
    name: r.product_name,
    batchNo: r.batch_no,
    expiryDate: r.expiry_date,
    qtyOnHand: r.qty_on_hand,
    daysToExpiry: Math.round((Date.parse(r.expiry_date) - Date.parse(today)) / 86400000),
  }));

  return { lowStock, outOfStock, deadStock, expiringBatches };
}
