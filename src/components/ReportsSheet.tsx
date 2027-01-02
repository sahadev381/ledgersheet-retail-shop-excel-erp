import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, BarChart3 } from 'lucide-react';
import {
  fetchAccountingAccounts,
  fetchAccountingSummary,
  fetchAgingReport,
  fetchAllWorkbookData,
  fetchInventoryAlerts,
  fetchJournalEntries,
  fetchLedger,
  fetchPurchaseRegister,
  fetchSalesRegister,
  fetchItemProfit,
  fetchProfitLoss,
  fetchTdsRegister,
  fetchBalanceSheet,
  fetchCashBook,
  fetchCashFlow,
  fetchFilingCalendar,
  fetchFiscalLocks,
  markTaxFiled,
  setFiscalLock,
  fetchTrialBalance,
  fetchVatReturn,
} from '../lib/erpService';
import { exportSheetFile } from '../lib/excelIO';
import { BS_MONTHS, bsToAd, fiscalYearStartBs } from '../lib/nepaliDate';
import { waPhone } from './PartyLedgerModal';
import { AccountBalance, AccountingSummary, AgingReport, BalanceSheetReport, CashBookReport, ItemProfitReport, JournalEntry, LedgerReport, ProfitLossReport, TrialBalanceReport } from '../types/accounting';
import { CurrencyCode, InventoryAlerts, Supplier, formatMoney, todayIso } from '../types/erp';
import { REPORT_CATEGORIES, REPORT_REGISTRY, ReportCategory } from '../lib/reportRegistry';

interface ReportsSheetProps {
  currency: CurrencyCode;
  suppliers: Supplier[];
  shopName: string;
}

type TabId = 'pl' | 'trial' | 'balance' | 'cashflow' | 'ledger' | 'daybook' | 'journal' | 'cashbook' | 'bankbook' | 'arsummary' | 'apsummary' | 'apaging' | 'customerledger' | 'supplierledger' | 'vatsales' | 'bikri' | 'kharid' | 'anusuchi10' | 'anusuchi13' | 'etds' | 'irdpack' | 'fiscallock' | 'business' | 'monthlypl' | 'filings' | 'aging' | 'item' | 'reorder' | 'tax';

const TABS: { id: TabId; label: string }[] = [
  { id: 'pl', label: 'Profit & Loss' },
  { id: 'trial', label: 'Trial Balance' },
  { id: 'balance', label: 'Balance Sheet' },
  { id: 'cashflow', label: 'Cash Flow' },
  { id: 'ledger', label: 'General Ledger' },
  { id: 'daybook', label: 'Daybook' },
  { id: 'journal', label: 'Journal Register' },
  { id: 'cashbook', label: 'Cash Book' },
  { id: 'bankbook', label: 'Bank Book' },
  { id: 'arsummary', label: 'AR Summary' },
  { id: 'apsummary', label: 'AP Summary' },
  { id: 'apaging', label: 'AP Aging' },
  { id: 'customerledger', label: 'Customer Ledger' },
  { id: 'supplierledger', label: 'Supplier Ledger' },
  { id: 'vatsales', label: 'VAT Sales' },
  { id: 'bikri', label: 'Bikri Khata' },
  { id: 'kharid', label: 'Kharid Khata' },
  { id: 'anusuchi10', label: 'Anusuchi 10' },
  { id: 'anusuchi13', label: 'Anusuchi 13' },
  { id: 'etds', label: 'eTDS Return' },
  { id: 'irdpack', label: 'IRD Filing Pack' },
  { id: 'fiscallock', label: 'FY Lock' },
  { id: 'business', label: 'Business Summary' },
  { id: 'monthlypl', label: 'Monthly P&L' },
  { id: 'filings', label: 'Filing Calendar' },
  { id: 'aging', label: 'Udhaaro Aging' },
  { id: 'item', label: 'Item-wise Profit' },
  { id: 'reorder', label: 'Low-Stock Reorder' },
  { id: 'tax', label: 'VAT / TDS Summary' },
];

function fyStartYear(today = new Date()): number {
  const y = today.getFullYear();
  const m = today.getMonth(); // 0-based; July = 6
  const d = today.getDate();
  return m > 6 || (m === 6 && d >= 16) ? y : y - 1;
}

function fyRange(offsetYears: number): { from: string; to: string } {
  const startYear = fyStartYear() - offsetYears;
  const from = `${startYear}-07-16`;
  const to = offsetYears === 0 ? todayIso() : `${startYear + 1}-07-15`;
  return { from, to };
}

const inputCls =
  'px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white outline-none focus:border-[#107c41]';

function MetricCard({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
      <p className="text-[10px] uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`text-base font-bold tabular-nums ${tone ?? 'text-slate-900'}`}>{value}</p>
    </div>
  );
}

export function ReportsSheet({ currency, suppliers, shopName }: ReportsSheetProps) {
  const [tab, setTab] = useState<TabId>('pl');
  const [preset, setPreset] = useState('current-fy');
  const [from, setFrom] = useState(() => fyRange(0).from);
  const [to, setTo] = useState(() => fyRange(0).to);
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pl, setPl] = useState<ProfitLossReport | null>(null);
  const [aging, setAging] = useState<AgingReport | null>(null);
  const [itemProfit, setItemProfit] = useState<ItemProfitReport | null>(null);
  const [alerts, setAlerts] = useState<InventoryAlerts | null>(null);
  const [vat, setVat] = useState<any>(null);
  const [tds, setTds] = useState<any>(null);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceReport | null>(null);
  const [balanceSheet, setBalanceSheet] = useState<BalanceSheetReport | null>(null);
  const [cashFlow, setCashFlow] = useState<any>(null);
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  const [accountId, setAccountId] = useState('');
  const [ledger, setLedger] = useState<LedgerReport | null>(null);
  const [daybook, setDaybook] = useState<JournalEntry[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [cashBook, setCashBook] = useState<CashBookReport | null>(null);
  const [cashAccountId, setCashAccountId] = useState('');
  const [bankBook, setBankBook] = useState<CashBookReport | null>(null);
  const [bankAccountId, setBankAccountId] = useState('');
  const [arSummary, setArSummary] = useState<AgingReport | null>(null);
  const [apSummary, setApSummary] = useState<AgingReport | null>(null);
  const [apAging, setApAging] = useState<AgingReport | null>(null);
  const [customerNames, setCustomerNames] = useState<string[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [customerLedger, setCustomerLedger] = useState<{ opening: number; rows: Array<{ dateAd: string; dateBs: string; voucherNo: string; narration: string; debit: number; credit: number; balance: number }>; closing: number } | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState('');
  const [supplierLedger, setSupplierLedger] = useState<{ opening: number; rows: Array<{ dateAd: string; dateBs: string; voucherNo: string; narration: string; debit: number; credit: number; balance: number }>; closing: number } | null>(null);
  const [vatSales, setVatSales] = useState<any>(null);
  const [bikriSales, setBikriSales] = useState<any>(null);
  const [kharidPurchases, setKharidPurchases] = useState<any>(null);
  const [anusuchi10, setAnusuchi10] = useState<any>(null);
  const [anusuchi13, setAnusuchi13] = useState<any>(null);
  const [etdsReturn, setEtdsReturn] = useState<any>(null);
  const [irdPack, setIrdPack] = useState<any>(null);
  const [fiscalLocks, setFiscalLocks] = useState<any>(null);
  const [businessSummary, setBusinessSummary] = useState<AccountingSummary | null>(null);
  const [monthlyPl, setMonthlyPl] = useState<Array<{ label: string; income: number; cogs: number; expenses: number; netProfit: number }>>([]);
  const [favouriteReports, setFavouriteReports] = useState<string[]>(() => {
    try { return JSON.parse(window.localStorage.getItem('ledgersheet.favouriteReports') || '[]'); } catch { return []; }
  });
  const [filings, setFilings] = useState<any>(null);
  const [reportSearch, setReportSearch] = useState('');
  const [reportCategory, setReportCategory] = useState<'All' | ReportCategory>('All');

  const applyPreset = (name: string) => {
    setPreset(name);
    const now = new Date();
    if (name === 'current-fy') { const r = fyRange(0); setFrom(r.from); setTo(r.to); }
    else if (name === 'prev-fy') { const r = fyRange(1); setFrom(r.from); setTo(r.to); }
    else if (name === 'this-month') {
      setFrom(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`);
      setTo(todayIso());
    } else if (name === 'last-30') {
      setFrom(new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10));
      setTo(todayIso());
    } else if (name === 'all') {
      setFrom('2000-01-01');
      setTo(todayIso());
    }
  };

  useEffect(() => {
    try { window.localStorage.setItem('ledgersheet.favouriteReports', JSON.stringify(favouriteReports)); } catch { /* private mode */ }
  }, [favouriteReports]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'pl') setPl(await fetchProfitLoss({ from, to }));
      else if (tab === 'trial') setTrialBalance(await fetchTrialBalance(to));
      else if (tab === 'balance') setBalanceSheet(await fetchBalanceSheet(to));
      else if (tab === 'cashflow') setCashFlow(await fetchCashFlow({ from, to }));
      else if (tab === 'ledger') {
        let list = accounts;
        if (list.length === 0) {
          list = await fetchAccountingAccounts(to);
          setAccounts(list);
        }
        const selectedId = accountId || list[0]?.id || '';
        if (selectedId && selectedId !== accountId) setAccountId(selectedId);
        if (selectedId) setLedger(await fetchLedger(selectedId, { from, to }));
      }
      else if (tab === 'daybook') setDaybook(await fetchJournalEntries({ from, to, limit: 2000 }));
      else if (tab === 'journal') setJournalEntries(await fetchJournalEntries({ from, to, limit: 2000 }));
      else if (tab === 'cashbook') {
        let list = accounts;
        if (list.length === 0) { list = await fetchAccountingAccounts(to); setAccounts(list); }
        const tender = list.filter((a) => ['cash', 'bank', 'card_clearing', 'wallet_clearing'].includes(a.systemKey));
        const selectedId = cashAccountId || tender.find((a) => a.systemKey === 'cash')?.id || tender[0]?.id || '';
        if (selectedId && selectedId !== cashAccountId) setCashAccountId(selectedId);
        setCashBook(await fetchCashBook({ accountId: selectedId || null, from, to }));
      }
      else if (tab === 'bankbook') {
        let list = accounts;
        if (list.length === 0) { list = await fetchAccountingAccounts(to); setAccounts(list); }
        const tender = list.filter((a) => ['bank', 'card_clearing', 'wallet_clearing'].includes(a.systemKey));
        const selectedId = bankAccountId || tender.find((a) => a.systemKey === 'bank')?.id || tender[0]?.id || '';
        if (selectedId && selectedId !== bankAccountId) setBankAccountId(selectedId);
        setBankBook(await fetchCashBook({ accountId: selectedId || null, from, to }));
      }
      else if (tab === 'arsummary') setArSummary(await fetchAgingReport('customer', to));
      else if (tab === 'apsummary') setApSummary(await fetchAgingReport('supplier', to));
      else if (tab === 'apaging') setApAging(await fetchAgingReport('supplier', to));
      else if (tab === 'customerledger') {
        const [wb, accs, journals] = await Promise.all([
          fetchAllWorkbookData(),
          fetchAccountingAccounts(to),
          fetchJournalEntries({ limit: 2000 }),
        ]);
        const names = (wb.customers ?? []).map((c: any) => c.name).filter(Boolean);
        setCustomerNames(names);
        const customer = selectedCustomer || names[0] || '';
        if (customer && customer !== selectedCustomer) setSelectedCustomer(customer);
        const arAccount = accs.find((a) => a.systemKey === 'ar');
        let balance = 0;
        const rows: Array<{ dateAd: string; dateBs: string; voucherNo: string; narration: string; debit: number; credit: number; balance: number }> = [];
        let opening = 0;
        const sorted = [...journals].sort((a, b) => a.dateAd.localeCompare(b.dateAd));
        for (const e of sorted) {
          for (const l of e.lines) {
            if (!arAccount || l.accountId !== arAccount.id || l.partyId !== customer) continue;
            const delta = l.debit - l.credit;
            if (e.dateAd < from) { opening = Math.round((opening + delta) * 100) / 100; continue; }
            if (e.dateAd > to) continue;
            balance = Math.round((balance + delta) * 100) / 100;
            if (rows.length === 0) balance = Math.round((opening + delta) * 100) / 100;
            rows.push({ dateAd: e.dateAd, dateBs: e.dateBs, voucherNo: e.voucherNo, narration: l.narration || e.narration, debit: l.debit, credit: l.credit, balance });
          }
        }
        setCustomerLedger({ opening, rows, closing: rows.length ? rows[rows.length - 1].balance : opening });
      }
      else if (tab === 'supplierledger') {
        const [accs, journals] = await Promise.all([
          fetchAccountingAccounts(to),
          fetchJournalEntries({ limit: 2000 }),
        ]);
        const supplier = selectedSupplier || suppliers[0]?.name || '';
        if (supplier && supplier !== selectedSupplier) setSelectedSupplier(supplier);
        const apAccount = accs.find((a) => a.systemKey === 'ap');
        let opening = 0;
        let balance = 0;
        const rows: Array<{ dateAd: string; dateBs: string; voucherNo: string; narration: string; debit: number; credit: number; balance: number }> = [];
        const sorted = [...journals].sort((a, b) => a.dateAd.localeCompare(b.dateAd));
        for (const e of sorted) {
          for (const l of e.lines) {
            if (!apAccount || l.accountId !== apAccount.id || l.partyId !== supplier) continue;
            const delta = Math.round((l.credit - l.debit) * 100) / 100;
            if (e.dateAd < from) { opening = Math.round((opening + delta) * 100) / 100; continue; }
            if (e.dateAd > to) continue;
            balance = rows.length === 0 ? Math.round((opening + delta) * 100) / 100 : Math.round((balance + delta) * 100) / 100;
            rows.push({ dateAd: e.dateAd, dateBs: e.dateBs, voucherNo: e.voucherNo, narration: l.narration || e.narration, debit: l.debit, credit: l.credit, balance });
          }
        }
        setSupplierLedger({ opening, rows, closing: rows.length ? rows[rows.length - 1].balance : opening });
      }
      else if (tab === 'vatsales') setVatSales(await fetchSalesRegister({ from, to }));
      else if (tab === 'bikri') setBikriSales(await fetchSalesRegister({ from, to }));
      else if (tab === 'kharid') setKharidPurchases(await fetchPurchaseRegister({ from, to }));
      else if (tab === 'anusuchi10') setAnusuchi10(await fetchVatReturn(from, to, 'monthly'));
      else if (tab === 'anusuchi13') {
        const [sales, purchases] = await Promise.all([fetchSalesRegister({ from, to }), fetchPurchaseRegister({ from, to })]);
        const buyers = (sales.rows ?? []).filter((r: any) => r.status !== 'Voided' && Number(r.totalAmount || 0) >= 100000);
        const suppliers = (purchases.rows ?? []).filter((r: any) => r.status === 'Received' && Number(r.totalCost || 0) >= 100000);
        setAnusuchi13({ buyers, suppliers });
      }
      else if (tab === 'etds') setEtdsReturn(await fetchTdsRegister({ from, to }));
      else if (tab === 'irdpack') {
        const [vatReturn, sales, purchases] = await Promise.all([
          fetchVatReturn(from, to, 'monthly'),
          fetchSalesRegister({ from, to }),
          fetchPurchaseRegister({ from, to }),
        ]);
        const buyers = (sales.rows ?? []).filter((r: any) => r.status !== 'Voided' && Number(r.totalAmount || 0) >= 100000);
        const suppliers = (purchases.rows ?? []).filter((r: any) => r.status === 'Received' && Number(r.totalCost || 0) >= 100000);
        const cancelledSales = (sales.rows ?? []).filter((r: any) => r.status === 'Voided');
        const cancelledPurchases = (purchases.rows ?? []).filter((r: any) => r.status === 'Cancelled');
        const sequenceGaps: string[] = [];
        const checkSeries = (label: string, docs: string[]) => {
          const groups = new Map<string, number[]>();
          for (const doc of docs) {
            const m = String(doc).match(/^(.*?)(\d+)$/);
            if (!m) continue;
            const arr = groups.get(m[1]) ?? [];
            arr.push(Number(m[2]));
            groups.set(m[1], arr);
          }
          for (const [prefix, nums] of groups.entries()) {
            const uniq = [...new Set(nums)].sort((a, b) => a - b);
            const missing: number[] = [];
            for (let n = uniq[0]; n <= uniq[uniq.length - 1]; n += 1) if (!uniq.includes(n)) missing.push(n);
            if (missing.length) sequenceGaps.push(`${label} ${prefix}: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? '…' : ''}`);
          }
        };
        checkSeries('Sales', (sales.rows ?? []).map((r: any) => r.invoiceNo));
        checkSeries('Purchases', (purchases.rows ?? []).map((r: any) => r.supplierInvoiceNo || r.poNo));
        setIrdPack({ vatReturn, sales, purchases, buyers, suppliers, cancelledSales, cancelledPurchases, sequenceGaps });
      }
      else if (tab === 'fiscallock') setFiscalLocks(await fetchFiscalLocks());
      else if (tab === 'business') setBusinessSummary(await fetchAccountingSummary({ from, to, asOf: to }));
      else if (tab === 'monthlypl') {
        const fy = fiscalYearStartBs(to) ?? 2083;
        const order = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
        const rows = [];
        for (let i = 0; i < order.length; i += 1) {
          const m = order[i];
          const y = m <= 3 ? fy + 1 : fy;
          const start = bsToAd(`${y}-${String(m).padStart(2, '0')}-01`);
          const nextM = order[i + 1] ?? 4;
          const nextY = i === order.length - 1 ? fy + 1 : (nextM <= 3 ? fy + 1 : fy);
          const next = bsToAd(`${nextY}-${String(nextM).padStart(2, '0')}-01`);
          if (!start || !next) continue;
          const endDate = new Date(`${next}T00:00:00Z`); endDate.setUTCDate(endDate.getUTCDate() - 1);
          const monthTo = endDate.toISOString().slice(0, 10);
          if (start > to) { rows.push({ label: `${BS_MONTHS[m - 1]} ${y}`, income: 0, cogs: 0, expenses: 0, netProfit: 0 }); continue; }
          const p = await fetchProfitLoss({ from: start, to: monthTo < to ? monthTo : to });
          rows.push({ label: `${BS_MONTHS[m - 1]} ${y}`, income: p.totalIncome, cogs: p.totalCogs, expenses: p.totalOperatingExpenses, netProfit: p.netProfit });
        }
        setMonthlyPl(rows);
      }
      else if (tab === 'filings') setFilings(await fetchFilingCalendar());
      else if (tab === 'aging') setAging(await fetchAgingReport(partyType, to));
      else if (tab === 'item') setItemProfit(await fetchItemProfit({ from, to }));
      else if (tab === 'reorder') setAlerts(await fetchInventoryAlerts());
      else if (tab === 'tax') {
        const [v, t] = await Promise.all([fetchVatReturn(from, to, 'monthly'), fetchTdsRegister({ from, to })]);
        setVat(v);
        setTds(t);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load report.');
    } finally {
      setLoading(false);
    }
  }, [suppliers, tab, from, to, partyType, accounts, accountId, cashAccountId, bankAccountId, selectedCustomer, selectedSupplier]);

  useEffect(() => {
    void load();
  }, [load]);

  const reorderGroups = useMemo(() => {
    if (!alerts) return [];
    const need = [...alerts.lowStock, ...alerts.outOfStock];
    const groups = new Map<string, { supplierName: string; phone: string; lines: string[]; estCost: number }>();
    for (const item of need) {
      const name = item.supplierName || 'No Supplier';
      const supplier = suppliers.find((s) => s.name === name);
      const qtyNeeded = Math.max(1, Math.round(item.reorderLevel * 2 - item.stockQty));
      const g = groups.get(name) ?? { supplierName: name, phone: supplier?.phone ?? '', lines: [], estCost: 0 };
      g.lines.push(`${item.name} (${item.sku}) x${qtyNeeded}`);
      groups.set(name, g);
    }
    return [...groups.values()];
  }, [alerts, suppliers]);

  const exportCurrent = () => {
    if (tab === 'pl' && pl) {
      exportSheetFile('Profit & Loss', ['Account', 'Amount'], [
        ...pl.income.map((r) => [`Income — ${r.name}`, r.amount]),
        ['Total Income', pl.totalIncome],
        ...pl.expenses.map((r) => [`Expense — ${r.name}`, r.amount]),
        ['Gross Profit', pl.grossProfit],
        ['Net Profit', pl.netProfit],
      ], 'xlsx');
    } else if (tab === 'trial' && trialBalance) {
      exportSheetFile('Trial Balance', ['Code', 'Account', 'Type', 'Debit', 'Credit'], [
        ...trialBalance.rows.map((r) => [r.code, r.name, r.type, r.debit, r.credit]),
        ['', 'TOTAL', '', trialBalance.totalDebit, trialBalance.totalCredit],
      ], 'xlsx');
    } else if (tab === 'balance' && balanceSheet) {
      const row = (section: string, r: any) => [section, r.code, r.name, r.amount];
      exportSheetFile('Balance Sheet', ['Section', 'Code', 'Account', 'Amount'], [
        ...balanceSheet.assets.map((r) => row('Assets', r)),
        ['Assets', '', 'Total Assets', balanceSheet.totalAssets],
        ...balanceSheet.liabilities.map((r) => row('Liabilities', r)),
        ['Liabilities', '', 'Total Liabilities', balanceSheet.totalLiabilities],
        ...balanceSheet.equity.map((r) => row('Equity', r)),
        ['Equity', '', 'Current Earnings', balanceSheet.currentEarnings],
        ['Equity', '', 'Total Equity', balanceSheet.totalEquity],
        ['', '', 'Total Liabilities & Equity', balanceSheet.totalLiabilitiesAndEquity],
        ['', '', 'Balanced', balanceSheet.balanced ? 'Yes' : 'No'],
      ], 'xlsx');
    } else if (tab === 'cashflow' && cashFlow) {
      exportSheetFile('Cash Flow', ['Section', 'Item', 'Amount'], [
        ['Operating', 'Net Profit', cashFlow.operating.netProfit],
        ['Operating', 'Depreciation', cashFlow.operating.depreciation],
        ...cashFlow.operating.workingCapital.map((r: any) => ['Operating', r.label, r.amount]),
        ['Operating', 'Net Cash from Operations', cashFlow.operating.total],
        ...cashFlow.investing.map((r: any) => ['Investing', r.label, r.amount]),
        ['Investing', 'Net Cash from Investing', cashFlow.investingTotal],
        ...cashFlow.financing.map((r: any) => ['Financing', r.label, r.amount]),
        ['Financing', 'Net Cash from Financing', cashFlow.financingTotal],
        ['', 'Opening Cash & Bank', cashFlow.openingCash],
        ['', 'Closing Cash & Bank', cashFlow.closingCash],
        ['', 'Net Change', cashFlow.netCashChange],
      ], 'xlsx');
    } else if (tab === 'ledger' && ledger) {
      exportSheetFile(`Ledger_${ledger.account.code}`, ['Date AD', 'Date BS', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance'], [
        ['', '', '', '', 'Opening Balance', '', '', ledger.openingBalance],
        ...ledger.rows.map((r) => [r.dateAd, r.dateBs, r.voucherNo, r.entryType, r.narration, r.debit, r.credit, r.balance]),
        ['', '', '', '', 'Closing Balance', '', '', ledger.closingBalance],
      ], 'xlsx');
    } else if (tab === 'daybook') {
      const rows: any[] = [];
      for (const e of daybook) for (const l of e.lines) rows.push([e.dateAd, e.dateBs, e.voucherNo, e.entryType, e.sourceType, l.accountCode, l.accountName, l.debit, l.credit, l.narration || e.narration]);
      exportSheetFile('Daybook', ['Date AD', 'Date BS', 'Voucher', 'Type', 'Source', 'Code', 'Account', 'Debit', 'Credit', 'Narration'], rows, 'xlsx');
    } else if (tab === 'journal') {
      const rows: any[] = [];
      for (const e of journalEntries) for (const l of e.lines) rows.push([e.dateAd, e.dateBs, e.voucherNo, e.entryType, e.sourceType, e.sourceId, l.accountCode, l.accountName, l.debit, l.credit, l.narration || e.narration]);
      exportSheetFile('Journal Register', ['Date AD', 'Date BS', 'Voucher', 'Type', 'Source', 'Source ID', 'Code', 'Account', 'Debit', 'Credit', 'Narration'], rows, 'xlsx');
    } else if (tab === 'cashbook' && cashBook) {
      exportSheetFile(`CashBook_${cashBook.account.code}`, ['Date AD', 'Date BS', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance'], [
        ['', '', '', '', 'Opening Balance', '', '', cashBook.openingBalance],
        ...cashBook.rows.map((r) => [r.dateAd, r.dateBs, r.voucherNo, r.entryType, r.narration, r.debit, r.credit, r.balance]),
        ['', '', '', '', 'Closing Balance', '', '', cashBook.closingBalance],
      ], 'xlsx');
    } else if (tab === 'bankbook' && bankBook) {
      exportSheetFile(`BankBook_${bankBook.account.code}`, ['Date AD', 'Date BS', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance'], [
        ['', '', '', '', 'Opening Balance', '', '', bankBook.openingBalance],
        ...bankBook.rows.map((r) => [r.dateAd, r.dateBs, r.voucherNo, r.entryType, r.narration, r.debit, r.credit, r.balance]),
        ['', '', '', '', 'Closing Balance', '', '', bankBook.closingBalance],
      ], 'xlsx');
    } else if (tab === 'arsummary' && arSummary) {
      exportSheetFile('AR Summary', ['Customer', 'Invoices', '0-30', '31-60', '61-90', '90+', 'Total Due'], arSummary.parties.map((p) => [
        p.partyName, p.invoiceCount, p.buckets['0-30'], p.buckets['31-60'], p.buckets['61-90'], p.buckets['90+'], p.total,
      ]), 'xlsx');
    } else if (tab === 'apsummary' && apSummary) {
      exportSheetFile('AP Summary', ['Supplier', 'Invoices', '0-30', '31-60', '61-90', '90+', 'Total Due'], apSummary.parties.map((p) => [
        p.partyName, p.invoiceCount, p.buckets['0-30'], p.buckets['31-60'], p.buckets['61-90'], p.buckets['90+'], p.total,
      ]), 'xlsx');
    } else if (tab === 'apaging' && apAging) {
      exportSheetFile('AP Aging', ['Doc No', 'Date', 'Supplier', 'Total', 'Paid', 'Due', 'Days', 'Bucket'], apAging.invoices.map((r) => [
        r.docNo, r.date, r.partyName, r.total, r.paid, r.due, r.days, r.bucket,
      ]), 'xlsx');
    } else if (tab === 'customerledger' && customerLedger) {
      exportSheetFile(`Customer_Ledger_${selectedCustomer || 'Customer'}`, ['Date AD', 'Date BS', 'Voucher', 'Particulars', 'Debit', 'Credit', 'Balance'], [
        ['', '', '', selectedCustomer, '', '', customerLedger.opening],
        ...customerLedger.rows.map((r) => [r.dateAd, r.dateBs, r.voucherNo, r.narration, r.debit, r.credit, r.balance]),
        ['', '', '', 'Closing Balance', '', '', customerLedger.closing],
      ], 'xlsx');
    } else if (tab === 'supplierledger' && supplierLedger) {
      exportSheetFile(`Supplier_Ledger_${selectedSupplier || 'Supplier'}`, ['Date AD', 'Date BS', 'Voucher', 'Particulars', 'Debit', 'Credit', 'Balance'], [
        ['', '', '', selectedSupplier, '', '', supplierLedger.opening],
        ...supplierLedger.rows.map((r) => [r.dateAd, r.dateBs, r.voucherNo, r.narration, r.debit, r.credit, r.balance]),
        ['', '', '', 'Closing Balance', '', '', supplierLedger.closing],
      ], 'xlsx');
    } else if (tab === 'vatsales' && vatSales) {
      exportSheetFile('VAT Sales Detail', ['Date AD', 'Date BS', 'Invoice', 'Customer', 'Buyer PAN', 'Product', 'Tax Treatment', 'VAT Rate', 'Taxable', 'VAT', 'Total', 'Status'], (vatSales.rows ?? []).map((r: any) => [
        r.date, r.dateBs, r.invoiceNo, r.customerName, r.buyerPan, `${r.sku} ${r.productName}`, r.taxTreatment, r.vatRate, r.taxableAmount, r.vatAmount, r.totalAmount, r.status,
      ]), 'xlsx');
    } else if (tab === 'filings' && filings) {
      exportSheetFile('Filing Calendar', ['Period', 'Tax', 'Due BS', 'Due AD', 'Amount', 'Status', 'Filed At'], (filings.rows ?? []).map((r: any) => [
        r.label, r.taxType, r.dueBs, r.dueAd, r.amount, r.status, r.filedAt || '',
      ]), 'xlsx');
    } else if (tab === 'bikri' && bikriSales) {
      exportSheetFile('Bikri Khata', ['मिति', 'बीजक नम्बर', 'खरिदकर्ताको नाम', 'खरिदकर्ताको स्थायी लेखा नम्बर', 'जम्मा बिक्री मूल्य', 'कर छूट बिक्री मूल्य', 'करयोग्य बिक्री मूल्य', 'करयोग्य बिक्री कर', 'निकासी मूल्य', 'निकासी देश', 'निकासी प्रज्ञापनपत्र नम्बर', 'निकासी प्रज्ञापनपत्र मिति'], (bikriSales.rows ?? []).map((r: any) => [
        r.dateBs || r.date, r.invoiceNo, r.customerName, r.buyerPan, r.totalAmount,
        r.taxTreatment === 'exempt' ? r.taxableAmount : 0,
        r.taxTreatment === 'taxable' ? r.taxableAmount : 0,
        r.taxTreatment === 'taxable' ? r.vatAmount : 0,
        r.taxTreatment === 'zero_rated' ? r.taxableAmount : 0, '', '', '',
      ]), 'xlsx');
    } else if (tab === 'kharid' && kharidPurchases) {
      exportSheetFile('Kharid Khata', ['मिति', 'बीजक नं.', 'प्रज्ञापनपत्र नं.', 'आपूर्तिकर्ताको नाम', 'आपूर्तिकर्ताको PAN', 'जम्मा खरिद मूल्य', 'कर छुट मूल्य', 'करयोग्य खरिद मूल्य', 'करयोग्य खरिद कर', 'करयोग्य पैठारी मूल्य', 'करयोग्य पैठारी कर', 'पूंजीगत करयोग्य मूल्य', 'पूंजीगत कर'], (kharidPurchases.rows ?? []).filter((r: any) => r.status === 'Received').map((r: any) => [
        r.dateBs || r.date, r.supplierInvoiceNo || r.poNo, '', r.supplierName, r.supplierPan, r.totalCost,
        r.taxTreatment === 'exempt' ? r.taxableAmount : 0,
        r.taxTreatment === 'taxable' ? r.taxableAmount : 0,
        r.taxTreatment === 'taxable' ? r.vatAmount : 0,
        0, 0, 0, 0,
      ]), 'xlsx');
    } else if (tab === 'anusuchi10' && anusuchi10) {
      const s = anusuchi10.sales ?? {};
      const p = anusuchi10.purchases ?? {};
      exportSheetFile('Anusuchi 10 VAT Return', ['Section', 'Item', 'Transaction Value', 'Input Credit', 'Output Debit'], [
        ['1.1', 'Taxable Sales', s.taxableSales ?? 0, '', s.netOutputVat ?? 0],
        ['1.2', 'Export', s.zeroRatedSales ?? 0, '', ''],
        ['1.3', 'Exempt Sales', s.exemptSales ?? 0, '', ''],
        ['2.1', 'Taxable Purchases', p.taxablePurchases ?? 0, p.netInputVat ?? 0, ''],
        ['2.3', 'Exempt Purchases', 0, '', ''],
        ['5', 'Debit-Credit', '', '', anusuchi10.netVatBeforeCredit ?? 0],
        ['6', 'Previous Credit Utilized', '', '', -Math.abs(anusuchi10.carryForward?.creditUtilized ?? 0)],
        ['7', 'Net VAT Payable', '', '', anusuchi10.netVatPayable ?? 0],
      ], 'xlsx');
    } else if (tab === 'anusuchi13' && anusuchi13) {
      exportSheetFile('Anusuchi 13', ['Type', 'Date', 'Invoice', 'Name', 'PAN', 'Total'], [
        ...(anusuchi13.buyers ?? []).map((r: any) => ['Buyer', r.dateBs || r.date, r.invoiceNo, r.customerName, r.buyerPan, r.totalAmount]),
        ...(anusuchi13.suppliers ?? []).map((r: any) => ['Supplier', r.dateBs || r.date, r.supplierInvoiceNo || r.poNo, r.supplierName, r.supplierPan, r.totalCost]),
      ], 'xlsx');
    } else if (tab === 'etds' && etdsReturn) {
      exportSheetFile('eTDS Return', ['Ref', 'Date AD', 'Date BS', 'Category', 'Description', 'Vendor', 'Vendor PAN', 'Gross', 'TDS Section', 'Rate', 'TDS', 'Net Paid'], (etdsReturn.rows ?? []).map((r: any) => [
        r.refNo, r.date, r.dateBs, r.category, r.description, r.vendorName, r.vendorPan, r.grossAmount, r.tdsLabel || r.tdsSection, r.tdsRate, r.tdsAmount, r.netPaid,
      ]), 'xlsx');
    } else if (tab === 'irdpack' && irdPack) {
      const v = irdPack.vatReturn ?? {};
      exportSheetFile('IRD Filing Pack Summary', ['Section', 'Item', 'Amount / Count'], [
        ['VAT', 'Taxable Sales', v.sales?.taxableSales ?? 0],
        ['VAT', 'Output VAT', v.sales?.netOutputVat ?? 0],
        ['VAT', 'Taxable Purchases', v.purchases?.taxablePurchases ?? 0],
        ['VAT', 'Input VAT', v.purchases?.netInputVat ?? 0],
        ['VAT', 'Net VAT Payable', v.netVatPayable ?? 0],
        ['Anusuchi 13', 'Buyers ≥1L', irdPack.buyers?.length ?? 0],
        ['Anusuchi 13', 'Suppliers ≥1L', irdPack.suppliers?.length ?? 0],
        ['Continuity', 'Sequence gaps', irdPack.sequenceGaps?.join('; ') || 'None'],
        ['Cancelled', 'Sales', irdPack.cancelledSales?.length ?? 0],
        ['Cancelled', 'Purchases', irdPack.cancelledPurchases?.length ?? 0],
      ], 'xlsx');
    } else if (tab === 'fiscallock' && fiscalLocks) {
      exportSheetFile('Fiscal Locks Continuity', ['Fiscal Year', 'Locked At', 'Locked By'], (fiscalLocks.locks ?? []).map((r: any) => [r.fiscalYear, r.lockedAt, r.lockedBy]));
    } else if (tab === 'business' && businessSummary) {
      const s = businessSummary;
      exportSheetFile('Business Summary', ['Metric', 'Amount'], [
        ['Income', s.profitLoss.totalIncome], ['COGS', s.profitLoss.totalCogs], ['Gross Profit', s.profitLoss.grossProfit],
        ['Operating Expenses', s.profitLoss.totalOperatingExpenses], ['Net Profit', s.profitLoss.netProfit],
        ['Cash', s.cashBalance], ['Bank', s.bankBalance], ['Receivables', s.arBalance], ['Payables', s.apBalance],
        ['Inventory (GL)', s.glInventoryBalance], ['Trial Balance Balanced', s.trialBalance.balanced ? 'Yes' : 'No'],
        ['Balance Sheet Balanced', s.balanceSheet.balanced ? 'Yes' : 'No'],
      ], 'xlsx');
    } else if (tab === 'monthlypl') {
      exportSheetFile('Monthly Profit & Loss', ['Month', 'Income', 'COGS', 'Operating Expenses', 'Net Profit'], monthlyPl.map((r) => [r.label, r.income, r.cogs, r.expenses, r.netProfit]), 'xlsx');
    } else if (tab === 'aging' && aging) {
      exportSheetFile('Udhaaro Aging', ['Party', 'Invoices', '0-30', '31-60', '61-90', '90+', 'Total Due'], aging.parties.map((p) => [
        p.partyName, p.invoiceCount, p.buckets['0-30'], p.buckets['31-60'], p.buckets['61-90'], p.buckets['90+'], p.total,
      ]), 'xlsx');
    } else if (tab === 'item' && itemProfit) {
      exportSheetFile('Item-wise Profit', ['SKU', 'Product', 'Qty Sold', 'Revenue', 'Gross Profit', 'Margin %'], itemProfit.rows.map((r) => [
        r.sku, r.productName, r.qtySold, r.revenue, r.grossProfit, r.marginPct,
      ]), 'xlsx');
    } else if (tab === 'reorder' && alerts) {
      const rows = [...alerts.lowStock, ...alerts.outOfStock].map((i) => [
        i.sku, i.name, i.supplierName ?? '', i.stockQty, i.reorderLevel, Math.max(1, Math.round(i.reorderLevel * 2 - i.stockQty)),
      ]);
      exportSheetFile('Low-Stock Reorder', ['SKU', 'Product', 'Supplier', 'Stock', 'Reorder Level', 'Suggested Order Qty'], rows, 'xlsx');
    } else if (tab === 'tax' && vat) {
      exportSheetFile('VAT TDS Summary', ['Head', 'Amount'], [
        ['Taxable Sales', vat.sales.taxableSales],
        ['Output VAT (net)', vat.sales.netOutputVat],
        ['Taxable Purchases', vat.purchases.taxablePurchases],
        ['Input VAT (net)', vat.purchases.netInputVat],
        ['Net VAT Payable', vat.netVatPayable],
        ['TDS Withheld (period)', tds?.totalTds ?? 0],
        ['TDS Payable Balance', tds?.payable?.balance ?? 0],
      ], 'xlsx');
    }
  };

  const money = (n: number) => formatMoney(Math.round(n * 100) / 100, currency);

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4" /> Reports
          </h2>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select value={preset} onChange={(e) => applyPreset(e.target.value)} className={inputCls} aria-label="Period preset">
              <option value="current-fy">Current FY</option>
              <option value="prev-fy">Previous FY</option>
              <option value="this-month">This Month</option>
              <option value="last-30">Last 30 Days</option>
              <option value="all">All Time</option>
              <option value="custom">Custom</option>
            </select>
            <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPreset('custom'); }} className={inputCls} aria-label="From date" />
            <span className="text-xs text-slate-400">→</span>
            <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPreset('custom'); }} className={inputCls} aria-label="To date" />
            <button type="button" onClick={exportCurrent} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
              <Download className="w-3.5 h-3.5" /> Excel
            </button>
          </div>
        </div>

        <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[220px]"><input value={reportSearch} onChange={(e) => setReportSearch(e.target.value)} placeholder="Search 90+ reports…" className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md" /></div>
            <select value={reportCategory} onChange={(e) => setReportCategory(e.target.value as 'All' | ReportCategory)} className={inputCls}>
              <option value="All">All Categories</option>
              {REPORT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <span className="text-[11px] text-slate-500">{REPORT_REGISTRY.length} reports registered</span>
          </div>
          {favouriteReports.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400 py-1">★ Favourites</span>
              {REPORT_REGISTRY.filter((r) => favouriteReports.includes(r.id)).map((r) => <span key={r.id} className="px-2 py-1 rounded-full bg-amber-50 border border-amber-100 text-[11px] text-amber-800">{r.title}</span>)}
            </div>
          )}
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-32 overflow-auto">
            {REPORT_REGISTRY.filter((r) => (reportCategory === 'All' || r.category === reportCategory) && (`${r.title} ${r.ne} ${r.category}`).toLowerCase().includes(reportSearch.toLowerCase())).slice(0, 18).map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-100 bg-slate-50">
                <span className="min-w-0 truncate text-[11.5px] text-slate-700"><b>{r.title}</b><span className="text-slate-400"> · {r.ne}</span></span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <button type="button" aria-label={`Favourite ${r.title}`} onClick={() => setFavouriteReports((prev) => prev.includes(r.id) ? prev.filter((x) => x !== r.id) : [...prev, r.id])} className={favouriteReports.includes(r.id) ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}>★</button>
                  <span className={`text-[9.5px] font-semibold ${r.status === 'live' ? 'text-emerald-700' : 'text-slate-400'}`}>{r.status === 'live' ? 'LIVE' : 'SOON'}</span>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-4">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-full border ${
                tab === t.id ? 'bg-[#107c41] text-white border-[#107c41]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
          {tab === 'ledger' && (
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={`${inputCls} ml-2`} aria-label="Ledger account">
              <option value="">Select account…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
            </select>
          )}
          {tab === 'cashbook' && (
            <select value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)} className={`${inputCls} ml-2`} aria-label="Cash or bank account">
              <option value="">Cash in Hand</option>
              {accounts.filter((a) => ['cash', 'bank', 'card_clearing', 'wallet_clearing'].includes(a.systemKey)).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
            </select>
          )}
          {tab === 'bankbook' && (
            <select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} className={`${inputCls} ml-2`} aria-label="Bank account">
              <option value="">Bank Account</option>
              {accounts.filter((a) => ['bank', 'card_clearing', 'wallet_clearing'].includes(a.systemKey)).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
            </select>
          )}
          {tab === 'customerledger' && (
            <select value={selectedCustomer} onChange={(e) => setSelectedCustomer(e.target.value)} className={`${inputCls} ml-2`} aria-label="Customer ledger">
              <option value="">Select customer…</option>
              {customerNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          )}
          {tab === 'supplierledger' && (
            <select value={selectedSupplier} onChange={(e) => setSelectedSupplier(e.target.value)} className={`${inputCls} ml-2`} aria-label="Supplier ledger">
              <option value="">Select supplier…</option>
              {suppliers.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          )}
          {tab === 'aging' && (
            <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-full ml-2">
              <button type="button" onClick={() => setPartyType('customer')} className={`px-2.5 py-1 rounded-full text-[11px] font-medium ${partyType === 'customer' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>Customer Udhaaro</button>
              <button type="button" onClick={() => setPartyType('supplier')} className={`px-2.5 py-1 rounded-full text-[11px] font-medium ${partyType === 'supplier' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>Supplier Peyable</button>
            </div>
          )}
        </div>

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}
        {loading && <p className="text-sm text-slate-500 py-8 text-center">Loading report…</p>}

        {!loading && tab === 'pl' && pl && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Income" value={money(pl.totalIncome)} tone="text-emerald-700" />
              <MetricCard label="COGS" value={money(pl.totalCogs)} tone="text-red-600" />
              <MetricCard label="Gross Profit" value={money(pl.grossProfit)} tone={pl.grossProfit >= 0 ? 'text-[#107c41]' : 'text-red-600'} />
              <MetricCard label="Net Profit" value={money(pl.netProfit)} tone={pl.netProfit >= 0 ? 'text-[#107c41]' : 'text-red-600'} />
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Income</h3>
                {pl.income.map((r) => (
                  <div key={r.accountId} className="flex justify-between text-xs py-1"><span className="text-slate-600">{r.name}</span><span className="tabular-nums font-medium">{money(r.amount)}</span></div>
                ))}
                {pl.income.length === 0 && <p className="text-xs text-slate-400">No income in this period.</p>}
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Expenses</h3>
                {pl.expenses.map((r) => (
                  <div key={r.accountId} className="flex justify-between text-xs py-1"><span className="text-slate-600">{r.name}</span><span className="tabular-nums font-medium">{money(r.amount)}</span></div>
                ))}
                {pl.expenses.length === 0 && <p className="text-xs text-slate-400">No expenses in this period.</p>}
              </div>
            </div>
          </div>
        )}

        {!loading && tab === 'trial' && trialBalance && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
              <MetricCard label="Total Debit" value={money(trialBalance.totalDebit)} tone="text-slate-900" />
              <MetricCard label="Total Credit" value={money(trialBalance.totalCredit)} tone="text-slate-900" />
              <MetricCard label="Status" value={trialBalance.balanced ? 'Balanced' : 'Mismatch'} tone={trialBalance.balanced ? 'text-emerald-700' : 'text-red-600'} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Code</th><th className="px-3 py-2 font-medium">Account</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium text-right">Debit</th><th className="px-3 py-2 font-medium text-right">Credit</th>
                </tr></thead>
                <tbody>
                  {trialBalance.rows.map((r) => (
                    <tr key={r.accountId} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-mono text-slate-400">{r.code}</td>
                      <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                      <td className="px-3 py-2 text-slate-500">{r.type}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.credit)}</td>
                    </tr>
                  ))}
                  {trialBalance.rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">No accounts.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'balance' && balanceSheet && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Total Assets" value={money(balanceSheet.totalAssets)} tone="text-slate-900" />
              <MetricCard label="Liabilities" value={money(balanceSheet.totalLiabilities)} tone="text-amber-700" />
              <MetricCard label="Equity" value={money(balanceSheet.totalEquity)} tone="text-[#107c41]" />
              <MetricCard label="Balanced" value={balanceSheet.balanced ? 'Yes' : 'No'} tone={balanceSheet.balanced ? 'text-emerald-700' : 'text-red-600'} />
            </div>
            <div className="grid md:grid-cols-3 gap-4">
              {([
                ['Assets', balanceSheet.assets, balanceSheet.totalAssets],
                ['Liabilities', balanceSheet.liabilities, balanceSheet.totalLiabilities],
                ['Equity', [...balanceSheet.equity, { accountId: 'current-earnings', code: '', name: 'Current Earnings', amount: balanceSheet.currentEarnings }], balanceSheet.totalEquity],
              ] as const).map(([title, rows, total]) => (
                <div key={title} className="bg-white border border-slate-200 rounded-lg p-4">
                  <h3 className="text-xs font-bold text-slate-800 mb-2">{title}</h3>
                  {rows.map((r:any) => (
                    <div key={r.accountId} className="flex justify-between text-xs py-1 gap-3"><span className="text-slate-600 truncate">{r.name}</span><span className="tabular-nums font-medium shrink-0">{money(r.amount)}</span></div>
                  ))}
                  {rows.length === 0 && <p className="text-xs text-slate-400">No rows.</p>}
                  <div className="border-t border-slate-100 mt-2 pt-2 flex justify-between text-xs font-bold"><span>Total</span><span className="tabular-nums">{money(total)}</span></div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!loading && tab === 'cashflow' && cashFlow && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Opening Cash & Bank" value={money(cashFlow.openingCash)} />
              <MetricCard label="Operating Cash" value={money(cashFlow.operating.total)} tone={cashFlow.operating.total >= 0 ? 'text-emerald-700' : 'text-red-600'} />
              <MetricCard label="Net Change" value={money(cashFlow.netCashChange)} tone={cashFlow.netCashChange >= 0 ? 'text-[#107c41]' : 'text-red-600'} />
              <MetricCard label="Closing Cash & Bank" value={money(cashFlow.closingCash)} />
            </div>
            <div className="grid md:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Operating Activities</h3>
                <div className="flex justify-between text-xs py-1"><span className="text-slate-600">Net Profit</span><span className="tabular-nums font-medium">{money(cashFlow.operating.netProfit)}</span></div>
                <div className="flex justify-between text-xs py-1"><span className="text-slate-600">Depreciation</span><span className="tabular-nums font-medium">{money(cashFlow.operating.depreciation)}</span></div>
                {cashFlow.operating.workingCapital.map((r:any) => <div key={r.label} className="flex justify-between text-xs py-1 gap-3"><span className="text-slate-600 truncate">{r.label}</span><span className="tabular-nums font-medium shrink-0">{money(r.amount)}</span></div>)}
                <div className="border-t border-slate-100 mt-2 pt-2 flex justify-between text-xs font-bold"><span>Operating Total</span><span className="tabular-nums">{money(cashFlow.operating.total)}</span></div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Investing Activities</h3>
                {cashFlow.investing.map((r:any) => <div key={r.label} className="flex justify-between text-xs py-1 gap-3"><span className="text-slate-600 truncate">{r.label}</span><span className="tabular-nums font-medium shrink-0">{money(r.amount)}</span></div>)}
                <div className="border-t border-slate-100 mt-2 pt-2 flex justify-between text-xs font-bold"><span>Investing Total</span><span className="tabular-nums">{money(cashFlow.investingTotal)}</span></div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Financing Activities</h3>
                {cashFlow.financing.map((r:any) => <div key={r.label} className="flex justify-between text-xs py-1 gap-3"><span className="text-slate-600 truncate">{r.label}</span><span className="tabular-nums font-medium shrink-0">{money(r.amount)}</span></div>)}
                <div className="border-t border-slate-100 mt-2 pt-2 flex justify-between text-xs font-bold"><span>Financing Total</span><span className="tabular-nums">{money(cashFlow.financingTotal)}</span></div>
              </div>
            </div>
          </div>
        )}

        {!loading && tab === 'ledger' && ledger && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Account" value={`${ledger.account.code} ${ledger.account.name}`} />
              <MetricCard label="Opening" value={money(ledger.openingBalance)} />
              <MetricCard label="Closing" value={money(ledger.closingBalance)} tone="text-slate-900" />
              <MetricCard label="Entries" value={String(ledger.rows.length)} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Voucher</th><th className="px-3 py-2 font-medium">Particulars</th><th className="px-3 py-2 font-medium text-right">Debit</th><th className="px-3 py-2 font-medium text-right">Credit</th><th className="px-3 py-2 font-medium text-right">Balance</th>
                </tr></thead>
                <tbody>
                  {ledger.rows.map((r) => (
                    <tr key={r.entryId} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.dateAd}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{r.voucherNo}<span className="block text-[10px] text-slate-400">{r.entryType}</span></td>
                      <td className="px-3 py-2 text-slate-700">{r.narration}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.credit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.balance)}</td>
                    </tr>
                  ))}
                  {ledger.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No entries in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'daybook' && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Entries" value={String(daybook.length)} />
              <MetricCard label="Total Debit" value={money(daybook.reduce((s, e) => s + e.totalDebit, 0))} />
              <MetricCard label="Total Credit" value={money(daybook.reduce((s, e) => s + e.totalCredit, 0))} />
              <MetricCard label="Days" value={String(new Set(daybook.map((e) => e.dateAd)).size)} />
            </div>
            <div className="space-y-3">
              {(() => {
                const groups = new Map<string, JournalEntry[]>();
                for (const e of daybook) { const arr = groups.get(e.dateAd) ?? []; arr.push(e); groups.set(e.dateAd, arr); }
                return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0] as any)).map(([date, entries]) => (
                  <div key={date} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex justify-between text-xs"><span className="font-bold text-slate-800">{date} <span className="font-normal text-slate-400">{entries[0]?.dateBs}</span></span><span className="tabular-nums text-slate-500">Dr {money(entries.reduce((s, e) => s + e.totalDebit, 0))} · Cr {money(entries.reduce((s, e) => s + e.totalCredit, 0))}</span></div>
                    <div className="overflow-auto"><table className="w-full text-xs"><tbody>
                      {entries.map((e) => (
                        <tr key={e.id} className="border-b border-slate-100 last:border-0">
                          <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{e.voucherNo}<span className="block text-[10px] text-slate-400">{e.entryType} · {e.sourceType}</span></td>
                          <td className="px-3 py-2 text-slate-700">{e.narration}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(e.totalDebit)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(e.totalCredit)}</td>
                        </tr>
                      ))}
                    </tbody></table></div>
                  </div>
                ));
              })()}
              {daybook.length === 0 && <p className="text-sm text-slate-400 bg-white border border-slate-200 rounded-lg px-4 py-8 text-center">No journal entries in this period.</p>}
            </div>
          </div>
        )}

        {!loading && tab === 'journal' && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Vouchers" value={String(journalEntries.length)} />
              <MetricCard label="Lines" value={String(journalEntries.reduce((s, e) => s + e.lines.length, 0))} />
              <MetricCard label="Total Debit" value={money(journalEntries.reduce((s, e) => s + e.totalDebit, 0))} />
              <MetricCard label="Total Credit" value={money(journalEntries.reduce((s, e) => s + e.totalCredit, 0))} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Voucher</th><th className="px-3 py-2 font-medium">Account</th><th className="px-3 py-2 font-medium">Particulars</th><th className="px-3 py-2 font-medium text-right">Debit</th><th className="px-3 py-2 font-medium text-right">Credit</th>
                </tr></thead>
                <tbody>
                  {journalEntries.flatMap((e) => e.lines.map((l, i) => (
                    <tr key={`${e.id}-${i}`} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{e.dateAd}</span><span className="block text-[10px] text-slate-400">{e.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{e.voucherNo}<span className="block text-[10px] text-slate-400">{e.entryType} · {e.sourceType}</span></td>
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono text-slate-400 mr-2">{l.accountCode}</span>{l.accountName}</td>
                      <td className="px-3 py-2 text-slate-600">{l.narration || e.narration}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(l.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(l.credit)}</td>
                    </tr>
                  )))}
                  {journalEntries.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No journal entries in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'cashbook' && cashBook && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Account" value={`${cashBook.account.code} ${cashBook.account.name}`} />
              <MetricCard label="Opening" value={money(cashBook.openingBalance)} />
              <MetricCard label="Receipts" value={money(cashBook.totalReceipts)} tone="text-emerald-700" />
              <MetricCard label="Payments" value={money(cashBook.totalPayments)} tone="text-red-600" />
              <MetricCard label="Closing" value={money(cashBook.closingBalance)} tone="text-slate-900" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Voucher</th><th className="px-3 py-2 font-medium">Particulars</th><th className="px-3 py-2 font-medium text-right">Receipt</th><th className="px-3 py-2 font-medium text-right">Payment</th><th className="px-3 py-2 font-medium text-right">Balance</th>
                </tr></thead>
                <tbody>
                  {cashBook.rows.map((r) => (
                    <tr key={`${r.entryId}-${r.voucherNo}-${r.dateAd}`} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.dateAd}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{r.voucherNo}</td>
                      <td className="px-3 py-2 text-slate-700">{r.narration}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.credit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.balance)}</td>
                    </tr>
                  ))}
                  {cashBook.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No cash/bank entries in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'bankbook' && bankBook && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Account" value={`${bankBook.account.code} ${bankBook.account.name}`} />
              <MetricCard label="Opening" value={money(bankBook.openingBalance)} />
              <MetricCard label="Deposits" value={money(bankBook.totalReceipts)} tone="text-emerald-700" />
              <MetricCard label="Payments" value={money(bankBook.totalPayments)} tone="text-red-600" />
              <MetricCard label="Closing" value={money(bankBook.closingBalance)} tone="text-slate-900" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Voucher</th><th className="px-3 py-2 font-medium">Particulars</th><th className="px-3 py-2 font-medium text-right">Deposit</th><th className="px-3 py-2 font-medium text-right">Payment</th><th className="px-3 py-2 font-medium text-right">Balance</th>
                </tr></thead>
                <tbody>
                  {bankBook.rows.map((r) => (
                    <tr key={`${r.entryId}-${r.voucherNo}-${r.dateAd}`} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.dateAd}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{r.voucherNo}</td>
                      <td className="px-3 py-2 text-slate-700">{r.narration}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.credit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.balance)}</td>
                    </tr>
                  ))}
                  {bankBook.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No bank entries in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'arsummary' && arSummary && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Total Receivable" value={money(arSummary.total)} tone="text-amber-700" />
              <MetricCard label="Customers" value={String(arSummary.parties.length)} />
              <MetricCard label="Open Invoices" value={String(arSummary.parties.reduce((s, p) => s + p.invoiceCount, 0))} />
              <MetricCard label="Overdue 90+" value={money(arSummary.buckets['90+'])} tone="text-red-600" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Customer</th><th className="px-3 py-2 font-medium text-right">Invoices</th><th className="px-3 py-2 font-medium text-right">0–30</th><th className="px-3 py-2 font-medium text-right">31–60</th><th className="px-3 py-2 font-medium text-right">61–90</th><th className="px-3 py-2 font-medium text-right">90+</th><th className="px-3 py-2 font-medium text-right">Total Due</th>
                </tr></thead>
                <tbody>
                  {arSummary.parties.map((p) => (
                    <tr key={p.partyName} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-medium text-slate-800">{p.partyName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.invoiceCount}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['0-30'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['31-60'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['61-90'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['90+'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{money(p.total)}</td>
                    </tr>
                  ))}
                  {arSummary.parties.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">No customer receivables.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'apsummary' && apSummary && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Total Payable" value={money(apSummary.total)} tone="text-amber-700" />
              <MetricCard label="Suppliers" value={String(apSummary.parties.length)} />
              <MetricCard label="Open Bills" value={String(apSummary.parties.reduce((s, p) => s + p.invoiceCount, 0))} />
              <MetricCard label="Overdue 90+" value={money(apSummary.buckets['90+'])} tone="text-red-600" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Supplier</th><th className="px-3 py-2 font-medium text-right">Bills</th><th className="px-3 py-2 font-medium text-right">0–30</th><th className="px-3 py-2 font-medium text-right">31–60</th><th className="px-3 py-2 font-medium text-right">61–90</th><th className="px-3 py-2 font-medium text-right">90+</th><th className="px-3 py-2 font-medium text-right">Total Due</th>
                </tr></thead>
                <tbody>
                  {apSummary.parties.map((p) => (
                    <tr key={p.partyName} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-medium text-slate-800">{p.partyName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.invoiceCount}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['0-30'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['31-60'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['61-90'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['90+'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{money(p.total)}</td>
                    </tr>
                  ))}
                  {apSummary.parties.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">No supplier payables.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'apaging' && apAging && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              <MetricCard label="Total Payable" value={money(apAging.total)} tone="text-amber-700" />
              <MetricCard label="0–30 days" value={money(apAging.buckets['0-30'])} />
              <MetricCard label="31–60 days" value={money(apAging.buckets['31-60'])} />
              <MetricCard label="61–90 days" value={money(apAging.buckets['61-90'])} tone="text-orange-600" />
              <MetricCard label="90+ days" value={money(apAging.buckets['90+'])} tone="text-red-600" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Doc No</th><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Supplier</th><th className="px-3 py-2 font-medium text-right">Total</th><th className="px-3 py-2 font-medium text-right">Paid</th><th className="px-3 py-2 font-medium text-right">Due</th><th className="px-3 py-2 font-medium text-right">Days</th><th className="px-3 py-2 font-medium">Bucket</th>
                </tr></thead>
                <tbody>
                  {apAging.invoices.map((r) => (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-mono text-slate-700">{r.docNo}</td>
                      <td className="px-3 py-2 font-mono text-slate-500">{r.date}</td>
                      <td className="px-3 py-2 text-slate-800">{r.partyName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.total)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.paid)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{money(r.due)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.days}</td>
                      <td className="px-3 py-2 font-semibold">{r.bucket}</td>
                    </tr>
                  ))}
                  {apAging.invoices.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">No open supplier bills.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'customerledger' && customerLedger && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Customer" value={selectedCustomer || '—'} />
              <MetricCard label="Opening Due" value={money(customerLedger.opening)} />
              <MetricCard label="Entries" value={String(customerLedger.rows.length)} />
              <MetricCard label="Closing Due" value={money(customerLedger.closing)} tone="text-amber-700" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Voucher</th><th className="px-3 py-2 font-medium">Particulars</th><th className="px-3 py-2 font-medium text-right">Debit</th><th className="px-3 py-2 font-medium text-right">Credit</th><th className="px-3 py-2 font-medium text-right">Balance</th>
                </tr></thead>
                <tbody>
                  <tr className="border-b border-slate-100 bg-slate-50"><td colSpan={3} className="px-3 py-2 font-medium text-slate-600">Opening balance</td><td className="px-3 py-2 text-right tabular-nums font-mono">{money(customerLedger.opening)}</td><td /><td /></tr>
                  {customerLedger.rows.map((r, i) => (
                    <tr key={`${r.voucherNo}-${i}`} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.dateAd}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-600">{r.voucherNo}</td>
                      <td className="px-3 py-2 text-slate-700">{r.narration}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.credit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.balance)}</td>
                    </tr>
                  ))}
                  {customerLedger.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No ledger entries for this customer in the period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'supplierledger' && supplierLedger && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Supplier" value={selectedSupplier || '—'} />
              <MetricCard label="Opening Payable" value={money(supplierLedger.opening)} />
              <MetricCard label="Entries" value={String(supplierLedger.rows.length)} />
              <MetricCard label="Closing Payable" value={money(supplierLedger.closing)} tone="text-amber-700" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Voucher</th><th className="px-3 py-2 font-medium">Particulars</th><th className="px-3 py-2 font-medium text-right">Debit</th><th className="px-3 py-2 font-medium text-right">Credit</th><th className="px-3 py-2 font-medium text-right">Balance</th>
                </tr></thead>
                <tbody>
                  <tr className="border-b border-slate-100 bg-slate-50"><td colSpan={3} className="px-3 py-2 font-medium text-slate-600">Opening balance</td><td className="px-3 py-2 text-right tabular-nums font-mono">{money(supplierLedger.opening)}</td><td /><td /></tr>
                  {supplierLedger.rows.map((r, i) => (
                    <tr key={`${r.voucherNo}-${i}`} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.dateAd}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-600">{r.voucherNo}</td>
                      <td className="px-3 py-2 text-slate-700">{r.narration}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.credit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.balance)}</td>
                    </tr>
                  ))}
                  {supplierLedger.rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No ledger entries for this supplier in the period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'vatsales' && vatSales && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Taxable Sales" value={money(vatSales.totals?.taxableSales ?? 0)} />
              <MetricCard label="Output VAT" value={money(vatSales.totals?.outputVat ?? 0)} tone="text-amber-700" />
              <MetricCard label="Invoices" value={String(vatSales.totals?.count ?? vatSales.rows?.length ?? 0)} />
              <MetricCard label="Gross Total" value={money(vatSales.totals?.grossTotal ?? 0)} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Invoice</th><th className="px-3 py-2 font-medium">Customer / PAN</th><th className="px-3 py-2 font-medium">Product</th><th className="px-3 py-2 font-medium">Treatment</th><th className="px-3 py-2 font-medium text-right">Taxable</th><th className="px-3 py-2 font-medium text-right">VAT</th><th className="px-3 py-2 font-medium text-right">Total</th><th className="px-3 py-2 font-medium">Status</th>
                </tr></thead>
                <tbody>
                  {(vatSales.rows ?? []).map((r: any) => (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.date}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-700">{r.invoiceNo}</td>
                      <td className="px-3 py-2"><span className="text-slate-800">{r.customerName}</span><span className="block text-[10px] text-slate-400 font-mono">{r.buyerPan || '—'}</span></td>
                      <td className="px-3 py-2 text-slate-700"><span className="font-mono text-slate-400 mr-1">{r.sku}</span>{r.productName}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{r.taxTreatment}<span className="block text-[10px] text-slate-400">{r.vatRate}%</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxableAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.vatAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.totalAmount)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{r.status}</td>
                    </tr>
                  ))}
                  {(vatSales.rows ?? []).length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">No VAT sales in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'filings' && filings && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Fiscal Year" value={filings.fiscalYear ?? '—'} />
              <MetricCard label="Due" value={String((filings.rows ?? []).filter((r: any) => r.status === 'Due').length)} tone="text-amber-700" />
              <MetricCard label="Overdue" value={String((filings.rows ?? []).filter((r: any) => r.status === 'Overdue').length)} tone="text-red-600" />
              <MetricCard label="Filed" value={String((filings.rows ?? []).filter((r: any) => r.status === 'Filed').length)} tone="text-emerald-700" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Period</th><th className="px-3 py-2 font-medium">Tax</th><th className="px-3 py-2 font-medium">Due Date</th><th className="px-3 py-2 font-medium text-right">Amount</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium text-right">Action</th>
                </tr></thead>
                <tbody>
                  {(filings.rows ?? []).map((r: any) => (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-medium text-slate-800">{r.label}</td>
                      <td className="px-3 py-2">{r.taxType}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{r.dueBs}<span className="block text-[10px] text-slate-400">{r.dueAd}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.amount)}</td>
                      <td className="px-3 py-2"><span className={r.status === 'Filed' ? 'text-emerald-700 font-semibold' : r.status === 'Overdue' ? 'text-red-600 font-semibold' : r.status === 'Due' ? 'text-amber-700 font-semibold' : 'text-slate-500'}>{r.status}</span></td>
                      <td className="px-3 py-2 text-right">
                        {!r.filedAt && (
                          <button type="button" onClick={async () => { if (!window.confirm(`Mark ${r.taxType} for ${r.label} as filed?`)) return; try { await markTaxFiled(r.periodBs, r.taxType); setFilings(await fetchFilingCalendar()); } catch (e) { setError(e instanceof Error ? e.message : 'Could not mark filed.'); } }} className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#107c41] rounded-md">Mark filed</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'bikri' && bikriSales && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div><h3 className="text-sm font-bold text-slate-900">बिक्री खाता</h3><p className="text-[11px] text-slate-500">(नियम २३ को उपनियम (१) को खण्ड (ज) संग सम्बन्धित) · {shopName}</p></div>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] rounded-md">Print Bikri Khata</button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Documents" value={String(bikriSales.totals?.count ?? bikriSales.rows?.length ?? 0)} />
              <MetricCard label="Taxable Value" value={money(bikriSales.totals?.taxableSales ?? 0)} />
              <MetricCard label="VAT" value={money(bikriSales.totals?.outputVat ?? 0)} tone="text-amber-700" />
              <MetricCard label="Exempt / Export" value={money((bikriSales.totals?.exemptSales ?? 0) + (bikriSales.totals?.zeroRatedSales ?? 0))} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto bikri-print">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">मिति</th><th className="px-3 py-2 font-medium">बीजक नम्बर</th><th className="px-3 py-2 font-medium">खरिदकर्ताको नाम</th><th className="px-3 py-2 font-medium">PAN</th><th className="px-3 py-2 font-medium text-right">जम्मा बिक्री</th><th className="px-3 py-2 font-medium text-right">कर छुट मूल्य</th><th className="px-3 py-2 font-medium text-right">करयोग्य मूल्य</th><th className="px-3 py-2 font-medium text-right">कर</th><th className="px-3 py-2 font-medium text-right">निकासी मूल्य</th>
                </tr></thead>
                <tbody>
                  {(bikriSales.rows ?? []).filter((r: any) => r.status !== 'Voided').map((r: any) => (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{r.dateBs || r.date}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">{r.invoiceNo}</td>
                      <td className="px-3 py-2 text-slate-800">{r.customerName}</td>
                      <td className="px-3 py-2 font-mono text-slate-500">{r.buyerPan || '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.totalAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'exempt' ? r.taxableAmount : 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'taxable' ? r.taxableAmount : 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'taxable' ? r.vatAmount : 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'zero_rated' ? r.taxableAmount : 0)}</td>
                    </tr>
                  ))}
                  {(bikriSales.rows ?? []).length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">No entries in this period.</td></tr>}
                </tbody>
                <tfoot><tr className="border-t border-slate-200 font-bold text-xs"><td colSpan={4} className="px-3 py-2">जम्मा</td><td className="px-3 py-2 text-right tabular-nums">{money(bikriSales.totals?.grossTotal ?? 0)}</td><td className="px-3 py-2 text-right tabular-nums">{money(bikriSales.totals?.exemptSales ?? 0)}</td><td className="px-3 py-2 text-right tabular-nums">{money(bikriSales.totals?.taxableSales ?? 0)}</td><td className="px-3 py-2 text-right tabular-nums">{money(bikriSales.totals?.outputVat ?? 0)}</td><td className="px-3 py-2 text-right tabular-nums">{money(bikriSales.totals?.zeroRatedSales ?? 0)}</td></tr></tfoot>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'kharid' && kharidPurchases && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div><h3 className="text-sm font-bold text-slate-900">खरिद खाता</h3><p className="text-[11px] text-slate-500">(नियम २३ को उपनियम (१) को खण्ड (छ) संग सम्बन्धित) · {shopName}</p></div>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] rounded-md">Print Kharid Khata</button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Documents" value={String(kharidPurchases.totals?.count ?? 0)} />
              <MetricCard label="Taxable Purchases" value={money(kharidPurchases.totals?.taxablePurchases ?? 0)} />
              <MetricCard label="Input VAT" value={money(kharidPurchases.totals?.inputVatEligible ?? 0)} tone="text-emerald-700" />
              <MetricCard label="Gross Total" value={money(kharidPurchases.totals?.grossTotal ?? 0)} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">मिति</th><th className="px-3 py-2 font-medium">बीजक नं.</th><th className="px-3 py-2 font-medium">आपूर्तिकर्ता</th><th className="px-3 py-2 font-medium">PAN</th><th className="px-3 py-2 font-medium text-right">जम्मा खरिद</th><th className="px-3 py-2 font-medium text-right">कर छुट</th><th className="px-3 py-2 font-medium text-right">करयोग्य मूल्य</th><th className="px-3 py-2 font-medium text-right">कर</th><th className="px-3 py-2 font-medium text-right">पूंजीगत करयोग्य</th>
                </tr></thead>
                <tbody>
                  {(kharidPurchases.rows ?? []).filter((r: any) => r.status === 'Received').map((r: any) => (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{r.dateBs || r.date}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">{r.supplierInvoiceNo || r.poNo}</td>
                      <td className="px-3 py-2 text-slate-800">{r.supplierName}<span className="block text-[10px] text-slate-400">{r.sku} {r.productName}</span></td>
                      <td className="px-3 py-2 font-mono text-slate-500">{r.supplierPan || '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.totalCost)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'exempt' ? r.taxableAmount : 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'taxable' ? r.taxableAmount : 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.taxTreatment === 'taxable' ? r.vatAmount : 0)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">0.00</td>
                    </tr>
                  ))}
                  {(kharidPurchases.rows ?? []).filter((r: any) => r.status === 'Received').length === 0 && <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">No entries in this period.</td></tr>}
                </tbody>
                <tfoot><tr className="border-t border-slate-200 font-bold text-xs"><td colSpan={4} className="px-3 py-2">जम्मा</td><td className="px-3 py-2 text-right tabular-nums">{money(kharidPurchases.totals?.grossTotal ?? 0)}</td><td /><td className="px-3 py-2 text-right tabular-nums">{money(kharidPurchases.totals?.taxablePurchases ?? 0)}</td><td className="px-3 py-2 text-right tabular-nums">{money(kharidPurchases.totals?.inputVatEligible ?? 0)}</td><td className="px-3 py-2 text-right tabular-nums">0.00</td></tr></tfoot>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'anusuchi10' && anusuchi10 && (
          <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 max-w-4xl">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <p className="text-[11px] text-slate-500">अनुसूची - १० (नियम २६ को उपनियम (१) संग सम्बन्धित)</p>
                <h3 className="text-base font-bold text-slate-900 mt-1">मूल्य अभिवृद्धि कर विवरण फाराम</h3>
                <p className="text-xs text-slate-500 mt-1">{shopName} · Period: {anusuchi10.periodLabel ?? `${from} to ${to}`} · FY {anusuchi10.fiscalYear ?? ''}</p>
              </div>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] rounded-md">Print Form</button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <section>
                <h4 className="font-bold text-slate-800 mb-1">१. बिक्री</h4>
                {[
                  ['१.१ कर लाग्ने बिक्री', anusuchi10.sales?.taxableSales, '', anusuchi10.sales?.netOutputVat],
                  ['१.२ निकासी', anusuchi10.sales?.zeroRatedSales, '', ''],
                  ['१.३ छुट बिक्री', anusuchi10.sales?.exemptSales, '', ''],
                ].map(([label, value, credit, debit]: any) => (
                  <div key={label} className="grid grid-cols-[1fr_110px_110px_110px] gap-2 py-1.5 border-b border-slate-100"><span>{label}</span><span className="text-right tabular-nums">{value === '' ? '' : money(Number(value || 0))}</span><span className="text-right tabular-nums">{credit === '' ? '' : money(Number(credit || 0))}</span><span className="text-right tabular-nums">{debit === '' ? '' : money(Number(debit || 0))}</span></div>
                ))}
              </section>
              <section>
                <h4 className="font-bold text-slate-800 mb-1">२. खरिद / पैठारी</h4>
                {[
                  ['२.१ कर लाग्ने खरिद', anusuchi10.purchases?.taxablePurchases, anusuchi10.purchases?.netInputVat, ''],
                  ['२.२ कर लाग्ने पैठारी', 0, 0, ''],
                  ['२.३ छुट खरिद', 0, '', ''],
                  ['२.४ छुट पैठारी', 0, '', ''],
                ].map(([label, value, credit, debit]: any) => (
                  <div key={label} className="grid grid-cols-[1fr_110px_110px_110px] gap-2 py-1.5 border-b border-slate-100"><span>{label}</span><span className="text-right tabular-nums">{money(Number(value || 0))}</span><span className="text-right tabular-nums">{credit === '' ? '' : money(Number(credit || 0))}</span><span className="text-right tabular-nums">{debit === '' ? '' : money(Number(debit || 0))}</span></div>
                ))}
              </section>
              <section className="rounded-md bg-slate-50 border border-slate-200 p-3 space-y-1.5">
                <div className="flex justify-between"><span>५. डेबिट-क्रेडिट (+ वा -)</span><b className="tabular-nums">{money(anusuchi10.netVatBeforeCredit ?? 0)}</b></div>
                <div className="flex justify-between"><span>६. गत महिनाको मिलान गर्न बाँकी क्रेडिट</span><span className="tabular-nums">{money(anusuchi10.carryForward?.creditUtilized ?? 0)}</span></div>
                <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-2"><span>७. कुल तिर्नु पर्ने कर</span><span className="tabular-nums">{money(anusuchi10.netVatPayable ?? 0)}</span></div>
                <div className="flex justify-between"><span>८. कुल फिर्ता माग गरिएको रकम</span><span className="tabular-nums">{money(Math.abs(Math.min(0, anusuchi10.netVatBeforeCredit ?? 0)))}</span></div>
              </section>
              <p className="text-[11px] text-slate-400">Cross-check: Net VAT Payable = {money(anusuchi10.netVatPayable ?? 0)} · GL ties: {anusuchi10.gl?.tiesToGl ? 'Yes' : 'Check'}</p>
            </div>
          </div>
        )}

        {!loading && tab === 'anusuchi13' && anusuchi13 && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div><h3 className="text-sm font-bold text-slate-900">अनुसूची १३</h3><p className="text-[11px] text-slate-500">रु १,००,००० भन्दा माथिका प्रति-कारोबार विवरण · {shopName}</p></div>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] rounded-md">Print</button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Buyers" value={String(anusuchi13.buyers?.length ?? 0)} />
              <MetricCard label="Taxable Sales ≥1L" value={money((anusuchi13.buyers ?? []).reduce((s: number, r: any) => s + Number(r.totalAmount || 0), 0))} />
              <MetricCard label="Suppliers" value={String(anusuchi13.suppliers?.length ?? 0)} />
              <MetricCard label="Taxable Purchases ≥1L" value={money((anusuchi13.suppliers ?? []).reduce((s: number, r: any) => s + Number(r.totalCost || 0), 0))} />
            </div>
            {[
              ['खरिदकर्ता विवरण', anusuchi13.buyers ?? [], 'invoiceNo', 'customerName', 'buyerPan', 'totalAmount'],
              ['आपूर्तिकर्ता विवरण', anusuchi13.suppliers ?? [], 'supplierInvoiceNo', 'supplierName', 'supplierPan', 'totalCost'],
            ].map(([title, rows, docKey, nameKey, panKey, totalKey]: any) => (
              <div key={title} className="bg-white border border-slate-200 rounded-lg overflow-auto mb-4">
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">{title}</div>
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50"><th className="px-3 py-2 font-medium">मिति</th><th className="px-3 py-2 font-medium">बीजक नं</th><th className="px-3 py-2 font-medium">नाम</th><th className="px-3 py-2 font-medium">PAN</th><th className="px-3 py-2 font-medium text-right">जम्मा (रु)</th></tr></thead>
                  <tbody>
                    {rows.map((r: any) => <tr key={r.id} className="border-b border-slate-100 last:border-0"><td className="px-3 py-2 font-mono">{r.dateBs || r.date}</td><td className="px-3 py-2 font-mono">{r[docKey] || r.poNo || r.invoiceNo}</td><td className="px-3 py-2">{r[nameKey]}</td><td className="px-3 py-2 font-mono text-slate-500">{r[panKey] || '—'}</td><td className="px-3 py-2 text-right tabular-nums">{money(Number(r[totalKey] || 0))}</td></tr>)}
                    {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-5 text-center text-slate-400">No transaction reached the threshold this period.</td></tr>}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}

        {!loading && tab === 'etds' && etdsReturn && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div><h3 className="text-sm font-bold text-slate-900">eTDS Return</h3><p className="text-[11px] text-slate-500">Period withholding detail for IRD eTDS filing · {shopName}</p></div>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] rounded-md">Print</button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              <MetricCard label="Gross Payments" value={money(etdsReturn.totalGross ?? 0)} />
              <MetricCard label="TDS Withheld" value={money(etdsReturn.totalTds ?? 0)} tone="text-amber-700" />
              <MetricCard label="Net Paid" value={money(etdsReturn.totalNet ?? 0)} />
              <MetricCard label="Deposited" value={money(etdsReturn.payable?.deposited ?? 0)} tone="text-emerald-700" />
              <MetricCard label="Payable Balance" value={money(etdsReturn.payable?.balance ?? 0)} tone="text-red-600" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Ref</th><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Vendor / PAN</th><th className="px-3 py-2 font-medium">Section</th><th className="px-3 py-2 font-medium text-right">Rate</th><th className="px-3 py-2 font-medium text-right">Gross</th><th className="px-3 py-2 font-medium text-right">TDS</th><th className="px-3 py-2 font-medium text-right">Net Paid</th>
                </tr></thead>
                <tbody>
                  {(etdsReturn.rows ?? []).map((r: any) => (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-mono text-slate-700">{r.refNo}</td>
                      <td className="px-3 py-2 whitespace-nowrap"><span className="font-mono">{r.date}</span><span className="block text-[10px] text-slate-400">{r.dateBs}</span></td>
                      <td className="px-3 py-2"><span className="text-slate-800">{r.vendorName || r.description}</span><span className="block text-[10px] text-slate-400 font-mono">{r.vendorPan || r.category || '—'}</span></td>
                      <td className="px-3 py-2">{r.tdsLabel || r.tdsSection || '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.tdsRate ?? 0}%</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.grossAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{money(r.tdsAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.netPaid)}</td>
                    </tr>
                  ))}
                  {(etdsReturn.rows ?? []).length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">No TDS documents in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'irdpack' && irdPack && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div><h3 className="text-sm font-bold text-slate-900">IRD Filing Pack</h3><p className="text-[11px] text-slate-500">One packet: VAT summary · Bikri/Kharid · Anusuchi 13 · continuity · cancelled documents</p></div>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] rounded-md">Print Packet</button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Net VAT Payable" value={money(irdPack.vatReturn?.netVatPayable ?? 0)} tone="text-amber-700" />
              <MetricCard label="Output VAT" value={money(irdPack.vatReturn?.sales?.netOutputVat ?? 0)} />
              <MetricCard label="Input VAT" value={money(irdPack.vatReturn?.purchases?.netInputVat ?? 0)} tone="text-emerald-700" />
              <MetricCard label="Anusuchi 13 Docs" value={String((irdPack.buyers?.length ?? 0) + (irdPack.suppliers?.length ?? 0))} />
            </div>

            <div className="grid md:grid-cols-2 gap-4 mb-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h4 className="text-xs font-bold text-slate-800 mb-2">VAT Return Summary</h4>
                {[
                  ['Taxable sales', irdPack.vatReturn?.sales?.taxableSales],
                  ['Exempt sales', irdPack.vatReturn?.sales?.exemptSales],
                  ['Output VAT', irdPack.vatReturn?.sales?.netOutputVat],
                  ['Taxable purchases', irdPack.vatReturn?.purchases?.taxablePurchases],
                  ['Input VAT', irdPack.vatReturn?.purchases?.netInputVat],
                  ['Net VAT payable', irdPack.vatReturn?.netVatPayable],
                ].map(([k, v]: any) => <div key={k} className="flex justify-between text-xs py-1"><span className="text-slate-600">{k}</span><span className="tabular-nums font-medium">{money(Number(v || 0))}</span></div>)}
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h4 className="text-xs font-bold text-slate-800 mb-2">Document Numbering Continuity</h4>
                {(irdPack.sequenceGaps ?? []).length === 0 ? <p className="text-xs text-emerald-700">✓ No gaps detected in sales/purchase number series for this period.</p> : <ul className="text-xs text-amber-700 space-y-1">{irdPack.sequenceGaps.map((g: string) => <li key={g}>• {g}</li>)}</ul>}
                <h4 className="text-xs font-bold text-slate-800 mt-4 mb-2">Cancelled Documents</h4>
                <p className="text-xs text-slate-600">Voided sales: <b>{irdPack.cancelledSales?.length ?? 0}</b> · Cancelled purchases: <b>{irdPack.cancelledPurchases?.length ?? 0}</b></p>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h4 className="text-xs font-bold text-slate-800 mb-2">बिक्री खाता — summary</h4>
                <p className="text-xs text-slate-600">{irdPack.sales?.totals?.count ?? 0} documents · Taxable {money(irdPack.sales?.totals?.taxableSales ?? 0)} · VAT {money(irdPack.sales?.totals?.outputVat ?? 0)}</p>
                <p className="mt-2 text-[11px] text-slate-400">Use Bikri Khata tab for the full Rule 23 print register.</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h4 className="text-xs font-bold text-slate-800 mb-2">खरिद खाता — summary</h4>
                <p className="text-xs text-slate-600">{irdPack.purchases?.totals?.count ?? 0} received documents · Taxable {money(irdPack.purchases?.totals?.taxablePurchases ?? 0)} · Input VAT {money(irdPack.purchases?.totals?.inputVatEligible ?? 0)}</p>
                <p className="mt-2 text-[11px] text-slate-400">Use Kharid Khata tab for the full Rule 23 print register.</p>
              </div>
            </div>
          </div>
        )}

        {!loading && tab === 'fiscallock' && fiscalLocks && (
          <div>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Fiscal Year Locks</h3>
                <p className="text-[11.5px] text-slate-500 mb-3">Locked FY मा dated financial posting block हुन्छ।</p>
                {[0, 1, 2].map((offset) => {
                  const fy = (fiscalYearStartBs(todayIso()) ?? 2083) - offset;
                  const lock = (fiscalLocks.locks ?? []).find((l: any) => l.fiscalYear === fy);
                  return (
                    <div key={fy} className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-0 text-xs">
                      <span>FY {fy}/{String(fy + 1).slice(2)} {lock ? <b className="text-red-600">Locked</b> : <span className="text-slate-400">Open</span>}</span>
                      <button type="button" onClick={async () => { if (!window.confirm(`${lock ? 'Unlock' : 'Lock'} FY ${fy}/${String(fy + 1).slice(2)}?`)) return; try { await setFiscalLock(fy, !lock); setFiscalLocks(await fetchFiscalLocks()); } catch (e) { setError(e instanceof Error ? e.message : 'Could not change fiscal lock.'); } }} className={`px-2.5 py-1 rounded-md text-[11px] font-semibold text-white ${lock ? 'bg-slate-600' : 'bg-red-600'}`}>{lock ? 'Unlock' : 'Lock'}</button>
                    </div>
                  );
                })}
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Document Continuity</h3>
                {(fiscalLocks.continuity?.gaps ?? []).length === 0 ? <p className="text-xs text-emerald-700">✓ No gaps detected in sales/purchase series.</p> : (
                  <ul className="text-xs text-amber-700 space-y-1">{(fiscalLocks.continuity.gaps ?? []).map((g: any) => <li key={g.series}>• {g.series}: highest {g.highest}, missing {g.missingCount} ({(g.missing ?? []).join(', ')})</li>)}</ul>
                )}
                <div className="mt-3 space-y-1">
                  {(fiscalLocks.continuity?.sequences ?? []).map((s: any) => <div key={`${s.docType}-${s.fiscalYear}`} className="flex justify-between text-[11px] text-slate-600"><span>{s.docType} FY {s.fiscalYear}</span><span className="tabular-nums">Highest {s.highestIssued}</span></div>)}
                </div>
              </div>
            </div>
          </div>
        )}

        {!loading && tab === 'business' && businessSummary && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Income" value={money(businessSummary.profitLoss.totalIncome)} tone="text-emerald-700" />
              <MetricCard label="Net Profit" value={money(businessSummary.profitLoss.netProfit)} tone={businessSummary.profitLoss.netProfit >= 0 ? 'text-[#107c41]' : 'text-red-600'} />
              <MetricCard label="Cash + Bank" value={money(businessSummary.cashBalance + businessSummary.bankBalance)} />
              <MetricCard label="Inventory" value={money(businessSummary.glInventoryBalance)} />
              <MetricCard label="Receivables" value={money(businessSummary.arBalance)} tone="text-amber-700" />
              <MetricCard label="Payables" value={money(businessSummary.apBalance)} tone="text-red-600" />
              <MetricCard label="Trial Balance" value={businessSummary.trialBalance.balanced ? 'Balanced' : 'Mismatch'} tone={businessSummary.trialBalance.balanced ? 'text-emerald-700' : 'text-red-600'} />
              <MetricCard label="Balance Sheet" value={businessSummary.balanceSheet.balanced ? 'Balanced' : 'Mismatch'} tone={businessSummary.balanceSheet.balanced ? 'text-emerald-700' : 'text-red-600'} />
            </div>
            <p className="text-[11px] text-slate-400">FY {businessSummary.fiscalYear} · Journals {businessSummary.journalCount} · Stock moves {businessSummary.stockMoveCount}</p>
          </div>
        )}

        {!loading && tab === 'monthlypl' && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50"><th className="px-3 py-2 font-medium">Month (BS)</th><th className="px-3 py-2 font-medium text-right">Income</th><th className="px-3 py-2 font-medium text-right">COGS</th><th className="px-3 py-2 font-medium text-right">Operating Expenses</th><th className="px-3 py-2 font-medium text-right">Net Profit</th></tr></thead>
              <tbody>
                {monthlyPl.map((r) => <tr key={r.label} className="border-b border-slate-100 last:border-0"><td className="px-3 py-2 font-medium text-slate-800">{r.label}</td><td className="px-3 py-2 text-right tabular-nums">{money(r.income)}</td><td className="px-3 py-2 text-right tabular-nums">{money(r.cogs)}</td><td className="px-3 py-2 text-right tabular-nums">{money(r.expenses)}</td><td className="px-3 py-2 text-right tabular-nums font-semibold">{money(r.netProfit)}</td></tr>)}
                {monthlyPl.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">No monthly data.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {!loading && tab === 'aging' && aging && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              <MetricCard label="Total Due" value={money(aging.total)} tone="text-amber-700" />
              <MetricCard label="0–30 days" value={money(aging.buckets['0-30'])} />
              <MetricCard label="31–60 days" value={money(aging.buckets['31-60'])} />
              <MetricCard label="61–90 days" value={money(aging.buckets['61-90'])} tone="text-orange-600" />
              <MetricCard label="90+ days" value={money(aging.buckets['90+'])} tone="text-red-600" />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Party</th><th className="px-3 py-2 font-medium text-right">Invoices</th><th className="px-3 py-2 font-medium text-right">0–30</th><th className="px-3 py-2 font-medium text-right">31–60</th><th className="px-3 py-2 font-medium text-right">61–90</th><th className="px-3 py-2 font-medium text-right">90+</th><th className="px-3 py-2 font-medium text-right">Total Due</th>
                </tr></thead>
                <tbody>
                  {aging.parties.map((p) => (
                    <tr key={p.partyName} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-medium text-slate-800">{p.partyName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.invoiceCount}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['0-30'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['31-60'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['61-90'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.buckets['90+'])}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold">{money(p.total)}</td>
                    </tr>
                  ))}
                  {aging.parties.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">No outstanding invoices.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'item' && itemProfit && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
              <MetricCard label="Items Sold" value={String(itemProfit.totalQty)} />
              <MetricCard label="Revenue" value={money(itemProfit.totalRevenue)} tone="text-emerald-700" />
              <MetricCard label="Gross Profit" value={money(itemProfit.totalGrossProfit)} tone={itemProfit.totalGrossProfit >= 0 ? 'text-[#107c41]' : 'text-red-600'} />
            </div>
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Product</th><th className="px-3 py-2 font-medium text-right">Qty Sold</th><th className="px-3 py-2 font-medium text-right">Revenue</th><th className="px-3 py-2 font-medium text-right">Gross Profit</th><th className="px-3 py-2 font-medium text-right">Margin %</th>
                </tr></thead>
                <tbody>
                  {itemProfit.rows.map((r) => (
                    <tr key={`${r.sku}-${r.productName}`} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2"><span className="font-mono text-slate-400 mr-2">{r.sku}</span><span className="font-medium text-slate-800">{r.productName}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.qtySold}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.revenue)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums font-medium ${r.grossProfit < 0 ? 'text-red-600' : ''}`}>{money(r.grossProfit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.marginPct.toFixed(1)}%</td>
                    </tr>
                  ))}
                  {itemProfit.rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">This period ma kunai sale chaina.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && tab === 'reorder' && alerts && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
              <MetricCard label="Low Stock" value={String(alerts.lowStock.length)} tone="text-amber-700" />
              <MetricCard label="Out of Stock" value={String(alerts.outOfStock.length)} tone="text-red-600" />
              <MetricCard label="Expiring ≤30d" value={String(alerts.expiringBatches.length)} tone="text-orange-600" />
            </div>
            <div className="space-y-3">
              {reorderGroups.map((g) => (
                <div key={g.supplierName} className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-800">{g.supplierName}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{g.lines.join(' · ')}</p>
                  </div>
                  {g.phone ? (
                    <a
                      href={`https://wa.me/${waPhone(g.phone)}?text=${encodeURIComponent(`Namaskar ${g.supplierName}, ${shopName} bata reorder order: ${g.lines.join(', ')}. Kripaya price ra delivery time confirm garnuhos. Dhanyabad!`)}`}
                      target="_blank" rel="noreferrer"
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#25D366] hover:opacity-90 rounded-md shrink-0"
                    >
                      WhatsApp Reorder
                    </a>
                  ) : (
                    <span className="text-[11px] text-slate-400 shrink-0">Supplier phone add garnuhos WhatsApp ko lagi</span>
                  )}
                </div>
              ))}
              {reorderGroups.length === 0 && (
                <p className="text-sm text-slate-400 bg-white border border-slate-200 rounded-lg px-4 py-8 text-center">Low wa out-of-stock items chaina — sab stock healthy chha 🎉</p>
              )}
            </div>
          </div>
        )}

        {!loading && tab === 'tax' && vat && (
          <div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <MetricCard label="Net VAT Payable" value={money(vat.netVatPayable)} tone="text-amber-700" />
              <MetricCard label="Output VAT (net)" value={money(vat.sales.netOutputVat)} />
              <MetricCard label="Input VAT (net)" value={money(vat.purchases.netInputVat)} tone="text-emerald-700" />
              <MetricCard label="TDS Payable Balance" value={money(tds?.payable?.balance ?? 0)} tone="text-slate-700" />
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Sales (VAT)</h3>
                {[
                  ['Taxable sales', vat.sales.taxableSales],
                  ['Zero-rated', vat.sales.zeroRatedSales],
                  ['Exempt', vat.sales.exemptSales],
                  ['Credit notes (VAT)', vat.sales.creditNoteVat],
                  ['Invoices', vat.sales.invoiceCount],
                ].map(([k, v]) => (
                  <div key={String(k)} className="flex justify-between text-xs py-1"><span className="text-slate-600">{k}</span><span className="tabular-nums font-medium">{typeof v === 'number' && String(k).includes('Invoices') ? v : money(Number(v))}</span></div>
                ))}
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-bold text-slate-800 mb-2">Purchases (VAT) &amp; TDS</h3>
                {[
                  ['Taxable purchases', vat.purchases.taxablePurchases],
                  ['Input VAT eligible', vat.purchases.inputVatEligible],
                  ['Debit notes (VAT)', vat.purchases.debitNoteInputVat],
                ].map(([k, v]) => (
                  <div key={String(k)} className="flex justify-between text-xs py-1"><span className="text-slate-600">{k}</span><span className="tabular-nums font-medium">{money(Number(v))}</span></div>
                ))}
                <div className="border-t border-slate-100 mt-2 pt-2">
                  <div className="flex justify-between text-xs py-1"><span className="text-slate-600">TDS withheld (period)</span><span className="tabular-nums font-medium">{money(tds?.totalTds ?? 0)}</span></div>
                  <div className="flex justify-between text-xs py-1"><span className="text-slate-600">TDS deposited (total)</span><span className="tabular-nums font-medium">{money(tds?.payable?.deposited ?? 0)}</span></div>
                </div>
              </div>
            </div>
            <p className="text-[11px] text-slate-400 mt-3">Detail registers ra worksheet ko lagi Accounting sheet ko Sales/Purchase Register ra VAT Return tabs hernuhos.</p>
          </div>
        )}
      </div>
    </div>
  );
}
