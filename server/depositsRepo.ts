import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import { adToBs } from '../src/lib/nepaliDate.ts';
import type { CustomerDeposit, DepositKind, DepositStatus } from '../src/types/erp.ts';

// Advances & Deposits (Karobar parity) backed by the `deposits` table.

export interface DepositInput {
  refNo?: string;
  date?: string;
  customerId?: string;
  customerName?: string;
  kind?: string;
  amount?: number;
  paymentMethod?: string;
  accountId?: string;
  accountName?: string;
  notes?: string;
}

interface DepositRow {
  id: string;
  owner_id: string;
  ref_no: string;
  party_id: string;
  party_name: string;
  amount: number;
  applied_amount: number;
  date_ad: string;
  date_bs: string;
  kind: string;
  payment_method: string;
  notes: string;
  account_id: string;
  account_name: string;
  status: string;
  created_at: string;
  updated_at: string;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function safeDate(val: unknown, fallback: string): string {
  const s = String(val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function rowToDeposit(row: DepositRow): CustomerDeposit {
  const status = row.status === 'Active' ? 'Open' : (row.status as DepositStatus);
  return {
    id: row.id,
    ownerId: row.owner_id,
    refNo: row.ref_no || row.id,
    date: row.date_ad,
    customerId: row.party_id,
    customerName: row.party_name,
    kind: (row.kind === 'Security' ? 'Security' : 'Advance') as DepositKind,
    amount: row.amount,
    appliedAmount: row.applied_amount ?? 0,
    paymentMethod: (row.payment_method || 'Cash') as CustomerDeposit['paymentMethod'],
    accountId: row.account_id,
    accountName: row.account_name,
    status: ['Open', 'Partially Applied', 'Applied', 'Refunded'].includes(status) ? status : 'Open',
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listDeposits(uid: string): CustomerDeposit[] {
  const rows = db
    .prepare('SELECT * FROM deposits WHERE owner_id = ? ORDER BY date_ad DESC, created_at DESC')
    .all(uid) as unknown as DepositRow[];
  return rows.map(rowToDeposit);
}

export function createDeposit(uid: string, input: DepositInput): CustomerDeposit {
  const amount = Math.max(0, Number(input?.amount) || 0);
  if (amount <= 0) throw new HttpError(400, 'Amount must be positive.');
  const date = safeDate(input?.date, todayIso());
  return withTx(() => {
    const id = makeSafeId('dep');
    const now = nowIso();
    const refNo = clampStr(input?.refNo, 40) || `DEP-${Date.now().toString().slice(-6)}`;
    const kind = input?.kind === 'Security' ? 'Security' : 'Advance';
    const paymentMethod = clampStr(input?.paymentMethod, 30) || 'Cash';
    db.prepare(
      `INSERT INTO deposits
        (id, owner_id, ref_no, party_type, party_id, party_name, amount, applied_amount, date_ad, date_bs,
         kind, payment_method, notes, account_id, account_name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'Customer', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?)`
    ).run(
      id, uid, refNo, clampStr(input?.customerId, 128), clampStr(input?.customerName, 120),
      amount, date, adToBs(date), kind, paymentMethod, clampStr(input?.notes, 300),
      clampStr(input?.accountId, 128), clampStr(input?.accountName, 120), now, now
    );
    const row = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as DepositRow;
    return rowToDeposit(row);
  });
}

export function applyDeposit(
  uid: string,
  depositId: string,
  applyAmountRaw: unknown,
  notes?: string
): CustomerDeposit {
  const applyAmount = Math.round((Number(applyAmountRaw) || 0) * 100) / 100;
  if (applyAmount <= 0) throw new HttpError(400, 'Apply amount must be positive.');
  return withTx(() => {
    const row = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, depositId) as unknown as
      | DepositRow | undefined;
    if (!row) throw new HttpError(404, 'Deposit not found.');
    if (row.status === 'Refunded') throw new HttpError(409, 'A refunded deposit cannot be applied.');
    const applied = Number(row.applied_amount ?? 0);
    const remaining = Math.round((row.amount - applied) * 100) / 100;
    if (applyAmount > remaining + 0.0001) throw new HttpError(400, 'Apply amount exceeds remaining deposit.');
    const nextApplied = Math.round((applied + applyAmount) * 100) / 100;
    const nextStatus: DepositStatus = nextApplied >= row.amount - 0.0001 ? 'Applied' : 'Partially Applied';
    const nextNotes = notes !== undefined && String(notes).trim() ? clampStr(notes, 300) : row.notes;
    db.prepare(
      'UPDATE deposits SET applied_amount = ?, status = ?, notes = ?, updated_at = ? WHERE owner_id = ? AND id = ?'
    ).run(nextApplied, nextStatus, nextNotes, nowIso(), uid, depositId);
    const updated = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, depositId) as unknown as DepositRow;
    return rowToDeposit(updated);
  });
}

export function refundDeposit(uid: string, depositId: string, notes?: string): CustomerDeposit {
  return withTx(() => {
    const row = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, depositId) as unknown as
      | DepositRow | undefined;
    if (!row) throw new HttpError(404, 'Deposit not found.');
    const nextNotes = notes !== undefined && String(notes).trim() ? clampStr(notes, 300) : row.notes;
    db.prepare(
      "UPDATE deposits SET status = 'Refunded', notes = ?, updated_at = ? WHERE owner_id = ? AND id = ?"
    ).run(nextNotes, nowIso(), uid, depositId);
    const updated = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, depositId) as unknown as DepositRow;
    return rowToDeposit(updated);
  });
}

export function deleteDeposit(uid: string, depositId: string): void {
  withTx(() => {
    const row = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, depositId) as unknown as
      | DepositRow | undefined;
    if (!row) throw new HttpError(404, 'Deposit not found.');
    db.prepare('DELETE FROM deposits WHERE owner_id = ? AND id = ?').run(uid, depositId);
  });
}
