// One-shot BookKeeper (Android) backup -> LedgerSheet migration.
// Source: "Shrestha Mobile And Tv House" BookKeeper SQLite database.
// Target: the shop owner user (default nirsana3854@gmail.com) in the SAME
// database the API runs on (LEDGERSHEET_DB). Flushes that shop's existing
// business data first (products/sales/purchases/expenses/parties/GL/…),
// keeps the login + shop profile (renamed to the BookKeeper company), then
// replays products, parties and vouchers through the normal repo layer so
// every accounting invariant (balanced TB, stock moves, AR/AP) holds.
//
// Usage:  bun run scripts/import-bookkeeper.ts [path-to-bookkeeper-backup] [username]
// Never run this against the real data/ledgersheet.db without a backup —
// the script refuses to touch a database that is not LEDGERSHEET_DB-configured
// unless MIGRATE_CONFIRM=1 is set.

import 'dotenv/config';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { withTx, db as targetDb, nowIso } from '../server/db.ts';
import {
  createCustomer,
  createProduct,
  createPurchase,
  createSale,
  createSupplier,
  ensureShopProfile,
  updateShopSettings,
} from '../server/erpRepo.ts';
import {
  createJournalEntry,
  ensureLedgerReady,
  recordOpeningStock,
  recordSaleReceipt,
  recordSupplierPayment,
} from '../server/accountingRepo.ts';

const SRC_PATH =
  process.argv[2] ??
  'C:\\Users\\us\\Desktop\\pawan shop\\Shrestha Mobile And Tv House_2026-12-16-BackUP.db_BookKeeper_Backup';
const USERNAME = (process.argv[3] ?? 'nirsana3854@gmail.com').toLowerCase();

if (!existsSync(SRC_PATH)) throw new Error(`Source backup not found: ${SRC_PATH}`);
const configured = (process.env.LEDGERSHEET_DB ?? '').trim();
if (!configured && process.env.MIGRATE_CONFIRM !== '1') {
  throw new Error(
    'Refusing to run against the default local database without LEDGERSHEET_DB set (or MIGRATE_CONFIRM=1).'
  );
}

const src = new DatabaseSync(SRC_PATH, { readOnly: true });
// resolve that shop owner user
const userRow = targetDb
  .prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE')
  .get(USERNAME) as unknown as { id: string; username: string } | undefined;
if (!userRow) throw new Error(`User not found in target database: ${USERNAME}`);
const uid = userRow.id;
console.log(`[migrate] target user ${userRow.username} (${uid})`);
console.log(`[migrate] source ${SRC_PATH}`);

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
const cleanPhone = (v: unknown) => {
  const s = str(v, 30);
  return s === '0' || s === '970-7257464' ? s.replace('-', '') : s;
};
const cleanPan = (v: unknown) => {
  const s = String(v ?? '').replace(/\D/g, '');
  return /^\d{9}$/.test(s) ? s : '';
};
const safeDate = (v: unknown, fallback: string) => {
  const s = String(v ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
};

// ---------------------------------------------------------------- company --
interface CompanyRow { c_name: string; address1: string; address2: string; phone: string; tax_regn: string }
const company = src.prepare('SELECT c_name, address1, address2, phone, tax_regn FROM company LIMIT 1').get() as unknown as CompanyRow;
console.log(`[migrate] company: ${company.c_name} PAN=${company.tax_regn}`);

// ------------------------------------------------------------------ flush --
// Delete every tenant-owned row for this shop (children first where FKs bite).
// users/sessions rows stay (login preserved); saas rows are left alone.
const FLUSH_TABLES = [
  'journal_lines', 'journal_entries', 'payments',
  'delivery_challan_items', 'delivery_challans', 'estimates', 'cheques', 'deposits',
  'recurring_invoices', 'audit_log', 'money_movements', 'money_accounts',
  'credit_notes', 'debit_notes', 'tax_payments', 'tds_entries',
  'store_orders', 'pos_shifts', 'product_batches', 'stock_moves',
  'sales', 'purchases', 'expenses', 'scratch_cells', 'bill_templates',
  'products', 'customers', 'suppliers', 'accounts', 'tds_sections', 'tds_slabs',
  'saas_tenant_overrides', 'ledger_state', 'doc_sequences',
];
withTx(() => {
  for (const t of FLUSH_TABLES) {
    try { targetDb.prepare(`DELETE FROM ${t} WHERE owner_id = ?`).run(uid); }
    catch { /* table may not exist on older schemas */ }
  }
  targetDb.prepare('DELETE FROM shop_members WHERE owner_id = ? AND user_id != ?').run(uid, uid);
});
ensureLedgerReady(uid);
console.log('[migrate] flushed old shop data, ledger re-seeded');

// ----------------------------------------------------------------- profile --
ensureShopProfile(uid, company.c_name);
updateShopSettings(uid, {
  shopName: str(company.c_name, 100) || 'Shrestha Mobile And Tv House',
  currency: 'NPR',
  taxRate: 13,
  pan: cleanPan(company.tax_regn),
  vatRegistered: Boolean(cleanPan(company.tax_regn)),
  address: [str(company.address1, 80), str(company.address2, 80)].filter(Boolean).join(', '),
  vatReturnFrequency: 'monthly',
  priceIncludesVat: false,
  invoicePrefix: 'INV',
  storeEnabled: false,
  phone: cleanPhone(company.phone),
});
console.log('[migrate] shop profile updated');

// ------------------------------------------------------------------ parties --
interface PartyRow { aname: string; a_type: string; type: string; phone: string; tax_regn: string; address: string; email_id: string }
const partyRows = src
  .prepare("SELECT aname, a_type, type, phone, tax_regn, address, email_id FROM account_detail WHERE a_type IN ('Sundry Debtors','Sundry Creditors')")
  .all() as unknown as PartyRow[];

const customerIdByName = new Map<string, string>();
const supplierIdByName = new Map<string, string>();
let customersCreated = 0;
let suppliersCreated = 0;
for (const p of partyRows) {
  const name = str(p.aname, 100);
  if (!name || name === 'Supplier B') continue;
  const pan = cleanPan(p.tax_regn);
  const phone = cleanPhone(p.phone);
  const address = str(p.address, 120);
  if (p.a_type === 'Sundry Debtors' && !customerIdByName.has(name)) {
    const c = createCustomer(uid, {
      name, phone, email: str(p.email_id, 120), pan, address,
      isVatRegistered: Boolean(pan),
    } as never);
    customerIdByName.set(name, c.id);
    customersCreated += 1;
  }
  if (p.a_type === 'Sundry Creditors' && !supplierIdByName.has(name)) {
    const s = createSupplier(uid, {
      name, contactPerson: '', phone, email: str(p.email_id, 120), pan, address,
      isVatRegistered: Boolean(pan), leadTimeDays: 0,
    } as never);
    supplierIdByName.set(name, s.id);
    suppliersCreated += 1;
  }
}
console.log(`[migrate] parties: ${customersCreated} customers, ${suppliersCreated} suppliers`);

// ------------------------------------------------------------ item aggregates --
interface ItemAgg {
  name: string;
  buyQty: number;
  sellQty: number;
  lastCost: number;
  lastCostDate: string;
  lastSell: number;
  lastSellDate: string;
  brand: string;
  mrp: number;
}
const items = new Map<string, ItemAgg>();
const aggFor = (nameRaw: string): ItemAgg => {
  const name = str(nameRaw, 120);
  let a = items.get(name);
  if (!a) {
    a = { name, buyQty: 0, sellQty: 0, lastCost: 0, lastCostDate: '', lastSell: 0, lastSellDate: '', brand: '', mrp: 0 };
    items.set(name, a);
  }
  return a;
};

interface LineRow { item: string; units: number; price: number; date: string; brand: string; mrp: number }
const buyLines = src
  .prepare('SELECT item, units, cost_per_unit AS price, date, brand, mrp FROM purchases WHERE cost_per_unit > 0')
  .all() as unknown as LineRow[];
for (const l of buyLines) {
  const a = aggFor(l.item);
  a.buyQty += num(l.units);
  const d = safeDate(l.date, '');
  if (num(l.price) > 0 && d >= a.lastCostDate) { a.lastCost = num(l.price); a.lastCostDate = d; }
  if (l.brand && !a.brand) a.brand = str(l.brand, 40);
  if (num(l.mrp) > 0) a.mrp = Math.max(a.mrp, num(l.mrp));
}
const sellLines = src
  .prepare('SELECT item, units, sp_per_unit AS price, date, brand, mrp FROM sales WHERE sp_per_unit > 0')
  .all() as unknown as LineRow[];
for (const l of sellLines) {
  const a = aggFor(l.item);
  a.sellQty += num(l.units);
  const d = safeDate(l.date, '');
  if (num(l.price) > 0 && d >= a.lastSellDate) { a.lastSell = num(l.price); a.lastSellDate = d; }
  if (l.brand && !a.brand) a.brand = str(l.brand, 40);
  if (num(l.mrp) > 0) a.mrp = Math.max(a.mrp, num(l.mrp));
}
console.log(`[migrate] unique items: ${items.size}`);

// ---------------------------------------------------------------- products --
// Category by joining the item_category/subcategory name where possible;
// BookKeeper item lines carry no category id, so use subcategory name when
// the item name matches one, else 'General'.
const subNames = new Set(
  (src.prepare('SELECT subcategory_name FROM item_subcategory').all() as unknown as { subcategory_name: string }[])
    .map((r) => str(r.subcategory_name).toLowerCase())
);

interface ProductCreated { id: string; sku: string; name: string; closingQty: number; costPrice: number }
const productByName = new Map<string, ProductCreated>();
let seq = 0;
const sortedItems = [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
for (const a of sortedItems) {
  seq += 1;
  const sku = `BK-${String(seq).padStart(4, '0')}`;
  const closingQty = round2(Math.max(0, a.buyQty - a.sellQty));
  const costPrice = round2(a.lastCost || a.lastSell || 0);
  const sellPrice = round2(a.lastSell || (costPrice ? costPrice * 1.2 : 0) || a.mrp || 0);
  const category = subNames.has(a.name.toLowerCase()) ? a.name : 'General';
  const created = createProduct(uid, {
    sku,
    name: a.name,
    category,
    supplierName: '',
    unit: 'pcs',
    costPrice,
    sellPrice,
    stockQty: closingQty,
    reorderLevel: 0,
    taxTreatment: 'taxable',
    vatRate: 13,
  } as never);
  productByName.set(a.name, { id: created.id, sku, name: a.name, closingQty, costPrice });
}
console.log(`[migrate] products created: ${productByName.size}`);

// ------------------------------------------------------------------- helpers --
const findProduct = (itemName: string) => {
  const name = str(itemName, 120);
  return (
    productByName.get(name) ??
    [...productByName.values()].find((p) => p.name.toLowerCase() === name.toLowerCase())
  );
};
const today = new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------------ vouchers --
interface VoucherRow {
  v_id: number; debit: string; credit: string; amount: number; date: string;
  vch_no: string; v_type: string; narration: string; paid_amount: number;
}
const vouchers = src
  .prepare('SELECT v_id, debit, credit, amount, date, vch_no, v_type, narration, paid_amount FROM vouchers ORDER BY date ASC, v_id ASC')
  .all() as unknown as VoucherRow[];

const IS_PARTY = (n: string) =>
  customerIdByName.has(n) || supplierIdByName.has(n);
const SYSTEM_NAMES = new Set([
  'cash', 'Sales', 'Purchase', 'VAT@13%', 'Capital', 'Cartage', 'Discount received',
  'Discount given', 'Discount On Purchase', 'Discount On Sale', 'Round Off', 'Round off',
  'Laxmi Sunrise bank', 'Shrestha Mobile and tv house(Bank)', 'Salary Payable',
  'Tax Deducted Payable', 'Tax Deducted Receivable', 'Advance Salary',
]);
const systemKeyFor = (accountName: string): string | null => {
  const n = accountName.trim();
  if (/^cash$/i.test(n)) return 'cash';
  if (/bank/i.test(n)) return 'bank';
  if (n === 'Sales') return 'sales';
  if (n === 'Purchase') return 'inventory'; // goods received (COGS handled by sales posting)
  if (n === 'VAT@13%') return 'output_vat';
  if (n === 'Capital') return 'capital';
  if (n === 'Discount received' || n === 'Discount On Purchase') return 'discount_received';
  if (n === 'Cartage') return 'exp_logistics';
  if (n === 'Salary Payable') return 'accrued_expenses';
  if (n === 'Tax Deducted Payable') return 'tds_payable';
  if (n === 'Tax Deducted Receivable') return 'tds_receivable';
  if (n === 'Advance Salary') return 'tds_receivable';
  if (SYSTEM_NAMES.has(n)) return 'other_income';
  return null;
};

let salesCreated = 0;
let purchasesCreated = 0;
let receiptsDone = 0;
let paymentsDone = 0;
let journalsDone = 0;
let skipped = 0;

const saleIdByVoucher = new Map<number, string>();
const purchaseIdByVoucher = new Map<number, string>();
const deferredSettlements: VoucherRow[] = [];

// Preload detail lines per voucher id.
const salesLinesByVoucher = new Map<number, { item: string; price: number; units: number; discount: number }[]>();
for (const l of src.prepare('SELECT v_id, item, sp_per_unit AS price, units, discount FROM sales').all() as unknown as { v_id: number; item: string; price: number; units: number; discount: number }[]) {
  const arr = salesLinesByVoucher.get(l.v_id) ?? [];
  arr.push(l);
  salesLinesByVoucher.set(l.v_id, arr);
}
const purchaseLinesByVoucher = new Map<number, { item: string; price: number; units: number; discount: number }[]>();
for (const l of src.prepare('SELECT v_id, item, cost_per_unit AS price, units, discount FROM purchases WHERE v_id > 0').all() as unknown as { v_id: number; item: string; price: number; units: number; discount: number }[]) {
  const arr = purchaseLinesByVoucher.get(l.v_id) ?? [];
  arr.push(l);
  purchaseLinesByVoucher.set(l.v_id, arr);
}

for (const v of vouchers) {
  const date = safeDate(v.date, today);
  const amount = round2(Math.abs(num(v.amount)));
  if (amount <= 0) { skipped += 1; continue; }

  if (v.v_type === 'Sales') {
    const lines = salesLinesByVoucher.get(v.v_id) ?? [];
    const customerName = IS_PARTY(v.debit) ? str(v.debit, 100) : 'Walk-in Customer';
    // Sales vouchers debit 'cash' in BookKeeper; a named party debit = udhaaro.
    const wasCashSale = !IS_PARTY(v.debit) && v.debit.trim().toLowerCase() === 'cash';
    let canonical: string | null = null;
    const usable = lines.filter((l) => {
      const p = findProduct(l.item);
      return p && round2(num(l.units) * num(l.price) - num(l.discount || 0)) > 0;
    });
    if (usable.length === 0) {
      // Header-only sale (e.g. INV46/INV68): no priced lines — import the
      // header amount as a single manual line so the invoice total survives.
      const created = createSale(uid, {
        invoiceNo: str(v.vch_no, 40) || undefined,
        date,
        customerName,
        productId: '',
        sku: 'MANUAL',
        productName: str(lines[0]?.item, 120) || 'BookKeeper sale (no lines)',
        qty: 1,
        unitPrice: amount,
        unitCost: 0,
        discount: 0,
        taxAmount: 0,
        taxTreatment: 'taxable',
        vatRate: 13,
        vatInclusive: false,
        paymentMethod: 'Cash',
        status: wasCashSale ? 'Paid' : 'Pending',
        paidAmount: wasCashSale ? amount : 0,
      } as never);
      saleIdByVoucher.set(v.v_id, created.id);
      salesCreated += 1;
      continue;
    }
    for (const l of usable) {
      const p = findProduct(l.item)!;
      const lineTotal = round2(num(l.units) * num(l.price) - num(l.discount || 0));
      const created = createSale(uid, {
        invoiceNo: str(v.vch_no, 40) || undefined,
        date,
        customerName,
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        qty: Math.max(0.01, num(l.units)),
        unitPrice: num(l.price),
        unitCost: round2(p.costPrice),
        discount: Math.max(0, num(l.discount || 0)),
        taxAmount: 0,
        taxTreatment: 'taxable',
        vatRate: 13,
        vatInclusive: false,
        paymentMethod: 'Cash',
        status: wasCashSale ? 'Paid' : 'Pending',
        paidAmount: wasCashSale ? lineTotal : 0,
      } as never);
      if (!canonical) canonical = created.id;
      salesCreated += 1;
    }
    if (canonical) saleIdByVoucher.set(v.v_id, canonical);
    continue;
  }

  if (v.v_type === 'Purchase') {
    const lines = purchaseLinesByVoucher.get(v.v_id) ?? [];
    const supplierName = IS_PARTY(v.credit) ? str(v.credit, 100) : str(v.credit, 100) || 'Supplier';
    // Purchases credit 'cash' in BookKeeper = paid in cash; a named party = credit.
    const wasCashPurchase = v.credit.trim().toLowerCase() === 'cash';
    let canonical: string | null = null;
    const usable = lines.filter((l) => findProduct(l.item));
    if (usable.length === 0) {
      // Header-only purchase: import the header amount as one manual line.
      if (amount > 0) {
        const created = createPurchase(uid, {
          poNo: str(v.vch_no, 40) || undefined,
          date,
          supplierName,
          supplierPan: '',
          productId: '',
          sku: 'MANUAL',
          productName: 'BookKeeper purchase (no lines)',
          qty: 1,
          unitCost: amount,
          taxTreatment: 'taxable',
          vatRate: 13,
          vatInclusive: false,
          inputCreditEligible: false,
          status: 'Received',
          paymentStatus: wasCashPurchase ? 'Paid' : 'Unpaid',
          paidAmount: wasCashPurchase ? amount : 0,
        } as never);
        purchaseIdByVoucher.set(v.v_id, created.id);
        purchasesCreated += 1;
      }
      continue;
    }
    // Scale paid retailed values so the line totals hit the header amount
    // (BookKeeper headers sometimes carry a different, already-summed total).
    const linesTotal = round2(
      usable.reduce((a, l) => a + num(l.units) * num(l.price) - num(l.discount || 0), 0)
    );
    const scale = amount > 0 && linesTotal > 0 ? amount / linesTotal : 1;
    for (const l of usable) {
      const p = findProduct(l.item)!;
      const effPrice = scale >= 0.999 && scale <= 1.001 ? num(l.price) : round2(num(l.price) * scale);
      const created = createPurchase(uid, {
        poNo: str(v.vch_no, 40) || undefined,
        date,
        supplierName,
        supplierPan: '',
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        qty: Math.max(0.01, num(l.units)),
        unitCost: effPrice,
        taxTreatment: 'taxable',
        vatRate: 13,
        vatInclusive: false,
        inputCreditEligible: false,
        status: 'Received',
        paymentStatus: wasCashPurchase ? 'Paid' : 'Unpaid',
        paidAmount: wasCashPurchase ? round2(num(l.units) * effPrice) : 0,
      } as never);
      if (!canonical) canonical = created.id;
      purchasesCreated += 1;
    }
    if (canonical) purchaseIdByVoucher.set(v.v_id, canonical);
    continue;
  }

  if (v.v_type === 'Receipt' || v.v_type === 'Payment') {
    // Defer cash settlement to the post-pass below: some BookKeeper payments
    // are dated before the purchases they settle, so FIFO must run only
    // after every sale/purchase exists.
    deferredSettlements.push(v);
    continue;
  }

  // Journal / Contra / anything else: balanced Dr/Cr through the GL.
  const drKey = systemKeyFor(v.debit);
  const crKey = systemKeyFor(v.credit);
  if (!drKey || !crKey) { skipped += 1; continue; }
  try {
    createJournalEntry(uid, {
      dateAd: date,
      entryType: 'manual',
      sourceType: 'bookkeeper_import',
      sourceId: String(v.v_id),
      narration: str(v.narration, 200) || `BookKeeper ${str(v.vch_no, 20)}`,
      lines: [
        { systemKey: drKey, debit: amount, narration: str(v.debit, 100) },
        { systemKey: crKey, credit: amount, narration: str(v.credit, 100) },
      ],
    } as never);
    journalsDone += 1;
  } catch (e) {
    console.warn(`[migrate] journal skipped ${v.v_id}: ${String(e).slice(0, 160)}`);
    skipped += 1;
  }
}

console.log(
  `[migrate] replayed: salesLines=${salesCreated} purchaseLines=${purchasesCreated} receipts=${receiptsDone} payments=${paymentsDone} journals=${journalsDone} skipped=${skipped}`
);

// ------------------------------------------------- deferred cash settlement --
// Receipts/Payments were deferred above (some are dated before the documents
// they settle). Run them now in voucher-date order, FIFO against open dues.
for (const v of deferredSettlements) {
  const date = safeDate(v.date, today);
  const amount = round2(Math.abs(num(v.amount)));
  if (amount <= 0) continue;
  const partyName = v.v_type === 'Receipt' ? str(v.credit, 100) : str(v.debit, 100);
  const isReceipt = v.v_type === 'Receipt';
  let remaining = amount;
  const rows = isReceipt
    ? (targetDb.prepare("SELECT id, due_amount FROM sales WHERE owner_id = ? AND status IN ('Pending','Partial') AND customer_name = ? ORDER BY date ASC").all(uid, partyName) as unknown as { id: string; due_amount: number }[])
    : (targetDb.prepare("SELECT id, due_amount FROM purchases WHERE owner_id = ? AND status = 'Received' AND payment_status IN ('Unpaid','Partial') AND supplier_name = ? ORDER BY date ASC").all(uid, partyName) as unknown as { id: string; due_amount: number }[]);
  for (const r of rows) {
    if (remaining <= 0.005) break;
    const pay = Math.min(remaining, round2(num(r.due_amount)));
    if (pay <= 0) continue;
    try {
      if (isReceipt) recordSaleReceipt(uid, r.id, { amount: pay, date, mode: 'Cash', reference: str(v.vch_no, 30) } as never);
      else recordSupplierPayment(uid, r.id, { amount: pay, date, mode: 'Cash', reference: str(v.vch_no, 30) } as never);
      remaining = round2(remaining - pay);
    } catch { /* leave remainder for journal below */ }
  }
  if (remaining > 0.005) {
    const partyKey = isReceipt ? 'ar' : 'ap';
    const cashKey = systemKeyFor(v.debit) ?? 'cash';
    try {
      createJournalEntry(uid, {
        dateAd: date,
        entryType: isReceipt ? 'receipt' : 'payment',
        sourceType: 'bookkeeper_import',
        sourceId: String(v.v_id),
        narration: str(v.narration, 200) || `${v.v_type} ${str(v.vch_no, 20)} · ${partyName}`,
        lines: isReceipt
          ? [
              { systemKey: cashKey, debit: remaining, narration: `Received from ${partyName}` },
              { systemKey: partyKey, credit: remaining, partyType: 'customer', partyId: partyName, narration: `BookKeeper ${str(v.vch_no, 20)}` },
            ]
          : [
              { systemKey: partyKey, debit: remaining, partyType: 'supplier', partyId: partyName, narration: `BookKeeper ${str(v.vch_no, 20)}` },
              { systemKey: cashKey, credit: remaining, narration: `Paid to ${partyName}` },
            ],
      } as never);
    } catch (e) {
      console.warn(`[migrate] settlement journal failed for voucher ${v.v_id}: ${String(e).slice(0, 160)}`);
    }
  }
  if (isReceipt) receiptsDone += 1;
  else paymentsDone += 1;
}
console.log(`[migrate] settlements done: receipts=${receiptsDone} payments=${paymentsDone}`);

// -------------------------------------------------------- party balances --
// customers.balance_due / suppliers.balance_owed are read by the parties
// sheets; recompute them from the open documents just replayed.
const syncPartyBalances = () => {
  targetDb.prepare('UPDATE customers SET balance_due = 0 WHERE owner_id = ?').run(uid);
  targetDb.prepare('UPDATE suppliers SET balance_owed = 0 WHERE owner_id = ?').run(uid);
  for (const r of targetDb
    .prepare("SELECT customer_name, ROUND(SUM(due_amount),2) AS d FROM sales WHERE owner_id = ? AND customer_name <> 'Walk-in Customer' GROUP BY customer_name")
    .all(uid) as unknown as { customer_name: string; d: number }[]) {
    targetDb.prepare('UPDATE customers SET balance_due = ? WHERE owner_id = ? AND name = ?').run(num(r.d), uid, r.customer_name);
  }
  for (const r of targetDb
    .prepare("SELECT supplier_name, ROUND(SUM(due_amount),2) AS d FROM purchases WHERE owner_id = ? AND status = 'Received' GROUP BY supplier_name")
    .all(uid) as unknown as { supplier_name: string; d: number }[]) {
    targetDb.prepare('UPDATE suppliers SET balance_owed = ? WHERE owner_id = ? AND name = ?').run(num(r.d), uid, r.supplier_name);
  }
};
syncPartyBalances();
console.log('[migrate] customer/supplier balances synced from open documents');

// -------------------------------------------------------- stock reconcile --
// Products were created with stockQty = closing qty (buys − sells, floored
// at 0) and createProduct recorded opening stock for that qty. The replayed
// vouchers then moved products.stock_qty again (Received purchases add,
// sales deduct, both floored at 0), so physical stock may drift where the
// legacy flow went negative. Force every product back to its closing qty
// and post a single clearing journal (Dr/Cr Inventory vs Owner's Capital)
// for the GL difference so the Inventory GL balance equals Σ stock value.
let adjusted = 0;
for (const p of productByName.values()) {
  const row = targetDb
    .prepare('SELECT stock_qty FROM products WHERE id = ? AND owner_id = ?')
    .get(p.id, uid) as unknown as { stock_qty: number } | undefined;
  if (!row) continue;
  const delta = round2(p.closingQty - num(row.stock_qty));
  if (Math.abs(delta) < 0.005) continue;
  targetDb.prepare('UPDATE products SET stock_qty = ? WHERE id = ? AND owner_id = ?')
    .run(p.closingQty, p.id, uid);
  adjusted += 1;
}
{
  const invRow = targetDb
    .prepare(`SELECT ROUND(SUM(l.debit) - SUM(l.credit), 2) AS bal FROM journal_lines l
              JOIN accounts a ON a.id = l.account_id
              WHERE l.owner_id = ? AND a.system_key = 'inventory'`)
    .get(uid) as unknown as { bal: number | null };
  const stockRow = targetDb
    .prepare('SELECT ROUND(SUM(stock_qty * cost_price), 2) AS v FROM products WHERE owner_id = ?')
    .get(uid) as unknown as { v: number | null };
  const diff = round2(num(stockRow?.v) - num(invRow?.bal));
  if (Math.abs(diff) > 0.005) {
    createJournalEntry(uid, {
      dateAd: today,
      entryType: 'adjustment',
      sourceType: 'bookkeeper_import',
      sourceId: 'stock_reconcile',
      narration: 'BookKeeper import: inventory GL aligned to closing stock value',
      lines:
        diff > 0
          ? [
              { systemKey: 'inventory', debit: diff, narration: 'Closing stock adjustment (BookKeeper import)' },
              { systemKey: 'capital', credit: diff, narration: 'Closing stock adjustment (BookKeeper import)' },
            ]
          : [
              { systemKey: 'capital', debit: -diff, narration: 'Closing stock adjustment (BookKeeper import)' },
              { systemKey: 'inventory', credit: -diff, narration: 'Closing stock adjustment (BookKeeper import)' },
            ],
    } as never);
    console.log(`[migrate] inventory GL aligned by ${diff}`);
  }
}
console.log(`[migrate] products reconciled to closing stock: ${adjusted}`);

src.close();
console.log('[migrate] DONE');
process.exit(0);
