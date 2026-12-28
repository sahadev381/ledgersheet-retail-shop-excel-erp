import { apiRequest } from './api';
import {
  SaasAdminEntry,
  SaasPayment,
  SaasPlan,
  SaasStatus,
  SaasTenant,
} from '../types/saas';

// SaaS super-admin client (SQLite API; session of a super-admin account or
// the platform token). Mirrors the Karobar clone's saasService surface so the
// ported SaasAdminPanel compiles unchanged.

export interface UpsertTenantInput {
  id: string;
  shopName: string;
  ownerEmail: string;
  ownerPhone: string;
  storefrontSlug: string;
  plan: SaasPlan;
  status: SaasStatus;
  monthlyFee: number;
  expiresAt: string;
  featureStorefront: boolean;
  featureWhatsapp: boolean;
  featureOfflinePos: boolean;
  featureBarcodePrint: boolean;
  notes: string;
}

export interface RecordSaasPaymentInput {
  tenant: SaasTenant;
  refNo: string;
  date: string;
  plan: SaasPlan;
  months: number;
  amount: number;
  paymentMethod: SaasPayment['paymentMethod'];
  status: SaasPayment['status'];
  notes: string;
  recordedByUid: string;
  extendSubscription: boolean;
}

export async function fetchAllSaasData(): Promise<{
  tenants: SaasTenant[];
  payments: SaasPayment[];
  admins: SaasAdminEntry[];
}> {
  return apiRequest('/admin/saas');
}

export async function createSaasTenantAdmin(input: UpsertTenantInput): Promise<SaasTenant> {
  return apiRequest<SaasTenant>('/admin/saas/tenants', { method: 'POST', body: input });
}

export async function updateSaasTenantAdmin(
  tenantId: string,
  patch: Partial<Omit<UpsertTenantInput, 'id'>>
): Promise<void> {
  await apiRequest(`/admin/saas/tenants/${encodeURIComponent(tenantId)}`, { method: 'PATCH', body: patch });
}

export async function deleteSaasTenantAdmin(tenantId: string): Promise<void> {
  await apiRequest(`/admin/saas/tenants/${encodeURIComponent(tenantId)}`, { method: 'DELETE' });
}

export async function recordSaasPaymentAdmin(input: RecordSaasPaymentInput): Promise<{
  payment: SaasPayment;
  nextExpiresAt: string;
  nextStatus: SaasStatus;
  nextPlan: SaasPlan;
}> {
  return apiRequest('/admin/saas/payments', {
    method: 'POST',
    body: {
      tenantId: input.tenant.id,
      refNo: input.refNo,
      date: input.date,
      plan: input.plan,
      months: input.months,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      status: input.status,
      notes: input.notes,
      recordedBy: input.recordedByUid,
      extendSubscription: input.extendSubscription,
    },
  });
}

export async function deleteSaasPaymentAdmin(paymentId: string): Promise<void> {
  await apiRequest(`/admin/saas/payments/${encodeURIComponent(paymentId)}`, { method: 'DELETE' });
}

export async function addSuperAdminEntry(
  uid: string,
  email: string,
  addedByUid: string
): Promise<SaasAdminEntry> {
  await apiRequest('/admin/saas/admins', { method: 'POST', body: { uid, email, addedBy: addedByUid } });
  return { id: uid, email: email.toLowerCase(), addedBy: addedByUid, createdAt: null };
}

export async function removeSuperAdminEntry(uid: string): Promise<void> {
  await apiRequest(`/admin/saas/admins/${encodeURIComponent(uid)}`, { method: 'DELETE' });
}
