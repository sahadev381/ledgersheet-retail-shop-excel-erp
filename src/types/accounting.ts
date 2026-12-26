// Shared types for the Phase 2 double-entry accounting engine and its reports.
// Used by both the SQLite API server and the React client.

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export const ACCOUNT_TYPES: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense'];

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expenses',
};

export interface Account {
  id: string;
  ownerId?: string;
  code: string;
  name: string;
  type: AccountType;
  systemKey: string;
  isActive: boolean;
}

export interface AccountBalance extends Account {
  debitTotal: number;
  creditTotal: number;
  /** Net balance in the account's natural sign (positive = normal side). */
  balance: number;
}

export interface JournalLine {
  id?: number;
  entryId?: string;
  lineNo?: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType?: AccountType;
  debit: number;
  credit: number;
  partyType: string;
  partyId: string;
  narration: string;
}

export interface JournalEntry {
  id: string;
  voucherNo: string;
  dateAd: string;
  dateBs: string;
  fiscalYear: number;
  entryType: string;
  sourceType: string;
  sourceId: string;
  narration: string;
  isReversal: boolean;
  reversalOf: string;
  reversedBy: string;
  createdAt: string;
  lines: JournalLine[];
  totalDebit: number;
  totalCredit: number;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  systemKey: string;
  debit: number;
  credit: number;
}

export interface TrialBalanceReport {
  asOf: string | null;
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}

export interface StatementRow {
  accountId: string;
  code: string;
  name: string;
  amount: number;
}

export interface ProfitLossReport {
  from: string | null;
  to: string | null;
  income: StatementRow[];
  expenses: StatementRow[];
  totalIncome: number;
  totalCogs: number;
  totalOperatingExpenses: number;
  totalExpenses: number;
  grossProfit: number;
  netProfit: number;
}

export interface BalanceSheetReport {
  asOf: string | null;
  assets: StatementRow[];
  liabilities: StatementRow[];
  equity: StatementRow[];
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  /** Net profit not yet closed to equity (income - expenses up to asOf). */
  currentEarnings: number;
  totalLiabilitiesAndEquity: number;
  balanced: boolean;
}

export interface LedgerRow {
  entryId: string;
  voucherNo: string;
  dateAd: string;
  dateBs: string;
  entryType: string;
  sourceType: string;
  sourceId: string;
  narration: string;
  debit: number;
  credit: number;
  /** Running balance in the account's natural sign. */
  balance: number;
}

export interface LedgerReport {
  account: Account;
  from: string | null;
  to: string | null;
  openingBalance: number;
  rows: LedgerRow[];
  closingBalance: number;
  totalDebit: number;
  totalCredit: number;
}

export interface CashBookReport {
  account: Account;
  from: string | null;
  to: string | null;
  openingBalance: number;
  rows: LedgerRow[];
  totalReceipts: number;
  totalPayments: number;
  closingBalance: number;
}

export const AGING_BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export interface AgingInvoiceRow {
  id: string;
  docNo: string;
  date: string;
  partyName: string;
  total: number;
  paid: number;
  due: number;
  days: number;
  bucket: AgingBucket;
}

export interface AgingPartyRow {
  partyName: string;
  total: number;
  buckets: Record<AgingBucket, number>;
  invoiceCount: number;
}

export interface ItemProfitRow {
  productId: string;
  sku: string;
  productName: string;
  qtySold: number;
  revenue: number;
  grossProfit: number;
  marginPct: number;
}

export interface ItemProfitReport {
  from: string | null;
  to: string | null;
  rows: ItemProfitRow[];
  totalQty: number;
  totalRevenue: number;
  totalGrossProfit: number;
}

export interface AgingReport {
  partyType: 'customer' | 'supplier';
  asOf: string;
  controlAccountBalance: number;
  invoices: AgingInvoiceRow[];
  parties: AgingPartyRow[];
  buckets: Record<AgingBucket, number>;
  total: number;
}

export interface StockValuationRow {
  productId: string;
  sku: string;
  productName: string;
  category: string;
  unit: string;
  balanceQty: number;
  balanceValue: number;
  avgCost: number;
  productStockQty: number;
}

export interface StockValuationReport {
  asOf: string | null;
  rows: StockValuationRow[];
  totalQty: number;
  totalValue: number;
  glInventoryBalance: number;
  delta: number;
}

export interface AccountingSummary {
  asOf: string;
  from: string | null;
  to: string | null;
  accounts: AccountBalance[];
  trialBalance: TrialBalanceReport;
  profitLoss: ProfitLossReport;
  balanceSheet: BalanceSheetReport;
  inventoryValue: number;
  glInventoryBalance: number;
  stockMoveValue: number;
  arBalance: number;
  unpaidSalesTotal: number;
  apBalance: number;
  unpaidPurchasesTotal: number;
  cashBalance: number;
  bankBalance: number;
  journalCount: number;
  stockMoveCount: number;
  fiscalYear: string;
}

export type AccountingTab =
  | 'overview'
  | 'trial-balance'
  | 'profit-loss'
  | 'balance-sheet'
  | 'journal'
  | 'ledger'
  | 'cash-book'
  | 'aging'
  | 'stock'
  | 'accounts'
  | 'sales-register'
  | 'purchase-register'
  | 'vat-return'
  | 'notes'
  | 'tds'
  | 'tax-config';

// ---- Phase 3: VAT, credit/debit notes & TDS ----

export type TaxTreatmentCode = 'taxable' | 'zero_rated' | 'exempt';

export type TdsPayeeType = 'any' | 'registered' | 'unregistered';
export const TDS_PAYEE_TYPES: { value: TdsPayeeType; label: string }[] = [
  { value: 'any', label: 'Any payee' },
  { value: 'registered', label: 'VAT-registered payee' },
  { value: 'unregistered', label: 'Unregistered payee' },
];

export interface TdsSlab {
  /** Lower bound of the slab (inclusive). 0 = first slab. */
  fromAmount: number;
  /** Upper bound of the slab (inclusive). 0 = no upper limit. */
  toAmount: number;
  /** Rate (%) applied to the slice of the base that falls in this slab. */
  rate: number;
}

export interface TdsSection {
  id: string;
  label: string;
  /** Rate (%) for flat sections; 0 for slab sections (see `slabs`). */
  rate: number;
  payeeType: TdsPayeeType;
  /** Payments below this gross amount are not subject to withholding (0 = no threshold). */
  thresholdAmount: number;
  /** Optional default expense category hint for data entry ('' = none). */
  expenseCategory: string;
  /** BS fiscal-year start this row is effective from (0 = base/default for all years). */
  effectiveFy: number;
  isSlab: boolean;
  isActive: boolean;
  isSystem: boolean;
  slabs: TdsSlab[];
}

export interface TdsSectionsResponse {
  fiscalYear: number;
  fiscalYearLabel: string;
  sections: TdsSection[];
}

export interface TdsSectionInput {
  label: string;
  rate?: number;
  payeeType?: TdsPayeeType;
  thresholdAmount?: number;
  expenseCategory?: string;
  effectiveFy?: number;
  isSlab?: boolean;
  isActive?: boolean;
  slabs?: TdsSlab[];
}

export interface CreditNote {
  id: string;
  noteNo: string;
  date: string;
  dateBs: string;
  saleId: string;
  originalInvoiceNo: string;
  customerName: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  taxTreatment: TaxTreatmentCode;
  vatRate: number;
  taxableAmount: number;
  vatAmount: number;
  totalAmount: number;
  /** Cost of goods returned to inventory (weighted-average cost of the original sale). */
  cogsAmount: number;
  reason: string;
  /** Portion of the credit note refunded in cash/tender (excess over the unpaid invoice balance). */
  refundAmount: number;
  createdAt?: string | null;
}

export interface CreditNoteInput {
  saleId: string;
  qty: number;
  date?: string;
  reason?: string;
  refundMode?: string;
}

export interface DebitNote {
  id: string;
  noteNo: string;
  date: string;
  dateBs: string;
  purchaseId: string;
  originalPoNo: string;
  supplierName: string;
  productId: string;
  sku: string;
  productName: string;
  qty: number;
  taxTreatment: TaxTreatmentCode;
  vatRate: number;
  taxableAmount: number;
  vatAmount: number;
  totalAmount: number;
  /** Value removed from inventory (taxable value + any ineligible VAT capitalized into cost). */
  inventoryAmount: number;
  inputCreditEligible: boolean;
  reason: string;
  refundAmount: number;
  createdAt?: string | null;
}

export interface DebitNoteInput {
  purchaseId: string;
  qty: number;
  date?: string;
  reason?: string;
  refundMode?: string;
}

export type TaxPaymentKind = 'vat' | 'tds';

export interface TaxPayment {
  id: string;
  kind: TaxPaymentKind;
  dateAd: string;
  dateBs: string;
  amount: number;
  mode: string;
  reference: string;
  fiscalYear: number;
  createdAt?: string | null;
}

export interface TaxPaymentInput {
  kind: TaxPaymentKind;
  date?: string;
  amount: number;
  mode?: string;
  reference?: string;
}

export interface SalesRegisterRow {
  id: string;
  invoiceNo: string;
  date: string;
  dateBs: string;
  customerName: string;
  buyerPan: string;
  buyerAddress: string;
  sku: string;
  productName: string;
  qty: number;
  unitPrice: number;
  discount: number;
  taxTreatment: TaxTreatmentCode;
  vatRate: number;
  vatInclusive: boolean;
  taxableAmount: number;
  vatAmount: number;
  totalAmount: number;
  paymentMethod: string;
  status: string;
  creditedAmount: number;
}

export interface SalesRegisterReport {
  from: string | null;
  to: string | null;
  rows: SalesRegisterRow[];
  totals: {
    count: number;
    taxableSales: number;
    zeroRatedSales: number;
    exemptSales: number;
    outputVat: number;
    grossTotal: number;
  };
  creditNotes: CreditNote[];
  creditNoteTotals: { count: number; taxable: number; vat: number; total: number };
}

export interface PurchaseRegisterRow {
  id: string;
  poNo: string;
  date: string;
  dateBs: string;
  supplierName: string;
  supplierPan: string;
  supplierInvoiceNo: string;
  supplierInvoiceDate: string;
  sku: string;
  productName: string;
  qty: number;
  unitCost: number;
  taxTreatment: TaxTreatmentCode;
  vatRate: number;
  vatInclusive: boolean;
  taxableAmount: number;
  vatAmount: number;
  inputCreditEligible: boolean;
  totalCost: number;
  paymentStatus: string;
  debitedAmount: number;
}

export interface PurchaseRegisterReport {
  from: string | null;
  to: string | null;
  rows: PurchaseRegisterRow[];
  totals: {
    count: number;
    taxablePurchases: number;
    inputVatEligible: number;
    inputVatIneligible: number;
    grossTotal: number;
  };
  debitNotes: DebitNote[];
  debitNoteTotals: { count: number; taxable: number; vat: number; total: number };
}

export interface VatReturnReport {
  fiscalYear: string;
  periodType: 'monthly' | 'quarterly';
  periodLabel: string;
  bsYear: number;
  bsMonth: number;
  from: string;
  to: string;
  sales: {
    taxableSales: number;
    zeroRatedSales: number;
    exemptSales: number;
    totalSales: number;
    outputVat: number;
    creditNoteTaxable: number;
    creditNoteVat: number;
    netTaxableSales: number;
    netOutputVat: number;
    invoiceCount: number;
    creditNoteCount: number;
  };
  purchases: {
    taxablePurchases: number;
    inputVatEligible: number;
    inputVatIneligible: number;
    debitNoteTaxable: number;
    debitNoteInputVat: number;
    netInputVat: number;
    purchaseCount: number;
    debitNoteCount: number;
  };
  carryForward: {
    openingCredit: number;
    creditUtilized: number;
    closingCredit: number;
    openingPayable: number;
  };
  netVatBeforeCredit: number;
  netVatPayable: number;
  vatPaid: number;
  gl: {
    outputVatOpening: number;
    outputVatMovement: number;
    outputVatClosing: number;
    inputVatOpening: number;
    inputVatMovement: number;
    inputVatClosing: number;
    netLiabilityOpening: number;
    netLiabilityClosing: number;
    outputDifference: number;
    inputDifference: number;
    tiesToGl: boolean;
  };
}

export interface TdsRegisterRow {
  id: string;
  refNo: string;
  date: string;
  dateBs: string;
  category: string;
  description: string;
  vendorName: string;
  vendorPan: string;
  vendorInvoiceNo: string;
  grossAmount: number;
  tdsSection: string;
  tdsLabel: string;
  tdsRate: number;
  tdsAmount: number;
  netPaid: number;
  paymentMethod: string;
}

export interface TdsSectionTotal {
  section: string;
  label: string;
  grossAmount: number;
  tdsAmount: number;
  count: number;
}

export interface TdsPayableSummary {
  asOf: string;
  withheld: number;
  deposited: number;
  balance: number;
  glBalance: number;
  difference: number;
}

export interface TdsRegisterReport {
  from: string | null;
  to: string | null;
  rows: TdsRegisterRow[];
  totalGross: number;
  totalTds: number;
  totalNet: number;
  bySection: TdsSectionTotal[];
  payable: TdsPayableSummary;
  payments: TaxPayment[];
}
