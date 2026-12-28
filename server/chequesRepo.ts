import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { Cheque, ChequeDirection, ChequeStatus, PartyType } from '../src/types/erp.ts';

interface ChequeRow {
  id: string;
  owner_id: string;
  cheque_no: string;
  direction: string;
  bank_name: string;
  issue_date: string;
  cheque_date: string;
  party_type: string;
  party_id: string;
  party_name: string;
  amount: number;
  status: string;
  account_id: string;
  account_name: string;
  ref_no: string;
  cleared_date: string;
  notes: string;
}

export interface ChequeInput {
  chequeNo?: string;
  direction?: string;
  bankName?: string;
  issueDate?: string;
  chequeDate?: string;
  partyType?: string;
  partyId?: string;
  partyName?: string;
  amount?: number;
  accountId?: string;
  accountName?: string;
  refNo?: string;
  notes?: string;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function safeDate(val: unknown, fallback: string): string {
  const s = String(val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function rowToCheque(row: ChequeRow): Cheque {
  return {
    id: row.id,
    ownerId: row.owner_id,
    chequeNo: row.cheque_no,
    direction: (row.direction as ChequeDirection) ?? 'Received',
    bankName: row.bank_name,
    issueDate: row.issue_date,
    chequeDate: row.cheque_date,
    partyType: (row.party_type as PartyType) ?? 'Other',
    partyId: row.party_id,
    partyName: row.party_name,
    amount: row.amount,
    status: (row.status as ChequeStatus) ?? 'Pending',
    accountId: row.account_id,
    accountName: row.account_name,
    refNo: row.ref_no,
    clearedDate: row.cleared_date,
    notes: row.notes,
  };
}

export function listCheques(uid: string): Cheque[] {
  const rows = db
    .prepare('SELECT * FROM cheques WHERE owner_id = ? ORDER BY cheque_date DESC, created_at DESC')
    .all(uid) as unknown as ChequeRow[];
  return rows.map(rowToCheque);
}

export function createCheque(uid: string, input: ChequeInput): Cheque {
  const chequeNo = clampStr(input?.chequeNo, 40);
  if (!chequeNo) throw new HttpError(400, 'Cheque number is required.');
  const amount = Math.max(0, Number(input?.amount) || 0);
  if (amount <= 0) throw new HttpError(400, 'Amount must be positive.');
  const direction = input?.direction === 'Issued' ? 'Issued' : 'Received';
  const chequeDate = safeDate(input?.chequeDate, todayIso());
  const issueDate = safeDate(input?.issueDate, todayIso());

  return withTx(() => {
    const id = makeSafeId('chq');
    const now = nowIso();
    db.prepare(
      `INSERT INTO cheques
        (id, owner_id, cheque_no, direction, bank_name, issue_date, cheque_date, party_type, party_id, party_name,
         amount, status, account_id, account_name, ref_no, cleared_date, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, '', ?, ?, ?)`
    ).run(
      id, uid, chequeNo, direction, clampStr(input?.bankName, 80), issueDate, chequeDate,
      clampStr(input?.partyType, 20) || 'Other', clampStr(input?.partyId, 128), clampStr(input?.partyName, 120),
      amount, clampStr(input?.accountId, 128), clampStr(input?.accountName, 120),
      clampStr(input?.refNo, 80), clampStr(input?.notes, 300), now, now
    );
    const row = db.prepare('SELECT * FROM cheques WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as ChequeRow;
    return rowToCheque(row);
  });
}

export function updateChequeStatus(
  uid: string,
  chequeId: string,
  statusRaw: unknown,
  clearedDate?: string,
  notes?: string
): Cheque {
  const status = String(statusRaw ?? '');
  if (!['Pending', 'Deposited', 'Cleared', 'Bounced', 'Void'].includes(status)) {
    throw new HttpError(400, 'Invalid cheque status.');
  }
  return withTx(() => {
    const row = db.prepare('SELECT * FROM cheques WHERE owner_id = ? AND id = ?').get(uid, chequeId) as unknown as
      | ChequeRow | undefined;
    if (!row) throw new HttpError(404, 'Cheque not found.');
    const cd = clearedDate && /^\d{4}-\d{2}-\d{2}$/.test(clearedDate) ? clearedDate : (status === 'Cleared' ? todayIso() : '');
    const nextNotes = notes !== undefined && String(notes).trim() ? clampStr(notes, 300) : row.notes;
    db.prepare('UPDATE cheques SET status = ?, cleared_date = ?, notes = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
      .run(status, cd, nextNotes, nowIso(), uid, chequeId);
    const updated = db.prepare('SELECT * FROM cheques WHERE owner_id = ? AND id = ?').get(uid, chequeId) as unknown as ChequeRow;
    return rowToCheque(updated);
  });
}

export function deleteCheque(uid: string, chequeId: string): void {
  withTx(() => {
    const row = db.prepare('SELECT * FROM cheques WHERE owner_id = ? AND id = ?').get(uid, chequeId) as unknown as
      | ChequeRow | undefined;
    if (!row) throw new HttpError(404, 'Cheque not found.');
    if (row.status === 'Cleared') throw new HttpError(409, 'A cleared cheque cannot be deleted.');
    db.prepare('DELETE FROM cheques WHERE owner_id = ? AND id = ?').run(uid, chequeId);
  });
}