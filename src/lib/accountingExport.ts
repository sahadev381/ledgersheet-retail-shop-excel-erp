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
    case 'sales-register': {
      const d: any = report.data;
      const rows: Row[] = (d?.rows ?? []).map((r: any) => [
        r.id, r.invoiceNo ?? r.poNo ?? '', r.date, r.dateBs ?? '', r.customerName ?? r.supplierName ?? '', r.customerPan ?? r.supplierPan ?? '',
        r.taxableAmount ?? r.taxableSales ?? 0, r.vatAmount ?? r.inputVatEligible ?? 0, r.totalAmount ?? r.totalCost ?? 0,
      ]);
      rows.push(['', '', '', '', 'TOTAL', '', r2(d?.totals?.taxableSales ?? d?.totals?.taxablePurchases ?? 0), r2(d?.totals?.outputVat ?? d?.totals?.inputVatEligible ?? 0), r2(d?.totals?.totalSales ?? d?.totals?.totalPurchases ?? 0)]);
      return { name: 'Sales_Register', headers: ['ID', 'Invoice / Doc', 'Date AD', 'Date BS', 'Party', 'Party PAN', 'Taxable Amount (NRS)', 'VAT (NRS)', 'Total (NRS)'], rows };
    }
    case 'purchase-register': {
      const d: any = report.data;
      const rows: Row[] = (d?.rows ?? []).map((r: any) => [
        r.id, r.poNo ?? r.invoiceNo ?? '', r.date, r.dateBs ?? '', r.supplierName ?? r.customerName ?? '', r.supplierPan ?? r.customerPan ?? '',
        r.taxableAmount ?? r.taxablePurchases ?? 0, r.inputVatEligible ?? r.vatAmount ?? 0, r.totalCost ?? r.totalAmount ?? 0,
      ]);
      rows.push(['', '', '', '', 'TOTAL', '', r2(d?.totals?.taxablePurchases ?? 0), r2(d?.totals?.inputVatEligible ?? 0), r2(d?.totals?.totalPurchases ?? 0)]);
      return { name: 'Purchase_Register', headers: ['ID', 'Purchase Doc', 'Date AD', 'Date BS', 'Supplier', 'Supplier PAN', 'Taxable Amount (NRS)', 'Input VAT (NRS)', 'Total (NRS)'], rows };
    }
    case 'vat-return': {
      const d: any = report.data;
      const s = d?.sales ?? {};
      const p = d?.purchases ?? {};
      const cf = d?.carryForward ?? {};
      const gl = d?.gl ?? {};
      const rows: Row[] = [
        ['Period', d?.periodLabel ?? ''], ['Fiscal Year', d?.fiscalYear ?? ''],
        ['Taxable Sales', r2(s.taxableSales)], ['Zero-rated Sales', r2(s.zeroRatedSales)], ['Exempt Sales', r2(s.exemptSales)], ['Output VAT', r2(s.outputVat)],
        ['Credit Note Taxable', r2(s.creditNoteTaxable)], ['Credit Note VAT', r2(s.creditNoteVat)], ['Net Taxable Sales', r2(s.netTaxableSales)], ['Net Output VAT', r2(s.netOutputVat)],
        ['Taxable Purchases', r2(p.taxablePurchases)], ['Input VAT Eligible', r2(p.inputVatEligible)], ['Input VAT Ineligible', r2(p.inputVatIneligible)], ['Debit Note VAT', r2(p.debitNoteInputVat)], ['Net Input VAT', r2(p.netInputVat)],
        ['Opening Credit', r2(cf.openingCredit)], ['Opening Payable', r2(cf.openingPayable)], ['Credit Utilized', r2(cf.creditUtilized)], ['Closing Credit', r2(cf.closingCredit)],
        ['Net VAT Before Credit', r2(d?.netVatBeforeCredit)], ['Net VAT Payable', r2(d?.netVatPayable)], ['VAT Paid', r2(d?.vatPaid)],
        ['GL Output VAT Closing', r2(gl.outputVatClosing)], ['GL Input VAT Closing', r2(gl.inputVatClosing)], ['GL Net Liability Closing', r2(gl.netLiabilityClosing)], ['GL Ties', gl.tiesToGl ? 'Yes' : 'No'],
      ];
      return { name: 'VAT_Return', headers: ['Metric', 'Amount / Status'], rows };
    }
    case 'notes': {
      const d: any = report.data;
      const credit = d?.sales?.creditNoteTotals ?? d?.creditNoteTotals ?? {};
      const debit = d?.purchases?.debitNoteTotals ?? d?.debitNoteTotals ?? {};
      const rows: Row[] = [
        ['Credit Notes', r2(credit.count ?? 0), r2(credit.taxable ?? 0), r2(credit.vat ?? 0), r2(credit.total ?? 0)],
        ['Debit Notes', r2(debit.count ?? 0), r2(debit.taxable ?? 0), r2(debit.vat ?? 0), r2(debit.total ?? 0)],
      ];
      return { name: 'Tax_Credit_Debit_Notes', headers: ['Type', 'Count', 'Taxable Amount (NRS)', 'VAT (NRS)', 'Total (NRS)'], rows };
    }
    case 'tds': {
      const d: any = report.data;
      const rows: Row[] = (d?.rows ?? []).map((r: any) => [
        r.refNo, r.date, r.dateBs ?? '', r.category ?? '', r.description ?? '', r.vendorName ?? '', r.vendorPan ?? '', r.grossAmount ?? 0,
        r.tdsSection ?? '', r.tdsLabel ?? '', r.tdsRate ?? 0, r.tdsAmount ?? 0, r.netPaid ?? 0,
      ]);
      rows.push(['', '', '', '', '', 'TOTAL', '', r2(d?.totalGross ?? 0), '', '', '', r2(d?.totalTds ?? 0), r2(d?.totalNet ?? 0)]);
      return { name: 'TDS_Register', headers: ['Ref', 'Date AD', 'Date BS', 'Category', 'Description', 'Vendor', 'Vendor PAN', 'Gross (NRS)', 'TDS Section', 'TDS Label', 'Rate', 'TDS (NRS)', 'Net Paid (NRS)'], rows };
    }
    case 'tax-config': {
      const d: any = report.data;
      const sections = Array.isArray(d) ? d : (d?.sections ?? d?.rows ?? []);
      const rows: Row[] = sections.map((r: any) => [r.id, r.label, r.rate, r.payeeType ?? '', r.thresholdAmount ?? 0, r.effectiveFy ?? 0, r.isActive ? 'Yes' : 'No']);
      return { name: 'TDS_Sections', headers: ['Section ID', 'Label', 'Rate', 'Payee Type', 'Threshold (NRS)', 'Effective FY', 'Active'], rows };
    }
  }
}
