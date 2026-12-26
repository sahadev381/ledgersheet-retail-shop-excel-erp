// Phase 2 double-entry accounting engine.
// Every stock mutation and business document posts balanced journal entries here.
// Invariants maintained by construction:
//   - trial balance debits = credits (createJournalEntry rejects unbalanced entries)
//   - inventory GL balance = sum of stock_moves values
//   - AR GL balance = sum of unpaid sales, AP GL balance = sum of unpaid received purchases
import {
  makeSafeId,
  todayIso,
} from '../src/types/erp.ts';
import { adToBs, fiscalYearStartBs } from '../src/lib/nepaliDate.ts';
import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';

// ---- Small helpers ----

export function round2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const r = Math.round((n + (n >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
  return r === 0 ? 0 : r;
}

export function round4(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const r = Math.round((n + (n >= 0 ? Number.EPSILON : -Number.EPSILON)) * 10000) / 10000;
  return r === 0 ? 0 : r;
}

function round6(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000000) / 1000000;
}

function clampStr(value: unknown, max: number, fallback = ''): string {
  const s = String(value ?? fallback).trim();
  return s.slice(0, max);
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function safeIsoDate(value: unknown, fallback = todayIso()): string {
  const s = String(value ?? '').trim();
  return ISO_RE.test(s) ? s : fallback;
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---- Chart of accounts ----

interface SeedAccount {
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  systemKey: string;
}

/** Nepal retail chart of accounts seeded per shop (system keys drive auto-posting). */
const CHART_OF_ACCOUNTS: SeedAccount[] = [
  { code: '1000', name: 'Cash in Hand', type: 'asset', systemKey: 'cash' },
  { code: '1010', name: 'Bank Account', type: 'asset', systemKey: 'bank' },
  { code: '1020', name: 'Card Clearing', type: 'asset', systemKey: 'card_clearing' },
  { code: '1021', name: 'Digital Wallet Clearing', type: 'asset', systemKey: 'wallet_clearing' },
  { code: '1100', name: 'Accounts Receivable', type: 'asset', systemKey: 'ar' },
  { code: '1200', name: 'Inventory', type: 'asset', systemKey: 'inventory' },
  { code: '1300', name: 'Input VAT (Credit)', type: 'asset', systemKey: 'input_vat' },
  { code: '1400', name: 'TDS Receivable', type: 'asset', systemKey: 'tds_receivable' },
  { code: '1500', name: 'Furniture & Equipment', type: 'asset', systemKey: 'fixed_assets' },
  { code: '1510', name: 'Accumulated Depreciation', type: 'asset', systemKey: 'accum_depreciation' },
  { code: '2000', name: 'Accounts Payable', type: 'liability', systemKey: 'ap' },
  { code: '2100', name: 'Output VAT (Payable)', type: 'liability', systemKey: 'output_vat' },
  { code: '2200', name: 'TDS Payable', type: 'liability', systemKey: 'tds_payable' },
  { code: '2300', name: 'Loans', type: 'liability', systemKey: 'loans' },
  { code: '2400', name: 'Accrued Expenses', type: 'liability', systemKey: 'accrued_expenses' },
  { code: '3000', name: "Owner's Capital", type: 'equity', systemKey: 'capital' },
  { code: '3100', name: "Owner's Drawings", type: 'equity', systemKey: 'drawings' },
  { code: '3200', name: 'Retained Earnings', type: 'equity', systemKey: 'retained_earnings' },
  { code: '4000', name: 'Sales — Taxable', type: 'income', systemKey: 'sales' },
  { code: '4010', name: 'Sales — Zero-rated', type: 'income', systemKey: 'sales_zero_rated' },
  { code: '4020', name: 'Sales — Exempt', type: 'income', systemKey: 'sales_exempt' },
  { code: '4030', name: 'Sales Returns', type: 'income', systemKey: 'sales_returns' },
  { code: '4900', name: 'Discount Received', type: 'income', systemKey: 'discount_received' },
  { code: '4910', name: 'Other Income', type: 'income', systemKey: 'other_income' },
  { code: '5000', name: 'Cost of Goods Sold', type: 'expense', systemKey: 'cogs' },
  { code: '6000', name: 'Rent Expense', type: 'expense', systemKey: 'exp_rent' },
  { code: '6010', name: 'Utilities Expense', type: 'expense', systemKey: 'exp_utilities' },
  { code: '6020', name: 'Salary & Wages', type: 'expense', systemKey: 'exp_payroll' },
  { code: '6030', name: 'Logistics & Delivery', type: 'expense', systemKey: 'exp_logistics' },
  { code: '6040', name: 'Marketing & Advertising', type: 'expense', systemKey: 'exp_marketing' },
  { code: '6050', name: 'Shop Supplies', type: 'expense', systemKey: 'exp_supplies' },
  { code: '6060', name: 'Repairs & Maintenance', type: 'expense', systemKey: 'exp_maintenance' },
  { code: '6070', name: 'Depreciation', type: 'expense', systemKey: 'exp_depreciation' },
  { code: '6080', name: 'Other Expenses', type: 'expense', systemKey: 'exp_other' },
];

const EXPENSE_ACCOUNT_KEYS: Record<string, string> = {
  Rent: 'exp_rent',
  Utilities: 'exp_utilities',
  Payroll: 'exp_payroll',
  Logistics: 'exp_logistics',
  Marketing: 'exp_marketing',
  Supplies: 'exp_supplies',
  Maintenance: 'exp_maintenance',
  Other: 'exp_other',
};

/** Idempotently seeds the standard chart of accounts for a shop. */
export function seedAccounts(uid: string): void {
  const now = nowIso();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO accounts (id, owner_id, code, name, type, system_key, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );
  for (const account of CHART_OF_ACCOUNTS) {
    stmt.run(`acc_${account.code}`, uid, account.code, account.name, account.type, account.systemKey, now, now);
  }
}

/** Seeds DB-owned, effective-FY TDS section defaults once per shop. Rates are editable later. */
export function seedTdsSections(uid: string): void {
  const now = nowIso();
  const seed = db.prepare(
    `INSERT OR IGNORE INTO tds_sections
       (owner_id, id, label, rate, payee_type, threshold_amount, expense_category,
        effective_fy, is_slab, is_active, is_system, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1, 1, ?, ?)`
  );
  const defaults: Array<[string, string, number, string, number, string, number]> = [
    ['tds_rent', 'Rent', 10, 'any', 0, 'Rent', 0],
    ['tds_service_registered', 'Service fee / contract — registered', 1.5, 'registered', 0, 'Other', 0],
    ['tds_service_unregistered', 'Service fee / contract — unregistered', 15, 'unregistered', 0, 'Other', 0],
    ['tds_interest', 'Interest', 15, 'any', 0, 'Other', 0],
    ['tds_dividend', 'Dividend', 5, 'any', 0, 'Other', 0],
  ];
  for (const [id, label, rate, payee, threshold, category, isSlab] of defaults) {
    seed.run(uid, id, label, rate, payee, threshold, category, isSlab, now, now);
  }
}

const ACCOUNT_ID_CACHE = new Map<string, Map<string, string>>();

/** Resolves a seeded account id from its stable system key. */
export function accountIdFor(uid: string, systemKey: string): string {
  let map = ACCOUNT_ID_CACHE.get(uid);
  if (!map) {
    map = new Map();
    const rows = db
      .prepare("SELECT id, system_key FROM accounts WHERE owner_id = ? AND system_key <> ''")
      .all(uid) as unknown as { id: string; system_key: string }[];
    for (const row of rows) map.set(row.system_key, row.id);
    ACCOUNT_ID_CACHE.set(uid, map);
  }
  const id = map.get(systemKey);
  if (!id) throw new Error(`Missing chart-of-accounts entry for system key "${systemKey}".`);
  return id;
}

function clearAccountCache(uid: string): void {
  ACCOUNT_ID_CACHE.delete(uid);
}

// ---- Journal entries ----

export interface JournalLineInput {
  accountId?: string;
  systemKey?: string;
  debit?: number;
  credit?: number;
  partyType?: string;
  partyId?: string;
  narration?: string;
}

export interface NewJournalEntryInput {
  dateAd: string;
  entryType: string;
  sourceType: string;
  sourceId?: string;
  narration?: string;
  lines: JournalLineInput[];
  isReversal?: boolean;
  reversalOf?: string;
}

interface PreparedLine {
  accountId: string;
  debit: number;
  credit: number;
  partyType: string;
  partyId: string;
  narration: string;
}

function nextVoucherNo(uid: string, dateAd: string): string {
  const fiscalYear = fiscalYearStartBs(dateAd) || 0;
  const row = db
    .prepare('SELECT next_number FROM doc_sequences WHERE owner_id = ? AND doc_type = ? AND fiscal_year = ?')
    .get(uid, 'journal', fiscalYear) as unknown as { next_number: number } | undefined;
  const next = row?.next_number ?? 1;
  if (row) {
    db.prepare('UPDATE doc_sequences SET next_number = ? WHERE owner_id = ? AND doc_type = ? AND fiscal_year = ?').run(
      next + 1, uid, 'journal', fiscalYear
    );
  } else {
    db.prepare('INSERT INTO doc_sequences (owner_id, doc_type, fiscal_year, next_number) VALUES (?, ?, ?, ?)').run(
      uid, 'journal', fiscalYear, next + 1
    );
  }
  return `JV-${fiscalYear}-${String(next).padStart(4, '0')}`;
}

/**
 * Inserts a balanced journal entry with its lines. Returns null when every line is zero.
 * Throws when debits and credits differ — a bug in a posting rule, never expected in normal use.
 */
export function createJournalEntry(
  uid: string,
  input: NewJournalEntryInput
): { id: string; voucherNo: string } | null {
  const dateAd = safeIsoDate(input.dateAd);
  const lines: PreparedLine[] = [];
  for (const raw of input.lines ?? []) {
    const debit = round2(Math.max(0, Number(raw.debit) || 0));
    const credit = round2(Math.max(0, Number(raw.credit) || 0));
    if (debit === 0 && credit === 0) continue;
    if (debit < 0 || credit < 0) throw new Error('Journal line amounts cannot be negative.');
    if (debit > 0 && credit > 0) throw new Error('A journal line cannot have both a debit and a credit.');
    const accountId = raw.accountId || (raw.systemKey ? accountIdFor(uid, raw.systemKey) : '');
    if (!accountId) throw new Error('Journal line is missing an account.');
    lines.push({
      accountId,
      debit,
      credit,
      partyType: clampStr(raw.partyType, 20, ''),
      partyId: clampStr(raw.partyId, 120, ''),
      narration: clampStr(raw.narration, 200, ''),
    });
  }
  if (lines.length === 0) return null;

  let totalDebit = 0;
  let totalCredit = 0;
  for (const line of lines) {
    totalDebit = round2(totalDebit + line.debit);
    totalCredit = round2(totalCredit + line.credit);
  }
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(
      `Unbalanced journal entry (${input.entryType} ${input.sourceType}/${input.sourceId}): Dr ${totalDebit} vs Cr ${totalCredit}.`
    );
  }

  const id = makeSafeId('jv');
  const voucherNo = nextVoucherNo(uid, dateAd);
  const dateBs = adToBs(dateAd) || '';
  const fiscalYear = fiscalYearStartBs(dateAd) || 0;
  db.prepare(
    `INSERT INTO journal_entries
       (id, owner_id, fiscal_year, voucher_no, date_ad, date_bs, entry_type, source_type, source_id,
        narration, is_reversal, reversal_of, reversed_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`
  ).run(
    id, uid, fiscalYear, voucherNo, dateAd, dateBs, input.entryType, input.sourceType,
    clampStr(input.sourceId, 128, ''), clampStr(input.narration, 300, ''),
    input.isReversal ? 1 : 0, clampStr(input.reversalOf, 128, ''), nowIso()
  );
  const lineStmt = db.prepare(
    `INSERT INTO journal_lines (owner_id, entry_id, line_no, account_id, debit, credit, party_type, party_id, narration)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  lines.forEach((line, index) => {
    lineStmt.run(uid, id, index + 1, line.accountId, line.debit, line.credit, line.partyType, line.partyId, line.narration);
  });
  if (input.isReversal && input.reversalOf) {
    db.prepare('UPDATE journal_entries SET reversed_by = ? WHERE owner_id = ? AND id = ?').run(id, uid, input.reversalOf);
  }
  return { id, voucherNo };
}

interface EntryRow {
  id: string;
  voucher_no: string;
  date_ad: string;
  entry_type: string;
  source_type: string;
  source_id: string;
  narration: string;
  is_reversal: number;
  reversal_of: string;
  reversed_by: string;
}

interface LineRow {
  account_id: string;
  debit: number;
  credit: number;
  party_type: string;
  party_id: string;
  narration: string;
}

/** Reverses every active (not yet reversed) journal entry for a source document. */
export function reverseEntriesForSource(
  uid: string,
  sourceType: string,
  sourceId: string,
  opts: { entryType: string; dateAd?: string; narration?: string }
): number {
  const entries = db
    .prepare(
      `SELECT * FROM journal_entries
       WHERE owner_id = ? AND source_type = ? AND source_id = ? AND is_reversal = 0 AND reversed_by = ''`
    )
    .all(uid, sourceType, sourceId) as unknown as EntryRow[];
  let count = 0;
  for (const entry of entries) {
    const lines = db
      .prepare(
        `SELECT account_id, debit, credit, party_type, party_id, narration
         FROM journal_lines WHERE owner_id = ? AND entry_id = ? ORDER BY line_no`
      )
      .all(uid, entry.id) as unknown as LineRow[];
    if (lines.length === 0) continue;
    createJournalEntry(uid, {
      dateAd: opts.dateAd ?? entry.date_ad,
      entryType: opts.entryType,
      sourceType,
      sourceId,
      narration: opts.narration ?? `Reversal of ${entry.voucher_no}`,
      isReversal: true,
      reversalOf: entry.id,
      lines: lines.map((line) => ({
        accountId: line.account_id,
        debit: line.credit,
        credit: line.debit,
        partyType: line.party_type,
        partyId: line.party_id,
        narration: line.narration ? `Reversal: ${line.narration}` : 'Reversal',
      })),
    });
    count++;
  }
  return count;
}

/** Deletes all journal entries (and cascaded lines) for a source document. */
export function purgeEntriesForSource(uid: string, sourceType: string, sourceId: string): void {
  db.prepare('DELETE FROM journal_entries WHERE owner_id = ? AND source_type = ? AND source_id = ?').run(
    uid, sourceType, sourceId
  );
}

// ---- Stock moves / weighted-average inventory ----

export interface StockMoveInput {
  productId: string;
  dateAd: string;
  direction: 'in' | 'out';
  qty: number;
  unitCost?: number;
  /** Explicit value (used for reversals). When omitted an out move uses the weighted average. */
  value?: number;
  sourceType: string;
  sourceId?: string;
  narration?: string;
}

export interface StockMoveResult {
  id: string;
  qty: number;
  value: number;
  unitCost: number;
}

let stockMoveSeq = 0;

function nextStockMoveId(): string {
  stockMoveSeq = (stockMoveSeq + 1) % 100000;
  const ts = Date.now().toString(36).padStart(9, '0');
  return `smv_${ts}_${String(stockMoveSeq).padStart(5, '0')}`;
}

/** Current inventory position for a product from its stock moves. */
export function getStockPosition(uid: string, productId: string): { qty: number; value: number } {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'in' THEN qty ELSE -qty END), 0) AS qty,
         COALESCE(SUM(CASE WHEN direction = 'in' THEN value ELSE -value END), 0) AS value
       FROM stock_moves WHERE owner_id = ? AND product_id = ?`
    )
    .get(uid, productId) as unknown as { qty: number; value: number };
  return { qty: round4(row.qty), value: round2(row.value) };
}

/** Recomputes stored running balances for one product (ordered by date, then insertion id). */
export function recomputeStockBalances(uid: string, productId: string): void {
  const moves = db
    .prepare(
      `SELECT id, direction, qty, value FROM stock_moves
       WHERE owner_id = ? AND product_id = ? ORDER BY date_ad, id`
    )
    .all(uid, productId) as unknown as { id: string; direction: string; qty: number; value: number }[];
  let qty = 0;
  let value = 0;
  const update = db.prepare('UPDATE stock_moves SET balance_qty = ?, balance_value = ? WHERE id = ?');
  for (const move of moves) {
    const sign = move.direction === 'in' ? 1 : -1;
    qty = round4(qty + sign * move.qty);
    value = round2(value + sign * move.value);
    update.run(qty, value, move.id);
  }
}

/** Records one stock movement and refreshes the product's running balances. */
export function recordStockMove(uid: string, input: StockMoveInput): StockMoveResult {
  const qty = round4(Math.max(0, Number(input.qty) || 0));
  if (qty <= 0) return { id: '', qty: 0, value: 0, unitCost: 0 };
  const dateAd = safeIsoDate(input.dateAd);
  let value: number;
  let unitCost: number;

  if (input.value !== undefined) {
    value = round2(Math.max(0, Number(input.value) || 0));
    unitCost = round6(value / qty);
  } else if (input.direction === 'in') {
    unitCost = round6(Math.max(0, Number(input.unitCost) || 0));
    value = round2(qty * unitCost);
  } else {
    const position = getStockPosition(uid, input.productId);
    if (position.qty <= 0 || position.value <= 0) {
      value = 0;
      unitCost = 0;
    } else {
      const take = Math.min(qty, position.qty);
      value = take >= position.qty ? round2(position.value) : round2(take * (position.value / position.qty));
      value = Math.max(0, Math.min(value, round2(position.value)));
      unitCost = round6(value / qty);
    }
  }

  const id = nextStockMoveId();
  db.prepare(
    `INSERT INTO stock_moves
       (id, owner_id, product_id, date_ad, date_bs, direction, qty, unit_cost, value,
        source_type, source_id, balance_qty, balance_value, narration, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
  ).run(
    id, uid, input.productId, dateAd, adToBs(dateAd) || '', input.direction, qty, unitCost, value,
    clampStr(input.sourceType, 40, 'manual'), clampStr(input.sourceId, 128, ''),
    clampStr(input.narration, 200, ''), nowIso()
  );
  recomputeStockBalances(uid, input.productId);
  return { id, qty, value, unitCost };
}

/** Deletes all stock moves for a source document and refreshes affected products. */
export function purgeStockMovesForSource(uid: string, sourceType: string, sourceId: string): void {
  const products = db
    .prepare('SELECT DISTINCT product_id FROM stock_moves WHERE owner_id = ? AND source_type = ? AND source_id = ?')
    .all(uid, sourceType, sourceId) as unknown as { product_id: string }[];
  db.prepare('DELETE FROM stock_moves WHERE owner_id = ? AND source_type = ? AND source_id = ?').run(
    uid, sourceType, sourceId
  );
  for (const product of products) recomputeStockBalances(uid, product.product_id);
}

// ---- Settlement helpers (paid / due split) ----

export function saleSettlement(
  status: string,
  totalAmount: number,
  paidInput?: number
): { paidAmount: number; dueAmount: number } {
  const total = round2(Math.max(0, Number(totalAmount) || 0));
  if (status === 'Voided') return { paidAmount: 0, dueAmount: 0 };
  if (status === 'Paid') return { paidAmount: total, dueAmount: 0 };
  const paid = round2(Math.max(0, Math.min(total, Number(paidInput) || 0)));
  return { paidAmount: paid, dueAmount: round2(total - paid) };
}

export function purchaseSettlement(
  status: string,
  paymentStatus: string,
  totalCost: number,
  paidInput?: number
): { paidAmount: number; dueAmount: number } {
  const total = round2(Math.max(0, Number(totalCost) || 0));
  if (status !== 'Received') return { paidAmount: 0, dueAmount: 0 };
  if (paymentStatus === 'Paid') return { paidAmount: total, dueAmount: 0 };
  const paid = round2(Math.max(0, Math.min(total, Number(paidInput) || 0)));
  return { paidAmount: paid, dueAmount: round2(total - paid) };
}

// ---- Posting rules ----

export interface SalePosting {
  id: string;
  invoiceNo: string;
  date: string;
  customerName: string;
  productId: string;
  qty: number;
  totalAmount: number;
  taxAmount: number;
  taxableAmount?: number;
  taxTreatment?: string;
  vatRate?: number;
  vatInclusive?: boolean;
  paymentMethod: string;
  status: string;
  paidAmount: number;
  dueAmount: number;
}

export interface PurchasePosting {
  id: string;
  poNo: string;
  date: string;
  supplierName: string;
  supplierPan?: string;
  supplierInvoiceNo?: string;
  supplierInvoiceDate?: string;
  productId: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  taxableAmount?: number;
  taxTreatment?: string;
  vatRate?: number;
  vatInclusive?: boolean;
  vatAmount?: number;
  inputCreditEligible?: boolean;
  status: string;
  paymentStatus: string;
  paidAmount: number;
  dueAmount: number;
}

export interface ExpensePosting {
  id: string;
  refNo: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  paymentMethod: string;
  tdsSection?: string;
  tdsRate?: number;
  tdsAmount?: number;
  vendorName?: string;
  vendorPan?: string;
  vendorInvoiceNo?: string;
}

function tenderKeyForMethod(method: unknown): string {
  switch (String(method ?? '')) {
    case 'Card':
      return 'card_clearing';
    case 'Bank Transfer':
      return 'bank';
    case 'Digital Wallet':
      return 'wallet_clearing';
    case 'Credit':
      return 'ar';
    default:
      return 'cash';
  }
}

export function deriveTds(
  uid: string,
  dateAd: string,
  category: string,
  amount: number,
  sectionInput?: string,
  vendorPanRegistered?: boolean
): { section: string; rate: number; amount: number } {
  const gross = round2(Math.max(0, Number(amount) || 0));
  const fy = fiscalYearStartBs(dateAd) || 0;
  let section = String(sectionInput || '').trim();
  if (!section) return { section: '', rate: 0, amount: 0 };

  const row = db.prepare(
    `SELECT id, label, rate, payee_type, threshold_amount, is_slab
     FROM tds_sections
     WHERE owner_id = ? AND id = ? AND is_active = 1 AND effective_fy <= ?
     ORDER BY effective_fy DESC LIMIT 1`
  ).get(uid, section, fy) as unknown as
    | { id: string; label: string; rate: number; payee_type: string; threshold_amount: number; is_slab: number }
    | undefined;
  if (!row) return { section: '', rate: 0, amount: 0 };
  if (gross < round2(Number(row.threshold_amount) || 0)) {
    return { section: row.id, rate: 0, amount: 0 };
  }
  if (row.payee_type === 'registered' && vendorPanRegistered === false) return { section: row.id, rate: 0, amount: 0 };
  if (row.payee_type === 'unregistered' && vendorPanRegistered === true) return { section: row.id, rate: 0, amount: 0 };

  let rate = round2(Number(row.rate) || 0);
  if (row.is_slab) {
    const slabs = db.prepare(
      `SELECT from_amount, to_amount, rate FROM tds_slabs
       WHERE owner_id = ? AND section_id = ? AND effective_fy <= ?
       ORDER BY effective_fy DESC, slab_no`
    ).all(uid, row.id, fy) as unknown as Array<{ from_amount: number; to_amount: number; rate: number }>;
    // For slab sections, withhold the sum of each applicable annual slice.
    let withheld = 0;
    for (const slab of slabs) {
      const from = round2(Number(slab.from_amount) || 0);
      const to = Number(slab.to_amount) || 0;
      const slice = Math.max(0, Math.min(gross, to > 0 ? to : gross) - from);
      if (slice > 0) withheld += (slice * (round2(Number(slab.rate) || 0) / 100));
    }
    return { section: row.id, rate, amount: round2(withheld) };
  }
  const tds = round2(gross * rate / 100);
  return { section: row.id, rate, amount: tds };
}

const TENDER_MODES = ['Cash', 'Card', 'Bank Transfer', 'Digital Wallet'];

function safeTenderMode(value: unknown): string {
  const mode = String(value ?? '').trim();
  return TENDER_MODES.includes(mode) ? mode : 'Cash';
}

function salesAccountKey(uid: string, productId: string): string {
  if (productId) {
    const row = db
      .prepare('SELECT tax_treatment FROM products WHERE owner_id = ? AND id = ?')
      .get(uid, productId) as unknown as { tax_treatment: string } | undefined;
    if (row?.tax_treatment === 'zero_rated') return 'sales_zero_rated';
    if (row?.tax_treatment === 'exempt') return 'sales_exempt';
  }
  return 'sales';
}

function expenseAccountKey(category: unknown): string {
  return EXPENSE_ACCOUNT_KEYS[String(category ?? '')] ?? 'exp_other';
}

/** Posts the sale revenue/AR/VAT/COGS journal and records the stock-out move (once). */
export function postSale(uid: string, sale: SalePosting): void {
  if (sale.status === 'Voided') return;
  const total = round2(Math.max(0, Number(sale.totalAmount) || 0));
  const vat = round2(Math.min(Math.max(0, Number(sale.taxAmount) || 0), total));
  const taxable = sale.taxableAmount !== undefined
    ? round2(Math.max(0, Number(sale.taxableAmount) || 0))
    : round2(total - vat);
  const paid = round2(Math.max(0, Math.min(Number(sale.paidAmount) || 0, total)));
  const due = round2(total - paid);

  let cogs = 0;
  if (sale.productId) {
    const existing = db
      .prepare(
        `SELECT value FROM stock_moves
         WHERE owner_id = ? AND product_id = ? AND source_type = 'sale' AND source_id = ?
           AND direction = 'out' ORDER BY id LIMIT 1`
      )
      .get(uid, sale.productId, sale.id) as unknown as { value: number } | undefined;
    if (existing) {
      cogs = round2(existing.value);
    } else {
      cogs = recordStockMove(uid, {
        productId: sale.productId,
        dateAd: sale.date,
        direction: 'out',
        qty: sale.qty,
        sourceType: 'sale',
        sourceId: sale.id,
        narration: `Sale ${sale.invoiceNo}`,
      }).value;
    }
  }

  const lines: JournalLineInput[] = [];
  if (paid > 0) {
    lines.push({
      systemKey: sale.paymentMethod === 'Credit' ? 'cash' : tenderKeyForMethod(sale.paymentMethod),
      debit: paid,
      narration:
        sale.paymentMethod === 'Credit'
          ? 'Credit sale settled immediately'
          : `Received via ${sale.paymentMethod}`,
    });
  }
  if (due > 0) {
    lines.push({
      systemKey: 'ar',
      debit: due,
      partyType: 'customer',
      partyId: sale.customerName,
      narration: `Receivable — ${sale.customerName}`,
    });
  }
  if (taxable > 0) lines.push({ systemKey: salesAccountKey(uid, sale.productId), credit: taxable });
  if (vat > 0) lines.push({ systemKey: 'output_vat', credit: vat });
  if (cogs > 0) {
    lines.push({ systemKey: 'cogs', debit: cogs });
    lines.push({ systemKey: 'inventory', credit: cogs });
  }
  createJournalEntry(uid, {
    dateAd: sale.date,
    entryType: 'sale',
    sourceType: 'sale',
    sourceId: sale.id,
    narration: `Sale ${sale.invoiceNo} — ${sale.customerName}`,
    lines,
  });
}

/** Posts a received purchase (inventory in, AP/cash out) and its stock-in move. */
export function postPurchase(uid: string, purchase: PurchasePosting): void {
  if (purchase.status !== 'Received') return;
  const total = round2(Math.max(0, Number(purchase.totalCost) || 0));
  const vat = round2(Math.max(0, Number(purchase.vatAmount) || 0));
  const taxable = purchase.taxableAmount !== undefined
    ? round2(Math.max(0, Number(purchase.taxableAmount) || 0))
    : round2(Math.max(0, total - vat));
  const eligibleVat = purchase.inputCreditEligible === false ? 0 : vat;
  const inventoryValue = round2(Math.max(0, taxable + (vat - eligibleVat)));
  const paid = round2(Math.max(0, Math.min(Number(purchase.paidAmount) || 0, total)));
  const due = round2(total - paid);

  if (purchase.productId) {
    const existing = db
      .prepare(
        `SELECT id FROM stock_moves
         WHERE owner_id = ? AND product_id = ? AND source_type = 'purchase' AND source_id = ?
           AND direction = 'in' LIMIT 1`
      )
      .get(uid, purchase.productId, purchase.id);
    if (!existing) {
      recordStockMove(uid, {
        productId: purchase.productId,
        dateAd: purchase.date,
        direction: 'in',
        qty: purchase.qty,
        unitCost: purchase.unitCost,
        value: inventoryValue,
        sourceType: 'purchase',
        sourceId: purchase.id,
        narration: `Purchase ${purchase.poNo}`,
      });
    }
  }

  const lines: JournalLineInput[] = [];
  if (inventoryValue > 0) lines.push({ systemKey: 'inventory', debit: inventoryValue });
  if (eligibleVat > 0) lines.push({ systemKey: 'input_vat', debit: eligibleVat });
  if (due > 0) {
    lines.push({
      systemKey: 'ap',
      credit: due,
      partyType: 'supplier',
      partyId: purchase.supplierName,
      narration: `Payable — ${purchase.supplierName}`,
    });
  }
  if (paid > 0) lines.push({ systemKey: 'cash', credit: paid, narration: 'Paid at purchase' });
  createJournalEntry(uid, {
    dateAd: purchase.date,
    entryType: 'purchase',
    sourceType: 'purchase',
    sourceId: purchase.id,
    narration: `Purchase ${purchase.poNo} — ${purchase.supplierName}`,
    lines,
  });
}

/** Posts an expense: debit its category account, credit the tender account. */
export function postExpense(uid: string, expense: ExpensePosting): void {
  const amount = round2(Math.max(0, Number(expense.amount) || 0));
  if (amount <= 0) return;
  const tds = round2(Math.max(0, Math.min(amount, Number(expense.tdsAmount) || 0)));
  const netPaid = round2(amount - tds);
  const lines: JournalLineInput[] = [
    { systemKey: expenseAccountKey(expense.category), debit: amount, narration: expense.description || undefined },
  ];
  if (netPaid > 0) {
    lines.push({
      systemKey: tenderKeyForMethod(expense.paymentMethod),
      credit: netPaid,
      narration: `Paid via ${expense.paymentMethod}`,
    });
  }
  if (tds > 0) {
    lines.push({
      systemKey: 'tds_payable',
      credit: tds,
      partyType: 'vendor',
      partyId: expense.vendorName || '',
      narration: `TDS ${expense.tdsSection || ''} (${expense.tdsRate || 0}%)`,
    });
  }
  createJournalEntry(uid, {
    dateAd: expense.date,
    entryType: 'expense',
    sourceType: 'expense',
    sourceId: expense.id,
    narration: `Expense ${expense.refNo} — ${expense.category}`,
    lines,
  });
}

/** Opening stock for a product: Dr Inventory / Cr Owner's Capital. */
export function recordOpeningStock(
  uid: string,
  input: { productId: string; productName: string; dateAd: string; qty: number; unitCost: number }
): void {
  const qty = round4(input.qty);
  if (qty <= 0) return;
  const move = recordStockMove(uid, {
    productId: input.productId,
    dateAd: input.dateAd,
    direction: 'in',
    qty,
    unitCost: input.unitCost,
    sourceType: 'product_opening',
    sourceId: input.productId,
    narration: `Opening stock — ${input.productName}`,
  });
  if (move.value > 0) {
    createJournalEntry(uid, {
      dateAd: input.dateAd,
      entryType: 'opening',
      sourceType: 'product_opening',
      sourceId: input.productId,
      narration: `Opening stock — ${input.productName} (${qty} × ${round2(input.unitCost)})`,
      lines: [
        { systemKey: 'inventory', debit: move.value },
        { systemKey: 'capital', credit: move.value },
      ],
    });
  }
}

/** Manual stock adjustment (product edits/imports): inventory against owner's capital. */
export function recordStockAdjustment(
  uid: string,
  input: { productId: string; productName: string; dateAd: string; deltaQty: number; unitCost: number }
): void {
  const delta = round4(input.deltaQty);
  if (Math.abs(delta) < 0.0001) return;
  const dateAd = safeIsoDate(input.dateAd);
  if (delta > 0) {
    const move = recordStockMove(uid, {
      productId: input.productId,
      dateAd,
      direction: 'in',
      qty: delta,
      unitCost: input.unitCost,
      sourceType: 'stock_adjustment',
      sourceId: input.productId,
      narration: `Stock adjustment — ${input.productName}`,
    });
    if (move.value > 0) {
      createJournalEntry(uid, {
        dateAd,
        entryType: 'adjustment',
        sourceType: 'stock_adjustment',
        sourceId: input.productId,
        narration: `Stock adjustment — ${input.productName} (+${delta})`,
        lines: [
          { systemKey: 'inventory', debit: move.value },
          { systemKey: 'capital', credit: move.value },
        ],
      });
    }
  } else {
    const move = recordStockMove(uid, {
      productId: input.productId,
      dateAd,
      direction: 'out',
      qty: -delta,
      sourceType: 'stock_adjustment',
      sourceId: input.productId,
      narration: `Stock adjustment — ${input.productName}`,
    });
    if (move.value > 0) {
      createJournalEntry(uid, {
        dateAd,
        entryType: 'adjustment',
        sourceType: 'stock_adjustment',
        sourceId: input.productId,
        narration: `Stock adjustment — ${input.productName} (${delta})`,
        lines: [
          { systemKey: 'capital', debit: move.value },
          { systemKey: 'inventory', credit: move.value },
        ],
      });
    }
  }
}

/** Removes opening/adjustment accounting for a deleted product (history of sales stays). */
export function purgeProductAccounting(uid: string, productId: string): void {
  for (const sourceType of ['product_opening', 'stock_adjustment']) {
    purgeEntriesForSource(uid, sourceType, productId);
    purgeStockMovesForSource(uid, sourceType, productId);
  }
}

// ---- Stock reversal helpers ----

function reverseSaleStock(uid: string, sale: SalePosting): void {
  if (!sale.productId) return;
  const outMoves = db
    .prepare(
      `SELECT qty, value FROM stock_moves
       WHERE owner_id = ? AND product_id = ? AND source_type = 'sale' AND source_id = ?
         AND direction = 'out' ORDER BY id`
    )
    .all(uid, sale.productId, sale.id) as unknown as { qty: number; value: number }[];
  const already = db
    .prepare(
      `SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_moves
       WHERE owner_id = ? AND product_id = ? AND source_type = 'sale' AND source_id = ?
         AND direction = 'in'`
    )
    .get(uid, sale.productId, sale.id) as unknown as { qty: number };
  let remaining = round4(outMoves.reduce((sum, move) => sum + move.qty, 0) - already.qty);
  for (const move of outMoves) {
    if (remaining <= 0.0001) break;
    const take = Math.min(move.qty, remaining);
    const value = move.qty > 0 ? round2((move.value * take) / move.qty) : 0;
    recordStockMove(uid, {
      productId: sale.productId,
      dateAd: sale.date,
      direction: 'in',
      qty: take,
      value,
      sourceType: 'sale',
      sourceId: sale.id,
      narration: `Void sale ${sale.invoiceNo} — restock`,
    });
    remaining = round4(remaining - take);
  }
}

function reversePurchaseStock(uid: string, purchase: PurchasePosting): void {
  if (!purchase.productId) return;
  const inMoves = db
    .prepare(
      `SELECT qty, value FROM stock_moves
       WHERE owner_id = ? AND product_id = ? AND source_type = 'purchase' AND source_id = ?
         AND direction = 'in' ORDER BY id`
    )
    .all(uid, purchase.productId, purchase.id) as unknown as { qty: number; value: number }[];
  const already = db
    .prepare(
      `SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_moves
       WHERE owner_id = ? AND product_id = ? AND source_type = 'purchase' AND source_id = ?
         AND direction = 'out'`
    )
    .get(uid, purchase.productId, purchase.id) as unknown as { qty: number };
  let remaining = round4(inMoves.reduce((sum, move) => sum + move.qty, 0) - already.qty);
  for (const move of inMoves) {
    if (remaining <= 0.0001) break;
    const take = Math.min(move.qty, remaining);
    const value = move.qty > 0 ? round2((move.value * take) / move.qty) : 0;
    recordStockMove(uid, {
      productId: purchase.productId,
      dateAd: purchase.date,
      direction: 'out',
      qty: take,
      value,
      sourceType: 'purchase',
      sourceId: purchase.id,
      narration: `Cancel purchase ${purchase.poNo}`,
    });
    remaining = round4(remaining - take);
  }
}

// ---- Payments (receipts / supplier payments) ----

export interface PaymentInput {
  date?: string;
  amount?: number;
  mode?: string;
  reference?: string;
}

interface SaleRowLite {
  id: string;
  invoice_no: string;
  sku: string;
  product_name: string;
  date: string;
  customer_name: string;
  product_id: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  discount: number;
  tax_amount: number;
  taxable_amount: number | null;
  tax_treatment: string;
  vat_rate: number;
  vat_inclusive: number;
  total_amount: number;
  payment_method: string;
  status: string;
  paid_amount: number;
  due_amount: number;
  created_at: string;
}

interface PurchaseRowLite {
  id: string;
  po_no: string;
  sku: string;
  product_name: string;
  date: string;
  supplier_name: string;
  supplier_pan: string;
  supplier_invoice_no: string;
  supplier_invoice_date: string;
  product_id: string;
  qty: number;
  unit_cost: number;
  total_cost: number;
  taxable_amount: number | null;
  tax_treatment: string;
  vat_rate: number;
  vat_inclusive: number;
  vat_amount: number;
  input_credit_eligible: number;
  status: string;
  payment_status: string;
  paid_amount: number;
  due_amount: number;
  created_at: string;
}

interface ExpenseRowLite {
  id: string;
  ref_no: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  payment_method: string;
  tds_section: string;
  tds_rate: number;
  tds_amount: number;
  vendor_name: string;
  vendor_pan: string;
  vendor_invoice_no: string;
  created_at: string;
}

function salePostingFromRow(row: SaleRowLite): SalePosting {
  return {
    id: row.id,
    invoiceNo: row.invoice_no,
    date: row.date,
    customerName: row.customer_name,
    productId: row.product_id,
    qty: row.qty,
    totalAmount: row.total_amount,
    taxAmount: row.tax_amount,
    taxableAmount: row.taxable_amount ?? Math.max(0, row.total_amount - row.tax_amount),
    taxTreatment: row.tax_treatment || 'taxable',
    vatRate: row.vat_rate,
    vatInclusive: Boolean(row.vat_inclusive),
    paymentMethod: row.payment_method,
    status: row.status,
    paidAmount: row.paid_amount,
    dueAmount: row.due_amount,
  };
}

function purchasePostingFromRow(row: PurchaseRowLite): PurchasePosting {
  return {
    id: row.id,
    poNo: row.po_no,
    date: row.date,
    supplierName: row.supplier_name,
    productId: row.product_id,
    qty: row.qty,
    unitCost: row.unit_cost,
    totalCost: row.total_cost,
    taxableAmount: row.taxable_amount ?? Math.max(0, row.total_cost - (row.vat_amount || 0)),
    taxTreatment: row.tax_treatment || 'taxable',
    vatRate: row.vat_rate,
    vatInclusive: Boolean(row.vat_inclusive),
    vatAmount: row.vat_amount,
    inputCreditEligible: row.input_credit_eligible !== 0,
    status: row.status,
    paymentStatus: row.payment_status,
    paidAmount: row.paid_amount,
    dueAmount: row.due_amount,
  };
}

function expensePostingFromRow(row: ExpenseRowLite): ExpensePosting {
  return {
    id: row.id,
    refNo: row.ref_no,
    date: row.date,
    category: row.category,
    description: row.description,
    amount: row.amount,
    paymentMethod: row.payment_method,
    tdsSection: row.tds_section,
    tdsRate: row.tds_rate,
    tdsAmount: row.tds_amount,
    vendorName: row.vendor_name,
    vendorPan: row.vendor_pan,
    vendorInvoiceNo: row.vendor_invoice_no,
  };
}

function purgePaymentsForSource(uid: string, sourceType: string, sourceId: string): void {
  const rows = db
    .prepare('SELECT id FROM payments WHERE owner_id = ? AND source_type = ? AND source_id = ?')
    .all(uid, sourceType, sourceId) as unknown as { id: string }[];
  for (const row of rows) purgeEntriesForSource(uid, 'payment', row.id);
  db.prepare('DELETE FROM payments WHERE owner_id = ? AND source_type = ? AND source_id = ?').run(
    uid, sourceType, sourceId
  );
}

/** Receipt against a credit sale: Dr tender / Cr AR and updates the sale's paid/due split. */
export function recordSaleReceipt(
  uid: string,
  saleId: string,
  input: PaymentInput
): { paymentId: string; paidAmount: number; dueAmount: number; status: string } {
  ensureLedgerReady(uid);
  return withTx(() => {
    const sale = db
      .prepare('SELECT * FROM sales WHERE id = ? AND owner_id = ?')
      .get(saleId, uid) as unknown as SaleRowLite | undefined;
    if (!sale) throw new HttpError(404, 'Sale not found.');
    if (sale.status === 'Voided') throw new HttpError(409, 'Voided sales cannot receive payments.');
    const due = round2(Math.max(0, Number(sale.due_amount) || 0));
    if (due <= 0.005) throw new HttpError(409, 'This sale is already fully paid.');
    const amount = round2(Math.max(0, Number(input?.amount) || 0));
    if (amount <= 0) throw new HttpError(400, 'Amount must be greater than zero.');
    if (amount > due + 0.005) throw new HttpError(400, `Amount cannot exceed the outstanding balance of ${due}.`);
    const date = safeIsoDate(input?.date);
    const mode = safeTenderMode(input?.mode);
    const reference = clampStr(input?.reference, 60, '');
    const paymentId = makeSafeId('pay');
    const accountKey = tenderKeyForMethod(mode);
    createJournalEntry(uid, {
      dateAd: date,
      entryType: 'receipt',
      sourceType: 'payment',
      sourceId: paymentId,
      narration: `Receipt for ${sale.invoice_no}${reference ? ` — ${reference}` : ''}`,
      lines: [
        { systemKey: accountKey, debit: amount, narration: `Received via ${mode}` },
        {
          systemKey: 'ar',
          credit: amount,
          partyType: 'customer',
          partyId: sale.customer_name,
          narration: `Receivable — ${sale.customer_name}`,
        },
      ],
    });
    db.prepare(
      `INSERT INTO payments
         (id, owner_id, kind, party_type, party_id, date_ad, date_bs, amount, mode, account_id,
          reference, source_type, source_id, created_at)
       VALUES (?, ?, 'receipt', 'customer', ?, ?, ?, ?, ?, ?, ?, 'sale', ?, ?)`
    ).run(
      paymentId, uid, sale.customer_name, date, adToBs(date) || '', amount, mode,
      accountIdFor(uid, accountKey), reference, saleId, nowIso()
    );
    const paidAmount = round2((Number(sale.paid_amount) || 0) + amount);
    const dueAmount = round2(Math.max(0, due - amount));
    const status = dueAmount <= 0.005 ? 'Paid' : 'Partial';
    db.prepare(
      'UPDATE sales SET paid_amount = ?, due_amount = ?, status = ?, updated_at = ? WHERE id = ? AND owner_id = ?'
    ).run(paidAmount, dueAmount, status, nowIso(), saleId, uid);
    return { paymentId, paidAmount, dueAmount, status };
  });
}

/** Payment against a received purchase: Dr AP / Cr tender and updates paid/due split. */
export function recordSupplierPayment(
  uid: string,
  purchaseId: string,
  input: PaymentInput
): { paymentId: string; paidAmount: number; dueAmount: number; paymentStatus: string } {
  ensureLedgerReady(uid);
  return withTx(() => {
    const purchase = db
      .prepare('SELECT * FROM purchases WHERE id = ? AND owner_id = ?')
      .get(purchaseId, uid) as unknown as PurchaseRowLite | undefined;
    if (!purchase) throw new HttpError(404, 'Purchase order not found.');
    if (purchase.status !== 'Received') throw new HttpError(409, 'Only received purchases can be paid.');
    const due = round2(Math.max(0, Number(purchase.due_amount) || 0));
    if (due <= 0.005) throw new HttpError(409, 'This purchase is already fully paid.');
    const amount = round2(Math.max(0, Number(input?.amount) || 0));
    if (amount <= 0) throw new HttpError(400, 'Amount must be greater than zero.');
    if (amount > due + 0.005) throw new HttpError(400, `Amount cannot exceed the outstanding balance of ${due}.`);
    const date = safeIsoDate(input?.date);
    const mode = safeTenderMode(input?.mode);
    const reference = clampStr(input?.reference, 60, '');
    const paymentId = makeSafeId('pay');
    const accountKey = tenderKeyForMethod(mode);
    createJournalEntry(uid, {
      dateAd: date,
      entryType: 'payment',
      sourceType: 'payment',
      sourceId: paymentId,
      narration: `Payment for ${purchase.po_no}${reference ? ` — ${reference}` : ''}`,
      lines: [
        {
          systemKey: 'ap',
          debit: amount,
          partyType: 'supplier',
          partyId: purchase.supplier_name,
          narration: `Payable — ${purchase.supplier_name}`,
        },
        { systemKey: accountKey, credit: amount, narration: `Paid via ${mode}` },
      ],
    });
    db.prepare(
      `INSERT INTO payments
         (id, owner_id, kind, party_type, party_id, date_ad, date_bs, amount, mode, account_id,
          reference, source_type, source_id, created_at)
       VALUES (?, ?, 'payment', 'supplier', ?, ?, ?, ?, ?, ?, ?, 'purchase', ?, ?)`
    ).run(
      paymentId, uid, purchase.supplier_name, date, adToBs(date) || '', amount, mode,
      accountIdFor(uid, accountKey), reference, purchaseId, nowIso()
    );
    const paidAmount = round2((Number(purchase.paid_amount) || 0) + amount);
    const dueAmount = round2(Math.max(0, due - amount));
    const paymentStatus = dueAmount <= 0.005 ? 'Paid' : 'Partial';
    db.prepare(
      'UPDATE purchases SET paid_amount = ?, due_amount = ?, payment_status = ?, updated_at = ? WHERE id = ? AND owner_id = ?'
    ).run(paidAmount, dueAmount, paymentStatus, nowIso(), purchaseId, uid);
    return { paymentId, paidAmount, dueAmount, paymentStatus };
  });
}

// ---- Phase 3: credit/debit notes and tax payments ----

function nextTaxNoteNo(uid: string, dateAd: string, docType: 'credit_note' | 'debit_note', prefix: string): string {
  const fy = fiscalYearStartBs(dateAd) || 0;
  const row = db
    .prepare('SELECT next_number FROM doc_sequences WHERE owner_id = ? AND doc_type = ? AND fiscal_year = ?')
    .get(uid, docType, fy) as unknown as { next_number: number } | undefined;
  const next = row?.next_number ?? 1;
  if (row) {
    db.prepare('UPDATE doc_sequences SET next_number = ? WHERE owner_id = ? AND doc_type = ? AND fiscal_year = ?')
      .run(next + 1, uid, docType, fy);
  } else {
    db.prepare('INSERT INTO doc_sequences (owner_id, doc_type, fiscal_year, next_number) VALUES (?, ?, ?, ?)')
      .run(uid, docType, fy, next + 1);
  }
  return `${prefix}-${fy}-${String(next).padStart(4, '0')}`;
}

export function createCreditNote(
  uid: string,
  input: { saleId: string; qty: number; date?: string; reason?: string; refundMode?: string }
): { id: string; noteNo: string } {
  ensureLedgerReady(uid);
  return withTx(() => {
    const sale = db.prepare('SELECT * FROM sales WHERE owner_id = ? AND id = ?').get(uid, input.saleId) as unknown as
      | (SaleRowLite & { taxable_amount: number | null; tax_treatment: string; vat_rate: number; vat_inclusive: number })
      | undefined;
    if (!sale) throw new HttpError(404, 'Sale not found.');
    if (sale.status === 'Voided') throw new HttpError(409, 'Voided sales cannot be returned.');
    const qty = round2(Math.max(0.01, Number(input.qty) || 0));
    if (qty > round2(sale.qty) + 0.0001) throw new HttpError(400, 'Return quantity cannot exceed the original invoice quantity.');
    const already = db.prepare('SELECT COALESCE(SUM(qty), 0) AS qty FROM credit_notes WHERE owner_id = ? AND sale_id = ?')
      .get(uid, sale.id) as unknown as { qty: number };
    if (qty + round2(already.qty) > round2(sale.qty) + 0.0001) throw new HttpError(400, 'Credit note quantity exceeds the returnable invoice quantity.');
    const ratio = round6(qty / Math.max(0.0001, sale.qty));
    const taxable = round2((sale.taxable_amount ?? Math.max(0, sale.total_amount - sale.tax_amount)) * ratio);
    const vat = round2(sale.tax_amount * ratio);
    const total = round2(taxable + vat);
    const date = safeIsoDate(input.date);
    const noteNo = nextTaxNoteNo(uid, date, 'credit_note', 'CN');
    const id = makeSafeId('cn');

    const existingOut = db.prepare(
      `SELECT COALESCE(SUM(value), 0) AS value FROM stock_moves
       WHERE owner_id = ? AND product_id = ? AND source_type = 'sale' AND source_id = ? AND direction = 'out'`
    ).get(uid, sale.product_id, sale.id) as unknown as { value: number };
    const existingOutQty = db.prepare(
      `SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_moves
       WHERE owner_id = ? AND product_id = ? AND source_type = 'sale' AND source_id = ? AND direction = 'out'`
    ).get(uid, sale.product_id, sale.id) as unknown as { qty: number };
    const cogs = round2(existingOutQty.qty > 0 ? existingOut.value * ratio : 0);

    const refundMode = safeTenderMode(input.refundMode);
    const unpaid = round2(Math.max(0, Number(sale.due_amount) || 0));
    // If the original invoice is fully paid, a credit note without further refund
    // instructions reduces the receivable only; refund remains 0 here unless this is
    // integrated with a later tender refund in the UI.
    const refund = unpaid <= 0.005 ? 0 : 0;

    db.prepare(
      `INSERT INTO credit_notes
       (id, owner_id, note_no, date, date_bs, sale_id, original_invoice_no, customer_name,
        product_id, sku, product_name, qty, tax_treatment, vat_rate, taxable_amount, vat_amount,
        total_amount, cogs_amount, reason, refund_amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, uid, noteNo, date, adToBs(date) || '', sale.id, sale.invoice_no, sale.customer_name,
      sale.product_id, sale.sku, sale.product_name, qty, sale.tax_treatment || 'taxable', sale.vat_rate || 0,
      taxable, vat, total, cogs, clampStr(input.reason, 300, 'Sales return'), refund, nowIso()
    );

    const lines: JournalLineInput[] = [];
    if (taxable > 0) lines.push({ systemKey: 'sales_returns', debit: taxable, narration: `Credit note ${noteNo}` });
    if (vat > 0) lines.push({ systemKey: 'output_vat', debit: vat, narration: `VAT reversal ${noteNo}` });
    if (refund > 0) {
      lines.push({ systemKey: tenderKeyForMethod(refundMode), credit: refund, narration: `Refund via ${refundMode}` });
    }
    const arCredit = round2(total - refund);
    if (arCredit > 0) lines.push({ systemKey: 'ar', credit: arCredit, partyType: 'customer', partyId: sale.customer_name, narration: `Credit note ${noteNo}` });
    if (cogs > 0) {
      lines.push({ systemKey: 'inventory', debit: cogs });
      lines.push({ systemKey: 'cogs', credit: cogs });
    }
    createJournalEntry(uid, {
      dateAd: date, entryType: 'sale_return', sourceType: 'sale_return', sourceId: id,
      narration: `Credit note ${noteNo} — ${sale.invoice_no}`, lines,
    });
    if (sale.product_id && qty > 0) {
      recordStockMove(uid, {
        productId: sale.product_id, dateAd: date, direction: 'in', qty,
        value: cogs, sourceType: 'sale_return', sourceId: id, narration: `Credit note ${noteNo}`,
      });
    }
    db.prepare('UPDATE sales SET credited_amount = COALESCE(credited_amount, 0) + ? WHERE owner_id = ? AND id = ?')
      .run(total, uid, sale.id);
    return { id, noteNo };
  });
}

export function createDebitNote(
  uid: string,
  input: { purchaseId: string; qty: number; date?: string; reason?: string; refundMode?: string }
): { id: string; noteNo: string } {
  ensureLedgerReady(uid);
  return withTx(() => {
    const purchase = db.prepare('SELECT * FROM purchases WHERE owner_id = ? AND id = ?').get(uid, input.purchaseId) as unknown as
      | (PurchaseRowLite & { taxable_amount: number | null; tax_treatment: string; vat_rate: number; vat_inclusive: number; vat_amount: number; input_credit_eligible: number })
      | undefined;
    if (!purchase) throw new HttpError(404, 'Purchase not found.');
    if (purchase.status !== 'Received') throw new HttpError(409, 'Only received purchases can be returned.');
    const qty = round2(Math.max(0.01, Number(input.qty) || 0));
    if (qty > round2(purchase.qty) + 0.0001) throw new HttpError(400, 'Return quantity cannot exceed the original purchase quantity.');
    const already = db.prepare('SELECT COALESCE(SUM(qty), 0) AS qty FROM debit_notes WHERE owner_id = ? AND purchase_id = ?')
      .get(uid, purchase.id) as unknown as { qty: number };
    if (qty + round2(already.qty) > round2(purchase.qty) + 0.0001) throw new HttpError(400, 'Debit note quantity exceeds the returnable purchase quantity.');
    const ratio = round6(qty / Math.max(0.0001, purchase.qty));
    const taxable = round2((purchase.taxable_amount ?? Math.max(0, purchase.total_cost - (purchase.vat_amount || 0))) * ratio);
    const vat = round2((purchase.vat_amount || 0) * ratio);
    const total = round2(taxable + vat);
    const eligible = purchase.input_credit_eligible !== 0;
    const inventoryAmount = round2(taxable + (eligible ? 0 : vat));
    const date = safeIsoDate(input.date);
    const noteNo = nextTaxNoteNo(uid, date, 'debit_note', 'DN');
    const id = makeSafeId('dn');

    db.prepare(
      `INSERT INTO debit_notes
       (id, owner_id, note_no, date, date_bs, purchase_id, original_po_no, supplier_name,
        product_id, sku, product_name, qty, tax_treatment, vat_rate, taxable_amount, vat_amount,
        total_amount, inventory_amount, input_credit_eligible, reason, refund_amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, uid, noteNo, date, adToBs(date) || '', purchase.id, purchase.po_no, purchase.supplier_name,
      purchase.product_id, purchase.sku, purchase.product_name, qty, purchase.tax_treatment || 'taxable', purchase.vat_rate || 0,
      taxable, vat, total, inventoryAmount, eligible ? 1 : 0, clampStr(input.reason, 300, 'Purchase return'), 0, nowIso()
    );

    const lines: JournalLineInput[] = [];
    if (total > 0) lines.push({ systemKey: 'ap', debit: total, partyType: 'supplier', partyId: purchase.supplier_name, narration: `Debit note ${noteNo}` });
    if (inventoryAmount > 0) lines.push({ systemKey: 'inventory', credit: inventoryAmount, narration: `Inventory return ${noteNo}` });
    if (eligible && vat > 0) lines.push({ systemKey: 'input_vat', credit: vat, narration: `Input VAT reversal ${noteNo}` });
    createJournalEntry(uid, {
      dateAd: date, entryType: 'purchase_return', sourceType: 'purchase_return', sourceId: id,
      narration: `Debit note ${noteNo} — ${purchase.po_no}`, lines,
    });
    if (purchase.product_id && qty > 0) {
      recordStockMove(uid, {
        productId: purchase.product_id, dateAd: date, direction: 'out', qty,
        value: inventoryAmount, sourceType: 'purchase_return', sourceId: id, narration: `Debit note ${noteNo}`,
      });
    }
    db.prepare('UPDATE purchases SET debited_amount = COALESCE(debited_amount, 0) + ? WHERE owner_id = ? AND id = ?')
      .run(total, uid, purchase.id);
    return { id, noteNo };
  });
}

export function recordTaxPayment(
  uid: string,
  input: { kind: string; date?: string; amount: number; mode?: string; reference?: string }
): { id: string } {
  ensureLedgerReady(uid);
  return withTx(() => {
    const kind = input.kind === 'tds' ? 'tds' : input.kind === 'vat' ? 'vat' : '';
    if (!kind) throw new HttpError(400, 'Tax payment kind must be vat or tds.');
    const amount = round2(Math.max(0.01, Number(input.amount) || 0));
    if (amount <= 0) throw new HttpError(400, 'Tax payment amount must be greater than zero.');
    const date = safeIsoDate(input.date);
    const mode = safeTenderMode(input.mode);
    const reference = clampStr(input.reference, 60, '');
    const id = makeSafeId('tax');
    const accountKey = kind === 'vat' ? 'output_vat' : 'tds_payable';
    createJournalEntry(uid, {
      dateAd: date, entryType: 'tax_payment', sourceType: 'tax_payment', sourceId: id,
      narration: `${kind.toUpperCase()} payment${reference ? ` — ${reference}` : ''}`,
      lines: [
        { systemKey: accountKey, debit: amount, narration: `${kind.toUpperCase()} deposited` },
        { systemKey: tenderKeyForMethod(mode), credit: amount, narration: `Paid via ${mode}` },
      ],
    });
    db.prepare(
      `INSERT INTO tax_payments
       (id, owner_id, kind, date_ad, date_bs, amount, mode, account_id, reference, fiscal_year, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, uid, kind, date, adToBs(date) || '', amount, mode, accountIdFor(uid, tenderKeyForMethod(mode)), reference, fiscalYearStartBs(date) || 0, nowIso());
    return { id };
  });
}

// ---- Manual journal entries ----

export function createManualJournalEntry(
  uid: string,
  input: {
    date?: string;
    narration?: string;
    lines?: { accountId?: string; debit?: number; credit?: number; narration?: string }[];
  }
): { id: string; voucherNo: string } {
  ensureLedgerReady(uid);
  const rawLines = Array.isArray(input?.lines) ? input.lines : [];
  if (rawLines.length < 2) throw new HttpError(400, 'A journal entry needs at least two lines.');
  let totalDebit = 0;
  let totalCredit = 0;
  const lines: JournalLineInput[] = [];
  for (const raw of rawLines) {
    const accountId = String(raw?.accountId ?? '').trim();
    const account = db
      .prepare('SELECT id, is_active FROM accounts WHERE owner_id = ? AND id = ?')
      .get(uid, accountId) as unknown as { id: string; is_active: number } | undefined;
    if (!account) throw new HttpError(400, 'Account not found.');
    if (!account.is_active) throw new HttpError(400, 'Account is inactive.');
    const debit = round2(Math.max(0, Number(raw?.debit) || 0));
    const credit = round2(Math.max(0, Number(raw?.credit) || 0));
    if (debit > 0 && credit > 0) throw new HttpError(400, 'A line cannot have both debit and credit amounts.');
    if (debit === 0 && credit === 0) throw new HttpError(400, 'Every line needs a debit or credit amount.');
    totalDebit = round2(totalDebit + debit);
    totalCredit = round2(totalCredit + credit);
    lines.push({ accountId, debit, credit, narration: clampStr(raw?.narration, 200, '') });
  }
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new HttpError(400, 'Journal entry must balance (debits = credits).');
  }
  const dateAd = safeIsoDate(input?.date);
  const result = createJournalEntry(uid, {
    dateAd,
    entryType: 'manual',
    sourceType: 'manual',
    sourceId: '',
    narration: clampStr(input?.narration, 300, 'Manual journal entry'),
    lines,
  });
  if (!result) throw new HttpError(400, 'Journal entry has no amounts.');
  return result;
}

// ---- Ledger bootstrap / opening backfill ----

interface ProductRowLite {
  id: string;
  name: string;
  sku: string;
  cost_price: number;
  stock_qty: number;
  created_at: string;
}

/**
 * Seeds the chart of accounts and (once per shop) backfills opening balances and
 * journal entries for data that existed before Phase 2. Safe to call on every request.
 */
export function ensureLedgerReady(uid: string): void {
  seedAccounts(uid);
  seedTdsSections(uid);
  const ready = db.prepare('SELECT backfilled_at FROM ledger_state WHERE owner_id = ?').get(uid);
  if (ready) return;
  withTx(() => {
    const again = db.prepare('SELECT backfilled_at FROM ledger_state WHERE owner_id = ?').get(uid);
    if (again) return;
    backfillOwner(uid);
    db.prepare('INSERT INTO ledger_state (owner_id, backfilled_at) VALUES (?, ?)').run(uid, nowIso());
  });
}

function backfillOwner(uid: string): void {
  const products = db
    .prepare('SELECT * FROM products WHERE owner_id = ? ORDER BY sku')
    .all(uid) as unknown as ProductRowLite[];
  const sales = db
    .prepare('SELECT * FROM sales WHERE owner_id = ? ORDER BY date, created_at, id')
    .all(uid) as unknown as SaleRowLite[];
  const purchases = db
    .prepare('SELECT * FROM purchases WHERE owner_id = ? ORDER BY date, created_at, id')
    .all(uid) as unknown as PurchaseRowLite[];
  const expenses = db
    .prepare('SELECT * FROM expenses WHERE owner_id = ? ORDER BY date, created_at, id')
    .all(uid) as unknown as ExpenseRowLite[];
  const activeSales = sales.filter((sale) => sale.status !== 'Voided');
  const receivedPurchases = purchases.filter((purchase) => purchase.status === 'Received');

  // Normalise paid/due split for legacy rows.
  const updateSale = db.prepare('UPDATE sales SET paid_amount = ?, due_amount = ? WHERE owner_id = ? AND id = ?');
  for (const sale of sales) {
    const split = saleSettlement(sale.status, sale.total_amount, sale.paid_amount);
    updateSale.run(split.paidAmount, split.dueAmount, uid, sale.id);
    sale.paid_amount = split.paidAmount;
    sale.due_amount = split.dueAmount;
  }
  const updatePurchase = db.prepare(
    'UPDATE purchases SET paid_amount = ?, due_amount = ? WHERE owner_id = ? AND id = ?'
  );
  for (const purchase of purchases) {
    const split = purchaseSettlement(
      purchase.status, purchase.payment_status, purchase.total_cost, purchase.paid_amount
    );
    updatePurchase.run(split.paidAmount, split.dueAmount, uid, purchase.id);
    purchase.paid_amount = split.paidAmount;
    purchase.due_amount = split.dueAmount;
  }

  // Opening stock = current stock + units sold - units received, at current cost price.
  const soldQty = new Map<string, number>();
  for (const sale of activeSales) {
    if (!sale.product_id) continue;
    soldQty.set(sale.product_id, round4((soldQty.get(sale.product_id) ?? 0) + sale.qty));
  }
  const receivedQty = new Map<string, number>();
  for (const purchase of receivedPurchases) {
    if (!purchase.product_id) continue;
    receivedQty.set(purchase.product_id, round4((receivedQty.get(purchase.product_id) ?? 0) + purchase.qty));
  }

  const dateCandidates: string[] = [];
  const pushDate = (value?: string | null) => {
    const date = String(value ?? '').slice(0, 10);
    if (ISO_RE.test(date)) dateCandidates.push(date);
  };
  const shop = db.prepare('SELECT created_at FROM shops WHERE owner_id = ?').get(uid) as unknown as
    | { created_at: string }
    | undefined;
  pushDate(shop?.created_at);
  for (const product of products) pushDate(product.created_at);
  for (const sale of sales) pushDate(sale.date);
  for (const purchase of purchases) pushDate(purchase.date);
  for (const expense of expenses) pushDate(expense.date);
  dateCandidates.sort();
  const openingDate = dateCandidates[0] ?? todayIso();

  for (const product of products) {
    const openingQty = round4(
      (Number(product.stock_qty) || 0) + (soldQty.get(product.id) ?? 0) - (receivedQty.get(product.id) ?? 0)
    );
    if (openingQty > 0.0001) {
      recordOpeningStock(uid, {
        productId: product.id,
        productName: product.name,
        dateAd: openingDate,
        qty: openingQty,
        unitCost: Number(product.cost_price) || 0,
      });
    }
  }

  // Replay existing documents in chronological order so COGS follows weighted average.
  type Event =
    | { kind: 'sale'; date: string; createdAt: string; id: string; sale: SaleRowLite }
    | { kind: 'purchase'; date: string; createdAt: string; id: string; purchase: PurchaseRowLite }
    | { kind: 'expense'; date: string; createdAt: string; id: string; expense: ExpenseRowLite };
  const events: Event[] = [
    ...activeSales.map((sale): Event => ({ kind: 'sale', date: sale.date, createdAt: sale.created_at, id: sale.id, sale })),
    ...receivedPurchases.map(
      (purchase): Event => ({ kind: 'purchase', date: purchase.date, createdAt: purchase.created_at, id: purchase.id, purchase })
    ),
    ...expenses.map(
      (expense): Event => ({ kind: 'expense', date: expense.date, createdAt: expense.created_at, id: expense.id, expense })
    ),
  ].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      String(a.createdAt).localeCompare(String(b.createdAt)) ||
      a.id.localeCompare(b.id)
  );
  for (const event of events) {
    if (event.kind === 'sale') postSale(uid, salePostingFromRow(event.sale));
    else if (event.kind === 'purchase') postPurchase(uid, purchasePostingFromRow(event.purchase));
    else postExpense(uid, expensePostingFromRow(event.expense));
  }
}

// ---- Hooks used by erpRepo (all called inside the caller's transaction) ----

export function handleSaleCreated(uid: string, sale: SalePosting): void {
  postSale(uid, sale);
}

export function handleSaleStatusChanged(uid: string, before: SalePosting, after: SalePosting): void {
  if (after.status === 'Voided') {
    purgePaymentsForSource(uid, 'sale', after.id);
    reverseEntriesForSource(uid, 'sale', after.id, {
      entryType: 'sale_void',
      dateAd: before.date,
      narration: `Void sale ${before.invoiceNo}`,
    });
    reverseSaleStock(uid, before);
    return;
  }
  if (before.status === 'Voided') return;
  purgePaymentsForSource(uid, 'sale', after.id);
  reverseEntriesForSource(uid, 'sale', after.id, {
    entryType: 'sale_adjustment',
    dateAd: before.date,
    narration: `Reclassify sale ${before.invoiceNo}`,
  });
  postSale(uid, after);
}

export function handleSaleDeleted(uid: string, sale: SalePosting): void {
  purgePaymentsForSource(uid, 'sale', sale.id);
  purgeEntriesForSource(uid, 'sale', sale.id);
  purgeStockMovesForSource(uid, 'sale', sale.id);
}

export function handlePurchaseCreated(uid: string, purchase: PurchasePosting): void {
  postPurchase(uid, purchase);
}

export function handlePurchaseStatusChanged(uid: string, before: PurchasePosting, after: PurchasePosting): void {
  if (before.status === 'Received' && after.status !== 'Received') {
    purgePaymentsForSource(uid, 'purchase', after.id);
    reverseEntriesForSource(uid, 'purchase', after.id, {
      entryType: after.status === 'Cancelled' ? 'purchase_cancel' : 'purchase_adjustment',
      dateAd: before.date,
      narration:
        after.status === 'Cancelled'
          ? `Cancel purchase ${before.poNo}`
          : `Reclassify purchase ${before.poNo}`,
    });
    reversePurchaseStock(uid, before);
    return;
  }
  if (after.status === 'Received') {
    if (before.status === 'Received') {
      purgePaymentsForSource(uid, 'purchase', after.id);
      reverseEntriesForSource(uid, 'purchase', after.id, {
        entryType: 'purchase_adjustment',
        dateAd: before.date,
        narration: `Reclassify purchase ${before.poNo}`,
      });
    }
    postPurchase(uid, after);
  }
}

export function handlePurchaseDeleted(uid: string, purchase: PurchasePosting): void {
  purgePaymentsForSource(uid, 'purchase', purchase.id);
  purgeEntriesForSource(uid, 'purchase', purchase.id);
  purgeStockMovesForSource(uid, 'purchase', purchase.id);
}

export function handleExpenseSaved(uid: string, expense: ExpensePosting): void {
  purgeEntriesForSource(uid, 'expense', expense.id);
  postExpense(uid, expense);
}

export function handleExpenseDeleted(uid: string, expenseId: string): void {
  purgeEntriesForSource(uid, 'expense', expenseId);
}

// ---- Sample-data seed accounting sync ----

const SEED_PRODUCT_IDS = ['prd_demo_1', 'prd_demo_2', 'prd_demo_3', 'prd_demo_4'];
const SEED_DOC_IDS = ['sal_demo_1', 'sal_demo_2', 'pur_demo_1', 'exp_demo_1'];

/**
 * Rebuilds accounting for the fixed-id demo rows after `seedSampleRetailData` upserts them.
 * Idempotent: removes prior demo entries/moves, then re-posts opening stock and documents.
 */
export function syncSeedSampleAccounting(uid: string): void {
  const ids = [...SEED_PRODUCT_IDS, ...SEED_DOC_IDS];
  const placeholders = ids.map(() => '?').join(', ');
  const affected = db
    .prepare(`SELECT DISTINCT product_id FROM stock_moves WHERE owner_id = ? AND source_id IN (${placeholders})`)
    .all(uid, ...ids) as unknown as { product_id: string }[];
  db.prepare(`DELETE FROM payments WHERE owner_id = ? AND source_id IN (${placeholders})`).run(uid, ...ids);
  db.prepare(`DELETE FROM journal_entries WHERE owner_id = ? AND source_id IN (${placeholders})`).run(uid, ...ids);
  db.prepare(`DELETE FROM stock_moves WHERE owner_id = ? AND source_id IN (${placeholders})`).run(uid, ...ids);
  const touched = new Set<string>(affected.map((row) => row.product_id));
  for (const productId of SEED_PRODUCT_IDS) touched.add(productId);
  for (const productId of touched) recomputeStockBalances(uid, productId);

  // Demo product stockQty is the CURRENT on-hand quantity (the demo sales already happened),
  // so opening stock is reconstructed as current stock + units sold − units received (same
  // math as legacy backfill) to keep the stock ledger ending equal to the product master.
  const sales = db
    .prepare("SELECT * FROM sales WHERE owner_id = ? AND id IN ('sal_demo_1', 'sal_demo_2') ORDER BY date, id")
    .all(uid) as unknown as SaleRowLite[];
  const purchase = db
    .prepare("SELECT * FROM purchases WHERE owner_id = ? AND id = 'pur_demo_1'")
    .get(uid) as unknown as PurchaseRowLite | undefined;
  const openingDelta = new Map<string, number>();
  for (const sale of sales) {
    if (sale.status === 'Voided') continue;
    openingDelta.set(sale.product_id, (openingDelta.get(sale.product_id) ?? 0) + Number(sale.qty));
  }
  if (purchase && purchase.status === 'Received') {
    openingDelta.set(purchase.product_id, (openingDelta.get(purchase.product_id) ?? 0) - Number(purchase.qty));
  }

  const openingDate = daysAgoIso(3);
  for (const productId of SEED_PRODUCT_IDS) {
    const product = db
      .prepare('SELECT * FROM products WHERE owner_id = ? AND id = ?')
      .get(uid, productId) as unknown as ProductRowLite | undefined;
    if (!product) continue;
    const openingQty = Math.max(0, Math.round((Number(product.stock_qty) + (openingDelta.get(productId) ?? 0)) * 10000) / 10000);
    if (openingQty > 0) {
      recordOpeningStock(uid, {
        productId,
        productName: product.name,
        dateAd: openingDate,
        qty: openingQty,
        unitCost: Number(product.cost_price) || 0,
      });
    }
  }

  for (const sale of sales) postSale(uid, salePostingFromRow(sale));
  if (purchase) postPurchase(uid, purchasePostingFromRow(purchase));
  const expense = db
    .prepare("SELECT * FROM expenses WHERE owner_id = ? AND id = 'exp_demo_1'")
    .get(uid) as unknown as ExpenseRowLite | undefined;
  if (expense) postExpense(uid, expensePostingFromRow(expense));
}
