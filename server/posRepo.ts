import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId } from '../src/types/erp.ts';
import type { PosShift } from '../src/types/erp.ts';

// ---- Phase 5b: POS cash shifts ----
// One open shift per shop. Expected cash at close = opening float +
// Paid cash sales recorded while the shift was open.

interface PosShiftRow {
  id: string;
  owner_id: string;
  opened_by: string;
  opening_cash: number;
  expected_cash: number | null;
  counted_cash: number | null;
  status: string;
  opened_at: string;
  closed_at: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function rowToShift(r: PosShiftRow): PosShift {
  return {
    id: r.id,
    openedBy: r.opened_by,
    openingCash: r.opening_cash,
    expectedCash: r.expected_cash,
    countedCash: r.counted_cash,
    difference:
      r.expected_cash !== null && r.counted_cash !== null ? round2(r.counted_cash - r.expected_cash) : null,
    status: r.status === 'closed' ? 'closed' : 'open',
    openedAt: r.opened_at,
    closedAt: r.closed_at,
  };
}

export function getCurrentShift(ownerId: string): PosShift | null {
  const row = db
    .prepare("SELECT * FROM pos_shifts WHERE owner_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1")
    .get(ownerId) as unknown as PosShiftRow | undefined;
  return row ? rowToShift(row) : null;
}

export function openShift(ownerId: string, openedByLabel: string, openingCashRaw: unknown): PosShift {
  const openingCash = Math.max(0, Math.round(Number(openingCashRaw) * 100) / 100 || 0);
  return withTx(() => {
    if (getCurrentShift(ownerId)) throw new HttpError(409, 'A POS shift is already open. Close it before opening another.');
    const id = makeSafeId('shf');
    const now = nowIso();
    db.prepare(
      "INSERT INTO pos_shifts (id, owner_id, opened_by, opening_cash, expected_cash, counted_cash, status, opened_at, closed_at) VALUES (?, ?, ?, ?, NULL, NULL, 'open', ?, '')"
    ).run(id, ownerId, openedByLabel.slice(0, 80), openingCash, now);
    const row = db.prepare('SELECT * FROM pos_shifts WHERE owner_id = ? AND id = ?').get(ownerId, id) as unknown as PosShiftRow;
    return rowToShift(row);
  });
}

export function closeShift(ownerId: string, countedCashRaw: unknown): PosShift {
  const countedCash = Math.round(Number(countedCashRaw) * 100) / 100;
  if (!Number.isFinite(countedCash) || countedCash < 0) throw new HttpError(400, 'Enter the counted cash amount.');
  return withTx(() => {
    const current = db
      .prepare("SELECT * FROM pos_shifts WHERE owner_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1")
      .get(ownerId) as unknown as PosShiftRow | undefined;
    if (!current) throw new HttpError(409, 'No POS shift is open.');

    const now = nowIso();
    const cashSales = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount), 0) AS total FROM sales
          WHERE owner_id = ? AND status = 'Paid' AND payment_method = 'Cash'
            AND created_at >= ? AND created_at <= ?`
      )
      .get(ownerId, current.opened_at, now) as unknown as { total: number };
    const expectedCash = round2(current.opening_cash + Number(cashSales.total));

    db.prepare("UPDATE pos_shifts SET status = 'closed', expected_cash = ?, counted_cash = ?, closed_at = ? WHERE owner_id = ? AND id = ?")
      .run(expectedCash, countedCash, now, ownerId, current.id);
    const row = db.prepare('SELECT * FROM pos_shifts WHERE owner_id = ? AND id = ?').get(ownerId, current.id) as unknown as PosShiftRow;
    return rowToShift(row);
  });
}
