import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { makeSafeId } from '../src/types/erp.ts';

export interface AuditLogEntry {
  id: string;
  action: string;
  entityType: string;
  refNo: string;
  summary: string;
  actorRole: string;
  amount: number;
  date: string;
}

export function listAuditLog(uid: string, limit = 200): AuditLogEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_log WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(uid, limit) as unknown as {
      id: string; action: string; entity_type: string; ref_no: string; summary: string;
      actor_role: string; amount: number; created_at: string;
    }[];
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    entityType: r.entity_type,
    refNo: r.ref_no,
    summary: r.summary,
    actorRole: r.actor_role,
    amount: r.amount,
    date: r.created_at,
  }));
}

export function recordAudit(uid: string, entry: {
  action: string;
  entityType: string;
  refNo?: string;
  summary: string;
  actorRole?: string;
  amount?: number;
}): void {
  // Audit is part of the control trail; security-sensitive operations must
  // fail closed if their audit row cannot be persisted.
  db.prepare(
    `INSERT INTO audit_log (id, owner_id, action, entity_type, ref_no, summary, actor_role, amount, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    makeSafeId('aud'), uid, entry.action, entry.entityType, entry.refNo ?? '', entry.summary,
    entry.actorRole ?? '', entry.amount ?? 0, nowIso()
  );
}