// Phase 2 accounting reports: journal book, ledger, trial balance, P&L,
// balance sheet, cash/bank book, AR/AP aging and stock valuation.
import { adToBs, BS_MONTHS, bsToAd, fiscalYearOf, fiscalYearStartBs } from '../src/lib/nepaliDate.ts';
import { todayIso } from '../src/types/erp.ts';
import { db, nowIso } from './db.ts';
import { accountIdFor, ensureLedgerReady, round2 } from './accountingRepo.ts';
import { HttpError } from './errors.ts';
import type {
  Account,
  AccountBalance,
  AccountType,
  AccountingSummary,
  AgingBucket,
  AgingInvoiceRow,
  AgingPartyRow,
  AgingReport,
  BalanceSheetReport,
  CashBookReport,
  JournalEntry,
  JournalLine,
  LedgerReport,
  LedgerRow,
  ProfitLossReport,
  StatementRow,
  StockValuationReport,
  StockValuationRow,
  TrialBalanceReport,
} from '../src/types/accounting.ts';

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns an ISO date when the input is a valid shape, otherwise null. */
export function dateParam(value: unknown): string | null {
  const s = String(value ?? '').trim();
  return ISO_RE.test(s) ? s : null;
}

function isDebitNormal(type: AccountType): boolean {
  return type === 'asset' || type === 'expense';
}

function naturalBalance(type: AccountType, debit: number, credit: number): number {
  return round2(isDebitNormal(type) ? debit - credit : credit - debit);
}

function fiscalYearStartAd(dateAd: string): string | null {
  const fy = fiscalYearStartBs(dateAd);
  if (!fy) return null;
  return bsToAd(`${fy}-04-01`) || null;
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86400000);
}

function agingBucket(days: number): AgingBucket {
  if (days <= 30) return '0-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

// ---- Accounts ----

interface AccountRow {
  id: string;
  owner_id: string;
  code: string;
  name: string;
  type: string;
  system_key: string;
  is_active: number;
}

function rowToAccount(row: AccountRow): Account {
  return {
    id: row.id,
    ownerId: row.owner_id,
    code: row.code,
    name: row.name,
    type: row.type as AccountType,
    systemKey: row.system_key,
    isActive: Boolean(row.is_active),
  };
}

function loadAccounts(uid: string): Account[] {
  const rows = db
    .prepare('SELECT * FROM accounts WHERE owner_id = ? ORDER BY code')
    .all(uid) as unknown as AccountRow[];
  return rows.map(rowToAccount);
}

interface Totals {
  debit: number;
  credit: number;
}

function lineTotals(
  uid: string,
  filter: { from?: string | null; to?: string | null } = {}
): Map<string, Totals> {
  const clauses = ['jl.owner_id = ?'];
  const args: (string | number)[] = [uid];
  if (filter.from) {
    clauses.push('je.date_ad >= ?');
    args.push(filter.from);
  }
  if (filter.to) {
    clauses.push('je.date_ad <= ?');
    args.push(filter.to);
  }
  const rows = db
    .prepare(
      `SELECT jl.account_id AS account_id,
              COALESCE(SUM(jl.debit), 0) AS debit,
              COALESCE(SUM(jl.credit), 0) AS credit
       FROM journal_lines jl
       JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
       WHERE ${clauses.join(' AND ')}
       GROUP BY jl.account_id`
    )
    .all(...args) as unknown as { account_id: string; debit: number; credit: number }[];
  const map = new Map<string, Totals>();
  for (const row of rows) {
    map.set(row.account_id, { debit: round2(row.debit), credit: round2(row.credit) });
  }
  return map;
}

export function listAccountBalances(uid: string, asOf?: string | null): AccountBalance[] {
  ensureLedgerReady(uid);
  const accounts = loadAccounts(uid);
  const totals = lineTotals(uid, { to: asOf ?? null });
  return accounts.map((account) => {
    const totalsForAccount = totals.get(account.id) ?? { debit: 0, credit: 0 };
    return {
      ...account,
      debitTotal: totalsForAccount.debit,
      creditTotal: totalsForAccount.credit,
      balance: naturalBalance(account.type, totalsForAccount.debit, totalsForAccount.credit),
    };
  });
}

export function getTrialBalanceReport(uid: string, asOf?: string | null): TrialBalanceReport {
  ensureLedgerReady(uid);
  const asOfDate = asOf ?? null;
  const accounts = loadAccounts(uid);
  const totals = lineTotals(uid, { to: asOfDate });
  const rows: TrialBalanceReport['rows'] = [];
  let totalDebit = 0;
  let totalCredit = 0;
  for (const account of accounts) {
    const totalsForAccount = totals.get(account.id);
    if (!totalsForAccount) continue;
    const net = round2(totalsForAccount.debit - totalsForAccount.credit);
    if (Math.abs(net) <= 0.005) continue;
    const debit = net > 0 ? net : 0;
    const credit = net < 0 ? round2(-net) : 0;
    totalDebit = round2(totalDebit + debit);
    totalCredit = round2(totalCredit + credit);
    rows.push({
      accountId: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
      systemKey: account.systemKey,
      debit,
      credit,
    });
  }
  return {
    asOf: asOfDate,
    rows,
    totalDebit,
    totalCredit,
    balanced: Math.abs(totalDebit - totalCredit) <= 0.005,
  };
}

// ---- Journal book ----

interface EntryRow {
  id: string;
  voucher_no: string;
  date_ad: string;
  date_bs: string;
  fiscal_year: number;
  entry_type: string;
  source_type: string;
  source_id: string;
  narration: string;
  is_reversal: number;
  reversal_of: string;
  reversed_by: string;
  created_at: string;
}

interface LineRow {
  entry_id: string;
  line_no: number;
  account_id: string;
  debit: number;
  credit: number;
  party_type: string;
  party_id: string;
  narration: string;
}

function buildJournalEntries(uid: string, entries: EntryRow[]): JournalEntry[] {
  if (entries.length === 0) return [];
  const placeholders = entries.map(() => '?').join(', ');
  const lines = db
    .prepare(
      `SELECT jl.entry_id, jl.line_no, jl.account_id, jl.debit, jl.credit,
              jl.party_type, jl.party_id, jl.narration,
              a.code AS account_code, a.name AS account_name, a.type AS account_type
       FROM journal_lines jl
       JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
       WHERE jl.owner_id = ? AND jl.entry_id IN (${placeholders})
       ORDER BY jl.entry_id, jl.line_no`
    )
    .all(uid, ...entries.map((entry) => entry.id)) as unknown as (LineRow & {
    account_code: string;
    account_name: string;
    account_type: string;
  })[];
  const byEntry = new Map<string, JournalLine[]>();
  for (const line of lines) {
    const list = byEntry.get(line.entry_id) ?? [];
    list.push({
      id: line.line_no,
      entryId: line.entry_id,
      lineNo: line.line_no,
      accountId: line.account_id,
      accountCode: line.account_code,
      accountName: line.account_name,
      accountType: line.account_type as AccountType,
      debit: round2(line.debit),
      credit: round2(line.credit),
      partyType: line.party_type,
      partyId: line.party_id,
      narration: line.narration,
    });
    byEntry.set(line.entry_id, list);
  }
  return entries.map((entry) => {
    const entryLines = byEntry.get(entry.id) ?? [];
    return {
      id: entry.id,
      voucherNo: entry.voucher_no,
      dateAd: entry.date_ad,
      dateBs: entry.date_bs || adToBs(entry.date_ad),
      fiscalYear: entry.fiscal_year,
      entryType: entry.entry_type,
      sourceType: entry.source_type,
      sourceId: entry.source_id,
      narration: entry.narration,
      isReversal: Boolean(entry.is_reversal),
      reversalOf: entry.reversal_of,
      reversedBy: entry.reversed_by,
      createdAt: entry.created_at,
      lines: entryLines,
      totalDebit: round2(entryLines.reduce((sum, line) => sum + line.debit, 0)),
      totalCredit: round2(entryLines.reduce((sum, line) => sum + line.credit, 0)),
    };
  });
}

export interface JournalFilter {
  from?: string | null;
  to?: string | null;
  accountId?: string | null;
  sourceType?: string | null;
  limit?: number;
}

export function getJournalReport(uid: string, filter: JournalFilter = {}): JournalEntry[] {
  ensureLedgerReady(uid);
  const clauses = ['je.owner_id = ?'];
  const args: (string | number)[] = [uid];
  if (filter.from) {
    clauses.push('je.date_ad >= ?');
    args.push(filter.from);
  }
  if (filter.to) {
    clauses.push('je.date_ad <= ?');
    args.push(filter.to);
  }
  if (filter.sourceType) {
    clauses.push('je.source_type = ?');
    args.push(filter.sourceType);
  }
  if (filter.accountId) {
    clauses.push(
      'je.id IN (SELECT entry_id FROM journal_lines WHERE owner_id = ? AND account_id = ?)'
    );
    args.push(uid, filter.accountId);
  }
  const limit = Math.max(1, Math.min(2000, Math.round(Number(filter.limit) || 500)));
  const entries = db
    .prepare(
      `SELECT je.* FROM journal_entries je
       WHERE ${clauses.join(' AND ')}
       ORDER BY je.date_ad, je.voucher_no
       LIMIT ${limit}`
    )
    .all(...args) as unknown as EntryRow[];
  return buildJournalEntries(uid, entries);
}

export function getJournalEntry(uid: string, entryId: string): JournalEntry {
  ensureLedgerReady(uid);
  const row = db
    .prepare('SELECT * FROM journal_entries WHERE owner_id = ? AND id = ?')
    .get(uid, entryId) as unknown as EntryRow | undefined;
  if (!row) throw new HttpError(404, 'Journal entry not found.');
  return buildJournalEntries(uid, [row])[0];
}

// ---- Ledger / cash book ----

export function getLedgerReport(
  uid: string,
  accountId: string,
  filter: { from?: string | null; to?: string | null } = {}
): LedgerReport {
  ensureLedgerReady(uid);
  const accountRow = db
    .prepare('SELECT * FROM accounts WHERE owner_id = ? AND id = ?')
    .get(uid, accountId) as unknown as AccountRow | undefined;
  if (!accountRow) throw new HttpError(404, 'Account not found.');
  const account = rowToAccount(accountRow);
  const sign = isDebitNormal(account.type) ? 1 : -1;

  let opening = 0;
  if (filter.from) {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit), 0) AS debit, COALESCE(SUM(jl.credit), 0) AS credit
         FROM journal_lines jl
         JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
         WHERE jl.owner_id = ? AND jl.account_id = ? AND je.date_ad < ?`
      )
      .get(uid, accountId, filter.from) as unknown as Totals;
    opening = round2(sign * (row.debit - row.credit));
  }

  const clauses = ['jl.owner_id = ?', 'jl.account_id = ?'];
  const args: (string | number)[] = [uid, accountId];
  if (filter.from) {
    clauses.push('je.date_ad >= ?');
    args.push(filter.from);
  }
  if (filter.to) {
    clauses.push('je.date_ad <= ?');
    args.push(filter.to);
  }
  const lines = db
    .prepare(
      `SELECT jl.entry_id, jl.line_no, jl.debit, jl.credit, jl.narration,
              je.voucher_no, je.date_ad, je.date_bs, je.entry_type, je.source_type, je.source_id,
              je.narration AS entry_narration
       FROM journal_lines jl
       JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY je.date_ad, je.voucher_no, jl.line_no`
    )
    .all(...args) as unknown as {
    entry_id: string;
    line_no: number;
    debit: number;
    credit: number;
    narration: string;
    voucher_no: string;
    date_ad: string;
    date_bs: string;
    entry_type: string;
    source_type: string;
    source_id: string;
    entry_narration: string;
  }[];

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const rows: LedgerRow[] = lines.map((line) => {
    const debit = round2(line.debit);
    const credit = round2(line.credit);
    totalDebit = round2(totalDebit + debit);
    totalCredit = round2(totalCredit + credit);
    running = round2(running + sign * (debit - credit));
    return {
      entryId: line.entry_id,
      voucherNo: line.voucher_no,
      dateAd: line.date_ad,
      dateBs: line.date_bs || adToBs(line.date_ad),
      entryType: line.entry_type,
      sourceType: line.source_type,
      sourceId: line.source_id,
      narration: line.narration || line.entry_narration,
      debit,
      credit,
      balance: running,
    };
  });

  return {
    account,
    from: filter.from ?? null,
    to: filter.to ?? null,
    openingBalance: opening,
    rows,
    closingBalance: running,
    totalDebit,
    totalCredit,
  };
}

export function getCashBookReport(
  uid: string,
  accountId: string | null,
  filter: { from?: string | null; to?: string | null } = {}
): CashBookReport {
  ensureLedgerReady(uid);
  const resolvedId = accountId || accountIdFor(uid, 'cash');
  const ledger = getLedgerReport(uid, resolvedId, filter);
  return {
    account: ledger.account,
    from: ledger.from,
    to: ledger.to,
    openingBalance: ledger.openingBalance,
    rows: ledger.rows,
    totalReceipts: ledger.totalDebit,
    totalPayments: ledger.totalCredit,
    closingBalance: ledger.closingBalance,
  };
}

// ---- Profit & loss / balance sheet ----

export function getProfitLossReport(
  uid: string,
  filter: { from?: string | null; to?: string | null } = {}
): ProfitLossReport {
  ensureLedgerReady(uid);
  const accounts = loadAccounts(uid);
  const totals = lineTotals(uid, { from: filter.from ?? null, to: filter.to ?? null });
  const income: StatementRow[] = [];
  const expenses: StatementRow[] = [];
  let totalIncome = 0;
  let totalCogs = 0;
  let totalOperatingExpenses = 0;

  for (const account of accounts) {
    if (account.type !== 'income' && account.type !== 'expense') continue;
    const totalsForAccount = totals.get(account.id);
    if (!totalsForAccount) continue;
    const amount =
      account.type === 'income'
        ? round2(totalsForAccount.credit - totalsForAccount.debit)
        : round2(totalsForAccount.debit - totalsForAccount.credit);
    if (Math.abs(amount) <= 0.005) continue;
    const row: StatementRow = {
      accountId: account.id,
      code: account.code,
      name: account.name,
      amount,
    };
    if (account.type === 'income') {
      income.push(row);
      totalIncome = round2(totalIncome + amount);
    } else {
      expenses.push(row);
      if (account.systemKey === 'cogs') totalCogs = round2(totalCogs + amount);
      else totalOperatingExpenses = round2(totalOperatingExpenses + amount);
    }
  }

  const totalExpenses = round2(totalCogs + totalOperatingExpenses);
  return {
    from: filter.from ?? null,
    to: filter.to ?? null,
    income,
    expenses,
    totalIncome,
    totalCogs,
    totalOperatingExpenses,
    totalExpenses,
    grossProfit: round2(totalIncome - totalCogs),
    netProfit: round2(totalIncome - totalExpenses),
  };
}

export function getBalanceSheetReport(
  uid: string,
  asOf?: string | null
): BalanceSheetReport {
  ensureLedgerReady(uid);
  const asOfDate = asOf ?? null;
  const accounts = loadAccounts(uid);
  const totals = lineTotals(uid, { to: asOfDate });
  const assets: StatementRow[] = [];
  const liabilities: StatementRow[] = [];
  const equity: StatementRow[] = [];
  let totalAssets = 0;
  let totalLiabilities = 0;
  let totalEquityAccounts = 0;

  for (const account of accounts) {
    const totalsForAccount = totals.get(account.id);
    if (!totalsForAccount) continue;
    const amount = naturalBalance(account.type, totalsForAccount.debit, totalsForAccount.credit);
    if (Math.abs(amount) <= 0.005) continue;
    const row: StatementRow = {
      accountId: account.id,
      code: account.code,
      name: account.name,
      amount,
    };
    if (account.type === 'asset') {
      assets.push(row);
      totalAssets = round2(totalAssets + amount);
    } else if (account.type === 'liability') {
      liabilities.push(row);
      totalLiabilities = round2(totalLiabilities + amount);
    } else if (account.type === 'equity') {
      equity.push(row);
      totalEquityAccounts = round2(totalEquityAccounts + amount);
    }
  }

  const profitLoss = getProfitLossReport(uid, { to: asOfDate });
  const currentEarnings = profitLoss.netProfit;
  if (Math.abs(currentEarnings) > 0.005) {
    equity.push({
      accountId: '',
      code: '',
      name: 'Current Earnings (unclosed)',
      amount: currentEarnings,
    });
  }
  const totalEquity = round2(totalEquityAccounts + currentEarnings);

  return {
    asOf: asOfDate,
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    currentEarnings,
    totalLiabilitiesAndEquity: round2(totalLiabilities + totalEquity),
    balanced: Math.abs(totalAssets - (totalLiabilities + totalEquity)) <= 0.005,
  };
}

export function getCashFlowReport(
  uid: string,
  filter: { from?: string | null; to?: string | null } = {}
) {
  ensureLedgerReady(uid);
  const to = filter.to ?? todayIso();
  const from = filter.from ?? fiscalYearStartAd(to) ?? to;
  const dayBefore = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    if (!Number.isFinite(d.getTime())) return iso;
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };
  const openingAsOf = dayBefore(from);

  const balanceAt = (systemKeys: string[], asOf: string, before = false): number => {
    if (!systemKeys.length) return 0;
    const placeholders = systemKeys.map(() => '?').join(',');
    const row = db.prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
       FROM journal_lines jl
       JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
       JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
       WHERE jl.owner_id = ? AND a.system_key IN (${placeholders}) AND je.date_ad ${before ? '<' : '<='} ?`
    ).get(uid, ...systemKeys, asOf) as { bal: number };
    return round2(Number(row.bal) || 0);
  };
  const change = (keys: string[]) => round2(balanceAt(keys, to) - balanceAt(keys, openingAsOf, true));

  const pl = getProfitLossReport(uid, { from, to });
  const depreciationRow = db.prepare(
    `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS amt
     FROM journal_lines jl JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
     JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
     WHERE jl.owner_id = ? AND a.system_key = 'exp_depreciation' AND je.date_ad >= ? AND je.date_ad <= ?`
  ).get(uid, from, to) as { amt: number };
  const depreciation = round2(Number(depreciationRow.amt) || 0);

  const cashKeys = ['cash', 'bank', 'card_clearing', 'wallet_clearing'];
  const openingCash = balanceAt(cashKeys, openingAsOf, true);
  const closingCash = balanceAt(cashKeys, to);
  const netCashChange = round2(closingCash - openingCash);

  const workingCapital = [
    { label: 'Accounts receivable', amount: round2(-change(['ar'])) },
    { label: 'Inventory', amount: round2(-change(['inventory'])) },
    { label: 'Input VAT receivable', amount: round2(-change(['input_vat'])) },
    { label: 'TDS receivable', amount: round2(-change(['tds_receivable'])) },
    { label: 'Accounts payable', amount: change(['ap']) },
    { label: 'Output VAT payable', amount: change(['output_vat']) },
    { label: 'TDS payable', amount: change(['tds_payable']) },
    { label: 'Accrued expenses', amount: change(['accrued_expenses']) },
  ];
  const operating = round2(pl.netProfit + depreciation + workingCapital.reduce((s, r) => s + r.amount, 0));

  const fixedAssetChange = change(['fixed_assets']);
  const investing = round2(-fixedAssetChange);
  const financing = round2(change(['loans']) + change(['capital']) + balanceAt(['drawings'], to) * -1 - balanceAt(['drawings'], openingAsOf, true) * -1);
  const other = round2(netCashChange - operating - investing - financing);

  return {
    from,
    to,
    fiscalYear: fiscalYearOf(from),
    openingCash,
    closingCash,
    netCashChange,
    operating: {
      netProfit: pl.netProfit,
      depreciation,
      workingCapital,
      total: operating,
    },
    investing: [
      { label: 'Fixed assets purchased / (sold)', amount: investing },
      ...(Math.abs(other) > 0.005 ? [{ label: 'Other investing/financing adjustments', amount: other }] : []),
    ],
    investingTotal: round2(investing + other),
    financing: [
      { label: 'Loans', amount: change(['loans']) },
      { label: "Owner's capital", amount: change(['capital']) },
      { label: 'Drawings', amount: round2(-change(['drawings'])) },
    ],
    financingTotal: financing,
    balanced: Math.abs(round2(operating + investing + other + financing) - netCashChange) <= 0.005,
  };
}

// ---- AR / AP aging ----

export function getAgingReport(
  uid: string,
  partyType: 'customer' | 'supplier',
  asOf?: string | null
): AgingReport {
  ensureLedgerReady(uid);
  const asOfDate = asOf ?? todayIso();
  const invoices: AgingInvoiceRow[] = [];
  const parties = new Map<string, AgingPartyRow>();
  const bucketTotals: Record<AgingBucket, number> = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  let total = 0;

  if (partyType === 'customer') {
    const rows = db
      .prepare(
        `SELECT id, invoice_no, date, customer_name, total_amount, paid_amount, due_amount
         FROM sales
         WHERE owner_id = ? AND status <> 'Voided' AND due_amount > 0.005 AND date <= ?
         ORDER BY date, invoice_no`
      )
      .all(uid, asOfDate) as unknown as {
      id: string;
      invoice_no: string;
      date: string;
      customer_name: string;
      total_amount: number;
      paid_amount: number;
      due_amount: number;
    }[];
    for (const row of rows) {
      const days = Math.max(0, daysBetween(row.date, asOfDate));
      const bucket = agingBucket(days);
      const due = round2(row.due_amount);
      invoices.push({
        id: row.id,
        docNo: row.invoice_no,
        date: row.date,
        partyName: row.customer_name,
        total: round2(row.total_amount),
        paid: round2(row.paid_amount),
        due,
        days,
        bucket,
      });
      total = round2(total + due);
      bucketTotals[bucket] = round2(bucketTotals[bucket] + due);
      const party = parties.get(row.customer_name) ?? {
        partyName: row.customer_name,
        total: 0,
        buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 },
        invoiceCount: 0,
      };
      party.total = round2(party.total + due);
      party.buckets[bucket] = round2(party.buckets[bucket] + due);
      party.invoiceCount += 1;
      parties.set(row.customer_name, party);
    }
  } else {
    const rows = db
      .prepare(
        `SELECT id, po_no, date, supplier_name, total_cost, paid_amount, due_amount
         FROM purchases
         WHERE owner_id = ? AND status = 'Received' AND due_amount > 0.005 AND date <= ?
         ORDER BY date, po_no`
      )
      .all(uid, asOfDate) as unknown as {
      id: string;
      po_no: string;
      date: string;
      supplier_name: string;
      total_cost: number;
      paid_amount: number;
      due_amount: number;
    }[];
    for (const row of rows) {
      const days = Math.max(0, daysBetween(row.date, asOfDate));
      const bucket = agingBucket(days);
      const due = round2(row.due_amount);
      invoices.push({
        id: row.id,
        docNo: row.po_no,
        date: row.date,
        partyName: row.supplier_name,
        total: round2(row.total_cost),
        paid: round2(row.paid_amount),
        due,
        days,
        bucket,
      });
      total = round2(total + due);
      bucketTotals[bucket] = round2(bucketTotals[bucket] + due);
      const party = parties.get(row.supplier_name) ?? {
        partyName: row.supplier_name,
        total: 0,
        buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 },
        invoiceCount: 0,
      };
      party.total = round2(party.total + due);
      party.buckets[bucket] = round2(party.buckets[bucket] + due);
      party.invoiceCount += 1;
      parties.set(row.supplier_name, party);
    }
  }

  const totals = lineTotals(uid, { to: asOfDate });
  const accountId = accountIdFor(uid, partyType === 'customer' ? 'ar' : 'ap');
  const account = db
    .prepare('SELECT type FROM accounts WHERE owner_id = ? AND id = ?')
    .get(uid, accountId) as unknown as { type: string } | undefined;
  const totalsForAccount = totals.get(accountId) ?? { debit: 0, credit: 0 };
  const controlAccountBalance = naturalBalance(
    (account?.type ?? 'asset') as AccountType,
    totalsForAccount.debit,
    totalsForAccount.credit
  );

  return {
    partyType,
    asOf: asOfDate,
    controlAccountBalance,
    invoices,
    parties: [...parties.values()].sort((a, b) => b.total - a.total),
    buckets: bucketTotals,
    total,
  };
}

// ---- Stock valuation ----

export function getStockValuationReport(uid: string, asOf?: string | null): StockValuationReport {
  ensureLedgerReady(uid);
  const asOfDate = asOf ?? null;
  const products = db
    .prepare('SELECT id, sku, name, category, unit, stock_qty FROM products WHERE owner_id = ? ORDER BY sku')
    .all(uid) as unknown as {
    id: string;
    sku: string;
    name: string;
    category: string;
    unit: string;
    stock_qty: number;
  }[];
  const moveClauses = ['owner_id = ?'];
  const args: (string | number)[] = [uid];
  if (asOfDate) {
    moveClauses.push('date_ad <= ?');
    args.push(asOfDate);
  }
  const moves = db
    .prepare(
      `SELECT product_id,
              COALESCE(SUM(CASE WHEN direction = 'in' THEN qty ELSE -qty END), 0) AS qty,
              COALESCE(SUM(CASE WHEN direction = 'in' THEN value ELSE -value END), 0) AS value
       FROM stock_moves WHERE ${moveClauses.join(' AND ')} GROUP BY product_id`
    )
    .all(...args) as unknown as { product_id: string; qty: number; value: number }[];
  const byProduct = new Map(moves.map((move) => [move.product_id, move]));

  const rows: StockValuationRow[] = [];
  let totalQty = 0;
  let totalValue = 0;
  for (const product of products) {
    const move = byProduct.get(product.id);
    const balanceQty = round2(move?.qty ?? 0);
    const balanceValue = round2(move?.value ?? 0);
    if (Math.abs(balanceQty) <= 0.005 && Math.abs(balanceValue) <= 0.005 && !Number(product.stock_qty)) continue;
    rows.push({
      productId: product.id,
      sku: product.sku,
      productName: product.name,
      category: product.category,
      unit: product.unit,
      balanceQty,
      balanceValue,
      avgCost: balanceQty > 0 ? round2(balanceValue / balanceQty) : 0,
      productStockQty: round2(product.stock_qty),
    });
    totalQty = round2(totalQty + balanceQty);
    totalValue = round2(totalValue + balanceValue);
  }

  const totals = lineTotals(uid, { to: asOfDate });
  const inventoryId = accountIdFor(uid, 'inventory');
  const inventoryTotals = totals.get(inventoryId) ?? { debit: 0, credit: 0 };
  const glInventoryBalance = round2(inventoryTotals.debit - inventoryTotals.credit);

  return {
    asOf: asOfDate,
    rows,
    totalQty,
    totalValue,
    glInventoryBalance,
    delta: round2(glInventoryBalance - totalValue),
  };
}

// ---- Summary (overview tab + invariant checks) ----

export function getAccountingSummary(
  uid: string,
  filter: { from?: string | null; to?: string | null; asOf?: string | null } = {}
): AccountingSummary {
  ensureLedgerReady(uid);
  const asOf = filter.asOf ?? todayIso();
  const to = filter.to ?? asOf;
  const from = filter.from ?? fiscalYearStartAd(asOf);

  const accounts = listAccountBalances(uid, asOf);
  const trialBalance = getTrialBalanceReport(uid, asOf);
  const profitLoss = getProfitLossReport(uid, { from, to });
  const balanceSheet = getBalanceSheetReport(uid, asOf);
  const stock = getStockValuationReport(uid, asOf);
  const totals = lineTotals(uid, { to: asOf });

  const balanceOf = (systemKey: string): number => {
    const accountId = accountIdFor(uid, systemKey);
    const account = accounts.find((row) => row.id === accountId);
    return account?.balance ?? 0;
  };

  const unpaidSales = db
    .prepare(
      `SELECT COALESCE(SUM(due_amount), 0) AS due FROM sales
       WHERE owner_id = ? AND status <> 'Voided' AND due_amount > 0.005 AND date <= ?`
    )
    .get(uid, asOf) as unknown as { due: number };
  const unpaidPurchases = db
    .prepare(
      `SELECT COALESCE(SUM(due_amount), 0) AS due FROM purchases
       WHERE owner_id = ? AND status = 'Received' AND due_amount > 0.005 AND date <= ?`
    )
    .get(uid, asOf) as unknown as { due: number };
  const journalCount = db
    .prepare('SELECT COUNT(*) AS count FROM journal_entries WHERE owner_id = ?')
    .get(uid) as unknown as { count: number };
  const stockMoveCount = db
    .prepare('SELECT COUNT(*) AS count FROM stock_moves WHERE owner_id = ?')
    .get(uid) as unknown as { count: number };
  void totals;

  return {
    asOf,
    from,
    to,
    accounts,
    trialBalance,
    profitLoss,
    balanceSheet,
    inventoryValue: stock.totalValue,
    glInventoryBalance: stock.glInventoryBalance,
    stockMoveValue: stock.totalValue,
    arBalance: balanceOf('ar'),
    unpaidSalesTotal: round2(unpaidSales.due),
    apBalance: balanceOf('ap'),
    unpaidPurchasesTotal: round2(unpaidPurchases.due),
    cashBalance: balanceOf('cash'),
    bankBalance: balanceOf('bank'),
    journalCount: journalCount.count,
    stockMoveCount: stockMoveCount.count,
    fiscalYear: fiscalYearOf(asOf),
  };
}

// ---- Phase 3: VAT registers, VAT worksheet and TDS register ----

export function getSalesRegisterReport(uid: string, filter: { from?: string | null; to?: string | null } = {}) {
  ensureLedgerReady(uid);
  const clauses = ['owner_id = ?'];
  const args: (string | number)[] = [uid];
  if (filter.from) { clauses.push('date >= ?'); args.push(filter.from); }
  if (filter.to) { clauses.push('date <= ?'); args.push(filter.to); }
  const rows = db.prepare(
    `SELECT * FROM sales WHERE ${clauses.join(' AND ')} ORDER BY date, invoice_no`
  ).all(...args) as unknown as Array<any>;
  const creditNotes = db.prepare(
    `SELECT * FROM credit_notes WHERE owner_id = ? AND date >= COALESCE(?, date) AND date <= COALESCE(?, date) ORDER BY date, note_no`
  ).all(uid, filter.from ?? null, filter.to ?? null) as unknown as Array<any>;
  let taxableSales = 0;
  let zeroRatedSales = 0;
  let exemptSales = 0;
  let outputVat = 0;
  let grossTotal = 0;
  const mapped = rows.map((r) => {
    const taxable = round2(Number(r.taxable_amount ?? Math.max(0, r.total_amount - r.tax_amount)));
    const vat = round2(Number(r.tax_amount) || 0);
    const treatment = r.tax_treatment || 'taxable';
    if (r.status !== 'Voided') {
      if (treatment === 'zero_rated') zeroRatedSales = round2(zeroRatedSales + taxable);
      else if (treatment === 'exempt') exemptSales = round2(exemptSales + taxable);
      else taxableSales = round2(taxableSales + taxable);
      outputVat = round2(outputVat + vat);
      grossTotal = round2(grossTotal + r.total_amount);
    }
    return {
      id: r.id, invoiceNo: r.invoice_no, date: r.date, dateBs: r.date_bs,
      customerName: r.customer_name, buyerPan: r.buyer_pan, buyerAddress: r.buyer_address,
      sku: r.sku, productName: r.product_name, qty: r.qty, unitPrice: r.unit_price,
      discount: r.discount, taxTreatment: treatment, vatRate: r.vat_rate,
      vatInclusive: Boolean(r.vat_inclusive), taxableAmount: taxable, vatAmount: vat,
      totalAmount: r.total_amount, paymentMethod: r.payment_method, status: r.status,
      creditedAmount: round2(Number(r.credited_amount) || 0),
    };
  });
  const cn = creditNotes.map((r) => ({
    id: r.id, noteNo: r.note_no, date: r.date, dateBs: r.date_bs, saleId: r.sale_id,
    originalInvoiceNo: r.original_invoice_no, customerName: r.customer_name, productId: r.product_id,
    sku: r.sku, productName: r.product_name, qty: r.qty, taxTreatment: r.tax_treatment,
    vatRate: r.vat_rate, taxableAmount: r.taxable_amount, vatAmount: r.vat_amount,
    totalAmount: r.total_amount, cogsAmount: r.cogs_amount, reason: r.reason,
    refundAmount: r.refund_amount, createdAt: r.created_at,
  }));
  return {
    from: filter.from ?? null, to: filter.to ?? null, rows: mapped,
    totals: { count: mapped.filter((r) => r.status !== 'Voided').length, taxableSales, zeroRatedSales, exemptSales, outputVat, grossTotal },
    creditNotes: cn,
    creditNoteTotals: {
      count: cn.length,
      taxable: round2(cn.reduce((s, r) => s + r.taxableAmount, 0)),
      vat: round2(cn.reduce((s, r) => s + r.vatAmount, 0)),
      total: round2(cn.reduce((s, r) => s + r.totalAmount, 0)),
    },
  };
}

export function getPurchaseRegisterReport(uid: string, filter: { from?: string | null; to?: string | null } = {}) {
  ensureLedgerReady(uid);
  const clauses = ['owner_id = ?'];
  const args: (string | number)[] = [uid];
  if (filter.from) { clauses.push('date >= ?'); args.push(filter.from); }
  if (filter.to) { clauses.push('date <= ?'); args.push(filter.to); }
  const rows = db.prepare(
    `SELECT * FROM purchases WHERE ${clauses.join(' AND ')} ORDER BY date, po_no`
  ).all(...args) as unknown as Array<any>;
  const dn = db.prepare(
    `SELECT * FROM debit_notes WHERE owner_id = ? AND date >= COALESCE(?, date) AND date <= COALESCE(?, date) ORDER BY date, note_no`
  ).all(uid, filter.from ?? null, filter.to ?? null) as unknown as Array<any>;
  let taxablePurchases = 0;
  let inputEligible = 0;
  let inputIneligible = 0;
  let grossTotal = 0;
  const mapped = rows.map((r) => {
    if (r.status === 'Received') {
      const taxable = round2(Number(r.taxable_amount ?? Math.max(0, r.total_cost - r.vat_amount)));
      const vat = round2(Number(r.vat_amount) || 0);
      taxablePurchases = round2(taxablePurchases + taxable);
      if (r.input_credit_eligible) inputEligible = round2(inputEligible + vat);
      else inputIneligible = round2(inputIneligible + vat);
      grossTotal = round2(grossTotal + r.total_cost);
    }
    return {
      id: r.id, poNo: r.po_no, date: r.date, dateBs: r.date_bs,
      supplierName: r.supplier_name, supplierPan: r.supplier_pan,
      supplierInvoiceNo: r.supplier_invoice_no, supplierInvoiceDate: r.supplier_invoice_date,
      sku: r.sku, productName: r.product_name, qty: r.qty, unitCost: r.unit_cost,
      taxTreatment: r.tax_treatment || 'taxable', vatRate: r.vat_rate,
      vatInclusive: Boolean(r.vat_inclusive),
      taxableAmount: round2(Number(r.taxable_amount ?? Math.max(0, r.total_cost - r.vat_amount))),
      vatAmount: round2(Number(r.vat_amount) || 0), inputCreditEligible: Boolean(r.input_credit_eligible),
      totalCost: r.total_cost, status: r.status, paymentStatus: r.payment_status,
      debitedAmount: round2(Number(r.debited_amount) || 0),
    };
  });
  const debitNotes = dn.map((r) => ({
    id: r.id, noteNo: r.note_no, date: r.date, dateBs: r.date_bs, purchaseId: r.purchase_id,
    originalPoNo: r.original_po_no, supplierName: r.supplier_name, productId: r.product_id,
    sku: r.sku, productName: r.product_name, qty: r.qty, taxTreatment: r.tax_treatment,
    vatRate: r.vat_rate, taxableAmount: r.taxable_amount, vatAmount: r.vat_amount,
    totalAmount: r.total_amount, inventoryAmount: r.inventory_amount,
    inputCreditEligible: Boolean(r.input_credit_eligible), reason: r.reason,
    refundAmount: r.refund_amount, createdAt: r.created_at,
  }));
  return {
    from: filter.from ?? null, to: filter.to ?? null, rows: mapped,
    totals: { count: mapped.filter((r) => r.status === 'Received').length, taxablePurchases, inputVatEligible: inputEligible, inputVatIneligible: inputIneligible, grossTotal },
    debitNotes,
    debitNoteTotals: {
      count: debitNotes.length,
      taxable: round2(debitNotes.reduce((s, r) => s + r.taxableAmount, 0)),
      vat: round2(debitNotes.reduce((s, r) => s + r.vatAmount, 0)),
      total: round2(debitNotes.reduce((s, r) => s + r.totalAmount, 0)),
    },
  };
}

export function getVatReturnReport(uid: string, filter: { from: string; to: string; periodType?: string }) {
  ensureLedgerReady(uid);
  const sales = getSalesRegisterReport(uid, { from: filter.from, to: filter.to });
  const purchases = getPurchaseRegisterReport(uid, { from: filter.from, to: filter.to });
  const credit = sales.creditNoteTotals;
  const debit = purchases.debitNoteTotals;
  const netOutputVat = round2(sales.totals.outputVat - credit.vat);
  const netInputVat = round2(purchases.totals.inputVatEligible - debit.vat);
  const netBeforeCredit = round2(netOutputVat - netInputVat);

  let openingCredit = 0;
  let openingPayable = 0;
  if (filter.from) {
    const priorOutput = db.prepare(
      `SELECT COALESCE(SUM(jl.credit - jl.debit), 0) AS balance
       FROM journal_lines jl JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
       JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
       WHERE jl.owner_id = ? AND a.system_key = 'output_vat' AND je.date_ad < ?`
    ).get(uid, filter.from) as unknown as { balance: number };
    const priorInput = db.prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS balance
       FROM journal_lines jl JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
       JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
       WHERE jl.owner_id = ? AND a.system_key = 'input_vat' AND je.date_ad < ?`
    ).get(uid, filter.from) as unknown as { balance: number };
    openingPayable = round2(Math.max(0, priorOutput.balance - priorInput.balance));
    openingCredit = round2(Math.max(0, priorInput.balance - priorOutput.balance));
  }
  const creditUtilized = round2(netBeforeCredit > 0 ? Math.min(openingCredit, netBeforeCredit) : 0);
  const netVatPayable = round2(Math.max(0, netBeforeCredit - creditUtilized));
  const closingCredit = round2(Math.max(0, netBeforeCredit < 0 ? -netBeforeCredit : openingCredit - creditUtilized));

  const vatPaid = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS amount FROM tax_payments
     WHERE owner_id = ? AND kind = 'vat' AND date_ad >= ? AND date_ad <= ?`
  ).get(uid, filter.from, filter.to) as unknown as { amount: number };

  const accountBalance = (systemKey: string, asOf: string, debitNormal = false): number => {
    const row = db.prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS balance
       FROM journal_lines jl JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
       JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
       WHERE jl.owner_id = ? AND a.system_key = ? AND je.date_ad <= ?`
    ).get(uid, systemKey, asOf) as unknown as { balance: number };
    return round2(debitNormal ? row.balance : -row.balance);
  };
  const outputClosingRaw = accountBalance('output_vat', filter.to, false);
  const inputClosing = accountBalance('input_vat', filter.to, true);
  const outputDiff = round2(outputClosingRaw - netOutputVat);
  const inputDiff = round2(inputClosing - netInputVat);

  const bsStart = adToBs(filter.from);
  const bsEnd = adToBs(filter.to);
  const periodLabel = bsStart && bsEnd ? `${bsStart} to ${bsEnd}` : `${filter.from} to ${filter.to}`;
  const bsMonth = bsStart ? Number(bsStart.slice(5, 7)) : 0;
  const bsYear = bsStart ? Number(bsStart.slice(0, 4)) : 0;
  return {
    fiscalYear: fiscalYearOf(filter.from), periodType: filter.periodType === 'quarterly' ? 'quarterly' : 'monthly',
    periodLabel, bsYear, bsMonth, from: filter.from, to: filter.to,
    sales: {
      taxableSales: sales.totals.taxableSales, zeroRatedSales: sales.totals.zeroRatedSales,
      exemptSales: sales.totals.exemptSales, totalSales: round2(sales.totals.taxableSales + sales.totals.zeroRatedSales + sales.totals.exemptSales),
      outputVat: sales.totals.outputVat, creditNoteTaxable: credit.taxable,
      creditNoteVat: credit.vat, netTaxableSales: round2(sales.totals.taxableSales - credit.taxable),
      netOutputVat, invoiceCount: sales.totals.count, creditNoteCount: credit.count,
    },
    purchases: {
      taxablePurchases: purchases.totals.taxablePurchases,
      inputVatEligible: purchases.totals.inputVatEligible,
      inputVatIneligible: purchases.totals.inputVatIneligible,
      debitNoteTaxable: debit.taxable, debitNoteInputVat: debit.vat,
      netInputVat, purchaseCount: purchases.totals.count, debitNoteCount: debit.count,
    },
    carryForward: { openingCredit, creditUtilized, closingCredit, openingPayable },
    netVatBeforeCredit: netBeforeCredit, netVatPayable,
    vatPaid: round2(vatPaid.amount),
    gl: {
      outputVatOpening: 0, outputVatMovement: netOutputVat, outputVatClosing: outputClosingRaw,
      inputVatOpening: 0, inputVatMovement: netInputVat, inputVatClosing: inputClosing,
      netLiabilityOpening: openingPayable, netLiabilityClosing: round2(outputClosingRaw - inputClosing),
      outputDifference: outputDiff, inputDifference: inputDiff,
      tiesToGl: Math.abs(outputDiff) < 0.005 && Math.abs(inputDiff) < 0.005,
    },
  };
}

export function getFilingCalendar(uid: string, fyStart?: number) {
  ensureLedgerReady(uid);
  const fy = fyStart && Number.isFinite(fyStart) ? Math.round(fyStart) : (fiscalYearStartBs(todayIso()) || 2083);
  const order = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
  const filedRows = db.prepare('SELECT period_bs, tax_type, filed_at FROM tax_filings WHERE owner_id = ?').all(uid) as unknown as Array<{ period_bs: string; tax_type: string; filed_at: string }>;
  const filed = new Map(filedRows.map((r) => [`${r.period_bs}:${r.tax_type}`, r.filed_at]));
  const today = todayIso();
  const pad = (n: number) => String(n).padStart(2, '0');
  const rows: Array<Record<string, unknown>> = [];

  for (let idx = 0; idx < order.length; idx += 1) {
    const bsMonth = order[idx];
    const bsYear = bsMonth <= 3 ? fy + 1 : fy;
    const periodBs = `${bsYear}-${pad(bsMonth)}`;
    const nextMonth = order[idx + 1] ?? 4;
    const nextYear = idx === order.length - 1 ? fy + 1 : (nextMonth <= 3 ? fy + 1 : fy);
    const from = bsToAd(`${periodBs}-01`);
    const nextStart = bsToAd(`${nextYear}-${pad(nextMonth)}-01`);
    if (!from || !nextStart) continue;
    const nextDate = new Date(`${nextStart}T00:00:00Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() - 1);
    const to = nextDate.toISOString().slice(0, 10);
    const dueBs = `${nextYear}-${pad(nextMonth)}-25`;
    const dueAd = bsToAd(dueBs) || '';
    const label = `${BS_MONTHS[bsMonth - 1]} ${bsYear}`;
    const vat = getVatReturnReport(uid, { from, to, periodType: 'monthly' });
    const tds = getTdsRegisterReport(uid, { from, to });

    const addRow = (taxType: string, amount: number, extra: Record<string, unknown>) => {
      const key = `${periodBs}:${taxType}`;
      const filedAt = filed.get(key) || '';
      const status = filedAt ? 'Filed' : Math.abs(amount) <= 0.005 ? 'Nil' : dueAd && dueAd < today ? 'Overdue' : 'Due';
      rows.push({
        id: key, periodBs, label, taxType, dueBs, dueAd, amount: round2(amount), status, filedAt,
        ...extra,
      });
    };
    addRow('VAT', vat.netVatPayable, { outputVat: vat.sales.netOutputVat, inputVat: vat.purchases.netInputVat });
    addRow('TDS', tds.totalTds, { withheld: tds.totalTds, payableBalance: tds.payable.balance });
  }

  return { fiscalYear: `${fy}/${String(fy + 1).slice(2)}`, fyStart: fy, rows };
}

export function markTaxFiled(uid: string, periodBs: string, taxType: string, filedBy = '') {
  ensureLedgerReady(uid);
  const period = String(periodBs || '').trim();
  const type = String(taxType || '').trim().toUpperCase();
  if (!/^\d{4}-\d{2}$/.test(period) || !['VAT', 'TDS'].includes(type)) {
    throw new HttpError(400, 'Valid periodBs (YYYY-MM) and taxType (VAT/TDS) are required.');
  }
  const cal = getFilingCalendar(uid);
  const row = cal.rows.find((r) => r.periodBs === period && r.taxType === type) as { dueAd?: string } | undefined;
  const dueAd = String(row?.dueAd ?? '');
  db.prepare(
    `INSERT INTO tax_filings (owner_id, period_bs, tax_type, due_date_ad, filed_at, filed_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, period_bs, tax_type) DO UPDATE SET due_date_ad=excluded.due_date_ad, filed_at=excluded.filed_at, filed_by=excluded.filed_by`
  ).run(uid, period, type, dueAd, nowIso(), filedBy);
  return { ok: true, periodBs: period, taxType: type, filedAt: nowIso(), dueAd };
}

export function listFiscalLocks(uid: string) {
  ensureLedgerReady(uid);
  const rows = db.prepare('SELECT fiscal_year, locked_at, locked_by FROM fiscal_year_locks WHERE owner_id = ? ORDER BY fiscal_year DESC').all(uid) as unknown as Array<{ fiscal_year: number; locked_at: string; locked_by: string }>;
  return rows.map((r) => ({ fiscalYear: r.fiscal_year, lockedAt: r.locked_at, lockedBy: r.locked_by }));
}

export function setFiscalLock(uid: string, fiscalYear: number, locked: boolean, lockedBy = '') {
  ensureLedgerReady(uid);
  const fy = Math.round(Number(fiscalYear));
  if (!fy || fy < 2000 || fy > 2100) throw new HttpError(400, 'Valid fiscal year start (BS) is required.');
  if (locked) {
    db.prepare('INSERT INTO fiscal_year_locks (owner_id, fiscal_year, locked_at, locked_by) VALUES (?, ?, ?, ?) ON CONFLICT(owner_id, fiscal_year) DO UPDATE SET locked_at=excluded.locked_at, locked_by=excluded.locked_by').run(uid, fy, nowIso(), lockedBy);
  } else {
    db.prepare('DELETE FROM fiscal_year_locks WHERE owner_id = ? AND fiscal_year = ?').run(uid, fy);
  }
  return { ok: true, fiscalYear: fy, locked };
}

export function isFiscalYearLocked(uid: string, dateAd?: string | null): boolean {
  if (!dateAd) return false;
  const fy = fiscalYearStartBs(dateAd);
  if (!fy) return false;
  const row = db.prepare('SELECT fiscal_year FROM fiscal_year_locks WHERE owner_id = ? AND fiscal_year = ?').get(uid, fy);
  return Boolean(row);
}

export function getDocumentContinuity(uid: string) {
  ensureLedgerReady(uid);
  const seriesRows = db.prepare('SELECT doc_type, fiscal_year, next_number FROM doc_sequences WHERE owner_id = ? ORDER BY fiscal_year DESC, doc_type').all(uid) as unknown as Array<{ doc_type: string; fiscal_year: number; next_number: number }>;
  const collectGaps = (label: string, docs: string[]) => {
    const groups = new Map<string, number[]>();
    for (const doc of docs) {
      const m = String(doc).match(/^(.*?)(\d+)$/);
      if (!m) continue;
      const arr = groups.get(m[1]) ?? [];
      arr.push(Number(m[2]));
      groups.set(m[1], arr);
    }
    const out: Array<Record<string, unknown>> = [];
    for (const [prefix, nums] of groups.entries()) {
      const uniq = [...new Set(nums)].sort((a, b) => a - b);
      const missing: number[] = [];
      for (let n = uniq[0]; n <= uniq[uniq.length - 1]; n += 1) if (!uniq.includes(n)) missing.push(n);
      out.push({ series: `${label} ${prefix}`, highest: uniq[uniq.length - 1], onRecord: uniq.length, missingCount: missing.length, missing: missing.slice(0, 50) });
    }
    return out;
  };
  const sales = db.prepare('SELECT invoice_no FROM sales WHERE owner_id = ?').all(uid) as unknown as Array<{ invoice_no: string }>;
  const purchases = db.prepare('SELECT po_no, supplier_invoice_no FROM purchases WHERE owner_id = ?').all(uid) as unknown as Array<{ po_no: string; supplier_invoice_no: string }>;
  return {
    sequences: seriesRows.map((r) => ({ docType: r.doc_type, fiscalYear: r.fiscal_year, nextNumber: r.next_number, highestIssued: r.next_number - 1 })),
    gaps: [
      ...collectGaps('Sales', sales.map((r) => r.invoice_no)),
      ...collectGaps('Purchases', purchases.map((r) => r.supplier_invoice_no || r.po_no)),
    ],
  };
}

export function getTdsSections(uid: string, asOf?: string | null) {
  ensureLedgerReady(uid);
  const date = asOf ?? todayIso();
  const fy = fiscalYearStartBs(date) || 0;
  const rows = db.prepare(
    `SELECT * FROM tds_sections WHERE owner_id = ? AND effective_fy <= ?
     ORDER BY id, effective_fy DESC`
  ).all(uid, fy) as unknown as Array<any>;
  const dedup = new Map<string, any>();
  for (const r of rows) if (!dedup.has(r.id)) dedup.set(r.id, r);
  const sections = [...dedup.values()].map((r) => {
    const slabs = db.prepare(
      `SELECT from_amount, to_amount, rate FROM tds_slabs
       WHERE owner_id = ? AND section_id = ? AND effective_fy <= ?
       ORDER BY effective_fy DESC, slab_no`
    ).all(uid, r.id, fy) as unknown as Array<any>;
    return {
      id: r.id, label: r.label, rate: r.rate, payeeType: r.payee_type,
      thresholdAmount: r.threshold_amount, expenseCategory: r.expense_category,
      effectiveFy: r.effective_fy, isSlab: Boolean(r.is_slab), isActive: Boolean(r.is_active),
      isSystem: Boolean(r.is_system), slabs: slabs.map((s) => ({ fromAmount: s.from_amount, toAmount: s.to_amount, rate: s.rate })),
    };
  });
  return { fiscalYear: fy, fiscalYearLabel: fiscalYearOf(date), sections };
}

export function updateTdsSection(uid: string, sectionId: string, input: any) {
  ensureLedgerReady(uid);
  const existing = db.prepare('SELECT id, is_system FROM tds_sections WHERE owner_id = ? AND id = ?').get(uid, sectionId) as unknown as
    | { id: string; is_system: number }
    | undefined;
  if (!existing) throw new HttpError(404, 'TDS section not found.');
  if (existing.is_system && input.isSystem !== false) {
    // System sections may be edited; a full delete is never allowed.
  }
  const fy = fiscalYearStartBs(input.effectiveFy ? `${input.effectiveFy}-04-01` : todayIso()) || 0;
  void fy;
  const effectiveFy = Number(input.effectiveFy) || fiscalYearStartBs(todayIso()) || 0;
  const now = nowIso();
  db.prepare(
    `INSERT INTO tds_sections
       (owner_id, id, label, rate, payee_type, threshold_amount, expense_category,
        effective_fy, is_slab, is_active, is_system, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(owner_id, id, effective_fy) DO UPDATE SET
       label=excluded.label, rate=excluded.rate, payee_type=excluded.payee_type,
       threshold_amount=excluded.threshold_amount, expense_category=excluded.expense_category,
       is_slab=excluded.is_slab, is_active=excluded.is_active, updated_at=excluded.updated_at`
  ).run(
    uid, sectionId, String(input.label || existing.id), Number(input.rate) || 0,
    ['registered', 'unregistered', 'any'].includes(input.payeeType) ? input.payeeType : 'any',
    Number(input.thresholdAmount) || 0, String(input.expenseCategory || ''), effectiveFy,
    input.isSlab ? 1 : 0, input.isActive === false ? 0 : 1, now, now
  );
  db.prepare('DELETE FROM tds_slabs WHERE owner_id = ? AND section_id = ? AND effective_fy = ?')
    .run(uid, sectionId, effectiveFy);
  if (Array.isArray(input.slabs)) {
    const ins = db.prepare(
      `INSERT INTO tds_slabs (owner_id, section_id, effective_fy, slab_no, from_amount, to_amount, rate)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    input.slabs.forEach((s: any, i: number) => {
      ins.run(uid, sectionId, effectiveFy, i + 1, Number(s.fromAmount) || 0, Number(s.toAmount) || 0, Number(s.rate) || 0);
    });
  }
  return getTdsSections(uid, todayIso());
}

export function getTdsRegisterReport(uid: string, filter: { from?: string | null; to?: string | null } = {}) {
  ensureLedgerReady(uid);
  const clauses = ['owner_id = ?'];
  const args: (string | number)[] = [uid];
  if (filter.from) { clauses.push('date >= ?'); args.push(filter.from); }
  if (filter.to) { clauses.push('date <= ?'); args.push(filter.to); }
  const rows = db.prepare(`SELECT * FROM expenses WHERE ${clauses.join(' AND ')} ORDER BY date, ref_no`).all(...args) as unknown as Array<any>;
  let gross = 0;
  let tds = 0;
  const byMap = new Map<string, { section: string; label: string; grossAmount: number; tdsAmount: number; count: number }>();
  const mapped = rows.map((r) => {
    const amount = round2(Number(r.amount) || 0);
    const withheld = round2(Number(r.tds_amount) || 0);
    gross = round2(gross + amount);
    tds = round2(tds + withheld);
    if (r.tds_section) {
      const section = byMap.get(r.tds_section) ?? { section: r.tds_section, label: r.tds_section, grossAmount: 0, tdsAmount: 0, count: 0 };
      section.grossAmount = round2(section.grossAmount + amount);
      section.tdsAmount = round2(section.tdsAmount + withheld);
      section.count += 1;
      byMap.set(r.tds_section, section);
    }
    const sectionLabel = r.tds_section
      ? (db.prepare('SELECT label FROM tds_sections WHERE owner_id = ? AND id = ? AND effective_fy <= ? ORDER BY effective_fy DESC LIMIT 1')
          .get(uid, r.tds_section, fiscalYearStartBs(r.date) || 0) as unknown as { label: string } | undefined)?.label || r.tds_section
      : '';
    return {
      id: r.id, refNo: r.ref_no, date: r.date, dateBs: r.date_bs, category: r.category,
      description: r.description, vendorName: r.vendor_name, vendorPan: r.vendor_pan,
      vendorInvoiceNo: r.vendor_invoice_no, grossAmount: amount, tdsSection: r.tds_section,
      tdsLabel: sectionLabel, tdsRate: r.tds_rate, tdsAmount: withheld,
      netPaid: round2(amount - withheld), paymentMethod: r.payment_method,
    };
  });
  const payments = db.prepare(
    `SELECT * FROM tax_payments WHERE owner_id = ? AND kind = 'tds' AND date_ad >= COALESCE(?, date_ad) AND date_ad <= COALESCE(?, date_ad) ORDER BY date_ad`
  ).all(uid, filter.from ?? null, filter.to ?? null) as unknown as Array<any>;
  const deposited = round2(payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
  const gl = db.prepare(
    `SELECT COALESCE(SUM(jl.credit - jl.debit), 0) AS balance
     FROM journal_lines jl JOIN journal_entries je ON je.owner_id = jl.owner_id AND je.id = jl.entry_id
     JOIN accounts a ON a.owner_id = jl.owner_id AND a.id = jl.account_id
     WHERE jl.owner_id = ? AND a.system_key = 'tds_payable'`
  ).get(uid) as unknown as { balance: number };
  return {
    from: filter.from ?? null, to: filter.to ?? null, rows: mapped,
    totalGross: gross, totalTds: tds,
    totalNet: round2(gross - tds), bySection: [...byMap.values()],
    payable: { asOf: filter.to ?? todayIso(), withheld: tds, deposited, balance: round2(tds - deposited), glBalance: round2(gl.balance), difference: round2(tds - deposited - gl.balance) },
    payments: payments.map((p) => ({ id: p.id, kind: p.kind, dateAd: p.date_ad, dateBs: p.date_bs, amount: p.amount, mode: p.mode, reference: p.reference, fiscalYear: p.fiscal_year, createdAt: p.created_at })),
  };
}

/** Item-wise profit: per-product qty sold, revenue and gross profit in a period. */
export function getItemProfitReport(
  uid: string,
  filter: { from?: string | null; to?: string | null } = {}
): { from: string | null; to: string | null; rows: import('../src/types/accounting.ts').ItemProfitRow[]; totalQty: number; totalRevenue: number; totalGrossProfit: number } {
  ensureLedgerReady(uid);
  const clauses = ["owner_id = ?", "status != 'Voided'"];
  const args: (string | number)[] = [uid];
  if (filter.from) { clauses.push('date >= ?'); args.push(filter.from); }
  if (filter.to) { clauses.push('date <= ?'); args.push(filter.to); }
  const rows = db.prepare(
    `SELECT product_id, sku, product_name,
            COALESCE(SUM(qty), 0) AS qty,
            COALESCE(SUM(total_amount), 0) AS revenue,
            COALESCE(SUM(gross_profit), 0) AS profit
       FROM sales WHERE ${clauses.join(' AND ')}
       GROUP BY product_id, sku, product_name
       ORDER BY profit DESC`
  ).all(...args) as unknown as { product_id: string; sku: string; product_name: string; qty: number; revenue: number; profit: number }[];
  const mapped = rows.map((r) => {
    const revenue = round2(r.revenue);
    const grossProfit = round2(r.profit);
    return {
      productId: r.product_id, sku: r.sku, productName: r.product_name,
      qtySold: round2(r.qty), revenue, grossProfit,
      marginPct: revenue > 0 ? round2((grossProfit / revenue) * 100) : 0,
    };
  });
  return {
    from: filter.from ?? null, to: filter.to ?? null, rows: mapped,
    totalQty: round2(mapped.reduce((s, r) => s + r.qtySold, 0)),
    totalRevenue: round2(mapped.reduce((s, r) => s + r.revenue, 0)),
    totalGrossProfit: round2(mapped.reduce((s, r) => s + r.grossProfit, 0)),
  };
}
