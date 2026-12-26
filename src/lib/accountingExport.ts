import type {
  BalanceSheetReport,
  ProfitLossReport,
  StatementRow,
} from '../types/accounting';
import type { ReportState } from '../components/accounting/loadReport';
import { r2 } from '../components/accounting/shared';

export interface AccountingExportData {
  name: string;
  headers: string[];
  rows: (string | number)[][];
}

type Row = (string | number)[];

function statementRows(section: string, rows: StatementRow[]): Row[] {
  return rows.map((row) => [section, row.code, row.name, r2(row.amount)]);
}

function profitLossRows(pl: ProfitLossReport): Row[] {
  const cogs = pl.expenses.filter((row) => row.accountId === 'acc_5000');
  const opex = pl.expenses.filter((row) => row.accountId !== 'acc_5000');
  return [
    ...statementRows('Income', pl.income),
    ['Income', '', 'Total Income', r2(pl.totalIncome)],
    ...statementRows('Cost of Goods Sold', cogs),
    ['Cost of Goods Sold', '', 'Total COGS', r2(pl.totalCogs)],
    ['', '', 'Gross Profit', r2(pl.grossProfit)],
    ...statementRows('Operating Expenses', opex),
    ['Operating Expenses', '', 'Total Operating Expenses', r2(pl.totalOperatingExpenses)],
    ['', '', 'Net Profit', r2(pl.netProfit)],
  ];
}

function balanceSheetRows(bs: BalanceSheetReport): Row[] {
  return [
    ...statementRows('Assets', bs.assets),
    ['Assets', '', 'Total Assets', r2(bs.totalAssets)],
    ...statementRows('Liabilities', bs.liabilities),
    ['Liabilities', '', 'Total Liabilities', r2(bs.totalLiabilities)],
    ...statementRows('Equity', bs.equity),
    ['Equity', '', 'Total Equity', r2(bs.totalEquity)],
    ['', '', 'Total Liabilities & Equity', r2(bs.totalLiabilitiesAndEquity)],
    ['', '', 'Balanced', bs.balanced ? 'Yes' : 'No'],
  ];
}

/** Turns the active accounting report into a sheet name, headers and export rows. */
export function buildAccountingExport(report: ReportState): AccountingExportData {
  switch (report.tab) {
    case 'overview': {
      const s = report.data;
      const pl = s.profitLoss;
      const bs = s.balanceSheet;
      return {
        name: 'Accounting_Overview',
        headers: ['Metric', 'Value'],
        rows: [
          ['As of', s.asOf],
          ['Fiscal Year', s.fiscalYear],
          ['Cash in Hand (NRS)', r2(s.cashBalance)],
          ['Bank Balance (NRS)', r2(s.bankBalance)],
          ['Accounts Receivable (NRS)', r2(s.arBalance)],
          ['Unpaid Sales (NRS)', r2(s.unpaidSalesTotal)],
          ['Accounts Payable (NRS)', r2(s.apBalance)],
          ['Unpaid Purchases (NRS)', r2(s.unpaidPurchasesTotal)],
          ['Inventory — GL (NRS)', r2(s.glInventoryBalance)],
          ['Inventory — Stock Ledger (NRS)', r2(s.stockMoveValue)],
          ['Trial Balance Debits (NRS)', r2(s.trialBalance.totalDebit)],
          ['Trial Balance Credits (NRS)', r2(s.trialBalance.totalCredit)],
          ['Trial Balance Balanced', s.trialBalance.balanced ? 'Yes' : 'No'],
          ['Income — period (NRS)', r2(pl.totalIncome)],
          ['COGS — period (NRS)', r2(pl.totalCogs)],
          ['Operating Expenses — period (NRS)', r2(pl.totalOperatingExpenses)],
          ['Net Profit — period (NRS)', r2(pl.netProfit)],
          ['Total Assets (NRS)', r2(bs.totalAssets)],
          ['Total Liabilities (NRS)', r2(bs.totalLiabilities)],
          ['Total Equity (NRS)', r2(bs.totalEquity)],
          ['Balance Sheet Balanced', bs.balanced ? 'Yes' : 'No'],
          ['Journal Entries', s.journalCount],
          ['Stock Moves', s.stockMoveCount],
        ],
      };
    }
    case 'trial-balance': {
      const tb = report.data;
      const rows: Row[] = tb.rows.map((row) => [row.code, row.name, row.type, r2(row.debit), r2(row.credit)]);
      rows.push(['', 'TOTAL', '', r2(tb.totalDebit), r2(tb.totalCredit)]);
      return {
        name: 'Trial_Balance',
        headers: ['Code', 'Account', 'Type', 'Debit (NRS)', 'Credit (NRS)'],
        rows,
      };
    }
    case 'profit-loss':
      return {
        name: 'Profit_and_Loss',
        headers: ['Section', 'Code', 'Account', 'Amount (NRS)'],
        rows: profitLossRows(report.data),
      };
    case 'balance-sheet':
      return {
        name: 'Balance_Sheet',
        headers: ['Section', 'Code', 'Account', 'Amount (NRS)'],
        rows: balanceSheetRows(report.data),
      };
    case 'journal': {
      const rows: Row[] = [];
      for (const entry of report.data) {
        for (const line of entry.lines) {
          rows.push([
            entry.voucherNo,
            entry.dateAd,
            entry.dateBs,
            entry.entryType,
            entry.sourceType,
            line.accountCode,
            line.accountName,
            r2(line.debit),
            r2(line.credit),
            line.narration || entry.narration,
          ]);
        }
      }
      return {
        name: 'Journal',
        headers: [
          'Voucher', 'Date (AD)', 'Date (BS)', 'Entry Type', 'Source', 'Account Code', 'Account',
          'Debit (NRS)', 'Credit (NRS)', 'Narration',
        ],
        rows,
      };
    }
    case 'ledger':
    case 'cash-book': {
      const ledger = report.data;
      const rows: Row[] = [
        ['', '', '', '', 'Opening Balance', '', '', r2(ledger.openingBalance)],
        ...ledger.rows.map((row): Row => [
          row.dateAd, row.dateBs, row.voucherNo, row.entryType, row.narration + (row.sourceType ? ` [${row.sourceType}]` : ''),
          r2(row.debit), r2(row.credit), r2(row.balance),
        ]),
        ['', '', '', '', 'Closing Balance', '', '', r2(ledger.closingBalance)],
      ];
      return {
        name: report.tab === 'ledger' ? `Ledger_${ledger.account.code}` : `CashBook_${ledger.account.code}`,
        headers: ['Date (AD)', 'Date (BS)', 'Voucher', 'Type', 'Particulars', 'Debit (NRS)', 'Credit (NRS)', 'Balance (NRS)'],
        rows,
      };
    }
    case 'aging': {
      const aging = report.data;
      const rows: Row[] = aging.invoices.map((inv) => [
        inv.docNo, inv.date, inv.partyName, r2(inv.total), r2(inv.paid), r2(inv.due), inv.days, inv.bucket,
      ]);
      rows.push(['', '', 'TOTAL', '', '', r2(aging.total), '', '']);
      return {
        name: aging.partyType === 'customer' ? 'AR_Aging' : 'AP_Aging',
        headers: ['Doc No', 'Date', 'Party', 'Total (NRS)', 'Paid (NRS)', 'Due (NRS)', 'Days', 'Bucket'],
        rows,
      };
    }
    case 'stock': {
      const stock = report.data;
      const rows: Row[] = stock.rows.map((row) => [
        row.sku, row.productName, row.category, row.unit, r2(row.balanceQty), r2(row.avgCost),
        r2(row.balanceValue), r2(row.productStockQty),
      ]);
      rows.push(['', 'TOTAL', '', '', r2(stock.totalQty), '', r2(stock.totalValue), '']);
      rows.push(['', 'GL Inventory Balance', '', '', '', '', r2(stock.glInventoryBalance), '']);
      rows.push(['', 'Difference (GL - Stock Ledger)', '', '', '', '', r2(stock.delta), '']);
      return {
        name: 'Stock_Valuation',
        headers: ['SKU', 'Product', 'Category', 'Unit', 'Qty', 'Avg Cost (NRS)', 'Stock Value (NRS)', 'Product Stock Qty'],
        rows,
      };
    }
    case 'accounts': {
      const rows: Row[] = report.data.map((account) => [
        account.code, account.name, account.type, account.systemKey,
        r2(account.debitTotal), r2(account.creditTotal), r2(account.balance),
      ]);
      return {
        name: 'Chart_of_Accounts',
        headers: ['Code', 'Account', 'Type', 'System Key', 'Debit Total (NRS)', 'Credit Total (NRS)', 'Balance (NRS)'],
        rows,
      };
    }
    case 'sales-register':
    case 'purchase-register':
    case 'vat-return':
    case 'notes':
    case 'tds':
    case 'tax-config': {
      return {
        name: report.tab.replace('-', '_'),
        headers: ['Data'],
        rows: [['Phase 3 report — use the API or accounting table view']],
      };
    }
  }
}
