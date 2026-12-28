export type CurrencyCode = 'NPR';
export type TaxTreatment = 'taxable' | 'zero_rated' | 'exempt';
export const TAX_TREATMENTS: { value: TaxTreatment; label: string }[] = [
  { value: 'taxable', label: 'Taxable' },
  { value: 'zero_rated', label: 'Zero-rated' },
  { value: 'exempt', label: 'Exempt' },
];
export type VatReturnFrequency = 'monthly' | 'quarterly';
export const VAT_RETURN_FREQUENCIES: { value: VatReturnFrequency; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
];
/** Nepal PAN / VAT number: 9 digits. */
export const PAN_PATTERN = /^\d{9}$/;
export type PaymentMethod = 'Cash' | 'Card' | 'Bank Transfer' | 'Digital Wallet' | 'Credit';
export type ExpensePaymentMethod = 'Cash' | 'Card' | 'Bank Transfer' | 'Digital Wallet';
export type SaleStatus = 'Paid' | 'Pending' | 'Partial' | 'Voided';
export type PurchaseStatus = 'Ordered' | 'Received' | 'Cancelled';
export type PaymentStatus = 'Paid' | 'Unpaid' | 'Partial';
export type ExpenseCategory =
  | 'Rent'
  | 'Utilities'
  | 'Payroll'
  | 'Logistics'
  | 'Marketing'
  | 'Supplies'
  | 'Maintenance'
  | 'Other';

export type AuditAction =
  | 'VOID_SALE'
  | 'DELETE_RECORD'
  | 'STOCK_ADJUST'
  | 'JOURNAL_POST'
  | 'PAYROLL_PAID'
  | 'BACKUP_RESTORE'
  | 'BULK_IMPORT'
  | 'SETTINGS_UPDATE'
  | 'ROLE_UNLOCK';

export const AUDIT_ACTIONS: AuditAction[] = [
  'VOID_SALE', 'DELETE_RECORD', 'STOCK_ADJUST', 'JOURNAL_POST', 'PAYROLL_PAID',
  'BACKUP_RESTORE', 'BULK_IMPORT', 'SETTINGS_UPDATE', 'ROLE_UNLOCK',
];

export interface AuditLog {
  id: string;
  ownerId: string;
  action: AuditAction;
  entityType: string;
  refNo: string;
  summary: string;
  actorRole: string;
  amount: number;
  date: string;
  createdAt?: string | null;
}

export type SheetId =
  | 'dashboard'
  | 'daybook'
  | 'reports'
  | 'accounting'
  | 'inventory'
  | 'pos'
  | 'sales'
  | 'purchases'
  | 'expenses'
  | 'customers'
  | 'suppliers'
  | 'orders'
  | 'estimates'
  | 'payments'
  | 'accounts'
  | 'frontpage'
  | 'bill-designer'
  | 'formulas'
  | 'saas-admin'
  | 'challans'
  | 'cheques'
  | 'deposits'
  | 'recurring'
  | 'ird-register';

export const CURRENCIES: { code: CurrencyCode; symbol: string; label: string }[] = [
  { code: 'NPR', symbol: 'NRS ', label: 'Nepali Rupee (NRS)' },
];

export const PAYMENT_METHODS: PaymentMethod[] = [
  'Cash',
  'Card',
  'Bank Transfer',
  'Digital Wallet',
  'Credit',
];

export const EXPENSE_PAYMENT_METHODS: ExpensePaymentMethod[] = [
  'Cash',
  'Card',
  'Bank Transfer',
  'Digital Wallet',
];

export const SALE_STATUSES: SaleStatus[] = ['Paid', 'Pending', 'Partial', 'Voided'];
export const PURCHASE_STATUSES: PurchaseStatus[] = ['Ordered', 'Received', 'Cancelled'];
export const PAYMENT_STATUSES: PaymentStatus[] = ['Paid', 'Unpaid', 'Partial'];
export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Rent',
  'Utilities',
  'Payroll',
  'Logistics',
  'Marketing',
  'Supplies',
  'Maintenance',
  'Other',
];

export const LIMITS = {
  shopName: 100,
  sku: 40,
  productName: 120,
  category: 60,
  supplierName: 100,
  customerName: 100,
  unit: 20,
  invoiceNo: 40,
  poNo: 40,
  refNo: 40,
  description: 200,
  phone: 30,
  email: 120,
  address: 160,
  notes: 300,
  cellRaw: 240,
  skuPattern: /^[a-zA-Z0-9_\-.]+$/,
  datePattern: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;

export type StaffRole = 'owner' | 'manager' | 'cashier';

export interface StaffMember {
  userId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  hasPin: boolean;
  createdAt: string;
}

export interface PosShift {
  id: string;
  openedBy: string;
  openingCash: number;
  expectedCash: number | null;
  countedCash: number | null;
  difference: number | null;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt: string;
}

export interface ProductBatch {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  batchNo: string;
  expiryDate: string;
  qtyOnHand: number;
  unitCost: number;
  createdAt: string;
}

export interface InventoryAlerts {
  lowStock: { productId: string; sku: string; name: string; stockQty: number; reorderLevel: number; supplierName?: string }[];
  outOfStock: { productId: string; sku: string; name: string; stockQty: number; reorderLevel: number; supplierName?: string }[];
  deadStock: { productId: string; sku: string; name: string; stockQty: number; lastSaleDate: string }[];
  expiringBatches: {
    batchId: string; productId: string; sku: string; name: string;
    batchNo: string; expiryDate: string; qtyOnHand: number; daysToExpiry: number;
  }[];
}

export type FrontpageBlockType = 'announcement' | 'hero' | 'categories' | 'featured' | 'trust' | 'story' | 'info';
export type FrontpageTheme = 'minimal' | 'market' | 'boutique';

export interface FrontpageBlock {
  id: string;
  type: FrontpageBlockType;
  visible: boolean;
  title: string;
  text: string;
  imageUrl: string;
}

/** Public storefront frontpage content (Phase 5f builder, Greenleaf-style). */
export interface FrontpageConfig {
  bannerText: string;
  bannerEnabled: boolean;
  heroTitle: string;
  heroSubtitle: string;
  heroImageUrl: string;
  storyTitle: string;
  storyText: string;
  storyEnabled: boolean;
  footerText: string;
  showStockBadge: boolean;
  showOutOfStock: boolean;
  themePreset: FrontpageTheme;
  accentColor: string;
  blocks: FrontpageBlock[];
}

export const FRONTPAGE_BLOCK_TYPES: FrontpageBlockType[] = [
  'announcement', 'hero', 'categories', 'featured', 'trust', 'story', 'info',
];

export type WebPriceTier = 'retail' | 'wholesale' | 'mrp';

export const DEFAULT_FRONTPAGE_CONFIG: FrontpageConfig = {
  bannerText: '',
  bannerEnabled: false,
  heroTitle: '',
  heroSubtitle: '',
  heroImageUrl: '',
  storyTitle: '',
  storyText: '',
  storyEnabled: false,
  footerText: '',
  showStockBadge: true,
  showOutOfStock: true,
  themePreset: 'minimal',
  accentColor: '#107c41',
  blocks: [],
};

export type EstimateStatus = 'Open' | 'Converted' | 'Expired';

export interface EstimateItem {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
}

export interface Estimate {
  id: string;
  estimateNo: string;
  date: string;
  dateBs: string;
  customerName: string;
  customerPhone: string;
  validUntil: string;
  status: EstimateStatus;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  notes: string;
  saleIds: string[];
  items: EstimateItem[];
}

export type MoneyAccountKind = 'cash' | 'bank' | 'wallet' | 'card';

export interface MoneyAccount {
  id: string;
  name: string;
  kind: MoneyAccountKind;
  openingBalance: number;
  balance: number;
}

export type MoneyMovementKind =
  | 'in' | 'out'          // linked to a sale (in) / purchase (out) invoice
  | 'other_in' | 'other_out'
  | 'transfer_in' | 'transfer_out';

export interface MoneyMovement {
  id: string;
  kind: MoneyMovementKind;
  accountId: string;
  counterAccountId: string;
  amount: number;
  date: string;
  partyName: string;
  saleId: string;
  purchaseId: string;
  reference: string;
  notes: string;
  createdAt: string;
}

export interface ShopProfile {
  ownerId: string;
  shopName: string;
  currency: CurrencyCode;
  /** Default VAT rate (%) used for taxable sales. */
  taxRate: number;
  pan: string;
  vatRegistered: boolean;
  address: string;
  vatReturnFrequency: VatReturnFrequency;
  priceIncludesVat: boolean;
  invoicePrefix: string;
  /** Public online storefront (/shop) enabled for this shop. */
  storeEnabled: boolean;
  /** Custom storefront slug (/shop?shop=<slug>); empty = fall back to username. */
  storeSlug: string;
  planStatus: 'trial' | 'active' | 'cancelled';
  phone: string;
  webPriceTier: WebPriceTier;
  frontpage: FrontpageConfig;
  /** Unpublished builder draft (falls back to published when never saved). */
  frontpageDraft?: FrontpageConfig;
  trialEndsAt: string;
  subscriptionEndsAt: string;
  sampleSeeded: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ShopSettingsInput {
  shopName: string;
  currency: CurrencyCode;
  taxRate: number;
  pan: string;
  vatRegistered: boolean;
  address: string;
  vatReturnFrequency: VatReturnFrequency;
  priceIncludesVat: boolean;
  invoicePrefix: string;
  storeEnabled?: boolean;
  frontpage?: Partial<FrontpageConfig>;
  storeSlug?: string;
  phone?: string;
  webPriceTier?: WebPriceTier;
}

export interface Product {
  id: string;
  ownerId: string;
  sku: string;
  name: string;
  category: string;
  supplierName: string;
  unit: string;
  costPrice: number;
  sellPrice: number;
  stockQty: number;
  reorderLevel: number;
  taxTreatment: TaxTreatment;
  /** Product VAT rate (%) override; null = use shop default VAT rate. */
  vatRate: number | null;
  /** Compressed thumbnail data URL (max 220px, JPEG) — set via photo upload. */
  imageUrl?: string;
  /** Price tiers (Phase 5g): wholesale price + printed MRP. Fall back to sellPrice. */
  wholesalePrice?: number;
  mrpPrice?: number;
  /** Publish this product to the public web shop (default true). */
  showOnline?: boolean;
  /** Feature on the storefront Featured block. */
  featured?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Sale {
  id: string;
  ownerId: string;
  invoiceNo: string;
  date: string;
  /** Bikram Sambat date (YYYY-MM-DD BS), derived from `date`. */
  dateBs?: string;
  customerName: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  /** VAT amount charged on this invoice (the `tax_amount` column). */
  taxAmount: number;
  /** VAT-exclusive taxable value (total − VAT). */
  taxableAmount?: number;
  /** Tax treatment of the sale line: taxable / zero_rated / exempt. */
  taxTreatment?: TaxTreatment;
  /** VAT rate (%) applied, e.g. 13. */
  vatRate?: number;
  /** True when the entered unit price was VAT-inclusive (MRP). */
  vatInclusive?: boolean;
  totalAmount: number;
  grossProfit: number;
  paymentMethod: PaymentMethod;
  status: SaleStatus;
  buyerPan?: string;
  buyerAddress?: string;
  /** Amount already settled (paid) against this invoice. */
  paidAmount?: number;
  /** Outstanding receivable for this invoice. */
  dueAmount?: number;
  /** Value of credit notes (sales returns) issued against this invoice. */
  creditedAmount?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Purchase {
  id: string;
  ownerId: string;
  poNo: string;
  date: string;
  dateBs?: string;
  supplierName: string;
  supplierPan?: string;
  supplierInvoiceNo?: string;
  supplierInvoiceDate?: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unitCost: number;
  /** Invoice total (taxable value + VAT). */
  totalCost: number;
  /** VAT-exclusive purchase value. */
  taxableAmount?: number;
  taxTreatment?: TaxTreatment;
  vatRate?: number;
  vatInclusive?: boolean;
  /** Input VAT on the purchase invoice. */
  vatAmount?: number;
  /** Whether the input VAT is claimable as credit (false = capitalized into inventory cost). */
  inputCreditEligible?: boolean;
  status: PurchaseStatus;
  paymentStatus: PaymentStatus;
  /** Amount already paid to the supplier for this purchase. */
  paidAmount?: number;
  /** Outstanding payable for this purchase (received purchases only). */
  dueAmount?: number;
  /** Value of debit notes (purchase returns) issued against this purchase. */
  debitedAmount?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type ChallanStatus = 'Draft' | 'Delivered' | 'Invoiced' | 'Cancelled';

export type RecurringDayMode = 'number' | 'last_day';
export const RECURRING_DAY_MODES: RecurringDayMode[] = ['number', 'last_day'];

export interface RecurringItem {
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
}

export interface RecurringInvoice {
  id: string;
  ownerId: string;
  templateName: string;
  customerId: string;
  customerName: string;
  items: RecurringItem[];
  discount: number;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
  dayMode: RecurringDayMode;
  dayOfMonth: number;
  nextRunDate: string;
  lastRunDate: string;
  active: boolean;
  notes: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}
export const CHALLAN_STATUSES: ChallanStatus[] = ['Draft', 'Delivered', 'Invoiced', 'Cancelled'];

export interface ChallanItem {
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unit: string;
  unitPrice: number;
  unitCost: number;
  discount: number;
}

export interface DeliveryChallan {
  id: string;
  ownerId: string;
  challanNo: string;
  date: string;
  dateBs?: string;
  customerId: string;
  customerName: string;
  deliveryAddress: string;
  items: ChallanItem[];
  discount: number;
  taxAmount: number;
  totalAmount: number;
  status: ChallanStatus;
  invoicedNo: string;
  notes: string;
  createdAt?: string | null;
  updatedAt?: string | null;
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

export type ChequeDirection = 'Received' | 'Issued';
export type ChequeStatus = 'Pending' | 'Deposited' | 'Cleared' | 'Bounced' | 'Void';
export const CHEQUE_DIRECTIONS: ChequeDirection[] = ['Received', 'Issued'];
export const CHEQUE_STATUSES: ChequeStatus[] = ['Pending', 'Deposited', 'Cleared', 'Bounced', 'Void'];

export type PartyType = 'Customer' | 'Supplier' | 'Other';

export interface Cheque {
  id: string;
  ownerId: string;
  chequeNo: string;
  direction: ChequeDirection;
  bankName: string;
  issueDate: string;
  chequeDate: string;
  partyType: PartyType;
  partyId: string;
  partyName: string;
  amount: number;
  status: ChequeStatus;
  accountId: string;
  accountName: string;
  refNo: string;
  clearedDate: string;
  notes: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Expense {
  id: string;
  ownerId: string;
  refNo: string;
  date: string;
  dateBs?: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  /** TDS section code used to withhold tax on this expense ('' = none). */
  tdsSection?: string;
  /** Effective TDS rate (%) applied. */
  tdsRate?: number;
  /** TDS withheld from the payment. */
  tdsAmount?: number;
  vendorName?: string;
  vendorPan?: string;
  vendorInvoiceNo?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Customer {
  id: string;
  ownerId: string;
  name: string;
  phone: string;
  email: string;
  pan: string;
  address: string;
  isVatRegistered: boolean;
  balanceDue: number;
  notes: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Supplier {
  id: string;
  ownerId: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  pan: string;
  address: string;
  isVatRegistered: boolean;
  leadTimeDays: number;
  balanceOwed: number;
  notes: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ScratchCell {
  id: string;
  ownerId: string;
  row: number;
  col: number;
  raw: string;
  updatedAt?: string | null;
}

// ---- Write payloads (shared by client service and SQLite API server) ----
export type ProductInput = Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export type SaleInput = {
  invoiceNo: string;
  date: string;
  customerName: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  /**
   * VAT amount. When omitted/null the server computes VAT from `taxTreatment`,
   * `vatRate` and `vatInclusive` (shop/product defaults). When provided it is
   * treated as the VAT component already computed by the caller (legacy path).
   */
  taxAmount?: number | null;
  taxTreatment?: TaxTreatment;
  vatRate?: number | null;
  vatInclusive?: boolean;
  paymentMethod: PaymentMethod;
  status: SaleStatus;
  buyerPan?: string;
  buyerAddress?: string;
  /** Optional amount received now (used for Partial sales; Paid sales settle in full). */
  paidAmount?: number;
};

export type PurchaseInput = {
  poNo: string;
  date: string;
  supplierName: string;
  supplierPan?: string;
  supplierInvoiceNo?: string;
  supplierInvoiceDate?: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  unitCost: number;
  /** Purchase VAT fields. When none are supplied the purchase carries no VAT (legacy path). */
  taxTreatment?: TaxTreatment;
  vatRate?: number | null;
  vatInclusive?: boolean;
  inputCreditEligible?: boolean;
  status: PurchaseStatus;
  paymentStatus: PaymentStatus;
  /** Optional amount paid now (used for Partial purchases; Paid settles in full). */
  paidAmount?: number;
  /** Phase 5d+: batch created automatically when this purchase is Received. */
  batchNo?: string;
  expiryDate?: string;
};

export type ExpenseInput = Omit<Expense, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
export type CustomerInput = Omit<Customer, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
export type SupplierInput = Omit<Supplier, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export interface WorkbookData {
  products: Product[];
  sales: Sale[];
  purchases: Purchase[];
  expenses: Expense[];
  customers: Customer[];
  suppliers: Supplier[];
  scratchCells: ScratchCell[];
  challans?: DeliveryChallan[];
  cheques?: Cheque[];
  deposits?: Deposit[];
  recurring?: RecurringInvoice[];
}

export interface ErpMetrics {
  totalRevenue: number;
  totalCogs: number;
  totalGrossProfit: number;
  grossMarginPct: number;
  totalExpenses: number;
  netProfit: number;
  inventoryCostValue: number;
  inventoryRetailValue: number;
  totalUnits: number;
  skuCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  totalPurchases: number;
  receivables: number;
  payables: number;
  activeSalesCount: number;
}

export type BillPaperSize = 'A4' | '80mm' | '58mm';

export interface BillTemplate {
  ownerId?: string;
  paperSize: BillPaperSize;
  invoiceTitle: string;
  shopName: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  panVatNo: string;
  accentColor: string;
  footerNote: string;
  termsNote: string;
  showPanVat: boolean;
  showCustomerPhone: boolean;
  showSku: boolean;
  showDiscount: boolean;
  showTax: boolean;
  showPaymentMethod: boolean;
  showSignature: boolean;
  showTerms: boolean;
  showBuyerPan: boolean;
  showAmountInWords: boolean;
  showBsDate: boolean;
  /** Payment QR shown on bills + web-shop checkout (real QR of payment id). */
  qrLabel: string;
  qrPaymentId: string;
}

export function createDefaultBillTemplate(
  shopName = 'My Retail Shop',
  defaults?: { panVatNo?: string; address?: string }
): BillTemplate {
  return {
    paperSize: 'A4',
    invoiceTitle: 'TAX INVOICE',
    shopName,
    tagline: 'Quality Retail Goods & Daily Essentials',
    address: defaults?.address || 'New Road, Kathmandu, Nepal',
    phone: '+977 980-0000000',
    email: '',
    panVatNo: defaults?.panVatNo || '',
    accentColor: '#107c41',
    footerNote: 'Thank you for shopping with us! Please visit again.',
    termsNote: 'Goods once sold can be exchanged within 7 days with original bill.',
    showPanVat: true,
    showCustomerPhone: true,
    showSku: true,
    showDiscount: true,
    showTax: true,
    showPaymentMethod: true,
    showSignature: true,
    showTerms: true,
    showBuyerPan: true,
    showAmountInWords: true,
    showBsDate: true,
    qrLabel: '',
    qrPaymentId: '',
  };
}

export function formatMoney(value: number, _currency: CurrencyCode = 'NPR'): string {
  const safe = Number.isFinite(value) ? value : 0;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(safe));
  return `${safe < 0 ? '-' : ''}NRS ${formatted}`;
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function computeMetrics(
  products: Product[],
  sales: Sale[],
  purchases: Purchase[],
  expenses: Expense[],
  customers: Customer[],
  suppliers: Supplier[]
): ErpMetrics {
  const activeSales = sales.filter((s) => s.status !== 'Voided');
  const totalRevenue = activeSales.reduce((acc, s) => acc + s.totalAmount, 0);
  const totalCogs = activeSales.reduce((acc, s) => acc + s.unitCost * s.qty, 0);
  const totalGrossProfit = activeSales.reduce((acc, s) => acc + s.grossProfit, 0);
  const grossMarginPct = totalRevenue > 0 ? (totalGrossProfit / totalRevenue) * 100 : 0;
  const totalExpenses = expenses.reduce((acc, e) => acc + e.amount, 0);
  const netProfit = totalGrossProfit - totalExpenses;

  const inventoryCostValue = products.reduce((acc, p) => acc + p.costPrice * p.stockQty, 0);
  const inventoryRetailValue = products.reduce((acc, p) => acc + p.sellPrice * p.stockQty, 0);
  const totalUnits = products.reduce((acc, p) => acc + p.stockQty, 0);
  const outOfStockCount = products.filter((p) => p.stockQty <= 0).length;
  const lowStockCount = products.filter((p) => p.stockQty > 0 && p.stockQty <= p.reorderLevel).length;

  const totalPurchases = purchases
    .filter((p) => p.status !== 'Cancelled')
    .reduce((acc, p) => acc + p.totalCost, 0);

  const pendingSales = activeSales
    .filter((s) => s.status === 'Pending' || s.status === 'Partial')
    .reduce((acc, s) => acc + s.totalAmount, 0);
  const customerBalances = customers.reduce((acc, c) => acc + c.balanceDue, 0);
  const receivables = Math.max(customerBalances, pendingSales);

  const unpaidPurchases = purchases
    .filter((p) => p.status !== 'Cancelled' && (p.paymentStatus === 'Unpaid' || p.paymentStatus === 'Partial'))
    .reduce((acc, p) => acc + p.totalCost, 0);
  const supplierBalances = suppliers.reduce((acc, s) => acc + s.balanceOwed, 0);
  const payables = Math.max(supplierBalances, unpaidPurchases);

  return {
    totalRevenue,
    totalCogs,
    totalGrossProfit,
    grossMarginPct,
    totalExpenses,
    netProfit,
    inventoryCostValue,
    inventoryRetailValue,
    totalUnits,
    skuCount: products.length,
    lowStockCount,
    outOfStockCount,
    totalPurchases,
    receivables,
    payables,
    activeSalesCount: activeSales.length,
  };
}
