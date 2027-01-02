import {
  DEFAULT_FRONTPAGE_CONFIG,
  type FrontpageBlock,
  type FrontpageConfig,
  createDefaultBillTemplate,
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_METHODS,
  LIMITS,
  makeSafeId,
  PAN_PATTERN,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PURCHASE_STATUSES,
  SALE_STATUSES,
  TAX_TREATMENTS,
  todayIso,
  VAT_RETURN_FREQUENCIES,
} from '../src/types/erp.ts';
import type {
  BillPaperSize,
  BillTemplate,
  CurrencyCode,
  Customer,
  CustomerInput,
  Expense,
  ExpenseCategory,
  ExpenseInput,
  ExpensePaymentMethod,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductInput,
  Purchase,
  PurchaseInput,
  PurchaseStatus,
  Sale,
  SaleInput,
  SaleStatus,
  ScratchCell,
  ShopProfile,
  ShopSettingsInput,
  Supplier,
  SupplierInput,
  TaxTreatment,
  VatReturnFrequency,
  WorkbookData,
} from '../src/types/erp.ts';
import { adToBs, fiscalYearStartBs } from '../src/lib/nepaliDate.ts';
import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import {
  deriveTds,
  ensureLedgerReady,
  handleExpenseDeleted,
  handleExpenseSaved,
  handlePurchaseCreated,
  handlePurchaseDeleted,
  handlePurchaseStatusChanged,
  handleSaleCreated,
  handleSaleDeleted,
  handleSaleStatusChanged,
  purchaseSettlement,
  purgeProductAccounting,
  recordOpeningStock,
  recordStockAdjustment,
  saleSettlement,
  syncSeedSampleAccounting,
} from './accountingRepo.ts';
import type { ExpensePosting, PurchasePosting, SalePosting } from './accountingRepo.ts';
import { createBatchFromPurchase, deductBatchesForSale, restockBatchesForSale } from './inventoryRepo.ts';

// ---- Sanitizers (same rules the Firestore-era client service enforced) ----

function clampStr(val: unknown, max: number, fallback = ''): string {
  const s = (val === undefined || val === null ? fallback : String(val)).trim();
  return s.slice(0, max);
}

function clampNum(val: unknown, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function safeSku(val: unknown): string {
  const cleaned = String(val ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-.]/g, '-')
    .slice(0, LIMITS.sku);
  return cleaned || `SKU-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function safeDate(val: unknown): string {
  const trimmed = String(val ?? '').trim();
  return LIMITS.datePattern.test(trimmed) ? trimmed : todayIso();
}

/** Normalizes a PAN/VAT number: empty stays empty, otherwise must be exactly 9 digits. */
function normalizePan(val: unknown, label = 'PAN'): string {
  const raw = String(val ?? '').replace(/[\s-]/g, '').trim();
  if (!raw) return '';
  if (!PAN_PATTERN.test(raw)) throw new HttpError(400, `${label} must be exactly 9 digits.`);
  return raw;
}

function safeTaxTreatment(val: unknown): TaxTreatment {
  return TAX_TREATMENTS.some((t) => t.value === val) ? (val as TaxTreatment) : 'taxable';
}

const IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;

/**
 * Product photo: only a client-compressed thumbnail data URL is stored
 * (max 220px JPEG from the UI). Empty clears the photo.
 */
function safeImageUrl(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (s.length > 600000) throw new HttpError(400, 'Photo is too large — upload a compressed thumbnail (max 220px).');
  if (!IMAGE_DATA_URL_RE.test(s)) throw new HttpError(400, 'Photo must be a compressed JPEG/PNG/WebP image.');
  return s;
}

/** Product VAT rate override: null/blank = follow the shop default VAT rate. */
function safeVatRate(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

function safeVatFrequency(val: unknown): VatReturnFrequency {
  return VAT_RETURN_FREQUENCIES.some((f) => f.value === val) ? (val as VatReturnFrequency) : 'monthly';
}

function round2Local(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round((n + (n >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
  return r === 0 ? 0 : r;
}

/** VAT math: inclusive extracts VAT from gross; exclusive adds VAT to taxable value. */
function calcVat(
  grossOrTaxable: number,
  treatment: TaxTreatment,
  rate: number,
  inclusive: boolean
): { taxableAmount: number; vatAmount: number; totalAmount: number } {
  const base = round2Local(Math.max(0, grossOrTaxable));
  if (treatment !== 'taxable' || rate <= 0) {
    return { taxableAmount: treatment === 'taxable' ? base : 0, vatAmount: 0, totalAmount: base };
  }
  if (inclusive) {
    const taxable = round2Local((base * 100) / (100 + rate));
    const vat = round2Local(base - taxable);
    return { taxableAmount: taxable, vatAmount: vat, totalAmount: round2Local(taxable + vat) };
  }
  const vat = round2Local((base * rate) / 100);
  return { taxableAmount: base, vatAmount: vat, totalAmount: round2Local(base + vat) };
}

function safeInvoicePrefix(val: unknown): string {
  const cleaned = String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10);
  return cleaned || 'INV';
}

/** Boolean coercion for toggles that may be omitted by older clients. */
function boolOr(val: unknown, fallback: boolean): boolean {
  if (val === undefined || val === null) return fallback;
  return Boolean(val);
}

/** Allocates the next gap-free document number for a fiscal year, e.g. `INV-2083-0001`. */
export function nextDocNumber(uid: string, docType: string, dateAd: string, prefix: string): string {
  const fiscalYear = fiscalYearStartBs(dateAd);
  if (!fiscalYear) throw new HttpError(400, 'Invalid document date.');
  const row = db
    .prepare('SELECT next_number FROM doc_sequences WHERE owner_id = ? AND doc_type = ? AND fiscal_year = ?')
    .get(uid, docType, fiscalYear) as unknown as { next_number: number } | undefined;
  const next = row?.next_number ?? 1;
  if (row) {
    db.prepare(
      'UPDATE doc_sequences SET next_number = ? WHERE owner_id = ? AND doc_type = ? AND fiscal_year = ?'
    ).run(next + 1, uid, docType, fiscalYear);
  } else {
    db.prepare(
      'INSERT INTO doc_sequences (owner_id, doc_type, fiscal_year, next_number) VALUES (?, ?, ?, ?)'
    ).run(uid, docType, fiscalYear, next + 1);
  }
  return `${prefix}-${fiscalYear}-${String(next).padStart(4, '0')}`;
}

function shopInvoicePrefix(uid: string): string {
  const row = db.prepare('SELECT invoice_prefix FROM shops WHERE owner_id = ?').get(uid) as unknown as
    | { invoice_prefix: string }
    | undefined;
  return safeInvoicePrefix(row?.invoice_prefix);
}

// ---- SQL helpers ----

type SqlArg = string | number | null;

function insertSql(table: string, columns: readonly string[]): string {
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
}

function upsertSql(table: string, columns: readonly string[], conflictCols: readonly string[]): string {
  const setCols = columns.filter((c) => !conflictCols.includes(c));
  return `${insertSql(table, columns)} ON CONFLICT(${conflictCols.join(', ')}) DO UPDATE SET ${setCols
    .map((c) => `${c} = excluded.${c}`)
    .join(', ')}`;
}

/** Runs an UPDATE/DELETE scoped to the owner and throws 404 when nothing matched. */
function runOwned(sql: string, args: SqlArg[], notFoundMessage: string): void {
  const result = db.prepare(sql).run(...args);
  if (Number(result.changes) === 0) throw new HttpError(404, notFoundMessage);
}

function getProductStock(productId: string, uid: string): number | null {
  const row = db.prepare('SELECT stock_qty FROM products WHERE id = ? AND owner_id = ?').get(productId, uid) as unknown as
    | { stock_qty: number }
    | undefined;
  return row ? row.stock_qty : null;
}

// ---- Row types & mappers ----

const PRODUCT_COLUMNS = [
  'id', 'owner_id', 'sku', 'name', 'category', 'supplier_name', 'unit',
  'cost_price', 'sell_price', 'stock_qty', 'reorder_level', 'tax_treatment', 'vat_rate', 'image_url',
  'wholesale_price', 'mrp_price', 'show_online', 'is_featured',
  'created_at', 'updated_at',
] as const;

const SALE_COLUMNS = [
  'id', 'owner_id', 'invoice_no', 'date', 'date_bs', 'customer_name', 'product_id', 'sku', 'product_name',
  'qty', 'unit_price', 'unit_cost', 'discount', 'tax_amount', 'taxable_amount', 'tax_treatment',
  'vat_rate', 'vat_inclusive', 'total_amount', 'gross_profit', 'payment_method', 'status',
  'buyer_pan', 'buyer_address', 'paid_amount', 'due_amount', 'credited_amount', 'created_at', 'updated_at',
] as const;

const PURCHASE_COLUMNS = [
  'id', 'owner_id', 'po_no', 'date', 'date_bs', 'supplier_name', 'supplier_pan', 'supplier_invoice_no',
  'supplier_invoice_date', 'product_id', 'sku', 'product_name', 'qty', 'unit_cost', 'total_cost',
  'taxable_amount', 'tax_treatment', 'vat_rate', 'vat_inclusive', 'vat_amount', 'input_credit_eligible',
  'status', 'payment_status', 'paid_amount', 'due_amount', 'debited_amount', 'created_at', 'updated_at',
] as const;

const EXPENSE_COLUMNS = [
  'id', 'owner_id', 'ref_no', 'date', 'date_bs', 'category', 'description', 'amount',
  'payment_method', 'tds_section', 'tds_rate', 'tds_amount', 'vendor_name', 'vendor_pan',
  'vendor_invoice_no', 'created_at', 'updated_at',
] as const;

const CUSTOMER_COLUMNS = [
  'id', 'owner_id', 'name', 'phone', 'email', 'pan', 'address', 'is_vat_registered',
  'balance_due', 'notes', 'created_at', 'updated_at',
] as const;

const SUPPLIER_COLUMNS = [
  'id', 'owner_id', 'name', 'contact_person', 'phone', 'email', 'pan', 'address', 'is_vat_registered',
  'lead_time_days', 'balance_owed', 'notes', 'created_at', 'updated_at',
] as const;

const BILL_TEMPLATE_COLUMNS = [
  'owner_id', 'paper_size', 'invoice_title', 'shop_name', 'tagline', 'address', 'phone', 'email',
  'pan_vat_no', 'accent_color', 'footer_note', 'terms_note',
  'show_pan_vat', 'show_customer_phone', 'show_sku', 'show_discount', 'show_tax',
  'show_payment_method', 'show_signature', 'show_terms',
  'show_buyer_pan', 'show_amount_in_words', 'show_bs_date', 'qr_label', 'qr_payment_id', 'updated_at',
] as const;

const PRODUCT_INSERT = insertSql('products', PRODUCT_COLUMNS);
const PRODUCT_UPSERT = upsertSql('products', PRODUCT_COLUMNS, ['owner_id', 'id']);
const SALE_INSERT = insertSql('sales', SALE_COLUMNS);
const SALE_UPSERT = upsertSql('sales', SALE_COLUMNS, ['owner_id', 'id']);
const PURCHASE_INSERT = insertSql('purchases', PURCHASE_COLUMNS);
const PURCHASE_UPSERT = upsertSql('purchases', PURCHASE_COLUMNS, ['owner_id', 'id']);
const EXPENSE_INSERT = insertSql('expenses', EXPENSE_COLUMNS);
const EXPENSE_UPSERT = upsertSql('expenses', EXPENSE_COLUMNS, ['owner_id', 'id']);
const CUSTOMER_INSERT = insertSql('customers', CUSTOMER_COLUMNS);
const CUSTOMER_UPSERT = upsertSql('customers', CUSTOMER_COLUMNS, ['owner_id', 'id']);
const SUPPLIER_INSERT = insertSql('suppliers', SUPPLIER_COLUMNS);
const SUPPLIER_UPSERT = upsertSql('suppliers', SUPPLIER_COLUMNS, ['owner_id', 'id']);
const SCRATCH_UPSERT = upsertSql('scratch_cells', ['owner_id', 'id', 'row_num', 'col_num', 'raw', 'updated_at'], ['owner_id', 'id']);
const BILL_UPSERT = upsertSql('bill_templates', BILL_TEMPLATE_COLUMNS, ['owner_id']);

interface ShopRow {
  owner_id: string;
  shop_name: string;
  currency: string;
  tax_rate: number;
  pan: string;
  vat_registered: number;
  address: string;
  vat_return_frequency: string;
  price_includes_vat: number;
  invoice_prefix: string;
  store_enabled: number;
  store_slug: string;
  custom_domain: string;
  fiscal_year_start_month: number;
  frontpage_json: string;
  frontpage_draft_json: string;
  phone: string;
  web_price_tier: string;
  plan_status: string;
  trial_ends_at: string;
  subscription_ends_at: string;
  sample_seeded: number;
  created_at: string;
  updated_at: string;
}

interface ProductRow {
  id: string;
  owner_id: string;
  sku: string;
  name: string;
  category: string;
  supplier_name: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  stock_qty: number;
  reorder_level: number;
  tax_treatment: string;
  vat_rate: number | null;
  image_url: string;
  wholesale_price: number;
  mrp_price: number;
  show_online: number;
  is_featured: number;
  created_at: string;
  updated_at: string;
}

interface SaleRow {
  id: string;
  owner_id: string;
  invoice_no: string;
  date: string;
  date_bs: string;
  customer_name: string;
  product_id: string;
  sku: string;
  product_name: string;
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
  gross_profit: number;
  payment_method: string;
  status: string;
  buyer_pan: string;
  buyer_address: string;
  paid_amount: number;
  due_amount: number;
  credited_amount: number;
  created_at: string;
  updated_at: string;
}

interface PurchaseRow {
  id: string;
  owner_id: string;
  po_no: string;
  date: string;
  date_bs: string;
  supplier_name: string;
  supplier_pan: string;
  supplier_invoice_no: string;
  supplier_invoice_date: string;
  product_id: string;
  sku: string;
  product_name: string;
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
  debited_amount: number;
  created_at: string;
  updated_at: string;
}

interface ExpenseRow {
  id: string;
  owner_id: string;
  ref_no: string;
  date: string;
  date_bs: string;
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
  updated_at: string;
}

interface CustomerRow {
  id: string;
  owner_id: string;
  name: string;
  phone: string;
  email: string;
  pan: string;
  address: string;
  is_vat_registered: number;
  balance_due: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

interface SupplierRow {
  id: string;
  owner_id: string;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  pan: string;
  address: string;
  is_vat_registered: number;
  lead_time_days: number;
  balance_owed: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

interface ScratchCellRow {
  owner_id: string;
  id: string;
  row_num: number;
  col_num: number;
  raw: string;
  updated_at: string;
}

interface BillTemplateRow {
  owner_id: string;
  paper_size: string;
  invoice_title: string;
  shop_name: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  pan_vat_no: string;
  accent_color: string;
  footer_note: string;
  terms_note: string;
  show_pan_vat: number;
  show_customer_phone: number;
  show_sku: number;
  show_discount: number;
  show_tax: number;
  show_payment_method: number;
  show_signature: number;
  show_terms: number;
  show_buyer_pan: number;
  show_amount_in_words: number;
  show_bs_date: number;
  qr_label: string;
  qr_payment_id: string;
  updated_at: string;
}

const FRONTPAGE_BLOCK_TYPE_SET = new Set(['announcement', 'hero', 'categories', 'featured', 'trust', 'story', 'info']);

function sanitizeBlocks(raw: unknown, baseBlocks: FrontpageBlock[]): FrontpageBlock[] {
  if (!Array.isArray(raw)) return baseBlocks;
  const out: FrontpageBlock[] = [];
  for (const item of raw.slice(0, 12)) {
    const b = (item ?? {}) as Record<string, unknown>;
    const type = typeof b.type === 'string' && FRONTPAGE_BLOCK_TYPE_SET.has(b.type) ? (b.type as FrontpageBlock['type']) : null;
    if (!type) continue;
    let imageUrl = clampStr(b.imageUrl, 600000, '');
    if (imageUrl.startsWith('data:')) {
      try { imageUrl = safeImageUrl(imageUrl); } catch { imageUrl = ''; }
    } else if (imageUrl && !/^https?:\/\//i.test(imageUrl)) {
      imageUrl = '';
    } else if (imageUrl.length > 500) {
      imageUrl = '';
    }
    out.push({
      id: clampStr(b.id, 40, '') || `${type}-${out.length + 1}`,
      type,
      visible: typeof b.visible === 'boolean' ? b.visible : true,
      title: clampStr(b.title, 200, ''),
      text: clampStr(b.text, 2000, ''),
      imageUrl,
    });
  }
  return out;
}

function synthesizeBlocks(cfg: Omit<FrontpageConfig, 'blocks'>): FrontpageBlock[] {
  return [
    { id: 'blk-announcement', type: 'announcement', visible: cfg.bannerEnabled, title: '', text: cfg.bannerText, imageUrl: '' },
    { id: 'blk-hero', type: 'hero', visible: true, title: cfg.heroTitle, text: cfg.heroSubtitle, imageUrl: cfg.heroImageUrl },
    { id: 'blk-categories', type: 'categories', visible: true, title: '', text: '', imageUrl: '' },
    { id: 'blk-featured', type: 'featured', visible: true, title: 'Featured Products', text: '', imageUrl: '' },
    { id: 'blk-trust', type: 'trust', visible: true, title: 'Why shop with us', text: '', imageUrl: '' },
    { id: 'blk-story', type: 'story', visible: cfg.storyEnabled, title: cfg.storyTitle, text: cfg.storyText, imageUrl: '' },
    { id: 'blk-info', type: 'info', visible: true, title: '', text: cfg.footerText, imageUrl: '' },
  ];
}

function sanitizeFrontpage(input: unknown, base: FrontpageConfig): FrontpageConfig {
  const src = (input ?? {}) as Partial<Record<keyof FrontpageConfig, unknown>>;
  const str = (key: keyof FrontpageConfig, max: number): string =>
    src[key] === undefined ? base[key] as string : clampStr(src[key], max, '');
  const bool = (key: keyof FrontpageConfig): boolean =>
    typeof src[key] === 'boolean' ? (src[key] as boolean) : (base[key] as boolean);
  let heroImageUrl = str('heroImageUrl', 600000);
  if (heroImageUrl.startsWith('data:')) {
    heroImageUrl = safeImageUrl(heroImageUrl);
  } else if (heroImageUrl && !/^https?:\/\//i.test(heroImageUrl)) {
    heroImageUrl = '';
  } else if (heroImageUrl.length > 500) {
    heroImageUrl = '';
  }
  const legacy: Omit<FrontpageConfig, 'blocks'> = {
    bannerText: str('bannerText', 160),
    bannerEnabled: bool('bannerEnabled'),
    heroTitle: str('heroTitle', 120),
    heroSubtitle: str('heroSubtitle', 300),
    heroImageUrl,
    storyTitle: str('storyTitle', 120),
    storyText: str('storyText', 2000),
    storyEnabled: bool('storyEnabled'),
    footerText: str('footerText', 500),
    showStockBadge: bool('showStockBadge'),
    showOutOfStock: bool('showOutOfStock'),
    themePreset:
      src.themePreset === 'market' || src.themePreset === 'boutique' ? src.themePreset : base.themePreset,
    accentColor: /^#[0-9a-fA-F]{6}$/.test(String(src.accentColor ?? '')) ? String(src.accentColor) : base.accentColor,
  };
  // Legacy-field edits (no blocks in payload) regenerate blocks so the two
  // representations never drift; explicit blocks payloads are kept as-is.
  const blocks = src.blocks === undefined ? synthesizeBlocks(legacy) : sanitizeBlocks(src.blocks, base.blocks);
  return { ...legacy, blocks };
}

function parseFrontpage(json: string | null | undefined): FrontpageConfig {
  try {
    const parsed = json ? JSON.parse(json) : {};
    const cfg = sanitizeFrontpage(parsed, DEFAULT_FRONTPAGE_CONFIG);
    if (!cfg.blocks || cfg.blocks.length === 0) {
      const { blocks: _ignored, ...legacy } = cfg;
      return { ...cfg, blocks: synthesizeBlocks(legacy) };
    }
    return cfg;
  } catch {
    const { blocks: _ignored, ...legacy } = DEFAULT_FRONTPAGE_CONFIG;
    return { ...DEFAULT_FRONTPAGE_CONFIG, blocks: synthesizeBlocks(legacy) };
  }
}

function rowToShop(r: ShopRow): ShopProfile {
  return {
    ownerId: r.owner_id,
    shopName: r.shop_name,
    currency: 'NPR',
    taxRate: r.tax_rate,
    pan: r.pan,
    vatRegistered: Boolean(r.vat_registered),
    address: r.address,
    vatReturnFrequency: safeVatFrequency(r.vat_return_frequency),
    priceIncludesVat: Boolean(r.price_includes_vat),
    invoicePrefix: r.invoice_prefix || 'INV',
    storeEnabled: Boolean(r.store_enabled),
    storeSlug: r.store_slug ?? '',
    customDomain: r.custom_domain ?? '',
    fiscalYearStartMonth: r.fiscal_year_start_month ?? 4,
    frontpage: parseFrontpage(r.frontpage_json),
    frontpageDraft:
      r.frontpage_draft_json && r.frontpage_draft_json.trim() !== '' && r.frontpage_draft_json.trim() !== '{}'
        ? parseFrontpage(r.frontpage_draft_json)
        : parseFrontpage(r.frontpage_json),
    phone: r.phone ?? '',
    webPriceTier: r.web_price_tier === 'wholesale' || r.web_price_tier === 'mrp' ? r.web_price_tier : 'retail',
    planStatus: r.plan_status === 'trial' || r.plan_status === 'cancelled' ? r.plan_status : 'active',
    trialEndsAt: r.trial_ends_at ?? '',
    subscriptionEndsAt: r.subscription_ends_at ?? '',
    sampleSeeded: Boolean(r.sample_seeded),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToProduct(r: ProductRow): Product {
  return {
    id: r.id,
    ownerId: r.owner_id,
    sku: r.sku,
    name: r.name,
    category: r.category,
    supplierName: r.supplier_name,
    unit: r.unit,
    costPrice: r.cost_price,
    sellPrice: r.sell_price,
    stockQty: r.stock_qty,
    reorderLevel: r.reorder_level,
    taxTreatment: safeTaxTreatment(r.tax_treatment),
    vatRate: r.vat_rate ?? null,
    imageUrl: r.image_url || undefined,
    wholesalePrice: r.wholesale_price || undefined,
    mrpPrice: r.mrp_price || undefined,
    showOnline: r.show_online === undefined ? true : Boolean(r.show_online),
    featured: Boolean(r.is_featured),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToSale(r: SaleRow): Sale {
  return {
    id: r.id,
    ownerId: r.owner_id,
    invoiceNo: r.invoice_no,
    date: r.date,
    dateBs: r.date_bs || adToBs(r.date),
    customerName: r.customer_name,
    productId: r.product_id,
    sku: r.sku,
    productName: r.product_name,
    qty: r.qty,
    unitPrice: r.unit_price,
    unitCost: r.unit_cost,
    discount: r.discount,
    taxAmount: r.tax_amount,
    taxableAmount: r.taxable_amount ?? Math.max(0, r.total_amount - r.tax_amount),
    taxTreatment: safeTaxTreatment(r.tax_treatment || 'taxable'),
    vatRate: r.vat_rate,
    vatInclusive: Boolean(r.vat_inclusive),
    totalAmount: r.total_amount,
    grossProfit: r.gross_profit,
    paymentMethod: r.payment_method as PaymentMethod,
    status: r.status as SaleStatus,
    buyerPan: r.buyer_pan,
    buyerAddress: r.buyer_address,
    paidAmount: r.paid_amount,
    dueAmount: r.due_amount,
    creditedAmount: r.credited_amount,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToPurchase(r: PurchaseRow): Purchase {
  return {
    id: r.id,
    ownerId: r.owner_id,
    poNo: r.po_no,
    date: r.date,
    dateBs: r.date_bs || adToBs(r.date),
    supplierName: r.supplier_name,
    supplierPan: r.supplier_pan,
    supplierInvoiceNo: r.supplier_invoice_no,
    supplierInvoiceDate: r.supplier_invoice_date,
    productId: r.product_id,
    sku: r.sku,
    productName: r.product_name,
    qty: r.qty,
    unitCost: r.unit_cost,
    totalCost: r.total_cost,
    taxableAmount: r.taxable_amount ?? Math.max(0, r.total_cost - r.vat_amount),
    taxTreatment: safeTaxTreatment(r.tax_treatment || 'taxable'),
    vatRate: r.vat_rate,
    vatInclusive: Boolean(r.vat_inclusive),
    vatAmount: r.vat_amount,
    inputCreditEligible: Boolean(r.input_credit_eligible),
    status: r.status as PurchaseStatus,
    paymentStatus: r.payment_status as PaymentStatus,
    paidAmount: r.paid_amount,
    dueAmount: r.due_amount,
    debitedAmount: r.debited_amount,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToExpense(r: ExpenseRow): Expense {
  return {
    id: r.id,
    ownerId: r.owner_id,
    refNo: r.ref_no,
    date: r.date,
    dateBs: r.date_bs || adToBs(r.date),
    category: r.category as ExpenseCategory,
    description: r.description,
    amount: r.amount,
    paymentMethod: r.payment_method as ExpensePaymentMethod,
    tdsSection: r.tds_section,
    tdsRate: r.tds_rate,
    tdsAmount: r.tds_amount,
    vendorName: r.vendor_name,
    vendorPan: r.vendor_pan,
    vendorInvoiceNo: r.vendor_invoice_no,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToCustomer(r: CustomerRow): Customer {
  return {
    id: r.id,
    ownerId: r.owner_id,
    name: r.name,
    phone: r.phone,
    email: r.email,
    pan: r.pan,
    address: r.address,
    isVatRegistered: Boolean(r.is_vat_registered),
    balanceDue: r.balance_due,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToSupplier(r: SupplierRow): Supplier {
  return {
    id: r.id,
    ownerId: r.owner_id,
    name: r.name,
    contactPerson: r.contact_person,
    phone: r.phone,
    email: r.email,
    pan: r.pan,
    address: r.address,
    isVatRegistered: Boolean(r.is_vat_registered),
    leadTimeDays: r.lead_time_days,
    balanceOwed: r.balance_owed,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToScratchCell(r: ScratchCellRow): ScratchCell {
  return {
    id: r.id,
    ownerId: r.owner_id,
    row: r.row_num,
    col: r.col_num,
    raw: r.raw,
    updatedAt: r.updated_at,
  };
}

function rowToBillTemplate(r: BillTemplateRow): BillTemplate {
  return {
    ownerId: r.owner_id,
    paperSize: r.paper_size as BillPaperSize,
    invoiceTitle: r.invoice_title,
    shopName: r.shop_name,
    tagline: r.tagline,
    address: r.address,
    phone: r.phone,
    email: r.email,
    panVatNo: r.pan_vat_no,
    accentColor: r.accent_color,
    footerNote: r.footer_note,
    termsNote: r.terms_note,
    showPanVat: Boolean(r.show_pan_vat),
    showCustomerPhone: Boolean(r.show_customer_phone),
    showSku: Boolean(r.show_sku),
    showDiscount: Boolean(r.show_discount),
    showTax: Boolean(r.show_tax),
    showPaymentMethod: Boolean(r.show_payment_method),
    showSignature: Boolean(r.show_signature),
    showTerms: Boolean(r.show_terms),
    showBuyerPan: Boolean(r.show_buyer_pan),
    showAmountInWords: Boolean(r.show_amount_in_words),
    showBsDate: Boolean(r.show_bs_date),
    qrLabel: r.qr_label ?? '',
    qrPaymentId: r.qr_payment_id ?? '',
  };
}

// ---- Posting adapters (SQLite rows -> accounting engine input) ----

function salePostingOf(r: SaleRow): SalePosting {
  return {
    id: r.id,
    invoiceNo: r.invoice_no,
    date: r.date,
    customerName: r.customer_name,
    productId: r.product_id,
    qty: r.qty,
    totalAmount: r.total_amount,
    taxAmount: r.tax_amount,
    taxableAmount: r.taxable_amount ?? Math.max(0, r.total_amount - r.tax_amount),
    taxTreatment: r.tax_treatment || 'taxable',
    vatRate: r.vat_rate,
    vatInclusive: Boolean(r.vat_inclusive),
    paymentMethod: r.payment_method,
    status: r.status,
    paidAmount: r.paid_amount,
    dueAmount: r.due_amount,
  };
}

function purchasePostingOf(r: PurchaseRow): PurchasePosting {
  return {
    id: r.id,
    poNo: r.po_no,
    date: r.date,
    supplierName: r.supplier_name,
    supplierPan: r.supplier_pan,
    supplierInvoiceNo: r.supplier_invoice_no,
    supplierInvoiceDate: r.supplier_invoice_date,
    productId: r.product_id,
    qty: r.qty,
    unitCost: r.unit_cost,
    totalCost: r.total_cost,
    taxableAmount: r.taxable_amount ?? Math.max(0, r.total_cost - r.vat_amount),
    taxTreatment: r.tax_treatment || 'taxable',
    vatRate: r.vat_rate,
    vatInclusive: Boolean(r.vat_inclusive),
    vatAmount: r.vat_amount,
    inputCreditEligible: r.input_credit_eligible !== 0,
    status: r.status,
    paymentStatus: r.payment_status,
    paidAmount: r.paid_amount,
    dueAmount: r.due_amount,
  };
}

function expensePostingOf(r: ExpenseRow): ExpensePosting {
  return {
    id: r.id,
    refNo: r.ref_no,
    date: r.date,
    category: r.category,
    description: r.description,
    amount: r.amount,
    paymentMethod: r.payment_method,
  };
}

// ---- Shop profile ----

/** Nepal's default VAT rate (13%). Configurable per shop in settings. */
const DEFAULT_VAT_RATE = 13;

export function ensureShopProfile(uid: string, displayName?: string | null): ShopProfile {
  const row = db.prepare('SELECT * FROM shops WHERE owner_id = ?').get(uid) as unknown as ShopRow | undefined;
  const now = nowIso();
  if (row) {
    if (row.currency !== 'NPR') {
      db.prepare("UPDATE shops SET currency = 'NPR', updated_at = ? WHERE owner_id = ?").run(now, uid);
      return { ...rowToShop(row), currency: 'NPR', updatedAt: now };
    }
    return rowToShop(row);
  }
  const defaultName = displayName ? `${clampStr(displayName, 40)}'s Shop` : 'My Retail Shop';
  const shopName = clampStr(defaultName, LIMITS.shopName, 'My Retail Shop');
  const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO shops (owner_id, shop_name, currency, tax_rate, pan, vat_registered, address,
       vat_return_frequency, price_includes_vat, invoice_prefix, store_enabled, plan_status, trial_ends_at, sample_seeded, created_at, updated_at)
     VALUES (?, ?, 'NPR', ?, '', 0, '', 'monthly', 1, 'INV', 0, 'trial', ?, 0, ?, ?)`
  ).run(uid, shopName, DEFAULT_VAT_RATE, trialEndsAt, now, now);
  return {
    ownerId: uid,
    shopName,
    currency: 'NPR',
    taxRate: DEFAULT_VAT_RATE,
    pan: '',
    vatRegistered: false,
    address: '',
    vatReturnFrequency: 'monthly',
    priceIncludesVat: true,
    invoicePrefix: 'INV',
    storeEnabled: false,
    storeSlug: '',
    customDomain: '',
    fiscalYearStartMonth: 4,
    frontpage: { ...DEFAULT_FRONTPAGE_CONFIG },
    phone: '',
    webPriceTier: 'retail',
    planStatus: 'trial',
    trialEndsAt,
    subscriptionEndsAt: '',
    sampleSeeded: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateShopSettings(uid: string, updates: ShopSettingsInput): void {
  const u = (updates ?? {}) as Partial<ShopSettingsInput>;
  const existing = db.prepare('SELECT * FROM shops WHERE owner_id = ?').get(uid) as unknown as ShopRow | undefined;
  if (!existing) throw new HttpError(404, 'Shop profile not found.');
  const current = rowToShop(existing);
  const pan = u.pan === undefined ? current.pan : normalizePan(u.pan, 'PAN');
  const vatRegistered = u.vatRegistered === undefined ? current.vatRegistered : Boolean(u.vatRegistered);
  const address = u.address === undefined ? current.address : clampStr(u.address, LIMITS.address, '');
  const vatReturnFrequency = u.vatReturnFrequency === undefined ? current.vatReturnFrequency : safeVatFrequency(u.vatReturnFrequency);
  const priceIncludesVat = u.priceIncludesVat === undefined ? current.priceIncludesVat : Boolean(u.priceIncludesVat);
  const invoicePrefix = u.invoicePrefix === undefined ? current.invoicePrefix : safeInvoicePrefix(u.invoicePrefix);
  const shopName = u.shopName === undefined ? current.shopName : clampStr(u.shopName, LIMITS.shopName, 'My Retail Shop');
  const taxRate = u.taxRate === undefined ? current.taxRate : clampNum(u.taxRate, 0, 50);
  const storeEnabled = u.storeEnabled === undefined ? current.storeEnabled : Boolean(u.storeEnabled);
  let storeSlug = current.storeSlug;
  if (u.storeSlug !== undefined) {
    const cleaned = String(u.storeSlug ?? '').trim().toLowerCase();
    if (cleaned !== '' && !/^[a-z0-9][a-z0-9-]{2,29}$/.test(cleaned)) {
      throw new HttpError(400, 'Store link must be 3–30 characters: lowercase letters, numbers and dashes, starting with a letter or number.');
    }
    if (cleaned !== '' && cleaned !== current.storeSlug) {
      const clash = db.prepare('SELECT owner_id FROM shops WHERE store_slug = ? AND owner_id != ?').get(cleaned, uid);
      if (clash) throw new HttpError(409, 'That store link is already taken. Try another.');
    }
    storeSlug = cleaned;
  }
  // Frontpage edits save to DRAFT only; publishing copies draft -> live.
  const frontpageJson = u.frontpage === undefined
    ? (existing.frontpage_draft_json || JSON.stringify(current.frontpage))
    : JSON.stringify(sanitizeFrontpage(u.frontpage, current.frontpageDraft ?? current.frontpage));
  const phone = u.phone === undefined ? current.phone : clampStr(u.phone, 40, '');
  const webPriceTier = u.webPriceTier === 'wholesale' || u.webPriceTier === 'mrp' || u.webPriceTier === 'retail'
    ? u.webPriceTier
    : current.webPriceTier;
  const customDomain = u.customDomain === undefined
    ? (current.customDomain ?? '')
    : String(u.customDomain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '').slice(0, 120);
  const fiscalYearStartMonth = u.fiscalYearStartMonth === undefined
    ? (current.fiscalYearStartMonth ?? 4)
    : Math.min(12, Math.max(1, Math.round(Number(u.fiscalYearStartMonth) || 4)));

  runOwned(
    `UPDATE shops SET shop_name = ?, currency = 'NPR', tax_rate = ?, pan = ?, vat_registered = ?,
       address = ?, vat_return_frequency = ?, price_includes_vat = ?, invoice_prefix = ?, store_enabled = ?, store_slug = ?, custom_domain = ?, fiscal_year_start_month = ?, frontpage_draft_json = ?, phone = ?, web_price_tier = ?, updated_at = ?
     WHERE owner_id = ?`,
    [
      shopName, taxRate, pan, vatRegistered ? 1 : 0, address, vatReturnFrequency,
      priceIncludesVat ? 1 : 0, invoicePrefix, storeEnabled ? 1 : 0, storeSlug, customDomain, fiscalYearStartMonth, frontpageJson, phone, webPriceTier, nowIso(), uid,
    ],
    'Shop profile not found.'
  );
}

/** Publishes the storefront draft: draft JSON becomes the live frontpage. */
export function publishFrontpage(uid: string): ShopProfile {
  const existing = db.prepare('SELECT * FROM shops WHERE owner_id = ?').get(uid) as unknown as ShopRow | undefined;
  if (!existing) throw new HttpError(404, 'Shop profile not found.');
  const draftJson = existing.frontpage_draft_json && existing.frontpage_draft_json.trim() !== '' && existing.frontpage_draft_json.trim() !== '{}'
    ? existing.frontpage_draft_json
    : existing.frontpage_json;
  db.prepare('UPDATE shops SET frontpage_json = ?, updated_at = ? WHERE owner_id = ?').run(draftJson, nowIso(), uid);
  const updated = db.prepare('SELECT * FROM shops WHERE owner_id = ?').get(uid) as unknown as ShopRow;
  return rowToShop(updated);
}

export function fetchAllWorkbookData(uid: string): WorkbookData {
  const all = <T>(sql: string, mapper: (row: never) => T): T[] =>
    (db.prepare(sql).all(uid) as unknown as never[]).map(mapper);

  const products = all('SELECT * FROM products WHERE owner_id = ?', rowToProduct).sort((a, b) =>
    a.sku.localeCompare(b.sku)
  );
  const sales = all('SELECT * FROM sales WHERE owner_id = ?', rowToSale).sort(
    (a, b) => b.date.localeCompare(a.date) || b.invoiceNo.localeCompare(a.invoiceNo)
  );
  const purchases = all('SELECT * FROM purchases WHERE owner_id = ?', rowToPurchase).sort(
    (a, b) => b.date.localeCompare(a.date) || b.poNo.localeCompare(a.poNo)
  );
  const expenses = all('SELECT * FROM expenses WHERE owner_id = ?', rowToExpense).sort(
    (a, b) => b.date.localeCompare(a.date) || b.refNo.localeCompare(a.refNo)
  );
  const customers = all('SELECT * FROM customers WHERE owner_id = ?', rowToCustomer).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const suppliers = all('SELECT * FROM suppliers WHERE owner_id = ?', rowToSupplier).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const scratchCells = all('SELECT * FROM scratch_cells WHERE owner_id = ?', rowToScratchCell);

  return { products, sales, purchases, expenses, customers, suppliers, scratchCells };
}

// ---- Products CRUD ----

export function createProduct(uid: string, input: ProductInput): Product {
  const id = makeSafeId('prd');
  const clean: ProductInput = {
    sku: safeSku(input?.sku),
    name: clampStr(input?.name, LIMITS.productName, 'Untitled Product'),
    category: clampStr(input?.category, LIMITS.category, 'General'),
    supplierName: clampStr(input?.supplierName, LIMITS.supplierName, ''),
    unit: clampStr(input?.unit, LIMITS.unit, 'pcs'),
    costPrice: clampNum(input?.costPrice, 0, 10000000),
    sellPrice: clampNum(input?.sellPrice, 0, 10000000),
    stockQty: clampNum(input?.stockQty, 0, 10000000),
    reorderLevel: clampNum(input?.reorderLevel, 0, 10000000),
    taxTreatment: safeTaxTreatment(input?.taxTreatment),
    vatRate: safeVatRate(input?.vatRate),
    imageUrl: safeImageUrl(input?.imageUrl),
    wholesalePrice: clampNum(input?.wholesalePrice, 0, 10000000),
    mrpPrice: clampNum(input?.mrpPrice, 0, 10000000),
    showOnline: input?.showOnline !== false,
    featured: Boolean(input?.featured),
  };
  const now = nowIso();
  ensureLedgerReady(uid);
  withTx(() => {
    db.prepare(PRODUCT_INSERT).run(
      id, uid, clean.sku, clean.name, clean.category, clean.supplierName, clean.unit,
      clean.costPrice, clean.sellPrice, clean.stockQty, clean.reorderLevel,
      clean.taxTreatment, clean.vatRate, clean.imageUrl ?? '', clean.wholesalePrice ?? 0, clean.mrpPrice ?? 0, clean.showOnline === false ? 0 : 1, clean.featured ? 1 : 0, now, now
    );
    if (clean.stockQty > 0) {
      recordOpeningStock(uid, {
        productId: id,
        productName: clean.name,
        dateAd: todayIso(),
        qty: clean.stockQty,
        unitCost: clean.costPrice,
      });
    }
  });
  return { id, ownerId: uid, ...clean };
}

export function updateProduct(uid: string, productId: string, patch: Partial<ProductInput>): void {
  ensureLedgerReady(uid);
  const existing = db
    .prepare('SELECT * FROM products WHERE id = ? AND owner_id = ?')
    .get(productId, uid) as unknown as ProductRow | undefined;
  if (!existing) throw new HttpError(404, 'Product not found.');
  const p = patch ?? {};
  const sets: string[] = [];
  const args: SqlArg[] = [];
  const add = (col: string, val: SqlArg) => {
    sets.push(`${col} = ?`);
    args.push(val);
  };
  if (p.sku !== undefined) add('sku', safeSku(p.sku));
  if (p.name !== undefined) add('name', clampStr(p.name, LIMITS.productName, 'Untitled Product'));
  if (p.category !== undefined) add('category', clampStr(p.category, LIMITS.category, 'General'));
  if (p.supplierName !== undefined) add('supplier_name', clampStr(p.supplierName, LIMITS.supplierName, ''));
  if (p.unit !== undefined) add('unit', clampStr(p.unit, LIMITS.unit, 'pcs'));
  if (p.costPrice !== undefined) add('cost_price', clampNum(p.costPrice, 0, 10000000));
  if (p.sellPrice !== undefined) add('sell_price', clampNum(p.sellPrice, 0, 10000000));
  if (p.stockQty !== undefined) add('stock_qty', clampNum(p.stockQty, 0, 10000000));
  if (p.reorderLevel !== undefined) add('reorder_level', clampNum(p.reorderLevel, 0, 10000000));
  if (p.taxTreatment !== undefined) add('tax_treatment', safeTaxTreatment(p.taxTreatment));
  if (p.vatRate !== undefined) add('vat_rate', safeVatRate(p.vatRate));
  if (p.imageUrl !== undefined) add('image_url', safeImageUrl(p.imageUrl));
  if (p.wholesalePrice !== undefined) add('wholesale_price', clampNum(p.wholesalePrice, 0, 10000000));
  if (p.mrpPrice !== undefined) add('mrp_price', clampNum(p.mrpPrice, 0, 10000000));
  if (p.showOnline !== undefined) add('show_online', p.showOnline ? 1 : 0);
  if (p.featured !== undefined) add('is_featured', p.featured ? 1 : 0);
  add('updated_at', nowIso());

  const nextStock = p.stockQty !== undefined ? clampNum(p.stockQty, 0, 10000000) : existing.stock_qty;
  const nextCost = p.costPrice !== undefined ? clampNum(p.costPrice, 0, 10000000) : existing.cost_price;
  const nextName = p.name !== undefined ? clampStr(p.name, LIMITS.productName, 'Untitled Product') : existing.name;
  withTx(() => {
    runOwned(`UPDATE products SET ${sets.join(', ')} WHERE id = ? AND owner_id = ?`, [...args, productId, uid], 'Product not found.');
    recordStockAdjustment(uid, {
      productId,
      productName: nextName,
      dateAd: todayIso(),
      deltaQty: nextStock - existing.stock_qty,
      unitCost: nextCost,
    });
  });
}

export function deleteProduct(uid: string, productId: string): void {
  ensureLedgerReady(uid);
  withTx(() => {
    runOwned('DELETE FROM products WHERE id = ? AND owner_id = ?', [productId, uid], 'Product not found.');
    purgeProductAccounting(uid, productId);
  });
}

// ---- Sales CRUD (with atomic stock deduction / restock) ----

export function createSale(uid: string, input: SaleInput): Sale {
  const id = makeSafeId('sal');
  const qty = clampNum(input?.qty, 0.01, 1000000);
  const unitPrice = clampNum(input?.unitPrice, 0, 10000000);
  const unitCost = clampNum(input?.unitCost, 0, 10000000);
  const discount = clampNum(input?.discount, 0, 10000000);
  const grossSubtotal = round2Local(Math.max(0, qty * unitPrice - discount));
  const productRow = input?.productId
    ? db.prepare('SELECT tax_treatment, vat_rate FROM products WHERE owner_id = ? AND id = ?').get(uid, input.productId) as unknown as
      | { tax_treatment: string; vat_rate: number | null }
      | undefined
    : undefined;
  const shopRow = db.prepare('SELECT tax_rate, vat_registered, price_includes_vat FROM shops WHERE owner_id = ?').get(uid) as unknown as
    | { tax_rate: number; vat_registered: number; price_includes_vat: number }
    | undefined;
  const taxTreatment = safeTaxTreatment(input?.taxTreatment ?? productRow?.tax_treatment ?? 'taxable');
  const vatRate = clampNum(input?.vatRate ?? productRow?.vat_rate ?? shopRow?.tax_rate ?? 13, 0, 100);
  const vatInclusive = input?.vatInclusive !== undefined
    ? Boolean(input.vatInclusive)
    : Boolean(shopRow?.price_includes_vat ?? true);
  let taxAmount: number;
  let taxableAmount: number;
  let totalAmount: number;
  if (input?.taxAmount !== undefined && input?.taxAmount !== null && input.taxTreatment === undefined && input.vatRate === undefined && input.vatInclusive === undefined) {
    // Legacy compatibility: callers that explicitly provide taxAmount keep the exact
    // tax component already used by the spreadsheet/API smoke suite.
    taxAmount = clampNum(input.taxAmount, 0, 10000000);
    taxableAmount = round2Local(grossSubtotal);
    totalAmount = clampNum(Math.max(0, grossSubtotal + taxAmount), 0, 100000000);
  } else if (!shopRow?.vat_registered || taxTreatment !== 'taxable') {
    taxAmount = 0;
    taxableAmount = taxTreatment === 'taxable' ? grossSubtotal : 0;
    totalAmount = grossSubtotal;
  } else {
    const calc = calcVat(grossSubtotal, taxTreatment, vatRate, vatInclusive);
    taxableAmount = calc.taxableAmount;
    taxAmount = calc.vatAmount;
    totalAmount = calc.totalAmount;
  }
  const grossProfit = clampNum(taxableAmount - qty * unitCost, -100000000, 100000000);
  const paymentMethod: PaymentMethod = PAYMENT_METHODS.includes(input?.paymentMethod)
    ? input.paymentMethod
    : 'Cash';
  const status: SaleStatus = SALE_STATUSES.includes(input?.status) ? input.status : 'Paid';
  const date = safeDate(input?.date);
  const dateBs = adToBs(date);
  const buyerPan = normalizePan(input?.buyerPan, 'Buyer PAN');
  const buyerAddress = clampStr(input?.buyerAddress, LIMITS.address, '');
  // Blank invoice number -> auto-allocate from the gap-free per-fiscal-year sequence.
  const providedInvoiceNo = clampStr(input?.invoiceNo, LIMITS.invoiceNo, '');

  const clean = {
    invoiceNo: providedInvoiceNo,
    date,
    dateBs,
    customerName: clampStr(input?.customerName, LIMITS.customerName, 'Walk-in Customer'),
    productId: clampStr(input?.productId, 128, ''),
    sku: clampStr(input?.sku, LIMITS.sku, 'MANUAL'),
    productName: clampStr(input?.productName, LIMITS.productName, 'Retail Item'),
    qty,
    unitPrice,
    unitCost,
    discount,
    taxAmount,
    taxableAmount,
    taxTreatment,
    vatRate,
    vatInclusive,
    totalAmount,
    grossProfit,
    paymentMethod,
    status,
    buyerPan,
    buyerAddress,
    creditedAmount: 0,
    ...saleSettlement(status, totalAmount, input?.paidAmount),
  };
  const now = nowIso();
  ensureLedgerReady(uid);

  withTx(() => {
    if (!clean.invoiceNo) {
      clean.invoiceNo = nextDocNumber(uid, 'sales_invoice', clean.date, shopInvoicePrefix(uid));
    }
    db.prepare(SALE_INSERT).run(
      id, uid, clean.invoiceNo, clean.date, clean.dateBs, clean.customerName, clean.productId, clean.sku,
      clean.productName, clean.qty, clean.unitPrice, clean.unitCost, clean.discount, clean.taxAmount,
      clean.taxableAmount, clean.taxTreatment, clean.vatRate, clean.vatInclusive ? 1 : 0,
      clean.totalAmount, clean.grossProfit, clean.paymentMethod, clean.status, clean.buyerPan,
      clean.buyerAddress, clean.paidAmount, clean.dueAmount, clean.creditedAmount, now, now
    );
    if (clean.productId && status !== 'Voided') {
      const stock = getProductStock(clean.productId, uid);
      if (stock !== null) {
        const nextStock = clampNum(Math.max(0, stock - qty), 0, 10000000);
        db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND owner_id = ?').run(
          nextStock, now, clean.productId, uid
        );
      }
      // Phase 5d: consume batches earliest-expiry first (no-op without batches).
      deductBatchesForSale(uid, clean.productId, qty);
    }
    handleSaleCreated(uid, { id, ...clean });
  });

  return { id, ownerId: uid, ...clean };
}

export function updateSaleStatus(uid: string, saleId: string, status: SaleStatus, paymentMethod: PaymentMethod): void {
  if (!SALE_STATUSES.includes(status)) throw new HttpError(400, 'Invalid sale status.');
  if (!PAYMENT_METHODS.includes(paymentMethod)) throw new HttpError(400, 'Invalid payment method.');
  ensureLedgerReady(uid);
  const existing = db.prepare('SELECT * FROM sales WHERE id = ? AND owner_id = ?').get(saleId, uid) as unknown as
    | SaleRow
    | undefined;
  if (!existing) throw new HttpError(404, 'Sale not found.');
  if (existing.status === 'Voided') throw new HttpError(409, 'Voided sales cannot be modified.');

  const now = nowIso();
  withTx(() => {
    const settlement = saleSettlement(status, existing.total_amount, 0);
    db.prepare(
      'UPDATE sales SET status = ?, payment_method = ?, paid_amount = ?, due_amount = ?, updated_at = ? WHERE id = ? AND owner_id = ?'
    ).run(status, paymentMethod, settlement.paidAmount, settlement.dueAmount, now, saleId, uid);
    // Restock product once when voiding an active sale.
    if (status === 'Voided' && existing.product_id) {
      const stock = getProductStock(existing.product_id, uid);
      if (stock !== null) {
        const nextStock = clampNum(stock + existing.qty, 0, 10000000);
        db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ? AND owner_id = ?').run(
          nextStock, now, existing.product_id, uid
        );
      }
      restockBatchesForSale(uid, existing.product_id, existing.qty);
    }
    handleSaleStatusChanged(uid, salePostingOf(existing), {
      ...salePostingOf(existing),
      status,
      paymentMethod,
      paidAmount: settlement.paidAmount,
      dueAmount: settlement.dueAmount,
    });
  });
}

export function deleteSale(uid: string, saleId: string): void {
  ensureLedgerReady(uid);
  const existing = db.prepare('SELECT * FROM sales WHERE id = ? AND owner_id = ?').get(saleId, uid) as unknown as
    | SaleRow
    | undefined;
  if (!existing) throw new HttpError(404, 'Sale not found.');
  withTx(() => {
    db.prepare('DELETE FROM sales WHERE id = ? AND owner_id = ?').run(saleId, uid);
    handleSaleDeleted(uid, salePostingOf(existing));
  });
}

// ---- Purchases CRUD (with atomic stock receive) ----

export function createPurchase(uid: string, input: PurchaseInput): Purchase {
  const id = makeSafeId('pur');
  const qty = clampNum(input?.qty, 0.01, 1000000);
  const unitCost = clampNum(input?.unitCost, 0, 10000000);
  const taxableBase = round2Local(Math.max(0, qty * unitCost));
  const taxTreatment = safeTaxTreatment(input?.taxTreatment ?? 'taxable');
  const shopRow = db.prepare('SELECT tax_rate, vat_registered, price_includes_vat FROM shops WHERE owner_id = ?').get(uid) as unknown as
    | { tax_rate: number; vat_registered: number; price_includes_vat: number }
    | undefined;
  const vatRate = clampNum(input?.vatRate ?? shopRow?.tax_rate ?? 13, 0, 100);
  const vatInclusive = input?.vatInclusive !== undefined
    ? Boolean(input.vatInclusive)
    : Boolean(shopRow?.price_includes_vat ?? true);
  let purchaseVat = 0;
  let taxableAmount = taxableBase;
  let totalCost = taxableBase;
  if (shopRow?.vat_registered && taxTreatment === 'taxable') {
    const calc = calcVat(taxableBase, taxTreatment, vatRate, vatInclusive);
    taxableAmount = calc.taxableAmount;
    purchaseVat = calc.vatAmount;
    totalCost = calc.totalAmount;
  }
  totalCost = clampNum(totalCost, 0, 100000000);
  const status: PurchaseStatus = PURCHASE_STATUSES.includes(input?.status) ? input.status : 'Ordered';
  const paymentStatus: PaymentStatus = PAYMENT_STATUSES.includes(input?.paymentStatus)
    ? input.paymentStatus
    : 'Unpaid';

  const date = safeDate(input?.date);
  const dateBs = adToBs(date);
  // Blank PO number -> auto-allocate from the gap-free per-fiscal-year sequence (PO-2083-0001).
  const providedPoNo = clampStr(input?.poNo, LIMITS.poNo, '');

  const clean = {
    poNo: providedPoNo,
    date,
    dateBs,
    supplierName: clampStr(input?.supplierName, LIMITS.supplierName, 'Supplier'),
    supplierPan: normalizePan(input?.supplierPan, 'Supplier PAN'),
    supplierInvoiceNo: clampStr(input?.supplierInvoiceNo, 40, ''),
    supplierInvoiceDate: LIMITS.datePattern.test(String(input?.supplierInvoiceDate ?? '').trim())
      ? String(input?.supplierInvoiceDate).trim()
      : '',
    productId: clampStr(input?.productId, 128, ''),
    sku: clampStr(input?.sku, LIMITS.sku, 'MANUAL'),
    productName: clampStr(input?.productName, LIMITS.productName, 'Restock Item'),
    qty,
    unitCost,
    totalCost,
    taxableAmount,
    taxTreatment,
    vatRate,
    vatInclusive,
    vatAmount: purchaseVat,
    inputCreditEligible: input?.inputCreditEligible !== false,
    status,
    paymentStatus,
    debitedAmount: 0,
    ...purchaseSettlement(status, paymentStatus, totalCost, input?.paidAmount),
  };
  const now = nowIso();
  ensureLedgerReady(uid);

  withTx(() => {
    if (!clean.poNo) clean.poNo = nextDocNumber(uid, 'purchase', clean.date, 'PO');
    db.prepare(PURCHASE_INSERT).run(
      id, uid, clean.poNo, clean.date, clean.dateBs, clean.supplierName, clean.supplierPan,
      clean.supplierInvoiceNo, clean.supplierInvoiceDate, clean.productId, clean.sku, clean.productName,
      clean.qty, clean.unitCost, clean.totalCost, clean.taxableAmount, clean.taxTreatment,
      clean.vatRate, clean.vatInclusive ? 1 : 0, clean.vatAmount, clean.inputCreditEligible ? 1 : 0,
      clean.status, clean.paymentStatus, clean.paidAmount, clean.dueAmount, clean.debitedAmount, now, now
    );
    if (status === 'Received' && clean.productId) {
      const stock = getProductStock(clean.productId, uid);
      if (stock !== null) {
        const nextStock = clampNum(stock + qty, 0, 10000000);
        db.prepare('UPDATE products SET stock_qty = ?, cost_price = ?, updated_at = ? WHERE id = ? AND owner_id = ?').run(
          nextStock, unitCost, now, clean.productId, uid
        );
      }
      createBatchFromPurchase(uid, {
        productId: clean.productId, batchNo: input?.batchNo, expiryDate: input?.expiryDate, qty, unitCost,
      });
    }
    handlePurchaseCreated(uid, { id, ...clean });
  });

  return { id, ownerId: uid, ...clean };
}

export function updatePurchaseStatus(
  uid: string,
  purchaseId: string,
  nextStatus: PurchaseStatus,
  nextPaymentStatus: PaymentStatus,
  batchInfo?: { batchNo?: string; expiryDate?: string }
): void {
  if (!PURCHASE_STATUSES.includes(nextStatus)) throw new HttpError(400, 'Invalid purchase status.');
  if (!PAYMENT_STATUSES.includes(nextPaymentStatus)) throw new HttpError(400, 'Invalid payment status.');
  ensureLedgerReady(uid);
  const existing = db.prepare('SELECT * FROM purchases WHERE id = ? AND owner_id = ?').get(purchaseId, uid) as unknown as
    | PurchaseRow
    | undefined;
  if (!existing) throw new HttpError(404, 'Purchase order not found.');
  if (existing.status === 'Cancelled') throw new HttpError(409, 'Cancelled purchase orders cannot be modified.');

  const now = nowIso();
  withTx(() => {
    const settlement = purchaseSettlement(nextStatus, nextPaymentStatus, existing.total_cost, 0);
    db.prepare(
      'UPDATE purchases SET status = ?, payment_status = ?, paid_amount = ?, due_amount = ?, updated_at = ? WHERE id = ? AND owner_id = ?'
    ).run(nextStatus, nextPaymentStatus, settlement.paidAmount, settlement.dueAmount, now, purchaseId, uid);
    // Receive stock once when a purchase order transitions to Received.
    if (nextStatus === 'Received' && existing.status !== 'Received' && existing.product_id) {
      const stock = getProductStock(existing.product_id, uid);
      if (stock !== null) {
        const nextStock = clampNum(stock + existing.qty, 0, 10000000);
        db.prepare('UPDATE products SET stock_qty = ?, cost_price = ?, updated_at = ? WHERE id = ? AND owner_id = ?').run(
          nextStock, existing.unit_cost, now, existing.product_id, uid
        );
      }
      createBatchFromPurchase(uid, {
        productId: existing.product_id, batchNo: batchInfo?.batchNo, expiryDate: batchInfo?.expiryDate,
        qty: existing.qty, unitCost: existing.unit_cost,
      });
    }
    handlePurchaseStatusChanged(uid, purchasePostingOf(existing), {
      ...purchasePostingOf(existing),
      status: nextStatus,
      paymentStatus: nextPaymentStatus,
      paidAmount: settlement.paidAmount,
      dueAmount: settlement.dueAmount,
    });
  });
}

export function deletePurchase(uid: string, purchaseId: string): void {
  ensureLedgerReady(uid);
  const existing = db.prepare('SELECT * FROM purchases WHERE id = ? AND owner_id = ?').get(purchaseId, uid) as unknown as
    | PurchaseRow
    | undefined;
  if (!existing) throw new HttpError(404, 'Purchase order not found.');
  withTx(() => {
    db.prepare('DELETE FROM purchases WHERE id = ? AND owner_id = ?').run(purchaseId, uid);
    handlePurchaseDeleted(uid, purchasePostingOf(existing));
  });
}

// ---- Expenses CRUD ----

export function createExpense(uid: string, input: ExpenseInput): Expense {
  const id = makeSafeId('exp');
  const date = safeDate(input?.date);
  const dateBs = adToBs(date);
  const rawAmount = clampNum(Math.max(0.01, Number(input?.amount) || 0.01), 0.01, 100000000);
  const category = EXPENSE_CATEGORIES.includes(input?.category) ? input.category : 'Other';
  const vendorPan = normalizePan(input?.vendorPan, 'Vendor PAN');
  const vendorPanRegistered = vendorPan ? true : undefined;
  const tds = deriveTds(uid, date, category, rawAmount, input?.tdsSection, vendorPanRegistered);
  const clean: ExpenseInput & { dateBs?: string } = {
    refNo: clampStr(input?.refNo, LIMITS.refNo, `EXP-${Date.now().toString().slice(-5)}`),
    date,
    dateBs,
    category,
    description: clampStr(input?.description, LIMITS.description, 'Shop Expense'),
    amount: rawAmount,
    paymentMethod: EXPENSE_PAYMENT_METHODS.includes(input?.paymentMethod) ? input.paymentMethod : 'Cash',
    tdsSection: tds.section,
    tdsRate: tds.rate,
    tdsAmount: tds.amount,
    vendorName: clampStr(input?.vendorName, LIMITS.supplierName, ''),
    vendorPan,
    vendorInvoiceNo: clampStr(input?.vendorInvoiceNo, 40, ''),
  };
  const now = nowIso();
  ensureLedgerReady(uid);
  withTx(() => {
    db.prepare(EXPENSE_INSERT).run(
      id, uid, clean.refNo, clean.date, dateBs, clean.category, clean.description, clean.amount,
      clean.paymentMethod, clean.tdsSection || '', clean.tdsRate || 0, clean.tdsAmount || 0,
      clean.vendorName || '', clean.vendorPan || '', clean.vendorInvoiceNo || '', now, now
    );
    handleExpenseSaved(uid, { id, ...clean } as ExpensePosting);
  });
  return { id, ownerId: uid, ...clean };
}

export function updateExpense(uid: string, expenseId: string, patch: Partial<ExpenseInput>): void {
  const p = patch ?? {};
  const sets: string[] = [];
  const args: SqlArg[] = [];
  const add = (col: string, val: SqlArg) => {
    sets.push(`${col} = ?`);
    args.push(val);
  };
  if (p.refNo !== undefined) add('ref_no', clampStr(p.refNo, LIMITS.refNo, 'EXP'));
  if (p.date !== undefined) {
    const d = safeDate(p.date);
    add('date', d);
    add('date_bs', adToBs(d));
  }
  if (p.category !== undefined) {
    add('category', EXPENSE_CATEGORIES.includes(p.category as ExpenseCategory) ? p.category : 'Other');
  }
  if (p.description !== undefined) add('description', clampStr(p.description, LIMITS.description, 'Shop Expense'));
  if (p.amount !== undefined) add('amount', clampNum(Math.max(0.01, Number(p.amount) || 0.01), 0.01, 100000000));
  if (p.paymentMethod !== undefined) {
    add(
      'payment_method',
      EXPENSE_PAYMENT_METHODS.includes(p.paymentMethod as ExpensePaymentMethod) ? p.paymentMethod : 'Cash'
    );
  }
  if (p.vendorName !== undefined) add('vendor_name', clampStr(p.vendorName, LIMITS.supplierName, ''));
  if (p.vendorPan !== undefined) add('vendor_pan', normalizePan(p.vendorPan, 'Vendor PAN'));
  if (p.vendorInvoiceNo !== undefined) add('vendor_invoice_no', clampStr(p.vendorInvoiceNo, 40, ''));
  if (p.tdsSection !== undefined) add('tds_section', clampStr(p.tdsSection, 40, '').toLowerCase());
  add('updated_at', nowIso());
  ensureLedgerReady(uid);
  withTx(() => {
    runOwned(`UPDATE expenses SET ${sets.join(', ')} WHERE id = ? AND owner_id = ?`, [...args, expenseId, uid], 'Expense not found.');
    const updated = db.prepare('SELECT * FROM expenses WHERE id = ? AND owner_id = ?').get(expenseId, uid) as unknown as
      | ExpenseRow
      | undefined;
    if (updated) {
      const panRegistered = updated.vendor_pan ? true : undefined;
      const tds = deriveTds(uid, updated.date, updated.category, updated.amount, updated.tds_section || undefined, panRegistered);
      db.prepare('UPDATE expenses SET tds_section = ?, tds_rate = ?, tds_amount = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
        .run(tds.section, tds.rate, tds.amount, nowIso(), expenseId, uid);
      const repost = db.prepare('SELECT * FROM expenses WHERE id = ? AND owner_id = ?').get(expenseId, uid) as unknown as ExpenseRow;
      handleExpenseSaved(uid, expensePostingOf(repost));
    }
  });
}

export function deleteExpense(uid: string, expenseId: string): void {
  ensureLedgerReady(uid);
  withTx(() => {
    runOwned('DELETE FROM expenses WHERE id = ? AND owner_id = ?', [expenseId, uid], 'Expense not found.');
    handleExpenseDeleted(uid, expenseId);
  });
}

// ---- Customers CRUD ----

export function createCustomer(uid: string, input: CustomerInput): Customer {
  const id = makeSafeId('cus');
  const clean: CustomerInput = {
    name: clampStr(input?.name, LIMITS.customerName, 'Customer'),
    phone: clampStr(input?.phone, LIMITS.phone, ''),
    email: clampStr(input?.email, LIMITS.email, ''),
    pan: normalizePan(input?.pan, 'Customer PAN'),
    address: clampStr(input?.address, LIMITS.address, ''),
    isVatRegistered: Boolean(input?.isVatRegistered),
    balanceDue: clampNum(input?.balanceDue, 0, 100000000),
    notes: clampStr(input?.notes, LIMITS.notes, ''),
  };
  const now = nowIso();
  db.prepare(CUSTOMER_INSERT).run(
    id, uid, clean.name, clean.phone, clean.email, clean.pan, clean.address,
    clean.isVatRegistered ? 1 : 0, clean.balanceDue, clean.notes, now, now
  );
  return { id, ownerId: uid, ...clean };
}

export function updateCustomer(uid: string, customerId: string, patch: Partial<CustomerInput>): void {
  const p = patch ?? {};
  const sets: string[] = [];
  const args: SqlArg[] = [];
  const add = (col: string, val: SqlArg) => {
    sets.push(`${col} = ?`);
    args.push(val);
  };
  if (p.name !== undefined) add('name', clampStr(p.name, LIMITS.customerName, 'Customer'));
  if (p.phone !== undefined) add('phone', clampStr(p.phone, LIMITS.phone, ''));
  if (p.email !== undefined) add('email', clampStr(p.email, LIMITS.email, ''));
  if (p.pan !== undefined) add('pan', normalizePan(p.pan, 'Customer PAN'));
  if (p.address !== undefined) add('address', clampStr(p.address, LIMITS.address, ''));
  if (p.isVatRegistered !== undefined) add('is_vat_registered', p.isVatRegistered ? 1 : 0);
  if (p.balanceDue !== undefined) add('balance_due', clampNum(p.balanceDue, 0, 100000000));
  if (p.notes !== undefined) add('notes', clampStr(p.notes, LIMITS.notes, ''));
  add('updated_at', nowIso());
  runOwned(`UPDATE customers SET ${sets.join(', ')} WHERE id = ? AND owner_id = ?`, [...args, customerId, uid], 'Customer not found.');
}

export function deleteCustomer(uid: string, customerId: string): void {
  runOwned('DELETE FROM customers WHERE id = ? AND owner_id = ?', [customerId, uid], 'Customer not found.');
}

// ---- Suppliers CRUD ----

export function createSupplier(uid: string, input: SupplierInput): Supplier {
  const id = makeSafeId('sup');
  const clean: SupplierInput = {
    name: clampStr(input?.name, LIMITS.supplierName, 'Supplier'),
    contactPerson: clampStr(input?.contactPerson, LIMITS.customerName, ''),
    phone: clampStr(input?.phone, LIMITS.phone, ''),
    email: clampStr(input?.email, LIMITS.email, ''),
    pan: normalizePan(input?.pan, 'Supplier PAN'),
    address: clampStr(input?.address, LIMITS.address, ''),
    isVatRegistered: Boolean(input?.isVatRegistered),
    leadTimeDays: clampNum(input?.leadTimeDays, 0, 365),
    balanceOwed: clampNum(input?.balanceOwed, 0, 100000000),
    notes: clampStr(input?.notes, LIMITS.notes, ''),
  };
  const now = nowIso();
  db.prepare(SUPPLIER_INSERT).run(
    id, uid, clean.name, clean.contactPerson, clean.phone, clean.email, clean.pan,
    clean.address, clean.isVatRegistered ? 1 : 0, clean.leadTimeDays,
    clean.balanceOwed, clean.notes, now, now
  );
  return { id, ownerId: uid, ...clean };
}

export function updateSupplier(uid: string, supplierId: string, patch: Partial<SupplierInput>): void {
  const p = patch ?? {};
  const sets: string[] = [];
  const args: SqlArg[] = [];
  const add = (col: string, val: SqlArg) => {
    sets.push(`${col} = ?`);
    args.push(val);
  };
  if (p.name !== undefined) add('name', clampStr(p.name, LIMITS.supplierName, 'Supplier'));
  if (p.contactPerson !== undefined) add('contact_person', clampStr(p.contactPerson, LIMITS.customerName, ''));
  if (p.phone !== undefined) add('phone', clampStr(p.phone, LIMITS.phone, ''));
  if (p.email !== undefined) add('email', clampStr(p.email, LIMITS.email, ''));
  if (p.pan !== undefined) add('pan', normalizePan(p.pan, 'Supplier PAN'));
  if (p.address !== undefined) add('address', clampStr(p.address, LIMITS.address, ''));
  if (p.isVatRegistered !== undefined) add('is_vat_registered', p.isVatRegistered ? 1 : 0);
  if (p.leadTimeDays !== undefined) add('lead_time_days', clampNum(p.leadTimeDays, 0, 365));
  if (p.balanceOwed !== undefined) add('balance_owed', clampNum(p.balanceOwed, 0, 100000000));
  if (p.notes !== undefined) add('notes', clampStr(p.notes, LIMITS.notes, ''));
  add('updated_at', nowIso());
  runOwned(`UPDATE suppliers SET ${sets.join(', ')} WHERE id = ? AND owner_id = ?`, [...args, supplierId, uid], 'Supplier not found.');
}

export function deleteSupplier(uid: string, supplierId: string): void {
  runOwned('DELETE FROM suppliers WHERE id = ? AND owner_id = ?', [supplierId, uid], 'Supplier not found.');
}

// ---- Formula Scratchpad Cells ----

export function saveScratchCell(uid: string, cellKey: string, row: number, col: number, raw: string): void {
  const id = String(cellKey ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!id) throw new HttpError(400, 'Invalid cell address.');
  const trimmed = String(raw ?? '').slice(0, LIMITS.cellRaw);
  if (!trimmed.trim()) {
    db.prepare('DELETE FROM scratch_cells WHERE owner_id = ? AND id = ?').run(uid, id);
    return;
  }
  const rowNum = Math.max(1, Math.min(200, Math.round(Number(row)) || 1));
  const colNum = Math.max(0, Math.min(25, Math.round(Number(col)) || 0));
  db.prepare(SCRATCH_UPSERT).run(uid, id, rowNum, colNum, trimmed, nowIso());
}

// ---- Bill Designer Template ----

const VALID_PAPER_SIZES: BillPaperSize[] = ['A4', '80mm', '58mm'];

export function fetchBillTemplate(uid: string, shopName: string): BillTemplate {
  const row = db.prepare('SELECT * FROM bill_templates WHERE owner_id = ?').get(uid) as unknown as
    | BillTemplateRow
    | undefined;
  if (row) return rowToBillTemplate(row);
  const shop = db.prepare('SELECT pan, address FROM shops WHERE owner_id = ?').get(uid) as unknown as
    | { pan: string; address: string }
    | undefined;
  return createDefaultBillTemplate(shopName, {
    panVatNo: shop?.pan || '',
    address: shop?.address || '',
  });
}

export function saveBillTemplate(uid: string, template: BillTemplate): BillTemplate {
  const t = template ?? ({} as BillTemplate);
  const accentRaw = String(t.accentColor ?? '');
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(accentRaw) ? accentRaw : '#107c41';
  const clean: BillTemplate = {
    paperSize: VALID_PAPER_SIZES.includes(t.paperSize) ? t.paperSize : 'A4',
    invoiceTitle: clampStr(t.invoiceTitle, 60, 'TAX INVOICE') || 'TAX INVOICE',
    shopName: clampStr(t.shopName, LIMITS.shopName, 'My Retail Shop') || 'My Retail Shop',
    tagline: clampStr(t.tagline, 120, ''),
    address: clampStr(t.address, 180, ''),
    phone: clampStr(t.phone, 40, ''),
    email: clampStr(t.email, 120, ''),
    panVatNo: clampStr(t.panVatNo, 40, ''),
    accentColor: safeAccent,
    footerNote: clampStr(t.footerNote, 180, ''),
    termsNote: clampStr(t.termsNote, 240, ''),
    showPanVat: Boolean(t.showPanVat),
    showCustomerPhone: Boolean(t.showCustomerPhone),
    showSku: Boolean(t.showSku),
    showDiscount: Boolean(t.showDiscount),
    showTax: Boolean(t.showTax),
    showPaymentMethod: Boolean(t.showPaymentMethod),
    showSignature: Boolean(t.showSignature),
    showTerms: Boolean(t.showTerms),
    showBuyerPan: boolOr(t.showBuyerPan, true),
    showAmountInWords: boolOr(t.showAmountInWords, true),
    showBsDate: boolOr(t.showBsDate, true),
    qrLabel: clampStr(t.qrLabel, 80, ''),
    qrPaymentId: clampStr(t.qrPaymentId, 300, ''),
  };

  db.prepare(BILL_UPSERT).run(
    uid, clean.paperSize, clean.invoiceTitle, clean.shopName, clean.tagline, clean.address, clean.phone,
    clean.email, clean.panVatNo, clean.accentColor, clean.footerNote, clean.termsNote,
    clean.showPanVat ? 1 : 0, clean.showCustomerPhone ? 1 : 0, clean.showSku ? 1 : 0, clean.showDiscount ? 1 : 0,
    clean.showTax ? 1 : 0, clean.showPaymentMethod ? 1 : 0, clean.showSignature ? 1 : 0, clean.showTerms ? 1 : 0,
    clean.showBuyerPan ? 1 : 0, clean.showAmountInWords ? 1 : 0, clean.showBsDate ? 1 : 0,
    clean.qrLabel, clean.qrPaymentId,
    nowIso()
  );
  return { ownerId: uid, ...clean };
}

// ---- Batch Excel Import ----

function chunkRows<T>(rows: T[], size = 400): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
  return chunks;
}

export function batchImportProducts(uid: string, rows: ProductInput[]): Product[] {
  const created: Product[] = [];
  const list = Array.isArray(rows) ? rows : [];
  ensureLedgerReady(uid);
  for (const chunk of chunkRows(list)) {
    withTx(() => {
      for (const input of chunk) {
        const id = makeSafeId('prd');
        const clean: ProductInput = {
          sku: safeSku(input?.sku),
          name: clampStr(input?.name, LIMITS.productName, 'Imported Product'),
          category: clampStr(input?.category, LIMITS.category, 'General'),
          supplierName: clampStr(input?.supplierName, LIMITS.supplierName, ''),
          unit: clampStr(input?.unit, LIMITS.unit, 'pcs'),
          costPrice: clampNum(input?.costPrice, 0, 10000000),
          sellPrice: clampNum(input?.sellPrice, 0, 10000000),
          stockQty: clampNum(input?.stockQty, 0, 10000000),
          reorderLevel: clampNum(input?.reorderLevel, 0, 10000000),
          taxTreatment: safeTaxTreatment(input?.taxTreatment),
          vatRate: safeVatRate(input?.vatRate),
        };
        const now = nowIso();
        db.prepare(PRODUCT_INSERT).run(
          id, uid, clean.sku, clean.name, clean.category, clean.supplierName, clean.unit,
          clean.costPrice, clean.sellPrice, clean.stockQty, clean.reorderLevel,
          clean.taxTreatment, clean.vatRate, '', 0, 0, 1, 0, now, now
        );
        if (clean.stockQty > 0) {
          recordOpeningStock(uid, {
            productId: id,
            productName: clean.name,
            dateAd: todayIso(),
            qty: clean.stockQty,
            unitCost: clean.costPrice,
          });
        }
        created.push({ id, ownerId: uid, ...clean });
      }
    });
  }
  return created;
}

export function batchImportSales(uid: string, rows: SaleInput[]): Sale[] {
  const created: Sale[] = [];
  const list = Array.isArray(rows) ? rows : [];
  ensureLedgerReady(uid);
  for (const chunk of chunkRows(list)) {
    withTx(() => {
      for (const input of chunk) {
        const id = makeSafeId('sal');
        const qty = clampNum(input?.qty, 0.01, 1000000);
        const unitPrice = clampNum(input?.unitPrice, 0, 10000000);
        const unitCost = clampNum(input?.unitCost, 0, 10000000);
        const discount = clampNum(input?.discount, 0, 10000000);
        const taxAmount = clampNum(input?.taxAmount, 0, 10000000);
        const subtotal = qty * unitPrice - discount;
        const totalAmount = clampNum(Math.max(0, subtotal + taxAmount), 0, 100000000);
        const grossProfit = clampNum(subtotal - qty * unitCost, -100000000, 100000000);
        const date = safeDate(input?.date);
        const dateBs = adToBs(date);
        const saleStatus = SALE_STATUSES.includes(input?.status) ? input.status : 'Paid';
        const clean = {
          invoiceNo: clampStr(input?.invoiceNo, LIMITS.invoiceNo, ''),
          date,
          dateBs,
          customerName: clampStr(input?.customerName, LIMITS.customerName, 'Walk-in Customer'),
          productId: clampStr(input?.productId, 128, ''),
          sku: clampStr(input?.sku, LIMITS.sku, 'IMPORT'),
          productName: clampStr(input?.productName, LIMITS.productName, 'Imported Sale'),
          qty,
          unitPrice,
          unitCost,
          discount,
          taxAmount,
          totalAmount,
          grossProfit,
          paymentMethod: PAYMENT_METHODS.includes(input?.paymentMethod) ? input.paymentMethod : 'Cash',
          status: saleStatus,
          buyerPan: normalizePan(input?.buyerPan, 'Buyer PAN'),
          buyerAddress: clampStr(input?.buyerAddress, LIMITS.address, ''),
          ...saleSettlement(saleStatus, totalAmount, input?.paidAmount),
        } as const;
        const now = nowIso();
        const invoiceNo = clean.invoiceNo || nextDocNumber(uid, 'sales_invoice', clean.date, shopInvoicePrefix(uid));
        db.prepare(SALE_INSERT).run(
          id, uid, invoiceNo, clean.date, clean.dateBs, clean.customerName, clean.productId, clean.sku,
          clean.productName, clean.qty, clean.unitPrice, clean.unitCost, clean.discount, clean.taxAmount,
          round2Local(Math.max(0, clean.totalAmount - clean.taxAmount)), 'taxable', 13, 0,
          clean.totalAmount, clean.grossProfit, clean.paymentMethod, clean.status, clean.buyerPan,
          clean.buyerAddress, clean.paidAmount, clean.dueAmount, 0, now, now
        );
        handleSaleCreated(uid, { id, ...clean, invoiceNo });
        created.push({ id, ownerId: uid, ...clean, invoiceNo });
      }
    });
  }
  return created;
}

export function batchImportExpenses(uid: string, rows: ExpenseInput[]): Expense[] {
  const created: Expense[] = [];
  const list = Array.isArray(rows) ? rows : [];
  ensureLedgerReady(uid);
  for (const chunk of chunkRows(list)) {
    withTx(() => {
      for (const input of chunk) {
        const id = makeSafeId('exp');
        const date = safeDate(input?.date);
        const dateBs = adToBs(date);
        const category = EXPENSE_CATEGORIES.includes(input?.category) ? input.category : 'Other';
        const rawAmount = clampNum(Math.max(0.01, Number(input?.amount) || 0.01), 0.01, 100000000);
        const vendorPan = normalizePan(input?.vendorPan, 'Vendor PAN');
        const tds = deriveTds(uid, date, category, rawAmount, input?.tdsSection, vendorPan ? true : undefined);
        const clean: ExpenseInput & { dateBs?: string } = {
          refNo: clampStr(input?.refNo, LIMITS.refNo, `EXP-${id.slice(-4).toUpperCase()}`),
          date,
          dateBs,
          category,
          description: clampStr(input?.description, LIMITS.description, 'Imported Expense'),
          amount: rawAmount,
          paymentMethod: EXPENSE_PAYMENT_METHODS.includes(input?.paymentMethod) ? input.paymentMethod : 'Cash',
          tdsSection: tds.section,
          tdsRate: tds.rate,
          tdsAmount: tds.amount,
          vendorName: clampStr(input?.vendorName, LIMITS.supplierName, ''),
          vendorPan,
          vendorInvoiceNo: clampStr(input?.vendorInvoiceNo, 40, ''),
        };
        const now = nowIso();
        db.prepare(EXPENSE_INSERT).run(
          id, uid, clean.refNo, clean.date, dateBs, clean.category, clean.description, clean.amount,
          clean.paymentMethod, clean.tdsSection || '', clean.tdsRate || 0, clean.tdsAmount || 0,
          clean.vendorName || '', clean.vendorPan || '', clean.vendorInvoiceNo || '', now, now
        );
        handleExpenseSaved(uid, { id, ...clean } as ExpensePosting);
        created.push({ id, ownerId: uid, ...clean });
      }
    });
  }
  return created;
}

// ---- Explicit One-Time Sample Retail Data Seed (same 10 records as before) ----

export function seedSampleRetailData(uid: string): void {
  ensureShopProfile(uid);
  ensureLedgerReady(uid);
  const today = todayIso();
  const dMinus = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const now = nowIso();

  withTx(() => {
    // 4 Products
    const products: [string, ProductInput][] = [
      ['prd_demo_1', { sku: 'BEV-101', name: 'Organic Arabica Coffee 500g', category: 'Beverages', supplierName: 'Highland Roasters', unit: 'bag', costPrice: 7.2, sellPrice: 14.5, stockQty: 42, reorderLevel: 15, taxTreatment: 'taxable', vatRate: null }],
      ['prd_demo_2', { sku: 'KIT-204', name: 'Stoneware Mug Set (2 pcs)', category: 'Kitchenware', supplierName: 'CraftHome Goods', unit: 'set', costPrice: 11.0, sellPrice: 24.0, stockQty: 8, reorderLevel: 12, taxTreatment: 'taxable', vatRate: null }],
      ['prd_demo_3', { sku: 'PAN-308', name: 'Extra Virgin Olive Oil 750ml', category: 'Pantry', supplierName: 'Verde Imports', unit: 'btl', costPrice: 8.5, sellPrice: 17.9, stockQty: 26, reorderLevel: 10, taxTreatment: 'taxable', vatRate: null }],
      ['prd_demo_4', { sku: 'SNK-412', name: 'Dark Chocolate Sea Salt Bar', category: 'Snacks', supplierName: 'Highland Roasters', unit: 'bar', costPrice: 1.85, sellPrice: 4.5, stockQty: 0, reorderLevel: 20, taxTreatment: 'taxable', vatRate: null }],
    ];
    for (const [id, p] of products) {
      db.prepare(PRODUCT_UPSERT).run(
        id, uid, p.sku, p.name, p.category, p.supplierName, p.unit,
        p.costPrice, p.sellPrice, p.stockQty, p.reorderLevel,
        p.taxTreatment ?? 'taxable', p.vatRate ?? null, '', 0, 0, 1, 0, now, now
      );
    }

    // 2 Sales
    const sales: [string, SaleInput][] = [
      // Demo sales use Nepal's standard 13% VAT on the taxable value.
      ['sal_demo_1', { invoiceNo: 'INV-1001', date: dMinus(1), customerName: 'Maya Patel', productId: 'prd_demo_1', sku: 'BEV-101', productName: 'Organic Arabica Coffee 500g', qty: 6, unitPrice: 14.5, unitCost: 7.2, discount: 0, taxAmount: 11.31, paymentMethod: 'Card', status: 'Paid' }],
      ['sal_demo_2', { invoiceNo: 'INV-1002', date: today, customerName: 'Walk-in Customer', productId: 'prd_demo_3', sku: 'PAN-308', productName: 'Extra Virgin Olive Oil 750ml', qty: 4, unitPrice: 17.9, unitCost: 8.5, discount: 2, taxAmount: 9.05, paymentMethod: 'Cash', status: 'Paid' }],
    ];
    for (const [id, s] of sales) {
      const subtotal = s.qty * s.unitPrice - s.discount;
      const vatAmount = round2Local(Number(s.taxAmount) || 0);
      const taxableAmount = round2Local(Math.max(0, subtotal));
      const totalAmount = clampNum(Math.max(0, subtotal + vatAmount), 0, 100000000);
      const grossProfit = clampNum(subtotal - s.qty * s.unitCost, -100000000, 100000000);
      const settlement = saleSettlement(s.status, totalAmount, 0);
      db.prepare(SALE_UPSERT).run(
        id, uid, s.invoiceNo, s.date, adToBs(s.date), s.customerName, s.productId, s.sku, s.productName,
        s.qty, s.unitPrice, s.unitCost, s.discount, vatAmount, taxableAmount, 'taxable', 13, 0,
        totalAmount, grossProfit, s.paymentMethod, s.status, '', '', settlement.paidAmount,
        settlement.dueAmount, 0, now, now
      );
    }

    // 1 Purchase Order
    db.prepare(PURCHASE_UPSERT).run(
      'pur_demo_1', uid, 'PO-2001', today, adToBs(today), 'CraftHome Goods', '', '', '',
      'prd_demo_2', 'KIT-204', 'Stoneware Mug Set (2 pcs)', 20, 11.0, 220.0,
      220.0, 'taxable', 13, 0, 0, 1, 'Ordered', 'Unpaid', 0, 0, 0, now, now
    );

    // 1 Expense
    const expDate = dMinus(2);
    db.prepare(EXPENSE_UPSERT).run(
      'exp_demo_1', uid, 'EXP-301', expDate, adToBs(expDate), 'Utilities', 'Store electricity and internet bill',
      145.0, 'Bank Transfer', '', 0, 0, '', '', '', now, now
    );

    // 1 Customer
    db.prepare(CUSTOMER_UPSERT).run(
      'cus_demo_1', uid, 'Maya Patel', '+1 555-0142', 'maya.patel@example.com', '', '', 0, 0,
      'Regular coffee subscriber, prefers morning pickup.', now, now
    );

    // 1 Supplier
    db.prepare(SUPPLIER_UPSERT).run(
      'sup_demo_1', uid, 'Highland Roasters', 'Daniel Cho', '+1 555-0199', 'orders@highlandroasters.example',
      '', '', 0, 4, 0, 'Net-15 terms on wholesale coffee beans.', now, now
    );

    // Rebuild demo accounting (idempotent across re-seeds)
    syncSeedSampleAccounting(uid);

    // Mark seeded flag on parent shop profile
    db.prepare('UPDATE shops SET sample_seeded = 1, updated_at = ? WHERE owner_id = ?').run(now, uid);
  });
}
