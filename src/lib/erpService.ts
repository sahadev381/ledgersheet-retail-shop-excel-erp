import { apiRequest } from './api';
import type {
  AccountBalance,
  AccountingSummary,
  AgingReport,
  BalanceSheetReport,
  CashBookReport,
  JournalEntry,
  LedgerReport,
  ItemProfitReport,
  ProfitLossReport,
  StockValuationReport,
  TrialBalanceReport,
} from '../types/accounting';
import type {
  Account,
  AccountType,
  BillTemplate,
  Cheque,
  ChequeDirection,
  ChequeStatus,
  CurrencyCode,
  AuditLog,
  Customer,
  CustomerDeposit,
  CustomerInput,
  DeliveryChallan,
  Expense,
  ExpenseInput,
  PaymentMethod,
  PaymentStatus,
  Estimate,
  InventoryAlerts,
  MoneyAccount,
  MoneyAccountKind,
  MoneyMovement,
  PosShift,
  Product,
  ProductBatch,
  ProductInput,
  Purchase,
  PurchaseInput,
  PurchaseStatus,
  RecurringInvoice,
  RecurringItem,
  Sale,
  SaleInput,
  SaleStatus,
  ShopProfile,
  ShopSettingsInput,
  Supplier,
  StaffMember,
  SupplierInput,
  WorkbookData,
} from '../types/erp';

export interface EstimateInputPayload {
  date?: string;
  customerName?: string;
  customerPhone?: string;
  validUntil?: string;
  discountAmount?: number;
  notes?: string;
  items: { productId?: string; sku?: string; productName?: string; qty: number; unitPrice: number; discount?: number }[];
}

export interface ChallanInput {
  date?: string;
  customerId?: string;
  customerName?: string;
  deliveryAddress?: string;
  notes?: string;
  discount?: number;
  discountAmount?: number;
  invoicedNo?: string;
  items: { productId?: string; sku?: string; productName?: string; qty: number; unitPrice: number; unitCost?: number; unit?: string; discount?: number }[];
  challanNo?: string;
  status?: string;
  taxAmount?: number;
  totalAmount?: number;
}

// Components import these input types from erpService (historical location).
export type { ProductInput, SaleInput, PurchaseInput, ExpenseInput, CustomerInput, SupplierInput } from '../types/erp';
import type { StoreCatalog, StoreCoupon, StoreOrder, StoreOrderInput, StoreOrderStatus, StoreOrderTracking } from '../types/store';

// All functions below talk to the local SQLite-backed API. The signed-in shop is
// identified by the session cookie, so no uid argument is needed anymore.

export function ensureShopProfile(): Promise<ShopProfile> {
  return apiRequest<ShopProfile>('/profile');
}

export function updateShopSettings(updates: ShopSettingsInput): Promise<void> {
  return apiRequest<void>('/profile', { method: 'PUT', body: updates });
}

export function fetchAllWorkbookData(): Promise<WorkbookData> {
  return apiRequest<WorkbookData>('/workbook');
}

// ---- Products CRUD ----

export function createProduct(input: ProductInput): Promise<Product> {
  return apiRequest<Product>('/products', { method: 'POST', body: input });
}

export function updateProduct(productId: string, patch: Partial<ProductInput>): Promise<void> {
  return apiRequest<void>(`/products/${encodeURIComponent(productId)}`, { method: 'PATCH', body: patch });
}

export function deleteProduct(productId: string): Promise<void> {
  return apiRequest<void>(`/products/${encodeURIComponent(productId)}`, { method: 'DELETE' });
}

// ---- Sales CRUD (with server-side atomic stock deduction / restock) ----

export function createSale(input: SaleInput, approvalToken?: string): Promise<Sale> {
  return apiRequest<Sale>('/sales', {
    method: 'POST',
    body: approvalToken ? { input, approvalToken } : { input },
  });
}

export function updateSaleStatus(
  saleId: string,
  status: SaleStatus,
  paymentMethod: PaymentMethod
): Promise<void> {
  return apiRequest<void>(`/sales/${encodeURIComponent(saleId)}/status`, {
    method: 'PATCH',
    body: { status, paymentMethod },
  });
}

export function deleteSale(saleId: string): Promise<void> {
  return apiRequest<void>(`/sales/${encodeURIComponent(saleId)}`, { method: 'DELETE' });
}

// ---- Online storefront & orders (Phase 4; catalog/order placement are public) ----

export function fetchStoreCatalog(shop: string): Promise<StoreCatalog> {
  return apiRequest<StoreCatalog>(`/store/catalog?shop=${encodeURIComponent(shop)}`);
}

export function placeStoreOrder(shop: string, order: StoreOrderInput): Promise<StoreOrder> {
  return apiRequest<StoreOrder>('/store/orders', { method: 'POST', body: { shop, order } });
}

export function validateStoreCoupon(shop: string, code: string, subtotal: number): Promise<{ code: string; discountAmount: number }> {
  return apiRequest('/store/coupons/validate', { method: 'POST', body: { shop, code, subtotal } });
}

export function trackStoreOrder(shop: string, orderNo: string, phone: string): Promise<StoreOrderTracking> {
  return apiRequest<StoreOrderTracking>(`/store/track?shop=${encodeURIComponent(shop)}&orderNo=${encodeURIComponent(orderNo)}&phone=${encodeURIComponent(phone)}`);
}

export function fetchStoreCoupons(): Promise<StoreCoupon[]> {
  return apiRequest<StoreCoupon[]>('/store/coupons');
}

export function createStoreCoupon(input: { code: string; discountType: 'percent' | 'fixed'; discountValue: number; minSubtotal?: number; expiresDate?: string }): Promise<StoreCoupon> {
  return apiRequest<StoreCoupon>('/store/coupons', { method: 'POST', body: input });
}

export function deleteStoreCoupon(couponId: string): Promise<void> {
  return apiRequest<void>(`/store/coupons/${encodeURIComponent(couponId)}`, { method: 'DELETE' });
}

export function publishFrontpage(): Promise<ShopProfile> {
  return apiRequest<ShopProfile>('/profile/frontpage/publish', { method: 'POST', body: {} });
}

export function fetchStoreOrders(): Promise<StoreOrder[]> {
  return apiRequest<StoreOrder[]>('/orders');
}

// ---- Staff & roles (Phase 5) ----

export function fetchStaff(): Promise<StaffMember[]> {
  return apiRequest<StaffMember[]>('/staff');
}

export function createStaff(input: { username: string; password: string; displayName?: string; role: 'manager' | 'cashier'; pin?: string }): Promise<StaffMember> {
  return apiRequest<StaffMember>('/staff', { method: 'POST', body: input });
}

export function updateStaff(staffId: string, patch: { role: 'manager' | 'cashier'; pin?: string }): Promise<StaffMember> {
  return apiRequest<StaffMember>(`/staff/${encodeURIComponent(staffId)}`, { method: 'PATCH', body: patch });
}

export function deleteStaff(staffId: string): Promise<void> {
  return apiRequest<void>(`/staff/${encodeURIComponent(staffId)}`, { method: 'DELETE' });
}

export function setMyPin(pin: string): Promise<void> {
  return apiRequest<void>('/me/pin', { method: 'POST', body: { pin } });
}

export function managerApprove(pin: string): Promise<{ ok: boolean; approvalToken: string; expiresInSec: number }> {
  return apiRequest('/pos/manager-approve', { method: 'POST', body: { pin } });
}

// ---- POS cash shifts (Phase 5b) ----

export function fetchCurrentShift(): Promise<PosShift | null> {
  return apiRequest<PosShift | null>('/pos/shift/current');
}

export function openPosShift(openingCash: number): Promise<PosShift> {
  return apiRequest<PosShift>('/pos/shift/open', { method: 'POST', body: { openingCash } });
}

export function closePosShift(countedCash: number): Promise<PosShift> {
  return apiRequest<PosShift>('/pos/shift/close', { method: 'POST', body: { countedCash } });
}

// ---- Estimates (Phase 5g) ----

export function fetchEstimates(): Promise<Estimate[]> {
  return apiRequest<Estimate[]>('/estimates');
}

export function fetchAuditLog(): Promise<AuditLog[]> {
  return apiRequest<AuditLog[]>('/audit-log');
}

export function fetchChallans(): Promise<DeliveryChallan[]> {
  return apiRequest<DeliveryChallan[]>('/challans');
}
export function createChallan(input: ChallanInput): Promise<DeliveryChallan> {
  return apiRequest<DeliveryChallan>('/challans', { method: 'POST', body: input });
}
export function updateChallanStatus(id: string, status: string): Promise<DeliveryChallan> {
  return apiRequest<DeliveryChallan>(`/challans/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } });
}
export function deleteChallan(id: string): Promise<void> {
  return apiRequest<void>(`/challans/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function createEstimate(input: EstimateInputPayload): Promise<Estimate> {
  return apiRequest<Estimate>('/estimates', { method: 'POST', body: input });
}

export function updateEstimateStatus(estimateId: string, status: 'Open' | 'Expired'): Promise<Estimate> {
  return apiRequest<Estimate>(`/estimates/${encodeURIComponent(estimateId)}/status`, { method: 'PATCH', body: { status } });
}

export function convertEstimate(estimateId: string, paymentMethod?: string): Promise<Estimate> {
  return apiRequest<Estimate>(`/estimates/${encodeURIComponent(estimateId)}/convert`, { method: 'POST', body: { paymentMethod } });
}

export function deleteEstimate(estimateId: string): Promise<void> {
  return apiRequest<void>(`/estimates/${encodeURIComponent(estimateId)}`, { method: 'DELETE' });
}

// ---- Money accounts & payments (Phase 5g) ----

export function fetchMoneyAccounts(): Promise<MoneyAccount[]> {
  return apiRequest<MoneyAccount[]>('/money/accounts');
}

export function createMoneyAccount(input: { name: string; kind: MoneyAccountKind; openingBalance?: number }): Promise<MoneyAccount> {
  return apiRequest<MoneyAccount>('/money/accounts', { method: 'POST', body: input });
}

export function fetchMoneyPayments(): Promise<MoneyMovement[]> {
  return apiRequest<MoneyMovement[]>('/money/payments');
}

export function recordMoneyPayment(input: {
  kind: 'in' | 'out' | 'other_in' | 'other_out';
  accountId: string; amount: number; date?: string; partyName?: string;
  saleId?: string; purchaseId?: string; reference?: string; notes?: string;
}): Promise<MoneyMovement> {
  return apiRequest<MoneyMovement>('/money/payments', { method: 'POST', body: input });
}

export function transferMoneyAccounts(input: { fromAccountId: string; toAccountId: string; amount: number; date?: string; reference?: string }): Promise<MoneyMovement[]> {
  return apiRequest<MoneyMovement[]>('/money/transfer', { method: 'POST', body: input });
}

// ---- Inventory batches & alerts (Phase 5d) ----

export function fetchBatches(productId?: string): Promise<ProductBatch[]> {
  return apiRequest<ProductBatch[]>(productId ? `/inventory/batches?productId=${encodeURIComponent(productId)}` : '/inventory/batches');
}

export function createBatch(input: { productId: string; batchNo?: string; expiryDate?: string; qty: number; unitCost?: number }): Promise<ProductBatch> {
  return apiRequest<ProductBatch>('/inventory/batches', { method: 'POST', body: input });
}

export function deleteBatch(batchId: string): Promise<void> {
  return apiRequest<void>(`/inventory/batches/${encodeURIComponent(batchId)}`, { method: 'DELETE' });
}

export function fetchInventoryAlerts(): Promise<InventoryAlerts> {
  return apiRequest<InventoryAlerts>('/inventory/alerts');
}

export function updateStoreOrderStatus(orderId: string, status: StoreOrderStatus): Promise<StoreOrder> {
  return apiRequest<StoreOrder>(`/orders/${encodeURIComponent(orderId)}/status`, {
    method: 'PATCH',
    body: { status },
  });
}

// ---- Purchases CRUD (with server-side atomic stock receive) ----

export function createPurchase(input: PurchaseInput): Promise<Purchase> {
  return apiRequest<Purchase>('/purchases', { method: 'POST', body: { input } });
}

export function updatePurchaseStatus(
  purchaseId: string,
  status: PurchaseStatus,
  paymentStatus: PaymentStatus
): Promise<void> {
  return apiRequest<void>(`/purchases/${encodeURIComponent(purchaseId)}/status`, {
    method: 'PATCH',
    body: { status, paymentStatus },
  });
}

export function deletePurchase(purchaseId: string): Promise<void> {
  return apiRequest<void>(`/purchases/${encodeURIComponent(purchaseId)}`, { method: 'DELETE' });
}

// ---- Expenses CRUD ----

export function createExpense(input: ExpenseInput): Promise<Expense> {
  return apiRequest<Expense>('/expenses', { method: 'POST', body: input });
}

export function updateExpense(expenseId: string, patch: Partial<ExpenseInput>): Promise<void> {
  return apiRequest<void>(`/expenses/${encodeURIComponent(expenseId)}`, { method: 'PATCH', body: patch });
}

export function deleteExpense(expenseId: string): Promise<void> {
  return apiRequest<void>(`/expenses/${encodeURIComponent(expenseId)}`, { method: 'DELETE' });
}

// ---- Customers CRUD ----

export function createCustomer(input: CustomerInput): Promise<Customer> {
  return apiRequest<Customer>('/customers', { method: 'POST', body: input });
}

export function updateCustomer(customerId: string, patch: Partial<CustomerInput>): Promise<void> {
  return apiRequest<void>(`/customers/${encodeURIComponent(customerId)}`, { method: 'PATCH', body: patch });
}

export function deleteCustomer(customerId: string): Promise<void> {
  return apiRequest<void>(`/customers/${encodeURIComponent(customerId)}`, { method: 'DELETE' });
}

// ---- Suppliers CRUD ----

export function createSupplier(input: SupplierInput): Promise<Supplier> {
  return apiRequest<Supplier>('/suppliers', { method: 'POST', body: input });
}

export function updateSupplier(supplierId: string, patch: Partial<SupplierInput>): Promise<void> {
  return apiRequest<void>(`/suppliers/${encodeURIComponent(supplierId)}`, { method: 'PATCH', body: patch });
}

export function deleteSupplier(supplierId: string): Promise<void> {
  return apiRequest<void>(`/suppliers/${encodeURIComponent(supplierId)}`, { method: 'DELETE' });
}

// ---- Formula Scratchpad Cells ----

export function saveScratchCell(
  cellKey: string,
  row: number,
  col: number,
  raw: string
): Promise<void> {
  return apiRequest<void>(`/scratch-cells/${encodeURIComponent(cellKey)}`, {
    method: 'PUT',
    body: { row, col, raw },
  });
}

// ---- Bill Designer Template ----

export function fetchBillTemplate(): Promise<BillTemplate> {
  return apiRequest<BillTemplate>('/bill-template');
}

export function saveBillTemplate(template: BillTemplate): Promise<BillTemplate> {
  return apiRequest<BillTemplate>('/bill-template', { method: 'PUT', body: template });
}

// ---- Batch Excel Import ----

export function batchImportProducts(rows: ProductInput[]): Promise<Product[]> {
  return apiRequest<Product[]>('/import/products', { method: 'POST', body: { rows } });
}

export function batchImportSales(rows: SaleInput[]): Promise<Sale[]> {
  return apiRequest<Sale[]>('/import/sales', { method: 'POST', body: { rows } });
}

export function batchImportExpenses(rows: ExpenseInput[]): Promise<Expense[]> {
  return apiRequest<Expense[]>('/import/expenses', { method: 'POST', body: { rows } });
}

// ---- Explicit One-Time Sample Retail Data Seed ----

export function seedSampleRetailData(): Promise<void> {
  return apiRequest<void>('/seed-sample', { method: 'POST' });
}

// ---- Phase 2 Accounting: reports, journal, receipts & supplier payments ----

function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

export interface DateRangeFilter {
  from?: string | null;
  to?: string | null;
}

export interface AccountingSummaryFilter extends DateRangeFilter {
  asOf?: string | null;
}

export interface JournalFilter extends DateRangeFilter {
  accountId?: string | null;
  sourceType?: string | null;
  limit?: number;
}

export interface ManualJournalLineInput {
  accountId: string;
  debit?: number;
  credit?: number;
  narration?: string;
}

export interface ManualJournalInput {
  date: string;
  narration?: string;
  lines: ManualJournalLineInput[];
}

export interface ReceiptInput {
  saleId: string;
  amount: number;
  mode: string;
  date: string;
  reference?: string;
}

export interface SupplierPaymentInput {
  purchaseId: string;
  amount: number;
  mode: string;
  date: string;
  reference?: string;
}

export function fetchAccountingSummary(filter: AccountingSummaryFilter = {}): Promise<AccountingSummary> {
  return apiRequest<AccountingSummary>(`/accounting/summary${buildQuery({ ...filter })}`);
}

export function fetchAccountingAccounts(asOf?: string | null): Promise<AccountBalance[]> {
  return apiRequest<AccountBalance[]>(`/accounting/accounts${buildQuery({ asOf })}`);
}

export function fetchJournalEntries(filter: JournalFilter = {}): Promise<JournalEntry[]> {
  return apiRequest<JournalEntry[]>(`/accounting/journal${buildQuery({ ...filter })}`);
}

export function createManualJournal(input: ManualJournalInput): Promise<JournalEntry> {
  return apiRequest<JournalEntry>('/accounting/journal', { method: 'POST', body: input });
}

export function fetchLedger(accountId: string, filter: DateRangeFilter = {}): Promise<LedgerReport> {
  return apiRequest<LedgerReport>(`/accounting/ledger/${encodeURIComponent(accountId)}${buildQuery({ ...filter })}`);
}

export function fetchTrialBalance(asOf?: string | null): Promise<TrialBalanceReport> {
  return apiRequest<TrialBalanceReport>(`/accounting/trial-balance${buildQuery({ asOf })}`);
}

export function fetchProfitLoss(filter: DateRangeFilter = {}): Promise<ProfitLossReport> {
  return apiRequest<ProfitLossReport>(`/accounting/profit-loss${buildQuery({ ...filter })}`);
}

export function fetchBalanceSheet(asOf?: string | null): Promise<BalanceSheetReport> {
  return apiRequest<BalanceSheetReport>(`/accounting/balance-sheet${buildQuery({ asOf })}`);
}

export function fetchFilingCalendar(fy?: number): Promise<any> {
  return apiRequest(`/accounting/filing-calendar${fy ? `?fy=${fy}` : ''}`);
}

export function markTaxFiled(periodBs: string, taxType: string): Promise<any> {
  return apiRequest('/accounting/filing-calendar/mark-filed', { method: 'POST', body: { periodBs, taxType } });
}

export function fetchFiscalLocks(): Promise<any> {
  return apiRequest('/accounting/fiscal-locks');
}

export function setFiscalLock(fiscalYear: number, locked: boolean): Promise<any> {
  return apiRequest('/accounting/fiscal-locks', { method: 'POST', body: { fiscalYear, locked } });
}

export function fetchCashFlow(filter: DateRangeFilter = {}): Promise<any> {
  return apiRequest(`/accounting/cash-flow${buildQuery({ ...filter })}`);
}

export function fetchCashBook(
  filter: DateRangeFilter & { accountId?: string | null } = {}
): Promise<CashBookReport> {
  return apiRequest<CashBookReport>(`/accounting/cash-book${buildQuery({ ...filter })}`);
}

export function fetchAgingReport(
  partyType: 'customer' | 'supplier',
  asOf?: string | null
): Promise<AgingReport> {
  return apiRequest<AgingReport>(`/accounting/aging${buildQuery({ partyType, asOf })}`);
}

export function fetchItemProfit(filter: DateRangeFilter = {}): Promise<ItemProfitReport> {
  return apiRequest<ItemProfitReport>(`/accounting/item-profit${buildQuery({ ...filter })}`);
}

export function fetchStockValuation(asOf?: string | null): Promise<StockValuationReport> {
  return apiRequest<StockValuationReport>(`/accounting/stock-valuation${buildQuery({ asOf })}`);
}

export function recordSaleReceipt(input: ReceiptInput): Promise<{
  paymentId: string;
  paidAmount: number;
  dueAmount: number;
  status: SaleStatus;
}> {
  return apiRequest('/accounting/receipts', { method: 'POST', body: input });
}

export function recordSupplierPayment(input: SupplierPaymentInput): Promise<{
  paymentId: string;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: PaymentStatus;
}> {
  return apiRequest('/accounting/supplier-payments', { method: 'POST', body: input });
}

// ---- Phase 3 VAT / TDS API ----

export function fetchSalesRegister(filter: { from?: string | null; to?: string | null } = {}): Promise<any> {
  return apiRequest(`/accounting/sales-register${buildQuery({ ...filter })}`);
}

export function fetchPurchaseRegister(filter: { from?: string | null; to?: string | null } = {}): Promise<any> {
  return apiRequest(`/accounting/purchase-register${buildQuery({ ...filter })}`);
}

export function fetchVatReturn(from: string, to: string, periodType: 'monthly' | 'quarterly' = 'monthly'): Promise<any> {
  return apiRequest(`/accounting/vat-return${buildQuery({ from, to, periodType })}`);
}

export function fetchTdsRegister(filter: { from?: string | null; to?: string | null } = {}): Promise<any> {
  return apiRequest(`/accounting/tds-register${buildQuery({ ...filter })}`);
}

export function fetchTdsSections(asOf?: string | null): Promise<any> {
  return apiRequest(`/accounting/tds-sections${buildQuery({ asOf })}`);
}

export function updateTdsSection(id: string, input: any): Promise<any> {
  return apiRequest(`/accounting/tds-sections/${encodeURIComponent(id)}`, { method: 'PUT', body: input });
}

export function createCreditNote(input: { saleId: string; qty: number; date?: string; reason?: string; refundMode?: string }): Promise<any> {
  return apiRequest('/accounting/credit-notes', { method: 'POST', body: input });
}

export function createDebitNote(input: { purchaseId: string; qty: number; date?: string; reason?: string; refundMode?: string }): Promise<any> {
  return apiRequest('/accounting/debit-notes', { method: 'POST', body: input });
}

export function recordTaxPayment(input: { kind: 'vat' | 'tds'; date?: string; amount: number; mode?: string; reference?: string }): Promise<any> {
  return apiRequest('/accounting/tax-payments', { method: 'POST', body: input });
}

// ---- Karobar parity modules: cheques, deposits, recurring, accounts ----

export interface ChequeInput {
  chequeNo: string;
  direction: ChequeDirection;
  bankName: string;
  issueDate: string;
  chequeDate: string;
  partyType?: string;
  partyId?: string;
  partyName: string;
  amount: number;
  status?: ChequeStatus;
  accountId?: string;
  accountName?: string;
  refNo?: string;
  notes?: string;
}

export function fetchCheques(): Promise<Cheque[]> {
  return apiRequest<Cheque[]>('/cheques');
}

export function createCheque(input: ChequeInput): Promise<Cheque> {
  return apiRequest<Cheque>('/cheques', { method: 'POST', body: input });
}

export function updateChequeStatus(
  chequeId: string,
  status: ChequeStatus,
  opts?: { clearedDate?: string; notes?: string }
): Promise<Cheque> {
  return apiRequest<Cheque>(`/cheques/${encodeURIComponent(chequeId)}/status`, {
    method: 'PATCH',
    body: { status, clearedDate: opts?.clearedDate, notes: opts?.notes },
  });
}

export function deleteCheque(chequeId: string): Promise<void> {
  return apiRequest<void>(`/cheques/${encodeURIComponent(chequeId)}`, { method: 'DELETE' });
}

export interface CustomerDepositInput {
  refNo?: string;
  date?: string;
  customerId?: string;
  customerName?: string;
  kind?: string;
  amount?: number;
  paymentMethod?: string;
  accountId?: string;
  accountName?: string;
  notes?: string;
}

export function fetchDeposits(): Promise<CustomerDeposit[]> {
  return apiRequest<CustomerDeposit[]>('/deposits');
}

export function createCustomerDeposit(input: CustomerDepositInput): Promise<CustomerDeposit> {
  return apiRequest<CustomerDeposit>('/deposits', { method: 'POST', body: input });
}

export function applyCustomerDeposit(
  depositId: string,
  amount: number,
  notes?: string
): Promise<CustomerDeposit> {
  return apiRequest<CustomerDeposit>(`/deposits/${encodeURIComponent(depositId)}/apply`, {
    method: 'POST',
    body: { amount, notes },
  });
}

export function refundCustomerDeposit(depositId: string, notes?: string): Promise<CustomerDeposit> {
  return apiRequest<CustomerDeposit>(`/deposits/${encodeURIComponent(depositId)}/refund`, {
    method: 'POST',
    body: { notes },
  });
}

export function deleteCustomerDeposit(depositId: string): Promise<void> {
  return apiRequest<void>(`/deposits/${encodeURIComponent(depositId)}`, { method: 'DELETE' });
}

export interface RecurringInvoiceInput {
  templateName: string;
  customerId?: string;
  customerName?: string;
  items: RecurringItem[];
  discount?: number;
  taxRate?: number;
  taxAmount?: number;
  totalAmount?: number;
  dayMode?: 'number' | 'last_day';
  dayOfMonth?: number;
  nextRunDate?: string;
  lastRunDate?: string;
  active?: boolean;
  notes?: string;
}

export function fetchRecurringInvoices(): Promise<RecurringInvoice[]> {
  return apiRequest<RecurringInvoice[]>('/recurring');
}

export function createRecurringInvoice(input: RecurringInvoiceInput): Promise<RecurringInvoice> {
  return apiRequest<RecurringInvoice>('/recurring', { method: 'POST', body: input });
}

export function updateRecurringInvoice(
  recurringId: string,
  patch: Partial<RecurringInvoiceInput>
): Promise<RecurringInvoice> {
  return apiRequest<RecurringInvoice>(`/recurring/${encodeURIComponent(recurringId)}`, {
    method: 'PATCH',
    body: patch,
  });
}

export function deleteRecurringInvoice(recurringId: string): Promise<void> {
  return apiRequest<void>(`/recurring/${encodeURIComponent(recurringId)}`, { method: 'DELETE' });
}

export type AccountInput = {
  name: string;
  type: AccountType;
  accountNo?: string;
  balance?: number;
  notes?: string;
};

function mapMoneyAccountToAccount(acc: MoneyAccount): Account {
  const type: AccountType = acc.kind === 'cash' ? 'Cash' : acc.kind === 'bank' ? 'Bank' : 'Digital Wallet';
  return {
    id: acc.id,
    ownerId: '',
    name: acc.name,
    type,
    accountNo: '',
    balance: acc.balance,
    notes: '',
  };
}

export function fetchAccounts(): Promise<Account[]> {
  return fetchMoneyAccounts().then((rows) => rows.map(mapMoneyAccountToAccount));
}

export function createAccount(input: AccountInput): Promise<Account> {
  const kind: MoneyAccountKind = input.type === 'Cash' ? 'cash' : input.type === 'Bank' ? 'bank' : 'wallet';
  return createMoneyAccount({ name: input.name, kind, openingBalance: input.balance }).then(mapMoneyAccountToAccount);
}

export function transferBetweenAccounts(from: Account, to: Account, amount: number): Promise<void> {
  return transferMoneyAccounts({ fromAccountId: from.id, toAccountId: to.id, amount }).then(() => undefined);
}
