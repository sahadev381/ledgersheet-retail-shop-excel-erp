import type {
  AccountBalance,
  AccountingSummary,
  AccountingTab,
  AgingReport,
  BalanceSheetReport,
  CashBookReport,
  JournalEntry,
  LedgerReport,
  ProfitLossReport,
  StockValuationReport,
  TrialBalanceReport,
} from '../../types/accounting';
import {
  fetchAccountingAccounts,
  fetchAccountingSummary,
  fetchAgingReport,
  fetchBalanceSheet,
  fetchCashBook,
  fetchJournalEntries,
  fetchLedger,
  fetchProfitLoss,
  fetchStockValuation,
  fetchTrialBalance,
  fetchSalesRegister,
  fetchPurchaseRegister,
  fetchVatReturn,
  fetchTdsRegister,
  fetchTdsSections,
} from '../../lib/erpService';

/** Discriminated union holding whatever report the active accounting tab displays. */
export type ReportState =
  | { tab: 'overview'; data: AccountingSummary }
  | { tab: 'trial-balance'; data: TrialBalanceReport }
  | { tab: 'profit-loss'; data: ProfitLossReport }
  | { tab: 'balance-sheet'; data: BalanceSheetReport }
  | { tab: 'journal'; data: JournalEntry[] }
  | { tab: 'ledger'; data: LedgerReport }
  | { tab: 'cash-book'; data: CashBookReport }
  | { tab: 'aging'; data: AgingReport }
  | { tab: 'stock'; data: StockValuationReport }
  | { tab: 'accounts'; data: AccountBalance[] }
  | { tab: 'sales-register'; data: any }
  | { tab: 'purchase-register'; data: any }
  | { tab: 'vat-return'; data: any }
  | { tab: 'notes'; data: any }
  | { tab: 'tds'; data: any }
  | { tab: 'tax-config'; data: any };

export interface ReportFilters {
  from: string;
  to: string;
  asOf: string;
  ledgerAccountId: string;
  cashAccountId: string;
  journalSource: string;
  agingParty: 'customer' | 'supplier';
}

function clean(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Loads the report for one accounting tab from the API. */
export async function loadReport(
  tab: AccountingTab,
  filters: ReportFilters
): Promise<{ report: ReportState; accounts?: AccountBalance[] }> {
  const from = clean(filters.from);
  const to = clean(filters.to);
  const asOf = clean(filters.asOf);

  switch (tab) {
    case 'overview':
      return {
        report: { tab, data: await fetchAccountingSummary({ from, to, asOf }) },
      };
    case 'trial-balance':
      return {
        report: { tab, data: await fetchTrialBalance(asOf) },
      };
    case 'profit-loss':
      return {
        report: { tab, data: await fetchProfitLoss({ from, to }) },
      };
    case 'balance-sheet':
      return {
        report: { tab, data: await fetchBalanceSheet(asOf) },
      };
    case 'journal': {
      const [accounts, data] = await Promise.all([
        fetchAccountingAccounts(),
        fetchJournalEntries({ from, to, sourceType: clean(filters.journalSource), limit: 1000 }),
      ]);
      return { report: { tab, data }, accounts };
    }
    case 'ledger': {
      const [accounts, data] = await Promise.all([
        fetchAccountingAccounts(),
        fetchLedger(filters.ledgerAccountId, { from, to }),
      ]);
      return { report: { tab, data }, accounts };
    }
    case 'cash-book': {
      const [accounts, data] = await Promise.all([
        fetchAccountingAccounts(),
        fetchCashBook({ accountId: filters.cashAccountId, from, to }),
      ]);
      return { report: { tab, data }, accounts };
    }
    case 'aging':
      return {
        report: { tab, data: await fetchAgingReport(filters.agingParty, asOf) },
      };
    case 'stock':
      return {
        report: { tab, data: await fetchStockValuation(asOf) },
      };
    case 'accounts':
      return {
        report: { tab, data: await fetchAccountingAccounts(asOf) },
      };
    case 'sales-register':
      return { report: { tab, data: await fetchSalesRegister({ from, to }) } };
    case 'purchase-register':
      return { report: { tab, data: await fetchPurchaseRegister({ from, to }) } };
    case 'vat-return':
      return { report: { tab, data: await fetchVatReturn(from ?? to ?? filters.asOf, to ?? from ?? filters.asOf) } };
    case 'notes':
      return {
        report: { tab, data: { sales: await fetchSalesRegister({ from, to }), purchases: await fetchPurchaseRegister({ from, to }) } },
      };
    case 'tds':
      return { report: { tab, data: await fetchTdsRegister({ from, to }) } };
    case 'tax-config':
      return { report: { tab, data: await fetchTdsSections(asOf) } };
  }
}
