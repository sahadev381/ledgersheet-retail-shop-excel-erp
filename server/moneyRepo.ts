import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import {
  accountIdFor,
  createManualJournalEntry,
  recordSaleReceipt,
  recordSupplierPayment,
} from './accountingRepo.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { MoneyAccount, MoneyAccountKind, MoneyMovement, MoneyMovementKind } from '../src/types/erp.ts';

// ---- Phase 5g: named money accounts (Cash & Banks) + party payments ----
// Named accounts are a sub-ledger over GL tender accounts (cash/bank/wallet/
// card clearing). Every movement posts a balanced GL journal (reusing the
// invoice-linked receipt/payment functions where an invoice is involved), so
// trial-balance and AR/AP invariants are preserved. Balances = opening +
// recorded movements; direct counter-sale tender cash sits in GL cash totals
// (see Accounting) rather than a named account until recorded as a payment.

const KIND_TO_GL: Record<MoneyAccountKind, string> = {
  cash: 'cash',
  bank: 'bank',
  wallet: 'wallet_clearing',
  card: 'card_clearing',
};

const KIND_TO_MODE: Record<MoneyAccountKind, string> = {
  cash: 'Cash',
  bank: 'Bank Transfer',
  wallet: 'Digital Wallet',
  card: 'Card',
};

interface MoneyAccountRow {
  id: string;
  name: string;
  kind: string;
  opening_balance: number;
}

interface MoneyMovementRow {
  id: string;
  kind: string;
  account_id: string;
  counter_account_id: string;
  amount: number;
  date_ad: string;
  party_name: string;
  sale_id: string;
  purchase_id: string;
  reference: string;
  notes: string;
  created_at: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function safeKind(val: unknown): MoneyAccountKind {
  return val === 'bank' || val === 'wallet' || val === 'card' ? val : 'cash';
}

const DEFAULT_ACCOUNTS: { name: string; kind: MoneyAccountKind }[] = [
  { name: 'Cash in Hand', kind: 'cash' },
  { name: 'Bank Account', kind: 'bank' },
  { name: 'eSewa', kind: 'wallet' },
  { name: 'Khalti', kind: 'wallet' },
  { name: 'Fonepay', kind: 'bank' },
];

export function ensureDefaultMoneyAccounts(uid: string): void {
  const count = db.prepare('SELECT COUNT(*) AS c FROM money_accounts WHERE owner_id = ?').get(uid) as unknown as { c: number };
  if (count.c > 0) return;
  const now = nowIso();
  withTx(() => {
    for (const a of DEFAULT_ACCOUNTS) {
      db.prepare('INSERT INTO money_accounts (id, owner_id, name, kind, opening_balance, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
        .run(makeSafeId('mac'), uid, a.name, a.kind, now, now);
    }
  });
}

function movementDelta(kind: string, accountId: string, row: MoneyMovementRow): number {
  if (row.account_id === accountId) {
    if (kind === 'in' || kind === 'other_in' || kind === 'transfer_in') return row.amount;
    if (kind === 'out' || kind === 'other_out' || kind === 'transfer_out') return -row.amount;
  }
  return 0;
}

export function listMoneyAccounts(uid: string): MoneyAccount[] {
  ensureDefaultMoneyAccounts(uid);
  const accounts = db
    .prepare('SELECT id, name, kind, opening_balance FROM money_accounts WHERE owner_id = ? ORDER BY created_at ASC')
    .all(uid) as unknown as MoneyAccountRow[];
  const movements = db
    .prepare('SELECT * FROM money_movements WHERE owner_id = ?')
    .all(uid) as unknown as MoneyMovementRow[];
  return accounts.map((a) => {
    const delta = movements.reduce((sum, m) => sum + movementDelta(m.kind, a.id, m), 0);
    return {
      id: a.id,
      name: a.name,
      kind: safeKind(a.kind),
      openingBalance: a.opening_balance,
      balance: round2(a.opening_balance + delta),
    };
  });
}

export function createMoneyAccount(
  uid: string,
  input: { name?: string; kind?: string; openingBalance?: number }
): MoneyAccount {
  ensureDefaultMoneyAccounts(uid);
  const name = clampStr(input?.name, 80);
  if (!name) throw new HttpError(400, 'Account name is required.');
  const kind = safeKind(input?.kind);
  const openingBalance = round2(Number(input?.openingBalance) || 0);
  const id = makeSafeId('mac');
  const now = nowIso();
  db.prepare('INSERT INTO money_accounts (id, owner_id, name, kind, opening_balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, uid, name, kind, openingBalance, now, now);
  return { id, name, kind, openingBalance, balance: openingBalance };
}

function getAccount(uid: string, accountId: string): MoneyAccountRow {
  const row = db.prepare('SELECT id, name, kind, opening_balance FROM money_accounts WHERE owner_id = ? AND id = ?')
    .get(uid, accountId) as unknown as MoneyAccountRow | undefined;
  if (!row) throw new HttpError(404, 'Money account not found.');
  return row;
}

function rowToMovement(r: MoneyMovementRow): MoneyMovement {
  return {
    id: r.id,
    kind: r.kind as MoneyMovementKind,
    accountId: r.account_id,
    counterAccountId: r.counter_account_id,
    amount: r.amount,
    date: r.date_ad,
    partyName: r.party_name,
    saleId: r.sale_id,
    purchaseId: r.purchase_id,
    reference: r.reference,
    notes: r.notes,
    createdAt: r.created_at,
  };
}

export function listMoneyMovements(uid: string, limit = 200): MoneyMovement[] {
  const rows = db
    .prepare('SELECT * FROM money_movements WHERE owner_id = ? ORDER BY date_ad DESC, created_at DESC LIMIT ?')
    .all(uid, Math.min(500, Math.max(1, Math.round(limit) || 200))) as unknown as MoneyMovementRow[];
  return rows.map(rowToMovement);
}

function insertMovement(
  uid: string,
  m: {
    kind: MoneyMovementKind; accountId: string; counterAccountId?: string; amount: number;
    date: string; partyName?: string; saleId?: string; purchaseId?: string; reference?: string; notes?: string;
  }
): string {
  const id = makeSafeId('mov');
  db.prepare(
    `INSERT INTO money_movements (id, owner_id, kind, account_id, counter_account_id, amount, date_ad, party_name, sale_id, purchase_id, reference, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, uid, m.kind, m.accountId, m.counterAccountId ?? '', round2(m.amount), m.date,
    clampStr(m.partyName, 120), m.saleId ?? '', m.purchaseId ?? '', clampStr(m.reference, 60), clampStr(m.notes, 200), nowIso()
  );
  return id;
}

function safeDate(val: unknown): string {
  const s = String(val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : todayIso();
}

export interface RecordPaymentInput {
  kind: 'in' | 'out' | 'other_in' | 'other_out';
  accountId: string;
  amount: number;
  date?: string;
  partyName?: string;
  saleId?: string;
  purchaseId?: string;
  reference?: string;
  notes?: string;
}

export function recordMoneyPayment(uid: string, input: RecordPaymentInput): MoneyMovement {
  ensureDefaultMoneyAccounts(uid);
  const account = getAccount(uid, String(input?.accountId ?? ''));
  const amount = round2(Number(input?.amount) || 0);
  if (amount <= 0) throw new HttpError(400, 'Amount must be greater than zero.');
  const date = safeDate(input?.date);
  const mode = KIND_TO_MODE[safeKind(account.kind)];
  const glKey = KIND_TO_GL[safeKind(account.kind)];

  return withTx(() => {
    let movementId = '';
    if (input.kind === 'in') {
      const saleId = String(input.saleId ?? '').trim();
      if (!saleId) throw new HttpError(400, 'Select the sale invoice this payment is for.');
      const sale = db.prepare('SELECT customer_name FROM sales WHERE owner_id = ? AND id = ?').get(uid, saleId) as unknown as
        | { customer_name: string } | undefined;
      if (!sale) throw new HttpError(404, 'Sale not found.');
      recordSaleReceipt(uid, saleId, { amount, date, mode, reference: clampStr(input.reference, 60) });
      movementId = insertMovement(uid, {
        kind: 'in', accountId: account.id, amount, date, partyName: sale.customer_name,
        saleId, reference: input.reference, notes: input.notes,
      });
    } else if (input.kind === 'out') {
      const purchaseId = String(input.purchaseId ?? '').trim();
      if (!purchaseId) throw new HttpError(400, 'Select the purchase invoice this payment is for.');
      const purchase = db.prepare('SELECT supplier_name FROM purchases WHERE owner_id = ? AND id = ?').get(uid, purchaseId) as unknown as
        | { supplier_name: string } | undefined;
      if (!purchase) throw new HttpError(404, 'Purchase not found.');
      recordSupplierPayment(uid, purchaseId, { amount, date, mode, reference: clampStr(input.reference, 60) });
      movementId = insertMovement(uid, {
        kind: 'out', accountId: account.id, amount, date, partyName: purchase.supplier_name,
        purchaseId, reference: input.reference, notes: input.notes,
      });
    } else if (input.kind === 'other_in') {
      const partyName = clampStr(input.partyName, 120);
      if (!partyName) throw new HttpError(400, 'Enter who paid you.');
      createManualJournalEntry(uid, {
        date,
        narration: `Other income received — ${partyName}`,
        lines: [
          { accountId: accountIdFor(uid, glKey), debit: amount },
          { accountId: accountIdFor(uid, 'other_income'), credit: amount },
        ],
      });
      movementId = insertMovement(uid, { kind: 'other_in', accountId: account.id, amount, date, partyName, reference: input.reference, notes: input.notes });
    } else if (input.kind === 'other_out') {
      const partyName = clampStr(input.partyName, 120);
      if (!partyName) throw new HttpError(400, 'Enter who you paid.');
      createManualJournalEntry(uid, {
        date,
        narration: `Other expense paid — ${partyName}`,
        lines: [
          { accountId: accountIdFor(uid, 'exp_other'), debit: amount },
          { accountId: accountIdFor(uid, glKey), credit: amount },
        ],
      });
      movementId = insertMovement(uid, { kind: 'other_out', accountId: account.id, amount, date, partyName, reference: input.reference, notes: input.notes });
    } else {
      throw new HttpError(400, 'Invalid payment kind.');
    }
    const row = db.prepare('SELECT * FROM money_movements WHERE owner_id = ? AND id = ?').get(uid, movementId) as unknown as MoneyMovementRow;
    return rowToMovement(row);
  });
}

export function transferBetweenMoneyAccounts(
  uid: string,
  input: { fromAccountId: string; toAccountId: string; amount: number; date?: string; reference?: string; notes?: string }
): MoneyMovement[] {
  ensureDefaultMoneyAccounts(uid);
  const from = getAccount(uid, String(input?.fromAccountId ?? ''));
  const to = getAccount(uid, String(input?.toAccountId ?? ''));
  if (from.id === to.id) throw new HttpError(400, 'Source and destination accounts must differ.');
  const amount = round2(Number(input?.amount) || 0);
  if (amount <= 0) throw new HttpError(400, 'Amount must be greater than zero.');
  const date = safeDate(input?.date);

  return withTx(() => {
    const fromGl = KIND_TO_GL[safeKind(from.kind)];
    const toGl = KIND_TO_GL[safeKind(to.kind)];
    if (fromGl !== toGl) {
      createManualJournalEntry(uid, {
        date,
        narration: `Transfer ${from.name} to ${to.name}`,
        lines: [
          { accountId: accountIdFor(uid, toGl), debit: amount },
          { accountId: accountIdFor(uid, fromGl), credit: amount },
        ],
      });
    }
    const outId = insertMovement(uid, {
      kind: 'transfer_out', accountId: from.id, counterAccountId: to.id, amount, date,
      partyName: to.name, reference: input.reference, notes: input.notes,
    });
    const inId = insertMovement(uid, {
      kind: 'transfer_in', accountId: to.id, counterAccountId: from.id, amount, date,
      partyName: from.name, reference: input.reference, notes: input.notes,
    });
    const rows = db
      .prepare('SELECT * FROM money_movements WHERE owner_id = ? AND id IN (?, ?)')
      .all(uid, outId, inId) as unknown as MoneyMovementRow[];
    return rows.map(rowToMovement);
  });
}
