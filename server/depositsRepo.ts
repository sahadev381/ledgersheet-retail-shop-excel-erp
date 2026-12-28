import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { ChequeInput } from './chequesRepo.ts';

// Deposits (advances & deposits) backend
// Table: deposits

export interface DepositInput {
  partyType?: string;
  partyId?: string;
  partyName?: string;
  amount?: number;
  date?: string;
  kind?: string;
  notes?: string;
  accountId?: string;
  accountName?: string;
}

interface DepositRow {
  id: string;
  owner_id: string;
  party_type: string;
  party_id: string;
  party_name: string;
  amount: number;
  date_ad: string;
  date_bs: string;
  kind: string;
  notes: string;
  account_id: string;
  account_name: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface Deposit {
  id: string;
  ownerId: string;
  partyType: string;
  partyId: string;
  partyName: string;
  amount: number;
  date: string;
  dateBs?: string;
  kind: string;
  notes: string;
  accountId: string;
  accountName: string;
  status: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function safeDate(val: unknown, fallback: string): string {
  const s = String(val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function rowToDeposit(row: DepositRow): Deposit {
  return {
    id: row.id,
    ownerId: row.owner_id,
    partyType: row.party_type,
    partyId: row.party_id,
    partyName: row.party_name,
    amount: row.amount,
    date: row.date_ad,
    dateBs: row.date_bs,
    kind: row.kind,
    notes: row.notes,
    accountId: row.account_id,
    accountName: row.account_name,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listDeposits(uid: string): Deposit[] {
  const rows = db
    .prepare('SELECT * FROM deposits WHERE owner_id = ? ORDER BY date_ad DESC, created_at DESC')
    .all(uid) as unknown as DepositRow[];
  return rows.map(rowToDeposit);
}

export function createDeposit(uid: string, input: DepositInput): Deposit {
  const amount = Math.max(0, Number(input?.amount) || 0);
  if (amount <= 0) throw new HttpError(400, 'Amount must be positive.');
  const date = safeDate(input?.date, todayIso());
  return withTx(() => {
    const id = makeSafeId('dep');
    const now = nowIso();
    db.prepare(
      `INSERT INTO deposits
        (id, owner_id, party_type, party_id, party_name, amount, date_ad, date_bs, kind, notes, account_id, account_name, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`
    ).run(
      id, uid, clampStr(input?.partyType, 20) || 'Other', clampStr(input?.partyId, 128),
      clampStr(input?.partyName, 120), amount, date, '', clampStr(input?.kind, 40) || 'Advance',
      clampStr(input?.notes, 300), clampStr(input?.accountId, 128), clampStr(input?.accountName, 120), now, now
    );
    const row = db.prepare('SELECT * FROM deposits WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as DepositRow;
    return rowToDeposit(row);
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