// End-to-end smoke test for the SQLite API.
// Runs the real Express app on an ephemeral port against a throwaway database file.
// Usage: bun run test:api   (or: node scripts/smoke-api.ts)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dbFile = path.join(os.tmpdir(), `ledgersheet-smoke-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`);
process.env.LEDGERSHEET_DB = dbFile;
process.env.SMOKE_TEST = '1';

// Imported dynamically so server/db.ts sees LEDGERSHEET_DB above.
const { createApp } = await import('../server/app.ts');
const { db } = await import('../server/db.ts');

let checks = 0;
function ok(cond: unknown, msg: string): void {
  checks++;
  assert.ok(cond, msg);
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  checks++;
  assert.deepEqual(actual, expected, msg);
}

interface ApiResult {
  status: number;
  data: any;
}

function makeClient(base: string) {
  let cookie = '';
  let rawCookie = '';
  return {
    get cookie() {
      return rawCookie;
    },
    async call(method: string, urlPath: string, body?: unknown): Promise<ApiResult> {
      const headers: Record<string, string> = {};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(base + urlPath, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      for (const sc of res.headers.getSetCookie()) {
        const pair = sc.split(';')[0];
        const eqIdx = pair.indexOf('=');
        const name = pair.slice(0, eqIdx).trim();
        const value = pair.slice(eqIdx + 1).trim();
        if (name === 'ls_session') {
          cookie = value ? `${name}=${value}` : '';
          rawCookie = cookie;
        }
      }
      const text = await res.text();
      let data: any = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      return { status: res.status, data };
    },
  };
}

const app = createApp();
const server = await new Promise<Server>((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const address = server.address();
const port = typeof address === 'object' && address ? address.port : 0;
const base = `http://127.0.0.1:${port}`;
const anon = makeClient(base);
const c1 = makeClient(base);
const c2 = makeClient(base);

let failed = false;
try {
  // ---------- Health & unauthenticated access ----------
  let r = await anon.call('GET', '/api/health');
  eq(r.status, 200, 'health 200');
  eq(r.data.ok, true, 'health ok');

  r = await anon.call('GET', '/api/workbook');
  eq(r.status, 401, 'workbook requires auth');
  r = await anon.call('POST', '/api/products', { name: 'x' });
  eq(r.status, 401, 'products requires auth');
  r = await anon.call('GET', '/api/auth/me');
  eq(r.status, 401, 'me requires auth');

  const crossOriginLogin = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ username: 'nobody', password: 'nothing' }),
  });
  eq(crossOriginLogin.status, 403, 'cross-site mutating origin rejected');

  // ---------- Registration / validation ----------
  r = await c1.call('POST', '/api/auth/register', { username: 'ab', password: 'secret123' });
  eq(r.status, 400, 'short username rejected');
  eq(r.data.error, 'Username must be at least 3 characters.', 'short username message is specific');
  r = await c1.call('POST', '/api/auth/register', { username: 'a'.repeat(33), password: 'secret123' });
  eq(r.status, 400, 'too-long username rejected');
  eq(r.data.error, 'Username must be 32 characters or fewer.', 'too-long username message is specific');
  r = await c1.call('POST', '/api/auth/register', { username: 'bad!name', password: 'secret123' });
  eq(r.status, 400, 'username with invalid punctuation rejected');
  ok(String(r.data.error).includes('spaces, dots, dashes, underscores or @'), 'invalid username message lists allowed characters');
  r = await c1.call('POST', '/api/auth/register', { username: 'TestOwner', password: '123' });
  eq(r.status, 400, 'short password rejected');

  // Natural username shapes: names with spaces (case-insensitive, whitespace collapsed),
  // email-like strings, and Unicode/Nepali script.
  {
    const cf = makeClient(base);
    r = await cf.call('POST', '/api/auth/register', { username: '  Ram   Shrestha ', password: 'secret123' });
    eq(r.status, 201, 'username with spaces accepted');
    eq(r.data.user.username, 'ram shrestha', 'spaces collapsed and lowercased');
    eq(cf.cookie !== '', true, 'session cookie set for spaced username');
    r = await makeClient(base).call('POST', '/api/auth/login', { username: ' RAM  Shrestha ', password: 'secret123' });
    eq(r.status, 200, 'login normalizes spaced username the same way');

    r = await makeClient(base).call('POST', '/api/auth/register', { username: 'ram@gmail.com', password: 'secret123' });
    eq(r.status, 201, 'email-like username accepted');
    eq(r.data.user.username, 'ram@gmail.com', 'email-like username stored as-is');

    r = await makeClient(base).call('POST', '/api/auth/register', { username: 'राम बहादुर', password: 'secret123' });
    eq(r.status, 201, 'Nepali Unicode username accepted');
    eq(r.data.user.username, 'राम बहादुर', 'Nepali username preserved');
    r = await makeClient(base).call('POST', '/api/auth/register', { username: 'राम', password: 'secret123' });
    eq(r.status, 201, '3-code-point Nepali username meets minimum length');
  }

  r = await c1.call('POST', '/api/auth/register', { username: 'TestOwner', password: 'secret123', shopName: 'Test Shop' });
  eq(r.status, 201, 'register 201');
  eq(r.data.user.username, 'testowner', 'username normalized to lowercase');
  ok(String(r.data.user.uid).startsWith('usr_'), 'uid generated');
  const uid1 = r.data.user.uid as string;
  ok(c1.cookie.startsWith('ls_session='), 'session cookie set');

  // Cookie flags check
  {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testowner', password: 'secret123' }),
    });
    const sc = res.headers.getSetCookie().join(';');
    ok(sc.includes('HttpOnly'), 'cookie is HttpOnly');
    ok(sc.includes('SameSite=Lax'), 'cookie is SameSite=Lax');
  }

  r = await anon.call('POST', '/api/auth/register', { username: 'TESTOWNER', password: 'anotherpass' });
  eq(r.status, 409, 'duplicate username (case-insensitive) rejected');

  r = await c1.call('GET', '/api/auth/me');
  eq(r.status, 200, 'me 200');
  eq(r.data.user.uid, uid1, 'me returns same uid');

  // ---------- Profile & Nepal compliance settings ----------
  r = await c1.call('GET', '/api/profile');
  eq(r.status, 200, 'profile 200');
  eq(r.data.shopName, 'Test Shop', 'default shop name from registration');
  eq(r.data.currency, 'NPR', 'currency NPR');
  eq(r.data.taxRate, 13, 'default tax rate 13 (Nepal VAT)');
  eq(r.data.pan, '', 'default pan empty');
  eq(r.data.vatRegistered, false, 'default not VAT registered');
  eq(r.data.address, '', 'default address empty');
  eq(r.data.vatReturnFrequency, 'monthly', 'default VAT return frequency monthly');
  eq(r.data.priceIncludesVat, true, 'default prices include VAT');
  eq(r.data.invoicePrefix, 'INV', 'default invoice prefix INV');
  eq(r.data.sampleSeeded, false, 'not seeded yet');
  eq(r.data.ownerId, uid1, 'profile ownerId');

  r = await c1.call('PUT', '/api/profile', {
    shopName: '  Updated Shop  ', currency: 'NPR', taxRate: 13, pan: '301 234 567',
    vatRegistered: true, address: '  New Road, Kathmandu  ', vatReturnFrequency: 'quarterly',
    priceIncludesVat: false, invoicePrefix: 'inv',
  });
  eq(r.status, 200, 'update profile 200');
  r = await c1.call('GET', '/api/profile');
  eq(r.data.shopName, 'Updated Shop', 'shop name updated/trimmed');
  eq(r.data.taxRate, 13, 'tax rate updated');
  eq(r.data.pan, '301234567', 'PAN spaces stripped and saved');
  eq(r.data.vatRegistered, true, 'VAT registered toggle saved');
  eq(r.data.address, 'New Road, Kathmandu', 'address saved/trimmed');
  eq(r.data.vatReturnFrequency, 'quarterly', 'VAT return frequency saved');
  eq(r.data.priceIncludesVat, false, 'price includes VAT toggle saved');
  eq(r.data.invoicePrefix, 'INV', 'invoice prefix uppercased');

  // PAN validation: must be exactly 9 digits when provided; other fields untouched on error.
  r = await c1.call('PUT', '/api/profile', { pan: '12345' });
  eq(r.status, 400, 'short shop PAN rejected');
  eq(r.data.error, 'PAN must be exactly 9 digits.', 'short shop PAN message');
  r = await c1.call('PUT', '/api/profile', { pan: '12345678a' });
  eq(r.status, 400, 'non-numeric shop PAN rejected');
  r = await c1.call('PUT', '/api/profile', { pan: '1234567890' });
  eq(r.status, 400, '10-digit shop PAN rejected');
  r = await c1.call('GET', '/api/profile');
  eq(r.data.pan, '301234567', 'invalid PAN attempts leave stored PAN unchanged');

  r = await c1.call('PUT', '/api/profile', { invoicePrefix: '   ' });
  r = await c1.call('GET', '/api/profile');
  eq(r.data.invoicePrefix, 'INV', 'blank invoice prefix falls back to INV');
  r = await c1.call('PUT', '/api/profile', { vatReturnFrequency: 'weekly', priceIncludesVat: true });
  r = await c1.call('GET', '/api/profile');
  eq(r.data.vatReturnFrequency, 'monthly', 'invalid VAT frequency falls back to monthly');
  eq(r.data.priceIncludesVat, true, 'price includes VAT restored');
  eq(r.data.pan, '301234567', 'partial settings update keeps existing PAN');
  eq(r.data.shopName, 'Updated Shop', 'partial settings update keeps existing shop name');

  r = await c1.call('PUT', '/api/profile', { shopName: 'Updated Shop', currency: 'NPR', taxRate: 999 });
  r = await c1.call('GET', '/api/profile');
  eq(r.data.taxRate, 50, 'tax rate clamped to 50');
  r = await c1.call('PUT', '/api/profile', { taxRate: 13 });
  eq(r.status, 200, 'tax rate reset to 13');

  // ---------- Products ----------
  let wb: any;
  const widgetInput = {
    sku: 'SKU-1', name: 'Widget', category: 'General', supplierName: 'Acme', unit: 'pcs',
    costPrice: 100, sellPrice: 150, stockQty: 10, reorderLevel: 2,
  };
  r = await c1.call('POST', '/api/products', widgetInput);
  eq(r.status, 201, 'create product 201');
  const p1 = r.data;
  ok(String(p1.id).startsWith('prd_'), 'product id generated');
  eq(p1.ownerId, uid1, 'product owner is session user');
  eq(p1.stockQty, 10, 'product stock 10');
  eq(p1.taxTreatment, 'taxable', 'product defaults to taxable');
  eq(p1.vatRate, null, 'product vatRate defaults to null (shop default)');

  // Product tax fields: create with override, patch, invalid fallback, then clean up.
  r = await c1.call('POST', '/api/products', {
    sku: 'TAX-1', name: 'Tax Test Item', category: 'Test', supplierName: '', unit: 'pcs',
    costPrice: 10, sellPrice: 20, stockQty: 0, reorderLevel: 0, taxTreatment: 'exempt', vatRate: 0,
  });
  eq(r.status, 201, 'create exempt product 201');
  eq(r.data.taxTreatment, 'exempt', 'exempt tax treatment stored');
  eq(r.data.vatRate, 0, 'vatRate 0 stored (not null)');
  const pTax = r.data;
  r = await c1.call('PATCH', `/api/products/${pTax.id}`, { taxTreatment: 'zero_rated', vatRate: 13 });
  eq(r.status, 200, 'patch product tax fields 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === pTax.id).taxTreatment, 'zero_rated', 'tax treatment patched');
  eq(wb.products.find((p: any) => p.id === pTax.id).vatRate, 13, 'vatRate patched');
  r = await c1.call('PATCH', `/api/products/${pTax.id}`, { taxTreatment: 'bogus', vatRate: 250 });
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === pTax.id).taxTreatment, 'taxable', 'invalid tax treatment falls back to taxable');
  eq(wb.products.find((p: any) => p.id === pTax.id).vatRate, 100, 'vatRate clamped to 100');
  r = await c1.call('PATCH', `/api/products/${pTax.id}`, { vatRate: null });
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === pTax.id).vatRate, null, 'vatRate cleared back to default');
  r = await c1.call('DELETE', `/api/products/${pTax.id}`);
  eq(r.status, 200, 'delete tax test product 200');
  ok(r.data.auditId, 'delete response includes audit/revert id');
  r = await c1.call('GET', '/api/audit-log');
  eq(r.status, 200, 'audit log readable');
  const deleteAudit = r.data.find((x: any) => x.id === r.data[0]?.id);
  ok(Array.isArray(r.data), 'audit log is array');
  r = await c1.call('POST', `/api/audit-log/${r.data[0].id}/revert`, {});
  eq(r.status, 200, 'latest audit entry can revert');
  r = await c1.call('DELETE', `/api/products/${pTax.id}`);
  eq(r.status, 200, 'product re-deleted after revert test');

  r = await c1.call('POST', '/api/products', {
    sku: 'bad sku!!', name: 'x'.repeat(200), category: '', supplierName: '', unit: '',
    costPrice: -50, sellPrice: 'abc', stockQty: 5, reorderLevel: -1,
  });
  eq(r.status, 201, 'create product with dirty input 201');
  const p2 = r.data;
  eq(p2.sku, 'bad-sku--', 'sku sanitized');
  eq(p2.name.length, 120, 'name clamped to 120');
  eq(p2.costPrice, 0, 'negative cost clamped to 0');
  eq(p2.sellPrice, 0, 'non-numeric price falls back to 0');
  eq(p2.reorderLevel, 0, 'negative reorder clamped to 0');
  eq(p2.category, '', 'empty category stays empty (matches original clampStr semantics)');
  eq(p2.unit, '', 'empty unit stays empty (matches original clampStr semantics)');

  r = await c1.call('PATCH', `/api/products/${p1.id}`, { name: 'Widget Pro', sellPrice: 175 });
  eq(r.status, 200, 'patch product 200');
  r = await c1.call('PATCH', '/api/products/prd_does_not_exist', { name: 'Ghost' });
  eq(r.status, 404, 'patch missing product 404');

  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.length, 2, 'workbook has 2 products');
  let widget = wb.products.find((p: any) => p.id === p1.id);
  eq(widget.name, 'Widget Pro', 'product name persisted');
  eq(widget.sellPrice, 175, 'sell price persisted');
  eq(widget.stockQty, 10, 'untouched stock remains 10');
  eq(wb.sales.length, 0, 'no sales yet');

  // ---------- Sales + stock deduction / void restock ----------
  r = await c1.call('POST', '/api/sales', {
    input: {
      invoiceNo: 'INV-1', date: '2026-01-15', customerName: 'Walk-in Customer', productId: p1.id,
      sku: 'SKU-1', productName: 'Widget Pro', qty: 3, unitPrice: 175, unitCost: 100, discount: 0,
      taxAmount: 0, paymentMethod: 'Cash', status: 'Paid',
    },
  });
  eq(r.status, 201, 'create sale 201');
  const s1 = r.data;
  eq(s1.invoiceNo, 'INV-1', 'manual invoice number preserved');
  eq(s1.dateBs, '2082-10-01', 'sale derives BS date from AD date');
  eq(s1.buyerPan, '', 'buyer PAN defaults to empty');
  eq(s1.buyerAddress, '', 'buyer address defaults to empty');
  eq(s1.totalAmount, 525, 'sale total = 3 * 175');
  eq(s1.grossProfit, 225, 'sale gross profit = 525 - 300');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === p1.id).stockQty, 7, 'stock deducted 10 -> 7');

  // Sale for a product id that no longer exists must still record without crashing.
  r = await c1.call('POST', '/api/sales', {
    input: {
      invoiceNo: 'INV-MANUAL', date: '2026-01-15', customerName: 'Walk-in', productId: 'prd_missing',
      sku: 'MANUAL', productName: 'Manual Item', qty: 1, unitPrice: 50, unitCost: 20, discount: 0,
      taxAmount: 0, paymentMethod: 'Cash', status: 'Paid',
    },
  });
  eq(r.status, 201, 'manual sale with missing product id still records');
  r = await c1.call('DELETE', `/api/sales/${r.data.id}`);
  eq(r.status, 200, 'delete manual sale 200');

  // ---------- Nepal compliance: buyer PAN + gap-free fiscal-year invoice numbering ----------
  const saleBase = {
    customerName: 'Buyer', productId: '', sku: 'X', productName: 'Item', qty: 1, unitPrice: 25,
    unitCost: 10, discount: 0, taxAmount: 0, paymentMethod: 'Cash', status: 'Paid',
  };
  r = await c1.call('POST', '/api/sales', { input: { ...saleBase, invoiceNo: '', date: '2026-01-15', buyerPan: '12345' } });
  eq(r.status, 400, 'invalid buyer PAN rejected (400)');
  eq(r.data.error, 'Buyer PAN must be exactly 9 digits.', 'buyer PAN error message');
  r = await c1.call('POST', '/api/sales', {
    input: { ...saleBase, invoiceNo: '   ', date: '2026-01-15', buyerPan: '301-234-567', buyerAddress: '  Pokhara  ' },
  });
  eq(r.status, 201, 'auto-numbered sale 201');
  eq(r.data.invoiceNo, 'INV-2082-0001', 'blank invoice number gets first number of FY 2082/83');
  eq(r.data.dateBs, '2082-10-01', 'auto sale has derived BS date');
  eq(r.data.buyerPan, '301234567', 'buyer PAN normalized to 9 digits');
  eq(r.data.buyerAddress, 'Pokhara', 'buyer address stored/trimmed');
  const autoSale1 = r.data;
  // Manual number must be kept and must NOT consume the sequence.
  r = await c1.call('POST', '/api/sales', { input: { ...saleBase, invoiceNo: 'INV-MANUAL-2', date: '2026-01-15' } });
  eq(r.status, 201, 'manual-numbered sale 201');
  eq(r.data.invoiceNo, 'INV-MANUAL-2', 'manual invoice number preserved (not overwritten)');
  r = await c1.call('DELETE', `/api/sales/${r.data.id}`);
  // Last day of FY 2082/83 (Asar 32) still belongs to 2082.
  r = await c1.call('POST', '/api/sales', { input: { ...saleBase, invoiceNo: '', date: '2026-07-16' } });
  eq(r.data.invoiceNo, 'INV-2082-0002', 'second auto invoice in FY 2082/83');
  eq(r.data.dateBs, '2083-03-32', 'Asar 32 BS date supported');
  const autoSale2 = r.data;
  // Shrawan 1 (2026-07-17) starts FY 2083/84 -> sequence resets.
  r = await c1.call('POST', '/api/sales', { input: { ...saleBase, date: '2026-07-17' } });
  eq(r.data.invoiceNo, 'INV-2083-0001', 'fiscal year resets to 2083/84 on Shrawan 1');
  eq(r.data.dateBs, '2083-04-01', 'Shrawan 1 BS date');
  const autoSale3 = r.data;
  // Configurable prefix.
  r = await c1.call('PUT', '/api/profile', { invoicePrefix: 'abb' });
  eq(r.status, 200, 'update invoice prefix 200');
  r = await c1.call('POST', '/api/sales', { input: { ...saleBase, date: '2026-07-17' } });
  eq(r.data.invoiceNo, 'ABB-2083-0002', 'custom invoice prefix used');
  const autoSale4 = r.data;
  r = await c1.call('PUT', '/api/profile', { invoicePrefix: 'INV' });
  r = await c1.call('POST', '/api/sales', { input: { ...saleBase, date: '2026-01-16' } });
  eq(r.data.invoiceNo, 'INV-2082-0003', 'previous fiscal year sequence continues independently');
  eq(r.data.dateBs, '2082-10-02', 'second BS date conversion');
  const autoSale5 = r.data;
  for (const s of [autoSale1, autoSale2, autoSale3, autoSale4, autoSale5]) {
    r = await c1.call('DELETE', `/api/sales/${s.id}`);
    eq(r.status, 200, 'delete auto-numbered test sale 200');
  }

  r = await c1.call('PATCH', `/api/sales/${s1.id}/status`, { status: 'Bogus', paymentMethod: 'Cash' });
  eq(r.status, 400, 'invalid sale status rejected (400)');
  r = await c1.call('PATCH', `/api/sales/${s1.id}/status`, { status: 'Voided', paymentMethod: 'Cash' });
  eq(r.status, 200, 'void sale 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === p1.id).stockQty, 10, 'void restocked 7 -> 10');
  eq(wb.sales.find((s: any) => s.id === s1.id).status, 'Voided', 'sale status persisted as Voided');
  r = await c1.call('PATCH', `/api/sales/${s1.id}/status`, { status: 'Paid', paymentMethod: 'Cash' });
  eq(r.status, 409, 'voided sale is locked (409)');

  r = await c1.call('POST', '/api/sales', {
    input: {
      invoiceNo: 'INV-2', date: '2026-01-15', customerName: 'Walk-in Customer', productId: p1.id,
      sku: 'SKU-1', productName: 'Widget Pro', qty: 2, unitPrice: 175, unitCost: 100, discount: 10,
      taxAmount: 5, paymentMethod: 'Card', status: 'Pending',
    },
  });
  eq(r.status, 201, 'create second sale 201');
  const s2 = r.data;
  eq(s2.totalAmount, 345, 'sale total = (2*175 - 10) + 5');
  eq(s2.grossProfit, 140, 'sale gross profit = 340 - 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === p1.id).stockQty, 8, 'stock deducted 10 -> 8');
  r = await c1.call('DELETE', `/api/sales/${s2.id}`);
  eq(r.status, 200, 'delete sale 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === p1.id).stockQty, 8, 'delete sale keeps stock at 8 (same as before)');
  eq(wb.sales.length, 1, 'only the voided sale remains');

  // ---------- Purchases + stock receive ----------
  r = await c1.call('POST', '/api/purchases', {
    input: {
      poNo: 'PO-1', date: '2026-01-16', supplierName: 'Acme', productId: p1.id, sku: 'SKU-1',
      productName: 'Widget Pro', qty: 5, unitCost: 120, status: 'Ordered', paymentStatus: 'Unpaid',
    },
  });
  eq(r.status, 201, 'create purchase 201');
  const po1 = r.data;
  eq(po1.poNo, 'PO-1', 'manual PO number preserved');
  eq(po1.dateBs, '2082-10-02', 'purchase derives BS date');
  eq(po1.totalCost, 600, 'purchase total = 5 * 120');

  // Auto PO numbering per fiscal year (manual PO-1 above must not consume the sequence).
  const poBase = { supplierName: 'Auto', productId: '', sku: 'X', productName: 'Item', qty: 1, unitCost: 10, status: 'Ordered', paymentStatus: 'Unpaid' };
  r = await c1.call('POST', '/api/purchases', { input: { ...poBase, poNo: '', date: '2026-01-16' } });
  eq(r.status, 201, 'auto-numbered purchase 201');
  eq(r.data.poNo, 'PO-2082-0001', 'blank PO number gets PO-2082-0001');
  eq(r.data.dateBs, '2082-10-02', 'auto purchase BS date');
  const autoPo1 = r.data;
  r = await c1.call('POST', '/api/purchases', { input: { ...poBase, date: '2026-07-16' } });
  eq(r.data.poNo, 'PO-2082-0002', 'second auto PO in FY 2082/83');
  const autoPo2 = r.data;
  r = await c1.call('POST', '/api/purchases', { input: { ...poBase, date: '2026-07-17' } });
  eq(r.data.poNo, 'PO-2083-0001', 'PO sequence resets in FY 2083/84');
  const autoPo3 = r.data;
  for (const po of [autoPo1, autoPo2, autoPo3]) {
    r = await c1.call('DELETE', `/api/purchases/${po.id}`);
    eq(r.status, 200, 'delete auto-numbered test purchase 200');
  }
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.find((p: any) => p.id === p1.id).stockQty, 8, 'Ordered purchase does not change stock');

  r = await c1.call('PATCH', `/api/purchases/${po1.id}/status`, { status: 'Received', paymentStatus: 'Paid' });
  eq(r.status, 200, 'receive purchase 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  widget = wb.products.find((p: any) => p.id === p1.id);
  eq(widget.stockQty, 13, 'received purchase added stock 8 -> 13');
  eq(widget.costPrice, 120, 'received purchase updated cost price');

  r = await c1.call('PATCH', `/api/purchases/${po1.id}/status`, { status: 'Cancelled', paymentStatus: 'Paid' });
  eq(r.status, 200, 'cancel purchase 200');
  r = await c1.call('PATCH', `/api/purchases/${po1.id}/status`, { status: 'Ordered', paymentStatus: 'Paid' });
  eq(r.status, 409, 'cancelled purchase is locked (409)');
  r = await c1.call('PATCH', `/api/purchases/${po1.id}/status`, { status: 'Weird', paymentStatus: 'Paid' });
  eq(r.status, 400, 'invalid purchase status rejected (400)');

  // ---------- Expenses ----------
  r = await c1.call('POST', '/api/expenses', {
    refNo: 'EXP-1', date: '2026-01-17', category: 'Utilities', description: 'Electricity', amount: 50.5, paymentMethod: 'Cash',
  });
  eq(r.status, 201, 'create expense 201');
  const e1 = r.data;
  eq(e1.dateBs, '2082-10-03', 'expense derives BS date');
  r = await c1.call('PATCH', `/api/expenses/${e1.id}`, { amount: 60, date: '2026-01-18', category: 'NotACategory', paymentMethod: 'Bitcoin' });
  eq(r.status, 200, 'patch expense 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  let exp = wb.expenses.find((e: any) => e.id === e1.id);
  eq(exp.amount, 60, 'expense amount updated');
  eq(exp.dateBs, '2082-10-04', 'expense BS date follows AD date edit');
  eq(exp.category, 'Other', 'invalid expense category falls back to Other');
  eq(exp.paymentMethod, 'Cash', 'invalid expense payment method falls back to Cash');
  r = await c1.call('DELETE', `/api/expenses/${e1.id}`);
  eq(r.status, 200, 'delete expense 200');
  r = await c1.call('DELETE', `/api/expenses/${e1.id}`);
  eq(r.status, 404, 'deleting missing expense returns 404');

  // ---------- Customers ----------
  r = await c1.call('POST', '/api/customers', {
    name: 'Maya Patel', phone: '123', email: 'maya@example.com', pan: '301-234-567', address: 'Lakeside, Pokhara',
    isVatRegistered: true, balanceDue: 100, notes: 'regular',
  });
  eq(r.status, 201, 'create customer 201');
  const cus1 = r.data;
  eq(cus1.pan, '301234567', 'customer PAN normalized');
  eq(cus1.address, 'Lakeside, Pokhara', 'customer address saved');
  eq(cus1.isVatRegistered, true, 'customer VAT flag saved');
  r = await c1.call('PATCH', `/api/customers/${cus1.id}`, { balanceDue: 50, pan: '  ', isVatRegistered: false });
  eq(r.status, 200, 'patch customer 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  const cusRow = wb.customers.find((c: any) => c.id === cus1.id);
  eq(cusRow.balanceDue, 50, 'customer balance updated');
  eq(cusRow.pan, '', 'customer PAN can be cleared');
  eq(cusRow.isVatRegistered, false, 'customer VAT flag updated');
  r = await c1.call('PATCH', `/api/customers/${cus1.id}`, { pan: '123' });
  eq(r.status, 400, 'invalid customer PAN rejected (400)');
  r = await c1.call('POST', '/api/customers', { name: 'Bad PAN', pan: 'abcdefghi', phone: '', email: '', address: '', isVatRegistered: false, balanceDue: 0, notes: '' });
  eq(r.status, 400, 'create customer with invalid PAN rejected (400)');
  r = await c1.call('DELETE', `/api/customers/${cus1.id}`);
  eq(r.status, 200, 'delete customer 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.customers.length, 0, 'customer removed');

  // ---------- Suppliers ----------
  r = await c1.call('POST', '/api/suppliers', {
    name: 'Acme', contactPerson: 'Dan', phone: '', email: '', pan: '987654321', address: 'Biratnagar',
    isVatRegistered: true, leadTimeDays: 4, balanceOwed: 0, notes: '',
  });
  eq(r.status, 201, 'create supplier 201');
  const sup1 = r.data;
  eq(sup1.pan, '987654321', 'supplier PAN saved');
  eq(sup1.address, 'Biratnagar', 'supplier address saved');
  eq(sup1.isVatRegistered, true, 'supplier VAT flag saved');
  r = await c1.call('PATCH', `/api/suppliers/${sup1.id}`, { leadTimeDays: 7, balanceOwed: 250, pan: '12345' });
  eq(r.status, 400, 'invalid supplier PAN rejected (400)');
  r = await c1.call('PATCH', `/api/suppliers/${sup1.id}`, { leadTimeDays: 7, balanceOwed: 250 });
  eq(r.status, 200, 'patch supplier 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.suppliers.find((s: any) => s.id === sup1.id).leadTimeDays, 7, 'supplier lead time updated');
  eq(wb.suppliers.find((s: any) => s.id === sup1.id).balanceOwed, 250, 'supplier balance updated');
  eq(wb.suppliers.find((s: any) => s.id === sup1.id).pan, '987654321', 'supplier PAN kept after partial patch');
  r = await c1.call('DELETE', `/api/suppliers/${sup1.id}`);
  eq(r.status, 200, 'delete supplier 200');

  // ---------- Scratch cells ----------
  r = await c1.call('PUT', '/api/scratch-cells/a1', { row: 1, col: 0, raw: '=SUM(1,2)' });
  eq(r.status, 200, 'save scratch cell 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.scratchCells.length, 1, 'one scratch cell stored');
  eq(wb.scratchCells[0].id, 'A1', 'cell id uppercased');
  eq(wb.scratchCells[0].raw, '=SUM(1,2)', 'cell raw stored');
  eq(wb.scratchCells[0].ownerId, uid1, 'cell ownerId');
  r = await c1.call('PUT', '/api/scratch-cells/A1', { row: 1, col: 0, raw: '=SUM(10,20)' });
  eq(r.status, 200, 'update scratch cell 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.scratchCells.length, 1, 'update did not duplicate cell');
  eq(wb.scratchCells[0].raw, '=SUM(10,20)', 'cell raw updated');
  r = await c1.call('PUT', '/api/scratch-cells/A1', { row: 1, col: 0, raw: '   ' });
  eq(r.status, 200, 'clear scratch cell 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.scratchCells.length, 0, 'blank raw deletes the cell');
  r = await c1.call('PUT', '/api/scratch-cells/@@@', { row: 1, col: 0, raw: 'x' });
  eq(r.status, 400, 'invalid cell address rejected');

  // ---------- Bill template ----------
  r = await c1.call('GET', '/api/bill-template');
  eq(r.status, 200, 'get bill template 200');
  eq(r.data.shopName, 'Updated Shop', 'default template uses current shop name');
  eq(r.data.invoiceTitle, 'TAX INVOICE', 'default invoice title');
  eq(r.data.paperSize, 'A4', 'default paper size');
  eq(r.data.accentColor, '#107c41', 'default accent color');
  eq(r.data.panVatNo, '301234567', 'default template prefills shop PAN');
  eq(r.data.address, 'New Road, Kathmandu', 'default template prefills shop address');
  eq(r.data.showBuyerPan, true, 'default template shows buyer PAN');
  eq(r.data.showAmountInWords, true, 'default template shows amount in words');
  eq(r.data.showBsDate, true, 'default template shows BS date');
  const savedTemplate = {
    ...r.data, invoiceTitle: 'BILL', paperSize: '80mm', accentColor: 'not-a-color', showSignature: false,
    showBuyerPan: false, showAmountInWords: false, showBsDate: false,
  };
  r = await c1.call('PUT', '/api/bill-template', savedTemplate);
  eq(r.status, 200, 'save bill template 200');
  eq(r.data.accentColor, '#107c41', 'invalid accent color falls back to default');
  eq(r.data.paperSize, '80mm', 'paper size saved');
  eq(r.data.ownerId, uid1, 'template owner set');
  r = await c1.call('GET', '/api/bill-template');
  eq(r.data.invoiceTitle, 'BILL', 'template title persisted');
  eq(r.data.showSignature, false, 'template toggle persisted');
  eq(r.data.showTerms, true, 'other toggles preserved');
  eq(r.data.showBuyerPan, false, 'showBuyerPan toggle persisted');
  eq(r.data.showAmountInWords, false, 'showAmountInWords toggle persisted');
  eq(r.data.showBsDate, false, 'showBsDate toggle persisted');
  // Legacy clients omitting the new toggles fall back to visible.
  const legacyTemplate = { ...r.data } as Record<string, unknown>;
  delete legacyTemplate.showBuyerPan;
  delete legacyTemplate.showAmountInWords;
  delete legacyTemplate.showBsDate;
  r = await c1.call('PUT', '/api/bill-template', legacyTemplate);
  eq(r.status, 200, 'save legacy template without new toggles 200');
  eq(r.data.showBuyerPan, true, 'omitted showBuyerPan defaults true');
  eq(r.data.showAmountInWords, true, 'omitted showAmountInWords defaults true');
  eq(r.data.showBsDate, true, 'omitted showBsDate defaults true');

  // ---------- Batch import ----------
  r = await c1.call('POST', '/api/import/products', {
    rows: [
      { sku: 'IMP-1', name: 'Imported One', category: 'Snacks', supplierName: '', unit: 'pcs', costPrice: 10, sellPrice: 20, stockQty: 4, reorderLevel: 1 },
      { sku: 'IMP-2', name: 'Imported Two', category: 'Snacks', supplierName: '', unit: 'pcs', costPrice: 5, sellPrice: 9, stockQty: 6, reorderLevel: 1 },
    ],
  });
  eq(r.status, 201, 'import products 201');
  eq(r.data.length, 2, 'imported 2 products');
  eq(r.data[0].ownerId, uid1, 'imported products owned by session user');
  r = await c1.call('POST', '/api/import/sales', {
    rows: [{
      invoiceNo: 'IMP-INV', date: '2026-01-18', customerName: 'Imported', productId: '', sku: 'IMP-1',
      productName: 'Imported One', qty: 1, unitPrice: 20, unitCost: 10, discount: 0, taxAmount: 0,
      paymentMethod: 'Cash', status: 'Paid',
    }],
  });
  eq(r.status, 201, 'import sales 201');
  eq(r.data.length, 1, 'imported 1 sale');
  eq(r.data[0].totalAmount, 20, 'imported sale total computed');
  eq(r.data[0].grossProfit, 10, 'imported sale profit computed');
  eq(r.data[0].dateBs, '2082-10-04', 'imported sale derives BS date');
  eq(r.data[0].invoiceNo, 'IMP-INV', 'imported sale keeps provided invoice number');
  eq(r.data[0].buyerPan, '', 'imported sale buyer PAN defaults empty');
  r = await c1.call('POST', '/api/import/sales', {
    rows: [{
      invoiceNo: '', date: '2026-01-18', customerName: 'Imported', productId: '', sku: 'IMP-1',
      productName: 'Imported One', qty: 1, unitPrice: 20, unitCost: 10, discount: 0, taxAmount: 0,
      paymentMethod: 'Cash', status: 'Paid',
    }],
  });
  eq(r.status, 201, 'import sale with blank invoice number still processed');
  eq(r.data.length, 1, 'blank invoice import row created');
  eq(r.data[0].invoiceNo, 'INV-2082-0004', 'blank imported invoice number uses the FY sequence');
  r = await c1.call('DELETE', `/api/sales/${r.data[0].id}`);
  eq(r.status, 200, 'delete auto-numbered import sale 200');
  r = await c1.call('POST', '/api/import/sales', {
    rows: [{
      invoiceNo: 'IMP-BAD-PAN', date: '2026-01-18', customerName: 'Imported', productId: '', sku: 'IMP-1',
      productName: 'Imported One', qty: 1, unitPrice: 20, unitCost: 10, discount: 0, taxAmount: 0,
      paymentMethod: 'Cash', status: 'Paid', buyerPan: 'bad',
    }],
  });
  eq(r.status, 400, 'import sale with invalid buyer PAN rejected (400)');
  r = await c1.call('POST', '/api/import/expenses', {
    rows: [{ refNo: 'IMP-EXP', date: '2026-01-18', category: 'Rent', description: 'Rent', amount: 500, paymentMethod: 'Cash' }],
  });
  eq(r.status, 201, 'import expenses 201');
  eq(r.data.length, 1, 'imported 1 expense');
  eq(r.data[0].dateBs, '2082-10-04', 'imported expense derives BS date');
  r = await c1.call('POST', '/api/import/products', { rows: 'not-an-array' });
  eq(r.status, 201, 'import with non-array rows does not crash');
  eq(r.data.length, 0, 'non-array import creates nothing');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.length, 4, 'workbook now has 4 products (2 manual + 2 imported)');
  eq(wb.products.find((p: any) => p.id === p1.id).stockQty, 13, 'imports do not change stock');

  // ---------- Sample data seed ----------
  r = await c1.call('POST', '/api/seed-sample');
  eq(r.status, 200, 'seed sample 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.length, 8, 'seed added 4 demo products');
  eq(wb.sales.length, 4, 'workbook has 4 sales (voided + imported + 2 demo)');
  ok(wb.products.some((p: any) => p.sku === 'BEV-101'), 'demo product BEV-101 present');
  ok(wb.sales.some((s: any) => s.invoiceNo === 'INV-1001' && s.totalAmount === 98.31), 'demo sale INV-1001 total 98.31 (13% VAT)');
  ok(wb.sales.some((s: any) => s.invoiceNo === 'INV-1002' && s.totalAmount === 78.65), 'demo sale INV-1002 total 78.65 (13% VAT)');
  ok(
    wb.sales.find((s: any) => s.invoiceNo === 'INV-1001').taxAmount === 11.31 &&
      wb.sales.find((s: any) => s.invoiceNo === 'INV-1002').taxAmount === 9.05,
    'demo sale VAT amounts at 13%'
  );
  ok(wb.purchases.some((p: any) => p.poNo === 'PO-2001' && p.totalCost === 220), 'demo purchase PO-2001 present');
  ok(wb.expenses.some((e: any) => e.refNo === 'EXP-301' && e.amount === 145), 'demo expense EXP-301 present');
  ok(wb.customers.some((c: any) => c.name === 'Maya Patel'), 'demo customer present');
  ok(wb.suppliers.some((s: any) => s.name === 'Highland Roasters'), 'demo supplier present');
  eq(wb.sales.filter((s: any) => s.invoiceNo === 'INV-1001')[0].date < wb.sales.filter((s: any) => s.invoiceNo === 'INV-1002')[0].date, true, 'sales sorted newest first');
  r = await c1.call('GET', '/api/profile');
  eq(r.data.sampleSeeded, true, 'profile flagged as seeded');

  // Seed accounting reconstructs opening stock so the stock ledger ends at product master stock.
  r = await c1.call('GET', '/api/accounting/stock-valuation');
  eq(r.status, 200, 'stock valuation after seed 200');
  const demoStockRows = (r.data.rows as any[]).filter((row) => ['BEV-101', 'KIT-204', 'PAN-308'].includes(row.sku));
  ok(
    demoStockRows.length === 3 && demoStockRows.every((row) => Math.abs(row.balanceQty - row.productStockQty) < 1e-6),
    'demo seed stock ledger quantities match product master stock'
  );
  const demoStockValue = demoStockRows.reduce((sum, row) => sum + row.balanceValue, 0);
  ok(Math.abs(demoStockValue - 611.4) < 0.005, 'demo seed stock value equals product master value');
  ok(Math.abs(r.data.delta) < 0.005, 'demo seed inventory GL ties to stock ledger');

  r = await c1.call('POST', '/api/seed-sample');
  eq(r.status, 200, 're-seeding 200');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.length, 8, 're-seed is idempotent for products');
  eq(wb.sales.length, 4, 're-seed is idempotent for sales');
  r = await c1.call('GET', '/api/accounting/stock-valuation');
  const demoStockRows2 = (r.data.rows as any[]).filter((row) => ['BEV-101', 'KIT-204', 'PAN-308'].includes(row.sku));
  ok(
    demoStockRows2.length === 3 &&
      demoStockRows2.every((row) => Math.abs(row.balanceQty - row.productStockQty) < 1e-6) &&
      Math.abs(demoStockRows2.reduce((sum, row) => sum + row.balanceValue, 0) - 611.4) < 0.005 &&
      Math.abs(r.data.delta) < 0.005,
    're-seed keeps stock ledger matched to product stock and GL'
  );

  // ---------- Second user: isolation ----------
  r = await c2.call('POST', '/api/auth/register', { username: 'otheruser', password: 'secret456' });
  eq(r.status, 201, 'register second user 201');
  const uid2 = r.data.user.uid as string;
  ok(uid2 !== uid1, 'second user has different uid');
  r = await c2.call('GET', '/api/profile');
  eq(r.data.shopName, "otheruser's Shop", 'default shop name uses username');
  eq(r.data.sampleSeeded, false, 'second user profile is separate');
  r = await c2.call('GET', '/api/workbook');
  eq(r.data.products.length, 0, 'second user sees no products');
  eq(r.data.sales.length, 0, 'second user sees no sales');
  eq(r.data.scratchCells.length, 0, 'second user sees no scratch cells');

  // Each shop has its own invoice sequence: second user starts at INV-2082-0001.
  r = await c2.call('POST', '/api/sales', {
    input: {
      invoiceNo: '', date: '2026-01-15', customerName: 'Other Buyer', productId: '', sku: 'X', productName: 'Item',
      qty: 1, unitPrice: 10, unitCost: 5, discount: 0, taxAmount: 0, paymentMethod: 'Cash', status: 'Paid',
    },
  });
  eq(r.status, 201, 'second user auto sale 201');
  eq(r.data.invoiceNo, 'INV-2082-0001', 'second user has an isolated invoice sequence');
  eq(r.data.ownerId, uid2, 'second user sale owned by second user');
  r = await c2.call('DELETE', `/api/sales/${r.data.id}`);
  eq(r.status, 200, 'second user deletes own test sale 200');
  r = await c2.call('POST', '/api/sales', {
    input: {
      invoiceNo: '', date: '2026-01-15', customerName: 'Other Buyer', productId: '', sku: 'X', productName: 'Item',
      qty: 1, unitPrice: 10, unitCost: 5, discount: 0, taxAmount: 0, paymentMethod: 'Cash', status: 'Paid',
    },
  });
  eq(r.data.invoiceNo, 'INV-2082-0002', 'second user sequence advances independently of first user');
  r = await c2.call('DELETE', `/api/sales/${r.data.id}`);
  eq(r.status, 200, 'second user deletes second test sale 200');

  r = await c2.call('PATCH', `/api/products/${p1.id}`, { name: 'Hacked' });
  eq(r.status, 404, 'cross-user product update rejected (404)');
  r = await c2.call('DELETE', `/api/products/${p1.id}`);
  eq(r.status, 404, 'cross-user product delete rejected (404)');
  r = await c2.call('PATCH', `/api/sales/${s1.id}/status`, { status: 'Paid', paymentMethod: 'Cash' });
  eq(r.status, 404, 'cross-user sale update rejected (404)');
  r = await c2.call('DELETE', `/api/expenses/exp_demo_1`);
  eq(r.status, 404, 'cross-user expense delete rejected (404)');
  r = await c2.call('POST', '/api/seed-sample');
  eq(r.status, 200, 'other user seeds only their own shop');
  r = await c2.call('GET', '/api/workbook');
  eq(r.data.products.length, 4, 'second user has their own 4 demo products');
  ok(r.data.products.every((p: any) => p.ownerId === uid2), 'second user demo rows are owned by second user');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.length, 8, 'first user still has all 8 products after second user seeded (no demo-id collision)');
  widget = wb.products.find((p: any) => p.id === p1.id);
  eq(widget.name, 'Widget Pro', 'first user product untouched by cross-user attempts');
  eq(widget.stockQty, 13, 'first user stock untouched');
  ok(wb.products.every((p: any) => p.ownerId === uid1), 'all first-user rows owned by first user');

  // ---------- Phase 2: double-entry engine & financial statements ----------
  {
    const c3 = makeClient(base);
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const summaryOf = async (client: ReturnType<typeof makeClient>) => {
      const res = await client.call('GET', '/api/accounting/summary');
      eq(res.status, 200, 'accounting summary 200');
      return res.data;
    };
    const assertInvariants = (s: any, label: string) => {
      eq(s.trialBalance.balanced, true, `${label}: trial balance debits = credits`);
      eq(s.trialBalance.totalDebit, s.trialBalance.totalCredit, `${label}: TB totals equal`);
      ok(Math.abs(s.glInventoryBalance - s.stockMoveValue) < 0.005, `${label}: inventory GL = Σ stock_moves`);
      ok(Math.abs(s.arBalance - s.unpaidSalesTotal) < 0.005, `${label}: AR GL = Σ unpaid sales`);
      ok(Math.abs(s.apBalance - s.unpaidPurchasesTotal) < 0.005, `${label}: AP GL = Σ unpaid purchases`);
      eq(s.balanceSheet.balanced, true, `${label}: balance sheet balances`);
      ok(Math.abs(s.balanceSheet.totalAssets - s.balanceSheet.totalLiabilitiesAndEquity) < 0.005, `${label}: A = L + E`);
    };
    const dbInvariants = (label: string) => {
      const unbalanced = db
        .prepare(
          `SELECT owner_id, entry_id, SUM(debit) AS d, SUM(credit) AS c FROM journal_lines
           GROUP BY owner_id, entry_id HAVING ABS(COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0)) > 0.005`
        )
        .all();
      eq(unbalanced.length, 0, `${label}: no unbalanced journal entry in DB`);
      const invRows = db
        .prepare(
          `SELECT a.owner_id AS owner_id, COALESCE(SUM(jl.debit - jl.credit), 0) AS gl
           FROM accounts a
           LEFT JOIN journal_lines jl ON jl.owner_id = a.owner_id AND jl.account_id = a.id
           WHERE a.system_key = 'inventory' GROUP BY a.owner_id`
        )
        .all() as any[];
      for (const row of invRows) {
        const sm = db
          .prepare(
            `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN value ELSE -value END), 0) AS v
             FROM stock_moves WHERE owner_id = ?`
          )
          .get(row.owner_id) as any;
        ok(Math.abs(row.gl - sm.v) < 0.005, `${label}: DB inventory GL = Σ stock_moves for ${row.owner_id}`);
      }
    };

    // Auth + fresh chart of accounts
    r = await anon.call('GET', '/api/accounting/summary');
    eq(r.status, 401, 'accounting API requires auth');
    r = await c3.call('POST', '/api/auth/register', { username: 'acctuser', password: 'secret789', shopName: 'Ledger Shop' });
    eq(r.status, 201, 'accounting user registered');
    let s = await summaryOf(c3);
    assertInvariants(s, 'fresh shop');
    eq(s.accounts.length, 34, 'fresh shop gets seeded chart of accounts (34 accounts)');
    eq(s.journalCount, 0, 'fresh shop has no journal entries');
    eq(s.inventoryValue, 0, 'fresh shop inventory value 0');
    r = await c3.call('GET', '/api/accounting/reconcile/voucher?voucher=INV');
    eq(r.status, 200, 'voucher reconciliation search 200');
    ok(Array.isArray(r.data.sales) && Array.isArray(r.data.purchases) && Array.isArray(r.data.payments) && Array.isArray(r.data.journals), 'voucher reconciliation returns match arrays');
    r = await c3.call('GET', '/api/accounting/accounts');
    eq(r.status, 200, 'accounts endpoint 200');
    eq(r.data.length, 34, 'accounts endpoint returns chart of accounts');
    r = await c3.call('GET', '/api/accounting/journal?from=not-a-date');
    eq(r.status, 400, 'invalid accounting date filter rejected');

    // Opening stock for a new product with stock
    r = await c3.call('POST', '/api/products', {
      sku: 'A-1', name: 'Accounting Widget', category: 'Test', supplierName: 'Sup', unit: 'pcs',
      costPrice: 100, sellPrice: 150, stockQty: 10, reorderLevel: 1,
    });
    eq(r.status, 201, 'accounting product created');
    const ap1 = r.data;
    s = await summaryOf(c3);
    assertInvariants(s, 'after opening stock');
    eq(s.journalCount, 1, 'opening stock posts one journal entry');
    eq(s.glInventoryBalance, 1000, 'opening stock Dr Inventory 1000');
    eq(s.inventoryValue, 1000, 'stock valuation = 1000');
    ok(
      s.balanceSheet.equity.some((row: any) => row.name === "Owner's Capital" && row.amount === 1000),
      'opening stock Cr Capital 1000'
    );

    // Paid cash sale: Dr Cash / Cr Sales + Output VAT, Dr COGS / Cr Inventory
    r = await c3.call('POST', '/api/sales', {
      input: {
        invoiceNo: '', date: today, customerName: 'Cash Customer', productId: ap1.id, sku: 'A-1',
        productName: 'Accounting Widget', qty: 3, unitPrice: 150, unitCost: 100, discount: 0,
        taxAmount: 58.5, paymentMethod: 'Cash', status: 'Paid',
      },
    });
    eq(r.status, 201, 'accounting cash sale 201');
    const acctSale1 = r.data;
    eq(acctSale1.paidAmount, 508.5, 'paid sale records full paid amount');
    eq(acctSale1.dueAmount, 0, 'paid sale has no due amount');
    s = await summaryOf(c3);
    assertInvariants(s, 'after paid cash sale');
    eq(s.cashBalance, 508.5, 'cash account = 508.50 (incl. VAT)');
    eq(s.glInventoryBalance, 700, 'weighted average COGS 300 leaves inventory 700');
    eq(s.profitLoss.totalIncome, 450, 'P&L income = taxable sales 450');
    eq(s.profitLoss.totalCogs, 300, 'P&L COGS = 300');
    eq(s.profitLoss.netProfit, 150, 'P&L net profit 150');
    eq(s.journalCount, 2, 'sale posts one more journal entry');
    ok(
      s.trialBalance.rows.some((row: any) => row.name === 'Output VAT (Payable)' && row.credit === 58.5),
      'output VAT 58.50 credited'
    );

    // Credit (Pending) sale -> AR
    r = await c3.call('POST', '/api/sales', {
      input: {
        invoiceNo: '', date: today, customerName: 'Credit Customer', productId: ap1.id, sku: 'A-1',
        productName: 'Accounting Widget', qty: 2, unitPrice: 150, unitCost: 100, discount: 0,
        taxAmount: 39, paymentMethod: 'Credit', status: 'Pending',
      },
    });
    eq(r.status, 201, 'credit sale 201');
    const acctSale2 = r.data;
    eq(acctSale2.paidAmount, 0, 'pending sale paid amount 0');
    eq(acctSale2.dueAmount, 339, 'pending sale due = total 339');
    s = await summaryOf(c3);
    assertInvariants(s, 'after credit sale');
    eq(s.arBalance, 339, 'AR = 339 after credit sale');
    eq(s.unpaidSalesTotal, 339, 'unpaid sales total = 339');
    eq(s.glInventoryBalance, 500, 'inventory 500 after second sale (avg cost 100)');
    r = await c3.call('GET', '/api/accounting/aging?partyType=customer');
    eq(r.status, 200, 'AR aging 200');
    eq(r.data.total, 339, 'AR aging total ties to AR control');
    eq(r.data.controlAccountBalance, 339, 'AR aging control balance = GL AR');
    eq(r.data.parties.length, 1, 'AR aging groups by customer');
    eq(r.data.parties[0].partyName, 'Credit Customer', 'AR aging party name');

    // Receipts against a credit sale
    r = await c3.call('POST', '/api/accounting/receipts', { saleId: acctSale2.id, amount: 100, mode: 'Cash', date: today });
    eq(r.status, 201, 'partial receipt 201');
    eq(r.data.dueAmount, 239, 'partial receipt leaves 239 due');
    eq(r.data.status, 'Partial', 'partially paid sale becomes Partial');
    wb = (await c3.call('GET', '/api/workbook')).data;
    eq(wb.sales.find((x: any) => x.id === acctSale2.id).paidAmount, 100, 'sale paid amount persisted from receipt');
    eq(wb.sales.find((x: any) => x.id === acctSale2.id).status, 'Partial', 'sale status persisted as Partial');
    s = await summaryOf(c3);
    assertInvariants(s, 'after partial receipt');
    eq(s.arBalance, 239, 'AR reduced to 239 after receipt');
    eq(s.cashBalance, 608.5, 'cash increased by receipt 100');
    r = await c3.call('POST', '/api/accounting/receipts', { saleId: acctSale2.id, amount: 500, mode: 'Cash', date: today });
    eq(r.status, 400, 'overpayment rejected 400');
    r = await c3.call('POST', '/api/accounting/receipts', { saleId: acctSale2.id, amount: 239, mode: 'Bank Transfer', date: today });
    eq(r.status, 201, 'final receipt 201');
    eq(r.data.status, 'Paid', 'fully paid sale becomes Paid');
    s = await summaryOf(c3);
    assertInvariants(s, 'after full receipt');
    eq(s.arBalance, 0, 'AR back to 0 after full receipt');
    eq(s.unpaidSalesTotal, 0, 'no unpaid sales after full receipt');
    eq(s.bankBalance, 239, 'bank account +239');

    // Purchases: Ordered posts nothing; Received posts inventory and AP/cash
    const purchaseCountBefore = s.journalCount;
    r = await c3.call('POST', '/api/purchases', {
      input: {
        poNo: '', date: today, supplierName: 'Wholesale Co', productId: ap1.id, sku: 'A-1',
        productName: 'Accounting Widget', qty: 5, unitCost: 120, status: 'Ordered', paymentStatus: 'Unpaid',
      },
    });
    eq(r.status, 201, 'ordered purchase 201');
    const acctPo1 = r.data;
    eq(acctPo1.dueAmount, 0, 'ordered purchase carries no payable');
    s = await summaryOf(c3);
    assertInvariants(s, 'after ordered purchase');
    eq(s.journalCount, purchaseCountBefore, 'ordered purchase posts no journal');
    eq(s.glInventoryBalance, 500, 'ordered purchase does not change inventory');
    r = await c3.call('PATCH', `/api/purchases/${acctPo1.id}/status`, { status: 'Received', paymentStatus: 'Paid' });
    eq(r.status, 200, 'receive + pay purchase 200');
    s = await summaryOf(c3);
    assertInvariants(s, 'after received paid purchase');
    eq(s.glInventoryBalance, 1100, 'received purchase adds 600 inventory');
    eq(s.cashBalance, 8.5, 'paid purchase credits cash 600 (608.5 - 600)');
    eq(s.apBalance, 0, 'paid purchase leaves no AP');
    r = await c3.call('POST', '/api/purchases', {
      input: {
        poNo: '', date: today, supplierName: 'Wholesale Co', productId: ap1.id, sku: 'A-1',
        productName: 'Accounting Widget', qty: 5, unitCost: 140, status: 'Received', paymentStatus: 'Unpaid',
      },
    });
    eq(r.status, 201, 'received unpaid purchase 201');
    const acctPo2 = r.data;
    eq(acctPo2.dueAmount, 700, 'unpaid received purchase due 700');
    s = await summaryOf(c3);
    assertInvariants(s, 'after received unpaid purchase');
    eq(s.glInventoryBalance, 1800, 'inventory 1800 after second purchase');
    eq(s.apBalance, 700, 'AP = 700');
    eq(s.unpaidPurchasesTotal, 700, 'unpaid purchases total 700');
    r = await c3.call('GET', '/api/accounting/aging?partyType=supplier');
    eq(r.status, 200, 'AP aging 200');
    eq(r.data.total, 700, 'AP aging total ties to AP');
    eq(r.data.controlAccountBalance, 700, 'AP aging control = GL AP');
    r = await c3.call('POST', '/api/accounting/supplier-payments', { purchaseId: acctPo2.id, amount: 200, mode: 'Bank Transfer', date: today });
    eq(r.status, 201, 'supplier payment 201');
    eq(r.data.dueAmount, 500, 'supplier payment leaves 500 due');
    eq(r.data.paymentStatus, 'Partial', 'purchase payment status Partial');
    s = await summaryOf(c3);
    assertInvariants(s, 'after supplier payment');
    eq(s.apBalance, 500, 'AP reduced to 500');
    eq(s.bankBalance, 39, 'bank = 239 - 200');
    eq(s.unpaidPurchasesTotal, 500, 'unpaid purchases 500');

    // Weighted-average stock valuation
    r = await c3.call('GET', '/api/accounting/stock-valuation');
    eq(r.status, 200, 'stock valuation 200');
    eq(r.data.totalValue, 1800, 'stock valuation total 1800');
    eq(r.data.delta, 0, 'stock valuation ties to inventory GL (delta 0)');
    eq(r.data.rows[0].balanceQty, 15, 'stock ledger qty 15 (10 - 3 - 2 + 5 + 5)');
    eq(r.data.rows[0].avgCost, 120, 'weighted average cost 120 (1800 / 15)');
    eq(r.data.rows[0].productStockQty, 15, 'product stock qty agrees before legacy delete edge cases');

    // Void returns the trial balance and P&L to their prior state
    const beforeSale3 = await summaryOf(c3);
    r = await c3.call('POST', '/api/sales', {
      input: {
        invoiceNo: '', date: today, customerName: 'Void Me', productId: ap1.id, sku: 'A-1',
        productName: 'Accounting Widget', qty: 4, unitPrice: 150, unitCost: 120, discount: 0,
        taxAmount: 78, paymentMethod: 'Credit', status: 'Pending',
      },
    });
    eq(r.status, 201, 'credit sale 3 201');
    const acctSale3 = r.data;
    s = await summaryOf(c3);
    assertInvariants(s, 'after sale 3');
    eq(s.glInventoryBalance, 1320, 'sale 3 COGS 480 uses weighted average 120/unit');
    eq(s.arBalance, 678, 'AR = 678 after sale 3');
    eq(s.profitLoss.totalCogs, 980, 'P&L COGS = 980 after sale 3');
    r = await c3.call('PATCH', `/api/sales/${acctSale3.id}/status`, { status: 'Voided', paymentMethod: 'Credit' });
    eq(r.status, 200, 'void sale 3 200');
    s = await summaryOf(c3);
    assertInvariants(s, 'after void sale 3');
    eq(
      JSON.stringify(s.trialBalance.rows),
      JSON.stringify(beforeSale3.trialBalance.rows),
      'void returns trial balance to prior state'
    );
    eq(JSON.stringify(s.profitLoss), JSON.stringify(beforeSale3.profitLoss), 'void returns P&L to prior state');
    eq(s.glInventoryBalance, 1800, 'void restores inventory 1800');
    eq(s.arBalance, 0, 'AR back to 0 after void');
    eq(s.unpaidSalesTotal, 0, 'unpaid sales back to 0 after void');
    eq(s.profitLoss.totalCogs, 500, 'COGS back to 500 after void');

    // Expenses: create, update (purge + repost), delete
    r = await c3.call('POST', '/api/expenses', { refNo: 'E-1', date: today, category: 'Utilities', description: 'Power', amount: 50.5, paymentMethod: 'Cash' });
    eq(r.status, 201, 'expense 1 201');
    const acctExp1 = r.data;
    s = await summaryOf(c3);
    assertInvariants(s, 'after expense 1');
    eq(s.profitLoss.totalOperatingExpenses, 50.5, 'operating expenses include utilities 50.50');
    eq(s.cashBalance, -42, 'cash 8.5 - 50.5 = -42');
    r = await c3.call('PATCH', `/api/expenses/${acctExp1.id}`, { amount: 60, category: 'Rent', paymentMethod: 'Bank Transfer' });
    eq(r.status, 200, 'expense 1 updated 200');
    s = await summaryOf(c3);
    assertInvariants(s, 'after expense 1 update');
    ok(s.profitLoss.expenses.some((x: any) => x.name === 'Rent Expense' && x.amount === 60), 'expense moved to Rent 60');
    ok(!s.profitLoss.expenses.some((x: any) => x.name === 'Utilities Expense'), 'old utilities entry removed');
    eq(s.cashBalance, 8.5, 'cash restored after reclassifying expense to bank');
    eq(s.bankBalance, -21, 'bank 39 - 60 = -21');
    r = await c3.call('POST', '/api/expenses', { refNo: 'E-2', date: today, category: 'Marketing', description: 'Flyers', amount: 25, paymentMethod: 'Digital Wallet' });
    eq(r.status, 201, 'expense 2 201');
    const acctExp2 = r.data;
    s = await summaryOf(c3);
    assertInvariants(s, 'after expense 2');
    ok(s.profitLoss.expenses.some((x: any) => x.name === 'Marketing & Advertising' && x.amount === 25), 'marketing expense posted 25');
    r = await c3.call('DELETE', `/api/expenses/${acctExp2.id}`);
    eq(r.status, 200, 'expense 2 deleted 200');
    s = await summaryOf(c3);
    assertInvariants(s, 'after expense 2 delete');
    ok(!s.profitLoss.expenses.some((x: any) => x.name === 'Marketing & Advertising'), 'deleted expense removed from P&L');

    // Manual journal: balanced validation + posting
    const beforeManual = await summaryOf(c3);
    r = await c3.call('POST', '/api/accounting/journal', {
      date: today, narration: 'Unbalanced', lines: [{ accountId: 'acc_1000', debit: 500 }, { accountId: 'acc_3000', credit: 400 }],
    });
    eq(r.status, 400, 'unbalanced manual journal rejected 400');
    eq(r.data.error, 'Journal entry must balance (debits = credits).', 'unbalanced journal error message');
    r = await c3.call('POST', '/api/accounting/journal', {
      date: today, narration: 'Owner top-up', lines: [{ accountId: 'acc_1000', debit: 500 }, { accountId: 'acc_3000', credit: 500 }],
    });
    eq(r.status, 201, 'balanced manual journal 201');
    eq(String(r.data.voucherNo).startsWith('JV-'), true, 'manual journal gets JV voucher number');
    eq(r.data.totalDebit, 500, 'manual journal total debit 500');
    eq(r.data.lines.length, 2, 'manual journal has 2 lines');
    r = await c3.call('GET', `/api/accounting/journal/${r.data.id}`);
    eq(r.status, 200, 'journal entry fetch 200');
    s = await summaryOf(c3);
    assertInvariants(s, 'after manual journal');
    eq(s.cashBalance, 508.5, 'manual journal increases cash by 500');
    eq(s.journalCount, beforeManual.journalCount + 1, 'manual journal adds one entry');

    // Reports: ledger, cash book, journal, trial balance, P&L, balance sheet
    r = await c3.call('GET', `/api/accounting/ledger/acc_1000?from=${today}&to=${today}`);
    eq(r.status, 200, 'cash ledger 200');
    eq(r.data.account.name, 'Cash in Hand', 'cash ledger account name');
    eq(r.data.openingBalance, 0, 'cash ledger opening 0 for today');
    eq(r.data.totalDebit, 1108.5, 'cash ledger total debits 508.50 + 100 + 500');
    eq(r.data.totalCredit, 600, 'cash ledger total credits 600');
    eq(r.data.closingBalance, 508.5, 'cash ledger closing balance 508.50');
    r = await c3.call('GET', `/api/accounting/cash-book?accountId=acc_1010&from=${today}&to=${today}`);
    eq(r.status, 200, 'bank cash book 200');
    eq(r.data.account.name, 'Bank Account', 'bank account name');
    eq(r.data.totalReceipts, 239, 'bank book receipts 239');
    eq(r.data.totalPayments, 260, 'bank book payments 200 + 60');
    eq(r.data.closingBalance, -21, 'bank book closing -21');
    r = await c3.call('GET', '/api/accounting/cash-book');
    eq(r.status, 200, 'default cash book 200');
    eq(r.data.account.systemKey, 'cash', 'cash book defaults to cash account');
    r = await c3.call('GET', `/api/accounting/journal?from=${today}&to=${today}`);
    eq(r.status, 200, 'journal report 200');
    ok(r.data.length >= 8, 'journal report lists entries');
    ok(r.data.every((e: any) => e.totalDebit === e.totalCredit), 'every listed journal entry is balanced');
    r = await c3.call('GET', `/api/accounting/trial-balance?asOf=${today}`);
    eq(r.status, 200, 'trial balance endpoint 200');
    eq(r.data.balanced, true, 'trial balance endpoint balanced');
    r = await c3.call('GET', `/api/accounting/profit-loss?from=${today}&to=${today}`);
    eq(r.status, 200, 'profit loss endpoint 200');
    eq(r.data.totalIncome, 750, 'P&L income 750 (450 + 300 taxable)');
    eq(r.data.totalCogs, 500, 'P&L COGS 500');
    eq(r.data.grossProfit, 250, 'P&L gross profit 250');
    eq(r.data.totalOperatingExpenses, 60, 'P&L operating expenses 60 (rent)');
    eq(r.data.netProfit, 190, 'P&L net profit 190');
    r = await c3.call('GET', `/api/accounting/balance-sheet?asOf=${today}`);
    eq(r.status, 200, 'balance sheet endpoint 200');
    eq(r.data.balanced, true, 'balance sheet endpoint balanced');
    eq(r.data.totalAssets, 2287.5, 'balance sheet total assets 2287.50');
    eq(r.data.currentEarnings, 190, 'balance sheet current earnings = net profit 190');
    eq(r.data.totalLiabilities, 597.5, 'balance sheet total liabilities 597.50 (VAT 97.50 + AP 500)');
    eq(r.data.totalEquity, 1690, 'balance sheet total equity 1690 (capital 1500 + earnings 190)');
    r = await c3.call('GET', `/api/accounting/cash-flow?from=${today}&to=${today}`);
    eq(r.status, 200, 'cash flow endpoint 200');
    eq(r.data.balanced, true, 'cash flow ties opening to closing cash');
    eq(r.data.openingCash, 0, 'cash flow opening cash before period');
    ok(Math.abs(r.data.closingCash - r.data.netCashChange) < 0.005, 'cash flow net change arithmetic');
    r = await c3.call('GET', '/api/accounting/filing-calendar');
    eq(r.status, 200, 'filing calendar endpoint 200');
    eq(r.data.rows.length, 24, 'filing calendar has 12 VAT + 12 TDS rows for FY');
    ok(r.data.rows.every((x: any) => x.periodBs && x.dueBs && x.status), 'filing calendar rows have due/status');
    const firstFiling = r.data.rows[0];
    r = await c3.call('POST', '/api/accounting/filing-calendar/mark-filed', { periodBs: firstFiling.periodBs, taxType: firstFiling.taxType });
    eq(r.status, 200, 'mark tax filed succeeds');
    r = await c3.call('GET', '/api/accounting/filing-calendar');
    eq(r.data.rows.find((x: any) => x.id === firstFiling.id)?.status, 'Filed', 'marked filing persists');
    r = await c3.call('POST', '/api/accounting/fiscal-locks', { fiscalYear: 2080, locked: true });
    eq(r.status, 200, 'fiscal year lock succeeds');
    r = await c3.call('POST', '/api/expenses', { refNo: 'LOCKED-1', date: '2024-01-15', category: 'Utilities', description: 'Locked FY expense', amount: 10, paymentMethod: 'Cash' });
    eq(r.status, 403, 'locked fiscal year blocks dated posting');
    r = await c3.call('POST', '/api/accounting/fiscal-locks', { fiscalYear: 2080, locked: false });
    eq(r.status, 200, 'fiscal year unlock succeeds');
    r = await c3.call('POST', '/api/expenses', { refNo: 'LOCKED-1', date: '2024-01-15', category: 'Utilities', description: 'Unlocked FY expense', amount: 10, paymentMethod: 'Cash' });
    eq(r.status, 201, 'unlocked fiscal year allows posting again');
    if (r.status === 201) await c3.call('DELETE', `/api/expenses/${r.data.id}`);
    r = await c3.call('GET', '/api/accounting/fiscal-locks');
    eq(r.status, 200, 'fiscal locks + continuity endpoint 200');
    ok(Array.isArray(r.data.continuity?.gaps), 'document continuity gaps returned');

    // Deleting a sale purges its journals and stock moves -> trial balance restored
    const beforeDelete = await summaryOf(c3);
    r = await c3.call('POST', '/api/sales', {
      input: {
        invoiceNo: 'DEL-1', date: today, customerName: 'Delete Me', productId: ap1.id, sku: 'A-1',
        productName: 'Accounting Widget', qty: 1, unitPrice: 150, unitCost: 120, discount: 0,
        taxAmount: 19.5, paymentMethod: 'Cash', status: 'Paid',
      },
    });
    eq(r.status, 201, 'sale to delete 201');
    const acctSaleDel = r.data;
    s = await summaryOf(c3);
    assertInvariants(s, 'after sale to delete');
    eq(s.glInventoryBalance, 1680, 'sale for deletion posted COGS 120 (weighted average)');
    r = await c3.call('DELETE', `/api/sales/${acctSaleDel.id}`);
    eq(r.status, 200, 'delete sale with accounting 200');
    s = await summaryOf(c3);
    assertInvariants(s, 'after sale delete');
    eq(
      JSON.stringify(s.trialBalance.rows),
      JSON.stringify(beforeDelete.trialBalance.rows),
      'deleting a sale restores the trial balance'
    );
    eq(s.glInventoryBalance, 1800, 'deleting a sale restores inventory ledger');
    wb = (await c3.call('GET', '/api/workbook')).data;
    eq(wb.products.find((x: any) => x.id === ap1.id).stockQty, 14, 'legacy delete keeps product stock (15 - 1 sale, not restocked)');

    // Multi-user isolation for accounting
    r = await c2.call('GET', '/api/accounting/ledger/acc_1100');
    eq(r.status, 200, 'second user has own AR ledger');
    eq(r.data.rows.length, 0, 'second user AR ledger has no entries from other shops');
    r = await c2.call('GET', `/api/accounting/ledger/${s.accounts[0].id}`);
    eq(r.status, 200, 'second user ledger lookup scoped to own accounts');
    const s2 = (await c2.call('GET', '/api/accounting/summary')).data;
    assertInvariants(s2, 'second user seeded shop');
    ok(s2.journalCount > 0, 'second user demo seed posted journal entries');
    eq(s2.profitLoss.totalIncome > 0, true, 'second user P&L has seed sales');
    r = await c2.call('GET', '/api/accounting/journal?sourceType=sale&limit=500');
    ok(r.data.every((e: any) => e.sourceId.startsWith('sal_demo_')), 'second user sale journals only contain own documents');

    // First user (heavily used legacy path): all invariants still hold
    const s1 = (await c1.call('GET', '/api/accounting/summary')).data;
    assertInvariants(s1, 'first user mixed legacy data');
    ok(s1.journalCount > 0, 'first user has posted journal entries');
    eq(s1.glInventoryBalance > 0, true, 'first user inventory ledger is positive');

    // Legacy pre-Phase-2 data: books are backfilled lazily on first read, once.
    {
      const legacy = makeClient(base);
      r = await legacy.call('POST', '/api/auth/register', { username: 'legacyuser', password: 'secret789', shopName: 'Legacy Shop' });
      eq(r.status, 201, 'legacy shop registered');
      const legacyUid = (await legacy.call('GET', '/api/auth/me')).data.user.uid;
      eq(typeof legacyUid, 'string', 'legacy user id resolved');
      r = await legacy.call('POST', '/api/products', {
        sku: 'L-1', name: 'Legacy Item', category: 'Test', supplierName: 'Sup', unit: 'pcs',
        costPrice: 100, sellPrice: 150, stockQty: 10, reorderLevel: 1,
      });
      eq(r.status, 201, 'legacy product created');
      const lp = r.data;
      r = await legacy.call('POST', '/api/sales', {
        input: {
          invoiceNo: '', date: today, customerName: 'Walk In', productId: lp.id, sku: 'L-1',
          productName: 'Legacy Item', qty: 2, unitPrice: 150, unitCost: 100, discount: 0,
          taxAmount: 39, paymentMethod: 'Cash', status: 'Paid',
        },
      });
      eq(r.status, 201, 'legacy paid sale created');
      r = await legacy.call('POST', '/api/sales', {
        input: {
          invoiceNo: '', date: today, customerName: 'Udhaar Customer', productId: lp.id, sku: 'L-1',
          productName: 'Legacy Item', qty: 1, unitPrice: 150, unitCost: 100, discount: 0,
          taxAmount: 19.5, paymentMethod: 'Credit', status: 'Pending',
        },
      });
      eq(r.status, 201, 'legacy pending sale created');
      r = await legacy.call('POST', '/api/purchases', {
        input: {
          poNo: '', date: today, supplierName: 'Legacy Supplier', productId: lp.id, sku: 'L-1',
          productName: 'Legacy Item', qty: 5, unitCost: 120, status: 'Received', paymentStatus: 'Paid',
        },
      });
      eq(r.status, 201, 'legacy received purchase created');
      r = await legacy.call('POST', '/api/purchases', {
        input: {
          poNo: '', date: today, supplierName: 'Legacy Supplier', productId: lp.id, sku: 'L-1',
          productName: 'Legacy Item', qty: 3, unitCost: 130, status: 'Ordered', paymentStatus: 'Unpaid',
        },
      });
      eq(r.status, 201, 'legacy ordered purchase created');
      r = await legacy.call('POST', '/api/expenses', { refNo: 'LE-1', date: today, category: 'Rent', description: 'Shop rent', amount: 50, paymentMethod: 'Cash' });
      eq(r.status, 201, 'legacy expense created');

      // Wipe accounting + new columns to mimic a database from before Phase 2.
      db.prepare('DELETE FROM accounts WHERE owner_id = ?').run(legacyUid);
      db.prepare('DELETE FROM journal_entries WHERE owner_id = ?').run(legacyUid);
      db.prepare('DELETE FROM stock_moves WHERE owner_id = ?').run(legacyUid);
      db.prepare('DELETE FROM payments WHERE owner_id = ?').run(legacyUid);
      db.prepare('DELETE FROM ledger_state WHERE owner_id = ?').run(legacyUid);
      db.prepare('UPDATE sales SET paid_amount = 0, due_amount = 0 WHERE owner_id = ?').run(legacyUid);
      db.prepare('UPDATE purchases SET paid_amount = 0, due_amount = 0 WHERE owner_id = ?').run(legacyUid);

      const ls = await summaryOf(legacy);
      assertInvariants(ls, 'legacy backfill');
      eq(ls.accounts.length, 34, 'backfill re-seeds the chart of accounts');
      eq(ls.glInventoryBalance, 1440, 'backfill opening stock at current cost (1200) + purchase 600 - weighted COGS 360');
      eq(ls.inventoryValue, 1440, 'backfill stock moves value 1440');
      eq(ls.arBalance, 169.5, 'backfill AR = pending sale due 169.50');
      eq(ls.unpaidSalesTotal, 169.5, 'backfill unpaid sales total 169.50');
      eq(ls.apBalance, 0, 'backfill AP 0 (received purchase was paid)');
      eq(ls.cashBalance, -311, 'backfill cash 339 - 600 - 50 = -311');
      eq(ls.profitLoss.totalIncome, 450, 'backfill P&L income 450');
      eq(ls.profitLoss.totalCogs, 360, 'backfill P&L COGS 360 (weighted average 120/unit)');
      eq(ls.profitLoss.totalOperatingExpenses, 50, 'backfill P&L opex 50');
      eq(ls.profitLoss.netProfit, 40, 'backfill P&L net profit 40');
      eq(ls.journalCount, 5, 'backfill posts opening + 2 sales + purchase + expense');
      const beforeSecondRead = ls.journalCount;
      const lsAgain = await summaryOf(legacy);
      eq(lsAgain.journalCount, beforeSecondRead, 'backfill runs only once per shop');
      eq(lsAgain.glInventoryBalance, 1440, 'second read does not double-post stock');
      r = await legacy.call('GET', '/api/workbook');
      const legacySale2 = r.data.sales.find((x: any) => x.status === 'Pending');
      eq(legacySale2.paidAmount, 0, 'backfilled pending sale paid 0');
      eq(legacySale2.dueAmount, 169.5, 'backfilled pending sale due 169.50');
      const legacyReceived = r.data.purchases.find((x: any) => x.status === 'Received');
      eq(legacyReceived.paidAmount, 600, 'backfilled received-paid purchase paid 600');
      eq(legacyReceived.dueAmount, 0, 'backfilled received-paid purchase due 0');
      // Received -> Ordered reversal keeps the books consistent with the document status.
      r = await legacy.call('PATCH', `/api/purchases/${legacyReceived.id}/status`, { status: 'Ordered', paymentStatus: 'Unpaid' });
      eq(r.status, 200, 'received purchase reverted to Ordered 200');
      const lsReverted = await summaryOf(legacy);
      assertInvariants(lsReverted, 'after received -> ordered revert');
      eq(lsReverted.glInventoryBalance, 840, 'reverting received purchase removes 600 inventory');
      eq(lsReverted.apBalance, 0, 'reverted purchase has no payable');
      eq(lsReverted.cashBalance, 289, 'reverted purchase refunds cash 600 (-311 + 600 = 289)');
    }

    dbInvariants('all shops');

    // ---------- Phase 3: VAT, TDS and credit/debit-note acceptance ----------
    {
      const p3 = makeClient(base);
      r = await p3.call('POST', '/api/auth/register', { username: 'phase3user', password: 'secret789', shopName: 'Phase 3 Tax Shop' });
      eq(r.status, 201, 'Phase 3 tax shop registered');
      r = await p3.call('PUT', '/api/profile', { vatRegistered: true, taxRate: 13, priceIncludesVat: true });
      eq(r.status, 200, 'Phase 3 VAT profile enabled');

      r = await p3.call('POST', '/api/products', {
        sku: 'VAT-1', name: 'VAT Taxable Item', category: 'Test', supplierName: 'Supplier', unit: 'pcs',
        costPrice: 500, sellPrice: 113000, stockQty: 10, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'Phase 3 taxable product created');
      const p3Product = r.data;

      r = await p3.call('POST', '/api/sales', { input: {
        invoiceNo: 'VAT-SALE-1', date: today, customerName: 'VAT Buyer', productId: p3Product.id,
        sku: 'VAT-1', productName: 'VAT Taxable Item', qty: 1, unitPrice: 113000, unitCost: 500,
        discount: 0, taxTreatment: 'taxable', vatRate: 13, vatInclusive: true,
        paymentMethod: 'Cash', status: 'Paid', buyerPan: '123456789', buyerAddress: 'Kathmandu',
      } });
      eq(r.status, 201, 'Phase 3 inclusive VAT sale 201');
      eq(r.data.taxableAmount, 100000, '113000 inclusive sale taxable = 100000');
      eq(r.data.taxAmount, 13000, '113000 inclusive sale VAT = 13000');
      eq(r.data.totalAmount, 113000, 'inclusive sale total remains 113000');

      r = await p3.call('POST', '/api/purchases', { input: {
        poNo: 'VAT-PO-1', date: today, supplierName: 'VAT Supplier', supplierPan: '987654321',
        supplierInvoiceNo: 'SUP-100', supplierInvoiceDate: today, productId: p3Product.id,
        sku: 'VAT-1', productName: 'VAT Taxable Item', qty: 1, unitCost: 56500,
        taxTreatment: 'taxable', vatRate: 13, vatInclusive: true, inputCreditEligible: true,
        status: 'Received', paymentStatus: 'Unpaid',
      } });
      eq(r.status, 201, 'Phase 3 inclusive VAT purchase 201');
      eq(r.data.taxableAmount, 50000, '56500 inclusive purchase taxable = 50000');
      eq(r.data.vatAmount, 6500, '56500 inclusive purchase input VAT = 6500');
      eq(r.data.totalCost, 56500, 'inclusive purchase total remains 56500');

      r = await p3.call('POST', '/api/expenses', {
        refNo: 'TDS-R1', date: today, category: 'Rent', description: 'Monthly shop rent',
        amount: 50000, paymentMethod: 'Cash', tdsSection: 'tds_rent', vendorName: 'Landlord', vendorPan: '123456789',
        vendorInvoiceNo: 'RENT-1',
      });
      eq(r.status, 201, 'Phase 3 TDS rent expense 201');
      eq(r.data.tdsRate, 10, 'rent TDS rate 10 percent');
      eq(r.data.tdsAmount, 5000, 'rent TDS withheld 5000');

      r = await p3.call('GET', `/api/accounting/vat-return?from=${today}&to=${today}`);
      eq(r.status, 200, 'Phase 3 VAT return 200');
      eq(r.data.sales.netOutputVat, 13000, 'VAT worksheet output VAT 13000');
      eq(r.data.purchases.netInputVat, 6500, 'VAT worksheet eligible input VAT 6500');
      eq(r.data.netVatPayable, 6500, 'VAT worksheet net VAT payable 6500');

      r = await p3.call('GET', `/api/accounting/tds-register?from=${today}&to=${today}`);
      eq(r.status, 200, 'Phase 3 TDS register 200');
      eq(r.data.totalTds, 5000, 'TDS register total withholding 5000');
      ok(r.data.rows.some((row: any) => row.tdsAmount === 5000), 'TDS register includes 5000 rent withholding');

      const p3Sale = (await p3.call('GET', '/api/workbook')).data.sales.find((s: any) => s.invoiceNo === 'VAT-SALE-1');
      r = await p3.call('POST', '/api/accounting/credit-notes', { saleId: p3Sale.id, qty: 0.5, date: today, reason: 'Partial return' });
      eq(r.status, 201, 'Phase 3 credit note 201');
      r = await p3.call('GET', `/api/accounting/sales-register?from=${today}&to=${today}`);
      eq(r.data.creditNoteTotals.count, 1, 'sales register lists credit note');
      eq(r.data.creditNoteTotals.vat, 6500, 'credit note VAT reversal 6500 for half of sale');

      const p3Purchase = (await p3.call('GET', '/api/workbook')).data.purchases.find((p: any) => p.poNo === 'VAT-PO-1');
      r = await p3.call('POST', '/api/accounting/debit-notes', { purchaseId: p3Purchase.id, qty: 0.5, date: today, reason: 'Partial purchase return' });
      eq(r.status, 201, 'Phase 3 debit note 201');
      r = await p3.call('GET', `/api/accounting/purchase-register?from=${today}&to=${today}`);
      eq(r.data.debitNoteTotals.count, 1, 'purchase register lists debit note');
      eq(r.data.debitNoteTotals.vat, 3250, 'debit note input VAT reversal 3250 for half of purchase');

      r = await p3.call('POST', '/api/accounting/tax-payments', { kind: 'tds', date: today, amount: 5000, mode: 'Bank Transfer', reference: 'TDS-DEP-1' });
      eq(r.status, 201, 'Phase 3 TDS deposit 201');
      r = await p3.call('GET', `/api/accounting/tds-register?from=${today}&to=${today}`);
      eq(r.data.payable.balance, 0, 'TDS payable is cleared after 5000 deposit');

      r = await p3.call('GET', '/api/accounting/tds-sections');
      eq(r.status, 200, 'Phase 3 TDS config 200');
      ok(r.data.sections.some((s: any) => s.id === 'tds_rent' && s.rate === 10), 'DB-owned rent TDS section seeded at 10 percent');

      const p3Summary = await p3.call('GET', '/api/accounting/summary');
      eq(p3Summary.status, 200, 'Phase 3 summary 200');
      eq(p3Summary.data.trialBalance.balanced, true, 'Phase 3 credit/debit-note journals keep TB balanced');
    }

    // ---------- Phase 4: online storefront, COD order -> sale flow ----------
    {
      const p4 = makeClient(base);
      r = await p4.call('POST', '/api/auth/register', { username: 'phase4user', password: 'secret790', shopName: 'Phase 4 Store Shop' });
      eq(r.status, 201, 'Phase 4 store shop registered');

      r = await p4.call('POST', '/api/products', {
        sku: 'ST-1', name: 'Store Item', category: 'Test', supplierName: 'Supplier', unit: 'pcs',
        costPrice: 40, sellPrice: 100, stockQty: 5, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'Phase 4 store product created');
      const p4Product = r.data;

      // Storefront off by default: public catalog is 403 until the shop enables it.
      r = await anon.call('GET', '/api/store/catalog?shop=phase4user');
      eq(r.status, 403, 'storefront disabled by default (catalog 403)');
      r = await anon.call('GET', '/api/orders');
      eq(r.status, 401, 'admin orders require login');

      r = await p4.call('PUT', '/api/profile', { storeEnabled: true });
      eq(r.status, 200, 'Phase 4 storefront enabled in settings');

      r = await anon.call('GET', '/api/store/catalog?shop=phase4user');
      eq(r.status, 200, 'public catalog 200 after enabling');
      eq(r.data.shopName, 'Phase 4 Store Shop', 'catalog carries shop name');
      eq(r.data.products.length, 1, 'catalog lists the product');
      eq(r.data.products[0].price, 100, 'catalog price from DB');
      eq(r.data.products[0].inStock, true, 'catalog in-stock flag');

      // Client-sent prices are ignored: the server re-prices from products.sell_price.
      r = await anon.call('POST', '/api/store/orders', {
        shop: 'phase4user',
        order: {
          customerName: 'Online Buyer', phone: '9812345678', address: 'Patan Dhoka', city: 'Lalitpur', pan: '',
          paymentMethod: 'cod',
          items: [{ productId: p4Product.id, qty: 2, unitPrice: 1 }],
        },
      });
      eq(r.status, 201, 'public COD order created');
      eq(r.data.status, 'pending', 'new online order is pending');
      eq(r.data.totalAmount, 200, 'order total re-priced server-side (2 x 100, client price ignored)');
      ok(String(r.data.orderNo).startsWith('ORD-'), 'order number uses ORD sequence');
      const p4Order = r.data;

      // Pending order has not touched stock yet.
      let wb4 = (await p4.call('GET', '/api/workbook')).data;
      eq(wb4.products.find((p: any) => p.id === p4Product.id).stockQty, 5, 'pending order does not deduct stock');
      eq(wb4.sales.length, 0, 'pending order creates no sale yet');

      r = await p4.call('GET', '/api/orders');
      eq(r.status, 200, 'admin order list 200');
      eq(r.data.length, 1, 'admin sees the online order');

      r = await p4.call('PATCH', `/api/orders/${p4Order.id}/status`, { status: 'confirmed' });
      eq(r.status, 200, 'confirm order 200');
      eq(r.data.status, 'confirmed', 'order confirmed');
      eq(r.data.saleIds.length, 1, 'confirming creates one sale per order line');

      wb4 = (await p4.call('GET', '/api/workbook')).data;
      eq(wb4.products.find((p: any) => p.id === p4Product.id).stockQty, 3, 'confirmed order deducts stock (5 - 2)');
      const p4Sale = wb4.sales[0];
      eq(p4Sale.status, 'Pending', 'COD sale starts Pending (receivable)');
      eq(p4Sale.dueAmount, 200, 'COD sale due amount 200');
      eq(p4Sale.customerName, 'Online Buyer', 'sale carries online customer');

      // Delivering a COD order collects the cash: sale flips to Paid.
      r = await p4.call('PATCH', `/api/orders/${p4Order.id}/status`, { status: 'delivered' });
      eq(r.status, 200, 'deliver COD order 200');
      wb4 = (await p4.call('GET', '/api/workbook')).data;
      eq(wb4.sales[0].status, 'Paid', 'delivered COD sale is Paid');

      const p4Summary = await p4.call('GET', '/api/accounting/summary');
      eq(p4Summary.status, 200, 'Phase 4 summary 200');
      eq(p4Summary.data.trialBalance.balanced, true, 'store order journals keep TB balanced');

      // Overselling is rejected publicly and at confirmation time.
      r = await anon.call('POST', '/api/store/orders', {
        shop: 'phase4user',
        order: { customerName: 'Greedy', phone: '9812345678', address: 'Somewhere', paymentMethod: 'cod', items: [{ productId: p4Product.id, qty: 99 }] },
      });
      eq(r.status, 409, 'order beyond stock rejected 409');
      r = await anon.call('POST', '/api/store/orders', {
        shop: 'phase4user',
        order: { customerName: 'Bad PAN', phone: '9812345678', address: 'Somewhere', pan: '123', items: [{ productId: p4Product.id, qty: 1 }] },
      });
      eq(r.status, 400, 'invalid buyer PAN rejected 400');
    }

    // ---------- Phase 5a: staff roles (owner / manager / cashier) ----------
    {
      const owner5 = makeClient(base);
      r = await owner5.call('POST', '/api/auth/register', { username: 'rolesowner', password: 'secret790', shopName: 'Roles Shop' });
      eq(r.status, 201, 'Phase 5 owner registered');
      eq(r.data.user.role, 'owner', 'registered shop user is owner');
      const owner5Uid = r.data.user.uid;

      r = await owner5.call('POST', '/api/products', {
        sku: 'RL-1', name: 'Role Item', category: 'Test', supplierName: 'Supplier', unit: 'pcs',
        costPrice: 20, sellPrice: 50, stockQty: 5, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'owner creates product');

      r = await owner5.call('POST', '/api/staff', { username: 'cashier1', password: 'secret1', role: 'cashier' });
      eq(r.status, 201, 'owner creates cashier');
      eq(r.data.role, 'cashier', 'cashier role stored');
      const cashierId = r.data.userId;

      r = await owner5.call('POST', '/api/staff', { username: 'mgr1', password: 'secret2', role: 'manager', pin: '1234' });
      eq(r.status, 201, 'owner creates manager with PIN');
      eq(r.data.hasPin, true, 'manager PIN stored hashed');

      r = await owner5.call('GET', '/api/staff');
      eq(r.status, 200, 'owner lists staff');
      eq(r.data.length, 2, 'two staff members listed');

      // Cashier: POS-sale allowed, everything else locked.
      const cashier = makeClient(base);
      r = await cashier.call('POST', '/api/auth/login', { username: 'cashier1', password: 'secret1' });
      eq(r.status, 200, 'cashier can log in');
      eq(r.data.user.role, 'cashier', 'cashier session carries role');
      eq(r.data.user.shopOwnerId, owner5Uid, 'cashier acts on owner shop');
      eq(r.data.user.uid, owner5Uid, 'effective uid is the shop owner');

      r = await cashier.call('GET', '/api/workbook');
      eq(r.status, 200, 'cashier loads workbook');
      ok(r.data.products.some((p: any) => p.sku === 'RL-1'), 'cashier sees owner shop products');

      const cashierProduct = r.data.products.find((p: any) => p.sku === 'RL-1');
      r = await cashier.call('POST', '/api/sales', { input: {
        invoiceNo: 'RL-SALE-1', date: today, customerName: 'Counter Buyer', productId: cashierProduct.id,
        sku: 'RL-1', productName: 'Role Item', qty: 1, unitPrice: 50, unitCost: 20, discount: 0,
        paymentMethod: 'Cash', status: 'Paid',
      } });
      eq(r.status, 201, 'cashier can ring a sale');
      const cashierSale = r.data;

      r = await cashier.call('POST', '/api/products', { sku: 'RL-X', name: 'Nope', sellPrice: 1, stockQty: 1 });
      eq(r.status, 403, 'cashier cannot create products');
      r = await cashier.call('GET', '/api/accounting/summary');
      eq(r.status, 403, 'cashier cannot see accounting');
      r = await cashier.call('DELETE', `/api/sales/${cashierSale.id}`);
      eq(r.status, 403, 'cashier cannot delete sales');
      r = await cashier.call('POST', '/api/staff', { username: 'sneaky', password: 'secret9', role: 'manager' });
      eq(r.status, 403, 'cashier cannot create staff');
      r = await cashier.call('PUT', '/api/integrations', { webhookUrl: 'https://evil.example/hook' });
      eq(r.status, 403, 'cashier cannot change integrations');
      r = await cashier.call('PUT', '/api/profile', { shopName: 'Hacked' });
      eq(r.status, 403, 'cashier cannot change settings');

      r = await cashier.call('POST', '/api/pos/manager-approve', { pin: '9999' });
      eq(r.status, 403, 'wrong manager PIN rejected');
      r = await cashier.call('POST', '/api/pos/manager-approve', { pin: '1234' });
      eq(r.status, 200, 'correct manager PIN approves');
      ok(String(r.data.approvalToken).length > 0, 'approval token issued');

      const wbOwner = (await owner5.call('GET', '/api/workbook')).data;
      eq(wbOwner.products.find((p: any) => p.sku === 'RL-1').stockQty, 4, 'cashier sale deducted owner-shop stock');

      // Manager: day-to-day allowed, tax settings owner-only.
      const mgr = makeClient(base);
      r = await mgr.call('POST', '/api/auth/login', { username: 'mgr1', password: 'secret2' });
      eq(r.status, 200, 'manager can log in');
      eq(r.data.user.role, 'manager', 'manager session carries role');

      r = await mgr.call('GET', '/api/accounting/summary');
      eq(r.status, 200, 'manager can see accounting');
      r = await mgr.call('POST', '/api/products', {
        sku: 'RL-2', name: 'Manager Item', category: 'Test', unit: 'pcs',
        costPrice: 5, sellPrice: 10, stockQty: 2, reorderLevel: 0, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'manager can create products');

      r = await mgr.call('PUT', '/api/profile', { taxRate: 9 });
      eq(r.status, 403, 'manager cannot change VAT rate');
      r = await mgr.call('PUT', '/api/integrations', { webhookUrl: 'https://evil.example/hook' });
      eq(r.status, 403, 'manager cannot change integrations');
      r = await owner5.call('PUT', '/api/integrations', { webhookUrl: 'https://shop.example/hook' });
      eq(r.status, 200, 'owner can change integrations');
      r = await mgr.call('PUT', '/api/profile', { shopName: 'Roles Shop Renamed' });
      eq(r.status, 200, 'manager can rename shop');
      r = await mgr.call('GET', '/api/profile');
      eq(r.data.shopName, 'Roles Shop Renamed', 'manager rename persisted');
      eq(r.data.taxRate, 13, 'VAT rate unchanged after manager attempt');

      r = await mgr.call('POST', '/api/me/pin', { pin: '7777' });
      eq(r.status, 200, 'manager can reset own PIN');
      r = await cashier.call('POST', '/api/pos/manager-approve', { pin: '7777' });
      eq(r.status, 200, 'new manager PIN approves');

      // Owner removes cashier: account and sessions gone.
      r = await owner5.call('DELETE', `/api/staff/${cashierId}`);
      eq(r.status, 200, 'owner removes cashier');
      r = await makeClient(base).call('POST', '/api/auth/login', { username: 'cashier1', password: 'secret1' });
      eq(r.status, 401, 'removed cashier cannot log in');
    }

    // ---------- Phase 5b: POS shift + cashier discount approval ----------
    {
      const posOwner = makeClient(base);
      r = await posOwner.call('POST', '/api/auth/register', { username: 'posowner', password: 'secret790', shopName: 'POS Shop' });
      eq(r.status, 201, 'Phase 5b POS shop registered');

      r = await posOwner.call('POST', '/api/staff', { username: 'poscashier', password: 'secret1', role: 'cashier' });
      eq(r.status, 201, 'POS cashier created');
      r = await posOwner.call('POST', '/api/staff', { username: 'posmgr', password: 'secret2', role: 'manager', pin: '5555' });
      eq(r.status, 201, 'POS manager created with PIN');

      r = await posOwner.call('POST', '/api/products', {
        sku: 'POS-1', name: 'POS Item One', category: 'Test', unit: 'pcs',
        costPrice: 40, sellPrice: 100, stockQty: 10, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'POS product 1 created');
      const posP1 = r.data;
      r = await posOwner.call('POST', '/api/products', {
        sku: 'POS-2', name: 'POS Item Two', category: 'Test', unit: 'pcs',
        costPrice: 20, sellPrice: 50, stockQty: 10, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'POS product 2 created');
      const posP2 = r.data;

      const posCashier = makeClient(base);
      r = await posCashier.call('POST', '/api/auth/login', { username: 'poscashier', password: 'secret1' });
      eq(r.status, 200, 'POS cashier logged in');

      r = await posCashier.call('GET', '/api/pos/shift/current');
      eq(r.status, 200, 'current shift 200');
      eq(r.data, null, 'no shift open initially');

      r = await posCashier.call('POST', '/api/pos/shift/close', { countedCash: 1000 });
      eq(r.status, 409, 'closing with no open shift rejected');

      r = await posCashier.call('POST', '/api/pos/shift/open', { openingCash: 1000 });
      eq(r.status, 201, 'shift opened with 1000 float');
      eq(r.data.status, 'open', 'shift open');
      const posShiftId = r.data.id;

      r = await posCashier.call('POST', '/api/pos/shift/open', { openingCash: 500 });
      eq(r.status, 409, 'second open shift rejected');

      const posSale = (extra: Record<string, unknown>) => posCashier.call('POST', '/api/sales', { input: {
        invoiceNo: '', date: today, customerName: 'POS Buyer', productId: posP1.id, sku: 'POS-1',
        productName: 'POS Item One', qty: 1, unitPrice: 100, unitCost: 40, discount: 0,
        paymentMethod: 'Cash', status: 'Paid', ...extra,
      } });

      // 10% discount as cashier without approval -> 403; with manager PIN -> ok (total 90).
      r = await posSale({ discount: 10 });
      eq(r.status, 403, 'cashier 10% discount blocked without approval');
      r = await posCashier.call('POST', '/api/pos/manager-approve', { pin: '5555' });
      eq(r.status, 200, 'manager PIN approves POS discount');
      r = await posCashier.call('POST', '/api/sales', {
        approvalToken: r.data.approvalToken,
        input: { invoiceNo: '', date: today, customerName: 'POS Buyer', productId: posP1.id, sku: 'POS-1', productName: 'POS Item One', qty: 1, unitPrice: 100, unitCost: 40, discount: 10, paymentMethod: 'Cash', status: 'Paid' },
      });
      eq(r.status, 201, 'approved 10% discount sale created');
      eq(r.data.totalAmount, 90, '10% discount sale total 90 (non-VAT shop)');

      // 5% discount needs no approval (total 95).
      r = await posSale({ discount: 5 });
      eq(r.status, 201, 'cashier 5% discount allowed without approval');
      eq(r.data.totalAmount, 95, '5% discount sale total 95');

      // Full-price second product sale (total 100).
      r = await posCashier.call('POST', '/api/sales', { input: {
        invoiceNo: '', date: today, customerName: 'POS Buyer', productId: posP2.id, sku: 'POS-2',
        productName: 'POS Item Two', qty: 2, unitPrice: 50, unitCost: 20, discount: 0,
        paymentMethod: 'Cash', status: 'Paid',
      } });
      eq(r.status, 201, 'POS second-line sale created');
      eq(r.data.totalAmount, 100, 'second sale total 100');

      // Expected cash = 1000 float + 90 + 95 + 100 = 1285.
      r = await posCashier.call('POST', '/api/pos/shift/close', { countedCash: 1285 });
      eq(r.status, 200, 'shift closed');
      eq(r.data.id, posShiftId, 'closed shift is the opened one');
      eq(r.data.expectedCash, 1285, 'expected cash = float + Paid cash sales');
      eq(r.data.difference, 0, 'counted matches expected');

      r = await posCashier.call('GET', '/api/pos/shift/current');
      eq(r.data, null, 'no open shift after close');

      const posSummary = await posOwner.call('GET', '/api/accounting/summary');
      eq(posSummary.data.trialBalance.balanced, true, 'POS sales keep TB balanced');
    }

    // ---------- Phase 5c: SaaS slug, trial lock, manual activation ----------
    {
      const saas = makeClient(base);
      r = await saas.call('POST', '/api/auth/register', { username: 'saasowner', password: 'secret790', shopName: 'SaaS Shop' });
      eq(r.status, 201, 'Phase 5c shop registered');
      const saasUid = r.data.user.uid as string;

      r = await saas.call('GET', '/api/profile');
      eq(r.data.planStatus, 'trial', 'new shop starts on trial');
      const trialDays = Math.round((Date.parse(r.data.trialEndsAt) - Date.now()) / 86400000);
      ok(trialDays >= 13 && trialDays <= 14, 'trial lasts ~14 days');
      eq(r.data.storeSlug, '', 'store slug empty by default');

      r = await saas.call('PUT', '/api/profile', { storeEnabled: true, storeSlug: 'saas-shop' });
      eq(r.status, 200, 'custom store slug saved');
      r = await saas.call('GET', '/api/profile');
      eq(r.data.storeSlug, 'saas-shop', 'slug persisted');

      r = await saas.call('PUT', '/api/profile', { storeSlug: 'AB' });
      eq(r.status, 400, 'too-short slug rejected');

      const saas2 = makeClient(base);
      r = await saas2.call('POST', '/api/auth/register', { username: 'saasowner2', password: 'secret790', shopName: 'SaaS Shop 2' });
      eq(r.status, 201, 'second SaaS shop registered');
      const saas2Uid = r.data.user.uid as string;
      r = await saas2.call('PUT', '/api/profile', { storeSlug: 'saas-shop' });
      eq(r.status, 409, 'duplicate store slug rejected');

      r = await anon.call('GET', '/api/store/catalog?shop=saas-shop');
      eq(r.status, 200, 'catalog resolves by custom slug');
      eq(r.data.shopName, 'SaaS Shop', 'slug catalog shop name');
      r = await anon.call('GET', '/api/store/catalog?shop=saasowner');
      eq(r.status, 200, 'catalog still resolves by username');

      // Admin activation: disabled without env token, 403 with wrong token.
      delete process.env.LEDGERSHEET_ADMIN_TOKEN;
      r = await saas.call('POST', `/api/admin/subscriptions/${saasUid}/activate`, { days: 30 });
      eq(r.status, 403, 'admin activation requires auth (no session bypass)');
      {
        const res = await fetch(`${base}/api/admin/subscriptions/${saasUid}/activate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': 'whatever' },
          body: JSON.stringify({ days: 30 }),
        });
        eq(res.status, 403, 'activation disabled when admin token env unset');
      }
      process.env.LEDGERSHEET_ADMIN_TOKEN = 'test-admin-token';
      {
        const bad = await fetch(`${base}/api/admin/subscriptions/${saasUid}/activate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': 'wrong' },
          body: JSON.stringify({ days: 30 }),
        });
        eq(bad.status, 403, 'wrong admin token rejected');
        const good = await fetch(`${base}/api/admin/subscriptions/${saasUid}/activate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin-token' },
          body: JSON.stringify({ days: 30 }),
        });
        eq(good.status, 200, 'correct admin token activates');
        const gd = await good.json();
        eq(gd.planStatus, 'active', 'activation sets plan active');
        ok(Date.parse(gd.subscriptionEndsAt) > Date.now(), 'activation sets future end date');
      }

      // Force trial expiry directly in DB: shop becomes read-only.
      db.prepare("UPDATE shops SET plan_status = 'trial', trial_ends_at = ?, subscription_ends_at = '' WHERE owner_id = ?")
        .run(new Date(Date.now() - 86400000).toISOString(), saasUid);
      r = await saas.call('GET', '/api/workbook');
      eq(r.status, 200, 'expired shop can still read data');
      r = await saas.call('POST', '/api/products', { sku: 'SAAS-X', name: 'Locked Item', sellPrice: 10, stockQty: 1 });
      eq(r.status, 403, 'expired shop write blocked (read-only)');
      ok(String(r.data.error).includes('read-only'), 'read-only error message is clear');

      // Operator reactivates; writes work again.
      {
        const res = await fetch(`${base}/api/admin/subscriptions/${saasUid}/activate`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': 'test-admin-token' },
          body: JSON.stringify({ days: 30 }),
        });
        eq(res.status, 200, 'reactivation after expiry works');
      }
      delete process.env.LEDGERSHEET_ADMIN_TOKEN;
      r = await saas.call('POST', '/api/products', {
        sku: 'SAAS-1', name: 'SaaS Item', category: 'Test', unit: 'pcs',
        costPrice: 5, sellPrice: 10, stockQty: 3, reorderLevel: 0, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'reactivated shop can write again');

      // SaaS tenant deletion must remove the tenant and all owner-scoped business data.
      process.env.LEDGERSHEET_ADMIN_TOKEN = 'test-admin-token';
      r = await saas2.call('POST', '/api/products', {
        sku: 'DELETE-ME', name: 'Tenant Delete Product', category: 'Test', unit: 'pcs',
        costPrice: 2, sellPrice: 4, stockQty: 1, reorderLevel: 0, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'tenant-delete precondition product created');
      const deleteRes = await fetch(`${base}/api/admin/saas/tenants/${saas2Uid}`, {
        method: 'DELETE', headers: { 'x-admin-token': 'test-admin-token' },
      });
      eq(deleteRes.status, 200, 'tenant delete API succeeds');
      r = await saas2.call('POST', '/api/auth/login', { username: 'saasowner2', password: 'secret790' });
      eq(r.status, 401, 'deleted tenant login is revoked');
      r = await saas.call('GET', '/api/profile');
      eq(r.status, 200, 'deleting another tenant leaves existing tenant intact');
      delete process.env.LEDGERSHEET_ADMIN_TOKEN;
    }

    // ---------- Phase 5d: batches, FIFO-by-expiry consumption, alerts ----------
    {
      const inv = makeClient(base);
      r = await inv.call('POST', '/api/auth/register', { username: 'invowner', password: 'secret790', shopName: 'Inventory Shop' });
      eq(r.status, 201, 'Phase 5d inventory shop registered');

      const inDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

      r = await inv.call('POST', '/api/products', {
        sku: 'BAT-1', name: 'Batch Item', category: 'Test', unit: 'pcs',
        costPrice: 10, sellPrice: 25, stockQty: 0, reorderLevel: 2, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'batch product created with zero stock');
      const batProduct = r.data;

      r = await inv.call('POST', '/api/products', {
        sku: 'BAT-2', name: 'Low Item', category: 'Test', unit: 'pcs',
        costPrice: 5, sellPrice: 9, stockQty: 1, reorderLevel: 5, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'low-stock product created');

      r = await inv.call('POST', '/api/products', {
        sku: 'BAT-3', name: 'Dead Item', category: 'Test', unit: 'pcs',
        costPrice: 5, sellPrice: 9, stockQty: 4, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'dead-stock product created');

      r = await inv.call('POST', '/api/inventory/batches', { productId: batProduct.id, batchNo: 'B-NEAR', expiryDate: inDays(10), qty: 10, unitCost: 10 });
      eq(r.status, 201, 'near-expiry batch created');
      const batchNear = r.data;
      r = await inv.call('POST', '/api/inventory/batches', { productId: batProduct.id, batchNo: 'B-FAR', expiryDate: inDays(90), qty: 5, unitCost: 10 });
      eq(r.status, 201, 'far-expiry batch created');
      const batchFar = r.data;

      let wbInv = (await inv.call('GET', '/api/workbook')).data;
      eq(wbInv.products.find((p: any) => p.id === batProduct.id).stockQty, 15, 'batch entries stock in (10 + 5)');

      r = await inv.call('GET', `/api/inventory/batches?productId=${batProduct.id}`);
      eq(r.status, 200, 'list batches by product');
      eq(r.data.length, 2, 'two batches listed');
      eq(r.data[0].batchNo, 'B-NEAR', 'earliest expiry first');

      // Sell 6: FIFO-by-expiry consumes B-NEAR first (10 -> 4), B-FAR untouched.
      r = await inv.call('POST', '/api/sales', { input: {
        invoiceNo: 'BAT-SALE-1', date: today, customerName: 'Batch Buyer', productId: batProduct.id,
        sku: 'BAT-1', productName: 'Batch Item', qty: 6, unitPrice: 25, unitCost: 10, discount: 0,
        paymentMethod: 'Cash', status: 'Paid',
      } });
      eq(r.status, 201, 'batch sale created');
      const batSaleId = r.data.id;

      r = await inv.call('GET', `/api/inventory/batches?productId=${batProduct.id}`);
      const nearAfterSale = r.data.find((b: any) => b.id === batchNear.id);
      const farAfterSale = r.data.find((b: any) => b.id === batchFar.id);
      eq(nearAfterSale.qtyOnHand, 4, 'sale consumed near-expiry batch first');
      eq(farAfterSale.qtyOnHand, 5, 'far batch untouched');

      r = await inv.call('GET', '/api/inventory/alerts');
      eq(r.status, 200, 'inventory alerts 200');
      ok(r.data.lowStock.some((x: any) => x.sku === 'BAT-2'), 'low-stock alert for BAT-2');
      ok(r.data.deadStock.some((x: any) => x.sku === 'BAT-3'), 'dead-stock alert for never-sold BAT-3');
      ok(r.data.expiringBatches.some((x: any) => x.batchId === batchNear.id && x.qtyOnHand === 4), 'expiring batch alert (<=30d, qty remaining)');
      ok(!r.data.expiringBatches.some((x: any) => x.batchId === batchFar.id), 'far batch not in expiring alerts');

      // Void the sale: stock + near batch restock.
      r = await inv.call('PATCH', `/api/sales/${batSaleId}/status`, { status: 'Voided', paymentMethod: 'Cash' });
      eq(r.status, 200, 'void batch sale');
      r = await inv.call('GET', `/api/inventory/batches?productId=${batProduct.id}`);
      eq(r.data.find((b: any) => b.id === batchNear.id).qtyOnHand, 10, 'void restocks earliest batch');

      // Remove far batch: product stock drops by batch qty.
      r = await inv.call('DELETE', `/api/inventory/batches/${batchFar.id}`);
      eq(r.status, 200, 'delete far batch');
      wbInv = (await inv.call('GET', '/api/workbook')).data;
      eq(wbInv.products.find((p: any) => p.id === batProduct.id).stockQty, 10, 'stock after batch delete = near batch only');

      const invSummary = await inv.call('GET', '/api/accounting/summary');
      eq(invSummary.data.trialBalance.balanced, true, 'batch stock movements keep TB balanced');
    }

    // ---------- Phase 5e: daily backup + purchase auto-batch ----------
    {
      const { runDailyBackup } = await import('../server/db.ts');
      const backupPath = runDailyBackup();
      ok(backupPath !== null && fs.existsSync(backupPath), 'daily backup snapshot created');
      eq(runDailyBackup(), backupPath, 'daily backup idempotent within a day');

      // Invalid restore payload must be rejected before the live DB is replaced.
      process.env.LEDGERSHEET_ADMIN_TOKEN = 'test-admin-token';
      const invalidRestore = await fetch(`${base}/api/admin/db/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-admin-token': 'test-admin-token' },
        body: Buffer.alloc(4096, 'not-a-sqlite-database'),
      });
      eq(invalidRestore.status, 400, 'invalid SQLite restore rejected');
      delete process.env.LEDGERSHEET_ADMIN_TOKEN;

      const pur = makeClient(base);
      r = await pur.call('POST', '/api/auth/register', { username: 'purowner', password: 'secret790', shopName: 'Purchase Batch Shop' });
      eq(r.status, 201, 'Phase 5e purchase shop registered');

      r = await pur.call('POST', '/api/products', {
        sku: 'PB-1', name: 'Purchase Batch Item', category: 'Test', unit: 'pcs',
        costPrice: 10, sellPrice: 25, stockQty: 0, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'purchase batch product created');
      const pbProduct = r.data;
      const pbExpiry = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);

      // Received purchase with batch details -> batch auto-created, stock added once.
      r = await pur.call('POST', '/api/purchases', { input: {
        poNo: 'PB-PO-1', date: today, supplierName: 'Batch Supplier', productId: pbProduct.id,
        sku: 'PB-1', productName: 'Purchase Batch Item', qty: 8, unitCost: 10,
        status: 'Received', paymentStatus: 'Unpaid', batchNo: 'PB-B1', expiryDate: pbExpiry,
      } });
      eq(r.status, 201, 'received purchase with batch created');

      r = await pur.call('GET', `/api/inventory/batches?productId=${pbProduct.id}`);
      eq(r.data.length, 1, 'purchase auto-created one batch');
      eq(r.data[0].batchNo, 'PB-B1', 'auto batch number from purchase');
      eq(r.data[0].qtyOnHand, 8, 'auto batch qty = purchase qty');

      let wbPur = (await pur.call('GET', '/api/workbook')).data;
      eq(wbPur.products.find((p: any) => p.id === pbProduct.id).stockQty, 8, 'stock added once by purchase (not double by batch)');

      // Ordered purchase stays batch-less until received.
      r = await pur.call('POST', '/api/purchases', { input: {
        poNo: 'PB-PO-2', date: today, supplierName: 'Batch Supplier', productId: pbProduct.id,
        sku: 'PB-1', productName: 'Purchase Batch Item', qty: 4, unitCost: 10,
        status: 'Ordered', paymentStatus: 'Unpaid',
      } });
      eq(r.status, 201, 'ordered purchase created');
      const pbPo2 = r.data;
      r = await pur.call('GET', `/api/inventory/batches?productId=${pbProduct.id}`);
      eq(r.data.length, 1, 'ordered purchase has no batch yet');

      r = await pur.call('PATCH', `/api/purchases/${pbPo2.id}/status`, {
        status: 'Received', paymentStatus: 'Unpaid', batchNo: 'PB-B2', expiryDate: pbExpiry,
      });
      eq(r.status, 200, 'receive ordered purchase with batch info');
      r = await pur.call('GET', `/api/inventory/batches?productId=${pbProduct.id}`);
      eq(r.data.length, 2, 'receiving creates the batch');
      ok(r.data.some((b: any) => b.batchNo === 'PB-B2' && b.qtyOnHand === 4), 'received batch qty 4');

      wbPur = (await pur.call('GET', '/api/workbook')).data;
      eq(wbPur.products.find((p: any) => p.id === pbProduct.id).stockQty, 12, 'total stock 8 + 4');

      const purSummary = await pur.call('GET', '/api/accounting/summary');
      eq(purSummary.data.trialBalance.balanced, true, 'purchase batches keep TB balanced');
    }

    // ---------- Phase 5f: product photo thumbnail + QR-label SKU ----------
    {
      const photo = makeClient(base);
      r = await photo.call('POST', '/api/auth/register', { username: 'photowner', password: 'secret790', shopName: 'Photo Shop' });
      eq(r.status, 201, 'Phase 5f photo shop registered');

      const tinyJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';

      r = await photo.call('POST', '/api/products', {
        sku: 'PHOTO-1', name: 'Photo Item', category: 'Test', unit: 'pcs',
        costPrice: 5, sellPrice: 12, stockQty: 3, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
        imageUrl: tinyJpeg,
      });
      eq(r.status, 201, 'product created with compressed photo');
      eq(r.data.imageUrl, tinyJpeg, 'photo thumbnail persisted');
      eq(r.data.sku, 'PHOTO-1', 'QR label encodes this SKU for POS scan');
      const photoProductId = r.data.id;

      r = await photo.call('GET', '/api/workbook');
      eq(r.data.products.find((p: any) => p.id === photoProductId).imageUrl, tinyJpeg, 'workbook carries photo thumbnail');

      r = await photo.call('POST', '/api/products', {
        sku: 'PHOTO-BAD', name: 'Bad Photo', sellPrice: 1, stockQty: 1, imageUrl: 'data:text/html;base64,SGVsbG8=',
      });
      eq(r.status, 400, 'non-image data URL rejected');

      r = await photo.call('POST', '/api/products', {
        sku: 'PHOTO-BIG', name: 'Big Photo', sellPrice: 1, stockQty: 1,
        imageUrl: 'data:image/jpeg;base64,' + 'A'.repeat(600001),
      });
      eq(r.status, 400, 'oversized photo rejected');

      r = await photo.call('PATCH', `/api/products/${photoProductId}`, { imageUrl: '' });
      eq(r.status, 200, 'photo update (clear) accepted');
      r = await photo.call('GET', '/api/workbook');
      ok(!r.data.products.find((p: any) => p.id === photoProductId).imageUrl, 'cleared photo gone from workbook');
    }

    // ---------- Phase 5f/P1: coupons, order tracking, frontpage config ----------
    {
      const p1 = makeClient(base);
      r = await p1.call('POST', '/api/auth/register', { username: 'p1owner', password: 'secret790', shopName: 'P1 Shop' });
      eq(r.status, 201, 'P1 shop registered');
      r = await p1.call('PUT', '/api/profile', { storeEnabled: true });
      eq(r.status, 200, 'P1 storefront enabled');

      r = await p1.call('POST', '/api/products', {
        sku: 'P1-1', name: 'P1 Item', category: 'Test', unit: 'pcs',
        costPrice: 40, sellPrice: 100, stockQty: 10, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'P1 product created');
      const p1Product = r.data;

      r = await p1.call('POST', '/api/store/coupons', { code: 'SAVE10', discountType: 'percent', discountValue: 10, minSubtotal: 150 });
      eq(r.status, 201, 'owner creates 10% coupon (min 150)');
      eq(r.data.code, 'SAVE10', 'coupon code stored uppercase');
      r = await p1.call('POST', '/api/store/coupons', { code: 'SAVE10', discountType: 'percent', discountValue: 5 });
      eq(r.status, 409, 'duplicate coupon code rejected');

      r = await anon.call('POST', '/api/store/coupons/validate', { shop: 'p1owner', code: 'SAVE10', subtotal: 100 });
      eq(r.status, 400, 'coupon below minimum subtotal rejected');
      r = await anon.call('POST', '/api/store/coupons/validate', { shop: 'p1owner', code: 'SAVE10', subtotal: 200 });
      eq(r.status, 200, 'public coupon validate 200');
      eq(r.data.discountAmount, 20, '10% of 200 = 20 discount');

      r = await anon.call('POST', '/api/store/orders', {
        shop: 'p1owner',
        order: { customerName: 'P1 Buyer', phone: '9811111111', address: 'Kathmandu', paymentMethod: 'cod', couponCode: 'SAVE10', items: [{ productId: p1Product.id, qty: 2 }] },
      });
      eq(r.status, 201, 'order with coupon created');
      eq(r.data.subtotal, 200, 'coupon order subtotal 200');
      eq(r.data.discountAmount, 20, 'coupon discount applied server-side');
      eq(r.data.totalAmount, 180, 'coupon order total 180');
      eq(r.data.couponCode, 'SAVE10', 'coupon code recorded on order');
      const p1OrderNo = r.data.orderNo;

      r = await anon.call('POST', '/api/store/orders', {
        shop: 'p1owner',
        order: { customerName: 'Bad Coupon', phone: '9811111111', address: 'Kathmandu', couponCode: 'NOPE', items: [{ productId: p1Product.id, qty: 1 }] },
      });
      eq(r.status, 400, 'invalid coupon rejected at order time');

      r = await anon.call('GET', `/api/store/track?shop=p1owner&orderNo=${encodeURIComponent(p1OrderNo)}&phone=9800000000`);
      eq(r.status, 404, 'tracking with wrong phone not found');
      r = await anon.call('GET', `/api/store/track?shop=p1owner&orderNo=${encodeURIComponent(p1OrderNo)}&phone=9811111111`);
      eq(r.status, 200, 'tracking with order no + phone works');
      eq(r.data.status, 'pending', 'tracking shows pending');
      eq(r.data.totalAmount, 180, 'tracking total includes discount');

      // Cashier cannot manage coupons.
      r = await p1.call('POST', '/api/staff', { username: 'p1cashier', password: 'secret1', role: 'cashier' });
      eq(r.status, 201, 'P1 cashier created');
      const p1Cashier = makeClient(base);
      r = await p1Cashier.call('POST', '/api/auth/login', { username: 'p1cashier', password: 'secret1' });
      eq(r.status, 200, 'P1 cashier logged in');
      r = await p1Cashier.call('POST', '/api/store/coupons', { code: 'HACK', discountType: 'percent', discountValue: 50 });
      eq(r.status, 403, 'cashier cannot create coupons');

      // Frontpage config round-trips into the public catalog.
      r = await p1.call('PUT', '/api/profile', { frontpage: { bannerText: 'Dashain Sale', bannerEnabled: true, heroTitle: 'Sasto Pasal', showStockBadge: false } });
      eq(r.status, 200, 'frontpage saved via profile');
      r = await p1.call('POST', '/api/profile/frontpage/publish', {});
      eq(r.status, 200, 'frontpage draft published to live catalog');
      r = await anon.call('GET', '/api/store/catalog?shop=p1owner');
      eq(r.status, 200, 'catalog after frontpage save');
      eq(r.data.frontpage.bannerText, 'Dashain Sale', 'catalog carries banner text');
      eq(r.data.frontpage.bannerEnabled, true, 'catalog carries banner toggle');
      eq(r.data.frontpage.heroTitle, 'Sasto Pasal', 'catalog carries hero title');
      eq(r.data.frontpage.showStockBadge, false, 'catalog carries stock badge toggle');

      const p1Summary = await p1.call('GET', '/api/accounting/summary');
      eq(p1Summary.data.trialBalance.balanced, true, 'P1 coupon order flow keeps TB balanced (no sale until confirm)');
    }

    // ---------- Phase 5g/P2: estimates, money accounts/payments, price tiers ----------
    {
      const p2 = makeClient(base);
      r = await p2.call('POST', '/api/auth/register', { username: 'p2owner', password: 'secret790', shopName: 'P2 Shop' });
      eq(r.status, 201, 'P2 shop registered');

      r = await p2.call('POST', '/api/products', {
        sku: 'EST-1', name: 'Estimate Item', category: 'Test', unit: 'pcs',
        costPrice: 40, sellPrice: 100, wholesalePrice: 80, mrpPrice: 120, stockQty: 10, reorderLevel: 1,
        taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'P2 product with price tiers created');
      eq(r.data.wholesalePrice, 80, 'wholesale price persisted');
      eq(r.data.mrpPrice, 120, 'MRP persisted');
      const p2Product = r.data;

      r = await p2.call('POST', '/api/estimates', {
        customerName: 'Est Buyer', customerPhone: '9812222222', discountAmount: 10,
        items: [{ productId: p2Product.id, qty: 2, unitPrice: 100, discount: 0 }],
      });
      eq(r.status, 201, 'estimate created');
      eq(r.data.status, 'Open', 'estimate starts Open');
      eq(r.data.totalAmount, 190, 'estimate total (200 - 10, non-VAT shop)');
      ok(String(r.data.estimateNo).startsWith('EST-'), 'estimate number uses EST sequence');
      const p2Estimate = r.data;

      r = await p2.call('POST', `/api/estimates/${p2Estimate.id}/convert`, { paymentMethod: 'Cash' });
      eq(r.status, 200, 'estimate converted');
      eq(r.data.status, 'Converted', 'estimate now Converted');
      eq(r.data.saleIds.length, 1, 'convert created one sale per line');
      let wbP2 = (await p2.call('GET', '/api/workbook')).data;
      eq(wbP2.products.find((p: any) => p.id === p2Product.id).stockQty, 8, 'convert deducted stock');

      r = await p2.call('POST', `/api/estimates/${p2Estimate.id}/convert`, { paymentMethod: 'Cash' });
      eq(r.status, 409, 'double convert rejected');

      // Money accounts: defaults lazy-created, transfer moves balances + GL.
      r = await p2.call('GET', '/api/money/accounts');
      eq(r.status, 200, 'money accounts list');
      ok(r.data.some((a: any) => a.name === 'eSewa'), 'default eSewa wallet account exists');
      const cashAcc = r.data.find((a: any) => a.name === 'Cash in Hand');
      const bankAcc = r.data.find((a: any) => a.name === 'Bank Account');
      const esewaAcc = r.data.find((a: any) => a.name === 'eSewa');

      r = await p2.call('POST', '/api/money/transfer', { fromAccountId: cashAcc.id, toAccountId: bankAcc.id, amount: 500, date: today });
      eq(r.status, 201, 'transfer cash -> bank');
      r = await p2.call('GET', '/api/money/accounts');
      eq(r.data.find((a: any) => a.id === cashAcc.id).balance, -500, 'cash balance after transfer out');
      eq(r.data.find((a: any) => a.id === bankAcc.id).balance, 500, 'bank balance after transfer in');

      r = await p2.call('POST', '/api/money/payments', { kind: 'other_in', accountId: cashAcc.id, amount: 1000, date: today, partyName: 'Purano Saman Buyer', reference: 'OLD-1' });
      eq(r.status, 201, 'other income payment recorded');

      // Linked payment-in against a due (Pending) sale.
      r = await p2.call('POST', '/api/sales', { input: {
        invoiceNo: 'P2-DUE-1', date: today, customerName: 'Due Buyer', productId: p2Product.id, sku: 'EST-1',
        productName: 'Estimate Item', qty: 1, unitPrice: 100, unitCost: 40, discount: 0,
        paymentMethod: 'Credit', status: 'Pending',
      } });
      eq(r.status, 201, 'due sale created for linked payment');
      const p2DueSale = r.data;
      r = await p2.call('POST', '/api/money/payments', { kind: 'in', accountId: esewaAcc.id, amount: 100, date: today, saleId: p2DueSale.id, reference: 'ESEWA-1' });
      eq(r.status, 201, 'linked payment-in recorded');
      wbP2 = (await p2.call('GET', '/api/workbook')).data;
      eq(wbP2.sales.find((s: any) => s.id === p2DueSale.id).status, 'Paid', 'linked payment settles the sale');

      // Linked payment-out against a received purchase.
      r = await p2.call('POST', '/api/purchases', { input: {
        poNo: 'P2-PO-1', date: today, supplierName: 'P2 Supplier', productId: p2Product.id, sku: 'EST-1',
        productName: 'Estimate Item', qty: 1, unitCost: 50, status: 'Received', paymentStatus: 'Unpaid',
      } });
      eq(r.status, 201, 'due purchase created');
      const p2Purchase = r.data;
      r = await p2.call('POST', '/api/money/payments', { kind: 'out', accountId: cashAcc.id, amount: 50, date: today, purchaseId: p2Purchase.id });
      eq(r.status, 201, 'linked payment-out recorded');
      wbP2 = (await p2.call('GET', '/api/workbook')).data;
      eq(wbP2.purchases.find((p: any) => p.id === p2Purchase.id).paymentStatus, 'Paid', 'linked payment settles the purchase');

      r = await p2.call('GET', '/api/money/accounts');
      eq(r.data.find((a: any) => a.id === cashAcc.id).balance, 450, 'cash balance = -500 transfer +1000 other_in -50 out');
      eq(r.data.find((a: any) => a.id === esewaAcc.id).balance, 100, 'eSewa balance from linked receipt');

      r = await p2.call('GET', '/api/money/payments');
      eq(r.status, 200, 'movements list');
      ok(r.data.length >= 5, 'movements recorded (transfer x2 + other_in + in + out)');

      const p2Summary = await p2.call('GET', '/api/accounting/summary');
      eq(p2Summary.data.trialBalance.balanced, true, 'money movements keep TB balanced');
    }

    // ---------- Reports sheet: item-profit endpoint ----------
    {
      const rep = makeClient(base);
      r = await rep.call('POST', '/api/auth/register', { username: 'reportowner', password: 'secret790', shopName: 'Reports Shop' });
      eq(r.status, 201, 'reports shop registered');
      r = await rep.call('POST', '/api/products', {
        sku: 'RPT-1', name: 'Report Item', category: 'Test', unit: 'pcs',
        costPrice: 40, sellPrice: 100, stockQty: 20, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'report product created');
      const repProduct = r.data;
      r = await rep.call('POST', '/api/sales', { input: {
        invoiceNo: 'RPT-SALE-1', date: today, customerName: 'Report Buyer', productId: repProduct.id, sku: 'RPT-1',
        productName: 'Report Item', qty: 2, unitPrice: 100, unitCost: 40, discount: 0, paymentMethod: 'Cash', status: 'Paid',
      } });
      eq(r.status, 201, 'report sale created');

      r = await rep.call('GET', `/api/accounting/item-profit?from=${today}&to=${today}`);
      eq(r.status, 200, 'item-profit report 200');
      eq(r.data.rows.length, 1, 'item-profit has the sold item');
      eq(r.data.rows[0].qtySold, 2, 'item-profit qty 2');
      eq(r.data.rows[0].revenue, 200, 'item-profit revenue 200');
      eq(r.data.rows[0].grossProfit, 120, 'item-profit gross profit 120');
      eq(r.data.rows[0].marginPct, 60, 'item-profit margin 60%');
      eq(r.data.totalGrossProfit, 120, 'item-profit totals');

      r = await rep.call('POST', '/api/staff', { username: 'repcashier', password: 'secret1', role: 'cashier' });
      eq(r.status, 201, 'reports cashier created');
      const repCashier = makeClient(base);
      r = await repCashier.call('POST', '/api/auth/login', { username: 'repcashier', password: 'secret1' });
      eq(r.status, 200, 'reports cashier logged in');
      r = await repCashier.call('GET', `/api/accounting/item-profit?from=${today}&to=${today}`);
      eq(r.status, 403, 'cashier cannot view reports (accounting guard)');
    }

    // ---------- Phase A (storefront spec): tier pricing, visibility, packed, payment ref/QR ----------
    {
      const pa = makeClient(base);
      r = await pa.call('POST', '/api/auth/register', { username: 'paowner', password: 'secret790', shopName: 'Phase A Shop' });
      eq(r.status, 201, 'Phase A shop registered');
      r = await pa.call('PUT', '/api/profile', { storeEnabled: true, phone: '9812345678', webPriceTier: 'wholesale' });
      eq(r.status, 200, 'shop phone + wholesale web tier saved');

      r = await pa.call('POST', '/api/products', {
        sku: 'PA-1', name: 'PA Item', category: 'Test', unit: 'pcs',
        costPrice: 40, sellPrice: 100, wholesalePrice: 80, mrpPrice: 120, stockQty: 5, reorderLevel: 1,
        taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'PA product created');
      const paProduct = r.data;
      r = await pa.call('POST', '/api/products', {
        sku: 'PA-2', name: 'PA Out Item', category: 'Test', unit: 'pcs',
        costPrice: 10, sellPrice: 50, stockQty: 0, reorderLevel: 1, taxTreatment: 'taxable', vatRate: 13,
      });
      eq(r.status, 201, 'PA out-of-stock product created');

      // Bill payment QR round-trips and surfaces in the public catalog.
      r = await pa.call('GET', '/api/bill-template');
      eq(r.status, 200, 'bill template fetched');
      r = await pa.call('PUT', '/api/bill-template', { ...r.data, qrLabel: 'Scan to Pay', qrPaymentId: 'PA-SHOP@fonepay' });
      eq(r.status, 200, 'bill QR saved');
      eq(r.data.qrPaymentId, 'PA-SHOP@fonepay', 'bill QR payment id persisted');

      r = await anon.call('GET', '/api/store/catalog?shop=paowner');
      eq(r.status, 200, 'PA catalog 200');
      eq(r.data.phone, '9812345678', 'catalog carries shop phone');
      eq(r.data.paymentQrId, 'PA-SHOP@fonepay', 'catalog carries payment QR id');
      const catP1 = r.data.products.find((p: any) => p.sku === 'PA-1');
      eq(catP1.price, 80, 'web shop uses wholesale tier price');
      eq(catP1.compareAtPrice, 120, 'compare-at MRP exposed');
      ok(r.data.products.some((p: any) => p.sku === 'PA-2'), 'out-of-stock shown by default');

      r = await pa.call('PUT', '/api/profile', { frontpage: { showOutOfStock: false } });
      eq(r.status, 200, 'showOutOfStock off saved');
      r = await pa.call('POST', '/api/profile/frontpage/publish', {});
      eq(r.status, 200, 'showOutOfStock change published');
      r = await anon.call('GET', '/api/store/catalog?shop=paowner');
      ok(!r.data.products.some((p: any) => p.sku === 'PA-2'), 'out-of-stock hidden when toggle off');

      r = await pa.call('PATCH', `/api/products/${paProduct.id}`, { showOnline: false });
      eq(r.status, 200, 'product hidden from web shop');
      r = await anon.call('GET', '/api/store/catalog?shop=paowner');
      ok(!r.data.products.some((p: any) => p.sku === 'PA-1'), 'showOnline=false excluded from catalog');
      r = await pa.call('PATCH', `/api/products/${paProduct.id}`, { showOnline: true });
      eq(r.status, 200, 'product shown again');

      r = await anon.call('POST', '/api/store/orders', {
        shop: 'paowner',
        order: {
          customerName: 'PA Buyer', phone: '9813333333', address: 'Kathmandu', paymentMethod: 'esewa',
          paymentRef: 'TXN-PA-1', items: [{ productId: paProduct.id, qty: 1 }],
        },
      });
      eq(r.status, 201, 'PA order with payment ref created');
      eq(r.data.paymentRef, 'TXN-PA-1', 'payment reference stored');
      eq(r.data.totalAmount, 80, 'PA order priced at wholesale tier (80)');
      const paOrderId = r.data.id;

      r = await pa.call('PATCH', `/api/orders/${paOrderId}/status`, { status: 'confirmed' });
      eq(r.status, 200, 'PA order confirmed');
      r = await pa.call('PATCH', `/api/orders/${paOrderId}/status`, { status: 'packed' });
      eq(r.status, 200, 'PA order packed');
      eq(r.data.status, 'packed', 'packed status stored');
      r = await pa.call('PATCH', `/api/orders/${paOrderId}/status`, { status: 'delivered' });
      eq(r.status, 200, 'PA order delivered from packed');

      const paSummary = await pa.call('GET', '/api/accounting/summary');
      eq(paSummary.data.trialBalance.balanced, true, 'Phase A flows keep TB balanced');
    }

    // ---------- Phase B: frontpage draft vs publish, blocks, themes ----------
    {
      const pb = makeClient(base);
      r = await pb.call('POST', '/api/auth/register', { username: 'pbowner', password: 'secret790', shopName: 'Phase B Shop' });
      eq(r.status, 201, 'Phase B shop registered');
      r = await pb.call('PUT', '/api/profile', { storeEnabled: true });
      eq(r.status, 200, 'Phase B storefront enabled');

      // Saving frontpage edits the DRAFT only — live catalog unchanged.
      r = await pb.call('PUT', '/api/profile', { frontpage: { bannerText: 'Draft Banner', bannerEnabled: true, heroTitle: 'Draft Hero', themePreset: 'boutique', accentColor: '#123456' } });
      eq(r.status, 200, 'draft frontpage saved');
      r = await pb.call('GET', '/api/profile');
      eq(r.data.frontpage.bannerText, '', 'published frontpage unchanged before publish');
      eq(r.data.frontpageDraft.bannerText, 'Draft Banner', 'draft carries edited banner');
      eq(r.data.frontpageDraft.themePreset, 'boutique', 'draft carries theme preset');
      eq(r.data.frontpageDraft.accentColor, '#123456', 'draft carries accent color');
      ok(Array.isArray(r.data.frontpageDraft.blocks) && r.data.frontpageDraft.blocks.length > 0, 'draft blocks synthesized from legacy fields');

      r = await anon.call('GET', '/api/store/catalog?shop=pbowner');
      eq(r.data.frontpage.bannerText, '', 'public catalog still shows old published config');

      r = await pb.call('POST', '/api/profile/frontpage/publish', {});
      eq(r.status, 200, 'publish frontpage');
      eq(r.data.frontpage.bannerText, 'Draft Banner', 'published config updated');
      eq(r.data.frontpage.themePreset, 'boutique', 'theme published');

      r = await anon.call('GET', '/api/store/catalog?shop=pbowner');
      eq(r.data.frontpage.bannerText, 'Draft Banner', 'catalog shows published banner');
      eq(r.data.frontpage.themePreset, 'boutique', 'catalog shows published theme');
      ok(r.data.frontpage.blocks.some((b: any) => b.type === 'announcement' && b.text === 'Draft Banner'), 'catalog blocks carry announcement');

      // Reordered blocks (story first) publish in that order.
      const storyFirst = [
        { id: 'b-story', type: 'story', visible: true, title: 'Our Story', text: 'Since 2015', imageUrl: '' },
        { id: 'b-hero', type: 'hero', visible: true, title: 'Hero Again', text: '', imageUrl: '' },
      ];
      r = await pb.call('PUT', '/api/profile', { frontpage: { blocks: storyFirst } });
      eq(r.status, 200, 'reordered blocks saved to draft');
      r = await pb.call('POST', '/api/profile/frontpage/publish', {});
      eq(r.status, 200, 'reordered blocks published');
      r = await anon.call('GET', '/api/store/catalog?shop=pbowner');
      eq(r.data.frontpage.blocks[0].type, 'story', 'published block order preserved');

      // Cashier cannot publish.
      r = await pb.call('POST', '/api/staff', { username: 'pbcashier', password: 'secret1', role: 'cashier' });
      eq(r.status, 201, 'Phase B cashier created');
      const pbCashier = makeClient(base);
      r = await pbCashier.call('POST', '/api/auth/login', { username: 'pbcashier', password: 'secret1' });
      eq(r.status, 200, 'Phase B cashier logged in');
      r = await pbCashier.call('POST', '/api/profile/frontpage/publish', {});
      eq(r.status, 403, 'cashier cannot publish frontpage');
    }
  }

  // ---------- Logout / login / persistence ----------
  const staleCookie = c2.cookie;
  r = await c2.call('POST', '/api/auth/logout');
  eq(r.status, 200, 'logout 200');
  eq(c2.cookie, '', 'cookie cleared on logout');
  r = await c2.call('GET', '/api/auth/me');
  eq(r.status, 401, 'me after logout 401');
  r = await anon.call('GET', '/api/workbook');
  eq(r.status, 401, 'no cookie after logout 401');
  {
    const res = await fetch(`${base}/api/workbook`, { headers: { Cookie: staleCookie } });
    eq(res.status, 401, 'revoked session token rejected server-side');
  }

  r = await c1.call('POST', '/api/auth/logout');
  eq(r.status, 200, 'first user logout 200');

  r = await c1.call('POST', '/api/auth/login', { username: 'testowner', password: 'wrong-password' });
  eq(r.status, 401, 'login with wrong password 401');
  eq(r.data.error, 'Invalid username or password.', 'generic login error message');
  r = await c1.call('POST', '/api/auth/login', { username: 'nobody', password: 'whatever1' });
  eq(r.status, 401, 'login with unknown user 401');

  r = await c1.call('POST', '/api/auth/login', { username: 'TESTOWNER', password: 'secret123' });
  eq(r.status, 200, 'login with correct password 200 (case-insensitive username)');
  eq(r.data.user.uid, uid1, 'login returns same uid');
  wb = (await c1.call('GET', '/api/workbook')).data;
  eq(wb.products.length, 8, 'data persisted across logout/login');
  eq(wb.sales.length, 4, 'sales persisted across logout/login');
  eq(wb.scratchCells.length, 0, 'cleared scratch cell stays deleted');
  r = await c1.call('GET', '/api/bill-template');
  eq(r.data.invoiceTitle, 'BILL', 'bill template persisted across logout/login');
  r = await c1.call('GET', '/api/profile');
  eq(r.data.shopName, 'Updated Shop', 'profile persisted across logout/login');
  eq(r.data.sampleSeeded, true, 'seeded flag persisted');

  // ---------- Malformed requests ----------
  {
    const res = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: c1.cookie },
      body: '{not valid json',
    });
    eq(res.status, 400, 'malformed JSON returns 400');
    eq((await res.json()).error, 'Invalid JSON body.', 'malformed JSON error message');
  }
  r = await c1.call('GET', '/api/does-not-exist');
  eq(r.status, 404, 'unknown API route returns 404 JSON');
  ok(typeof r.data.error === 'string', 'unknown API route returns error message');
} catch (err) {
  failed = true;
  console.error('\nSMOKE TEST FAILED:', err);
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeAllConnections?.();

  // Valid restore staging end-to-end (separate process): create a snapshot,
  // stage it as .restore-pending.db, start a child server, and prove startup
  // applies the restored database before it answers health checks.
  if (!failed) {
    try {
      const { runDailyBackup } = await import('../server/db.ts');
      const snapshot = runDailyBackup();
      if (snapshot) {
        fs.copyFileSync(snapshot, path.join(path.dirname(dbFile), '.restore-pending.db'));
      }
    } catch (err) {
      console.error('restore staging setup failed:', err);
      failed = true;
    }
  }
  try {
    db.close();
  } catch {
    // already closed
  }

  if (!failed) {
    const childPort = 18000 + Math.floor(Math.random() * 1000);
    const childEnv = { ...process.env, LEDGERSHEET_DB: dbFile, API_PORT: String(childPort), SMOKE_TEST: '1' };
    const child = spawn(process.execPath, ['server/index.ts'], {
      cwd: process.cwd(),
      env: childEnv,
      stdio: 'ignore',
    });
    let restoredHealthy = false;
    for (let i = 0; i < 50; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        const h = await fetch(`http://127.0.0.1:${childPort}/api/health`);
        if (h.status === 200) { restoredHealthy = true; break; }
      } catch { /* child starting */ }
    }
    if (restoredHealthy) ok(true, 'valid restore staging applies before child server becomes healthy');
    else { failed = true; console.error('valid restore staging child did not become healthy'); }
    try { child.kill('SIGTERM'); } catch { /* noop */ }
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(dbFile + suffix, { force: true });
    } catch {
      // best-effort cleanup
    }
  }
}

if (failed) {
  process.exit(1);
}
console.log(`All API smoke checks passed (${checks} assertions).`);
