import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId, todayIso } from '../src/types/erp.ts';
import type { RecurringInvoice, RecurringItem, RecurringDayMode } from '../src/types/erp.ts';

interface RecurringRow {
  id: string;
  owner_id: string;
  template_name: string;
  customer_id: string;
  customer_name: string;
  items_json: string;
  discount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  day_mode: string;
  day_of_month: number;
  next_run_date: string;
  last_run_date: string;
  active: number;
  notes: string;
}

export interface RecurringInput {
  templateName?: string;
  customerId?: string;
  customerName?: string;
  items?: RecurringItem[];
  discount?: number;
  taxRate?: number;
  taxAmount?: number;
  totalAmount?: number;
  dayMode?: string;
  dayOfMonth?: number;
  nextRunDate?: string;
  lastRunDate?: string;
  notes?: string;
  active?: boolean;
}

function rowToRecurring(row: RecurringRow): RecurringInvoice {
  let items: RecurringItem[] = [];
  try {
    const parsed = JSON.parse(row.items_json || '[]');
    if (!Array.isArray(parsed)) throw new Error('items_json is not an array');
    items = parsed;
  } catch (err) {
    throw new HttpError(500, `Recurring template ${row.template_name} has invalid saved items. Restore or re-save it.`);
  }
  return {
    id: row.id,
    ownerId: row.owner_id,
    templateName: row.template_name,
    customerId: row.customer_id,
    customerName: row.customer_name,
    items,
    discount: row.discount,
    taxRate: row.tax_rate,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    dayMode: (row.day_mode as RecurringDayMode) ?? 'number',
    dayOfMonth: row.day_of_month,
    nextRunDate: row.next_run_date,
    lastRunDate: row.last_run_date,
    active: Boolean(row.active),
    notes: row.notes,
  };
}

export function listRecurring(uid: string): RecurringInvoice[] {
  const rows = db
    .prepare('SELECT * FROM recurring_invoices WHERE owner_id = ? ORDER BY next_run_date ASC, created_at DESC')
    .all(uid) as unknown as RecurringRow[];
  return rows.map(rowToRecurring);
}

export function createRecurring(uid: string, input: RecurringInput): RecurringInvoice {
  const templateName = String(input?.templateName ?? '').trim();
  if (!templateName) throw new HttpError(400, 'Template name is required.');
  return withTx(() => {
    const id = makeSafeId('rec');
    const now = nowIso();
    db.prepare(
      `INSERT INTO recurring_invoices
        (id, owner_id, template_name, customer_id, customer_name, items_json, discount, tax_rate, tax_amount, total_amount,
         day_mode, day_of_month, next_run_date, last_run_date, active, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
    ).run(
      id, uid, templateName, String(input?.customerId ?? ''), String(input?.customerName ?? ''),
      JSON.stringify(input?.items ?? []), Number(input?.discount ?? 0), Number(input?.taxRate ?? 0),
      Number(input?.taxAmount ?? 0), Number(input?.totalAmount ?? 0),
      input?.dayMode === 'last_day' ? 'last_day' : 'number', Number(input?.dayOfMonth ?? 1),
      String(input?.nextRunDate ?? todayIso()), input?.active === false ? 0 : 1,
      String(input?.notes ?? '').trim(), now, now
    );
    const row = db.prepare('SELECT * FROM recurring_invoices WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as RecurringRow;
    return rowToRecurring(row);
  });
}

export function updateRecurring(uid: string, id: string, patch: Partial<RecurringInput>): RecurringInvoice {
  return withTx(() => {
    const row = db.prepare('SELECT * FROM recurring_invoices WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as
      | RecurringRow | undefined;
    if (!row) throw new HttpError(404, 'Recurring template not found.');
    const next = {
      template_name: patch.templateName !== undefined ? String(patch.templateName).trim() : row.template_name,
      customer_name: patch.customerName !== undefined ? String(patch.customerName).trim() : row.customer_name,
      items_json: patch.items !== undefined ? JSON.stringify(patch.items) : row.items_json,
      discount: patch.discount !== undefined ? Number(patch.discount) : row.discount,
      tax_rate: patch.taxRate !== undefined ? Number(patch.taxRate) : row.tax_rate,
      tax_amount: patch.taxAmount !== undefined ? Number(patch.taxAmount) : row.tax_amount,
      total_amount: patch.totalAmount !== undefined ? Number(patch.totalAmount) : row.total_amount,
      day_mode: patch.dayMode !== undefined ? (patch.dayMode === 'last_day' ? 'last_day' : 'number') : row.day_mode,
      day_of_month: patch.dayOfMonth !== undefined ? Number(patch.dayOfMonth) : row.day_of_month,
      next_run_date: patch.nextRunDate !== undefined ? String(patch.nextRunDate) : row.next_run_date,
      last_run_date: patch.lastRunDate !== undefined ? String(patch.lastRunDate) : row.last_run_date,
      active: patch.active !== undefined ? (patch.active ? 1 : 0) : row.active,
      notes: patch.notes !== undefined ? String(patch.notes).trim() : row.notes,
    };
    db.prepare(
      `UPDATE recurring_invoices SET template_name=?, customer_name=?, items_json=?, discount=?, tax_rate=?, tax_amount=?,
       total_amount=?, day_mode=?, day_of_month=?, next_run_date=?, last_run_date=?, active=?, notes=?, updated_at=? WHERE owner_id=? AND id=?`
    ).run(
      next.template_name, next.customer_name, next.items_json, next.discount, next.tax_rate, next.tax_amount,
      next.total_amount, next.day_mode, next.day_of_month, next.next_run_date, next.last_run_date, next.active, next.notes, nowIso(), uid, id
    );
    const updated = db.prepare('SELECT * FROM recurring_invoices WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as RecurringRow;
    return rowToRecurring(updated);
  });
}

export function deleteRecurring(uid: string, id: string): void {
  withTx(() => {
    const row = db.prepare('SELECT * FROM recurring_invoices WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as
      | RecurringRow | undefined;
    if (!row) throw new HttpError(404, 'Recurring template not found.');
    db.prepare('DELETE FROM recurring_invoices WHERE owner_id = ? AND id = ?').run(uid, id);
  });
}