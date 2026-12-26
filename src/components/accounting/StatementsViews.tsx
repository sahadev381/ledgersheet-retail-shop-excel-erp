import { ArrowRight, CheckCircle2, Scale } from 'lucide-react';
import type { CurrencyCode } from '../../types/erp';
import { formatMoney } from '../../types/erp';
import type {
  AccountingSummary,
  AccountingTab,
  BalanceSheetReport,
  ProfitLossReport,
  StatementRow,
  TrialBalanceReport,
} from '../../types/accounting';
import { BalancedBadge, HealthCheck, KpiCard, TypeBadge, periodLabel, r2 } from './shared';

function money(value: number, currency: CurrencyCode): string {
  return formatMoney(value, currency);
}

// ---- Overview ----

export function OverviewView({
  summary,
  currency,
  onNavigate,
}: {
  summary: AccountingSummary;
  currency: CurrencyCode;
  onNavigate: (tab: AccountingTab) => void;
}) {
  const { trialBalance: tb, profitLoss: pl, balanceSheet: bs } = summary;
  const invDelta = r2(summary.glInventoryBalance - summary.stockMoveValue);
  const arDelta = r2(summary.arBalance - summary.unpaidSalesTotal);
  const apDelta = r2(summary.apBalance - summary.unpaidPurchasesTotal);
  const bsDelta = r2(bs.totalAssets - bs.totalLiabilitiesAndEquity);
  const near = (delta: number) => Math.abs(delta) < 0.005;

  return (
    <div className="p-4 space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-3">
        <KpiCard label="Cash in Hand" value={money(summary.cashBalance, currency)} sub="Cash tender account" />
        <KpiCard label="Bank Balance" value={money(summary.bankBalance, currency)} sub="Bank transfer account" />
        <KpiCard
          label="Receivables (AR)"
          value={money(summary.arBalance, currency)}
          sub={`Unpaid sales ${money(summary.unpaidSalesTotal, currency)}`}
        />
        <KpiCard
          label="Payables (AP)"
          value={money(summary.apBalance, currency)}
          sub={`Unpaid purchases ${money(summary.unpaidPurchasesTotal, currency)}`}
        />
        <KpiCard
          label="Inventory (GL)"
          value={money(summary.glInventoryBalance, currency)}
          sub={`Stock ledger ${money(summary.stockMoveValue, currency)}`}
        />
        <KpiCard
          label="Net Profit (period)"
          value={money(pl.netProfit, currency)}
          sub={`FY ${summary.fiscalYear} · ${periodLabel(pl.from, pl.to)}`}
          tone={pl.netProfit >= 0 ? 'green' : 'red'}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <section className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
              <Scale className="w-3.5 h-3.5 text-[#107c41]" />
              Books Health Check
            </h3>
            <BalancedBadge
              balanced={
                tb.balanced && bs.balanced && near(invDelta) && near(arDelta) && near(apDelta) && near(bsDelta)
              }
              balancedText="All checks pass"
              failText="Needs attention"
            />
          </div>
          <div className="mt-1 divide-y divide-slate-100">
            <HealthCheck
              label="Trial balance: total debits = total credits"
              ok={tb.balanced}
              detail={`Dr ${money(tb.totalDebit, currency)} = Cr ${money(tb.totalCredit, currency)}`}
            />
            <HealthCheck
              label="Inventory GL = stock ledger value"
              ok={near(invDelta)}
              detail={`GL ${money(summary.glInventoryBalance, currency)} · Stock ledger ${money(summary.stockMoveValue, currency)} · Diff ${money(invDelta, currency)}`}
            />
            <HealthCheck
              label="Accounts receivable = unpaid sales"
              ok={near(arDelta)}
              detail={`AR ${money(summary.arBalance, currency)} · Unpaid sales ${money(summary.unpaidSalesTotal, currency)} · Diff ${money(arDelta, currency)}`}
            />
            <HealthCheck
              label="Accounts payable = unpaid received purchases"
              ok={near(apDelta)}
              detail={`AP ${money(summary.apBalance, currency)} · Unpaid purchases ${money(summary.unpaidPurchasesTotal, currency)} · Diff ${money(apDelta, currency)}`}
            />
            <HealthCheck
              label="Balance sheet: assets = liabilities + equity"
              ok={bs.balanced && near(bsDelta)}
              detail={`Assets ${money(bs.totalAssets, currency)} · L+E ${money(bs.totalLiabilitiesAndEquity, currency)} · Diff ${money(bsDelta, currency)}`}
            />
          </div>
          <div className="mt-2 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Journals</p>
              <p className="text-sm font-bold font-mono text-slate-800">{summary.journalCount}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Stock Moves</p>
              <p className="text-sm font-bold font-mono text-slate-800">{summary.stockMoveCount}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">Fiscal Year</p>
              <p className="text-sm font-bold font-mono text-slate-800">{summary.fiscalYear}</p>
            </div>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Profit &amp; Loss Snapshot</h3>
            <button
              type="button"
              onClick={() => onNavigate('profit-loss')}
              className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[#107c41] hover:underline"
            >
              Open P&amp;L <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">Period: {periodLabel(pl.from, pl.to)}</p>
          <div className="mt-3 divide-y divide-slate-100 text-[13px] flex-1">
            <SnapshotRow label="Total Income" value={money(pl.totalIncome, currency)} />
            <SnapshotRow label="Cost of Goods Sold" value={money(pl.totalCogs, currency)} />
            <SnapshotRow label="Gross Profit" value={money(pl.grossProfit, currency)} strong />
            <SnapshotRow label="Operating Expenses" value={money(pl.totalOperatingExpenses, currency)} />
          </div>
          <div
            className={`mt-3 rounded-md px-3 py-2.5 flex items-center justify-between ${
              pl.netProfit >= 0 ? 'bg-[#e6f4ec] text-[#0b5c30]' : 'bg-red-50 text-red-700'
            }`}
          >
            <span className="text-xs font-bold uppercase tracking-wide">Net Profit</span>
            <span className="text-base font-bold font-mono tabular-nums">{money(pl.netProfit, currency)}</span>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Balance Sheet Snapshot</h3>
            <button
              type="button"
              onClick={() => onNavigate('balance-sheet')}
              className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[#107c41] hover:underline"
            >
              Open Balance Sheet <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">As of {bs.asOf ?? summary.asOf}</p>
          <div className="mt-3 divide-y divide-slate-100 text-[13px] flex-1">
            <SnapshotRow label="Total Assets" value={money(bs.totalAssets, currency)} strong />
            <SnapshotRow label="Total Liabilities" value={money(bs.totalLiabilities, currency)} />
            <SnapshotRow label="Total Equity" value={money(bs.totalEquity, currency)} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 rounded-md bg-slate-50 border border-slate-200 px-3 py-2">
            <span className="text-[11px] font-semibold text-slate-600">Assets = Liabilities + Equity</span>
            <BalancedBadge balanced={bs.balanced && near(bsDelta)} />
          </div>
        </section>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Account Balances (as of {summary.asOf})</h3>
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-1">
          {summary.accounts
            .filter((account) => Math.abs(account.balance) > 0.005)
            .map((account) => (
              <div key={account.id} className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 text-xs">
                <span className="truncate text-slate-700">
                  <span className="font-mono text-[10px] text-slate-400 mr-1.5">{account.code}</span>
                  {account.name}
                </span>
                <span
                  className={`font-mono tabular-nums whitespace-nowrap ${
                    account.balance < 0 ? 'text-red-700' : 'text-slate-900'
                  }`}
                >
                  {money(account.balance, currency)}
                </span>
              </div>
            ))}
          {summary.accounts.every((account) => Math.abs(account.balance) <= 0.005) && (
            <p className="text-xs text-slate-400 italic py-2">No balances yet. Add stock, sales or expenses to get started.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function SnapshotRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <span className={strong ? 'font-semibold text-slate-800' : 'text-slate-600'}>{label}</span>
      <span className={`font-mono tabular-nums ${strong ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>{value}</span>
    </div>
  );
}

// ---- Trial Balance ----

export function TrialBalanceView({ report, currency }: { report: TrialBalanceReport; currency: CurrencyCode }) {
  return (
    <div className="p-4 overflow-auto">
      <div className="max-w-5xl mx-auto bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Trial Balance</h2>
            <p className="text-[11px] text-slate-500">As of {report.asOf ?? 'all dates'}</p>
          </div>
          <BalancedBadge balanced={report.balanced} />
        </div>
        {report.rows.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-semibold text-slate-800">No ledger balances yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Sales, purchases, expenses and stock entries post automatically and will appear here.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[640px] border-collapse text-[13px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="w-20 px-3 py-2 border-r border-slate-200 text-left font-semibold">Code</th>
                <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">Account</th>
                <th className="w-28 px-3 py-2 border-r border-slate-200 text-left font-semibold">Type</th>
                <th className="w-40 px-3 py-2 border-r border-slate-200 text-right font-semibold">Debit</th>
                <th className="w-40 px-3 py-2 text-right font-semibold">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.rows.map((row) => (
                <tr key={row.accountId} className="h-9 hover:bg-slate-50/70">
                  <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-xs text-slate-500">{row.code}</td>
                  <td className="px-3 py-1.5 border-r border-slate-100 text-slate-800">{row.name}</td>
                  <td className="px-3 py-1.5 border-r border-slate-100">
                    <TypeBadge type={row.type} />
                  </td>
                  <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {row.debit > 0 ? money(row.debit, currency) : '—'}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                    {row.credit > 0 ? money(row.credit, currency) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-semibold text-xs">
              <tr className="h-10">
                <td colSpan={3} className="px-3 py-2 border-r border-slate-200 text-slate-700">
                  Total ({report.rows.length} accounts)
                </td>
                <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {money(report.totalDebit, currency)}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {money(report.totalCredit, currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

// ---- Profit & Loss ----

function StatementLineRow({ row, currency }: { row: StatementRow; currency: CurrencyCode }) {
  return (
    <tr className="h-9 hover:bg-slate-50/70">
      <td className="w-20 px-4 py-1.5 font-mono text-[11px] text-slate-400">{row.code}</td>
      <td className="px-2 py-1.5 text-slate-800">{row.name}</td>
      <td className="px-4 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
        {money(row.amount, currency)}
      </td>
    </tr>
  );
}

function SectionHeading({ label }: { label: string }) {
  return (
    <tr className="bg-slate-50 border-y border-slate-200">
      <td colSpan={3} className="px-4 py-2 text-[11px] font-bold uppercase tracking-wide text-slate-600">
        {label}
      </td>
    </tr>
  );
}

function SubtotalRow({ label, amount, currency, tone = 'default' }: {
  label: string;
  amount: number;
  currency: CurrencyCode;
  tone?: 'default' | 'green' | 'red';
}) {
  const toneClass =
    tone === 'green' ? 'text-[#0b5c30]' : tone === 'red' ? 'text-red-700' : 'text-slate-900';
  return (
    <tr className="border-t border-slate-200 bg-slate-50/60 font-semibold text-[13px]">
      <td className="px-4 py-2" colSpan={2}>
        <span className="text-slate-800">{label}</span>
      </td>
      <td className={`px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap ${toneClass}`}>
        {money(amount, currency)}
      </td>
    </tr>
  );
}

export function ProfitLossView({ report, currency }: { report: ProfitLossReport; currency: CurrencyCode }) {
  const cogsRows = report.expenses.filter((row) => row.accountId === 'acc_5000');
  const opexRows = report.expenses.filter((row) => row.accountId !== 'acc_5000');
  return (
    <div className="p-4 overflow-auto">
      <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Profit &amp; Loss Statement</h2>
            <p className="text-[11px] text-slate-500">Period: {periodLabel(report.from, report.to)}</p>
          </div>
          <BalancedBadge
            balanced={report.netProfit >= 0}
            balancedText="Profit"
            failText="Loss"
          />
        </div>

        <table className="w-full border-collapse text-[13px]">
          <tbody>
            <SectionHeading label="Income" />
            {report.income.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-2.5 text-xs italic text-slate-400">
                  No income recorded in this period.
                </td>
              </tr>
            ) : (
              report.income.map((row) => <StatementLineRow key={row.accountId} row={row} currency={currency} />)
            )}
            <SubtotalRow label="Total Income" amount={report.totalIncome} currency={currency} />

            <SectionHeading label="Cost of Goods Sold" />
            {cogsRows.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-2.5 text-xs italic text-slate-400">
                  No cost of goods sold in this period.
                </td>
              </tr>
            ) : (
              cogsRows.map((row) => <StatementLineRow key={row.accountId} row={row} currency={currency} />)
            )}
            <SubtotalRow label="Gross Profit" amount={report.grossProfit} currency={currency} tone={report.grossProfit >= 0 ? 'green' : 'red'} />

            <SectionHeading label="Operating Expenses" />
            {opexRows.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-2.5 text-xs italic text-slate-400">
                  No operating expenses in this period.
                </td>
              </tr>
            ) : (
              opexRows.map((row) => <StatementLineRow key={row.accountId} row={row} currency={currency} />)
            )}
            <SubtotalRow label="Total Operating Expenses" amount={report.totalOperatingExpenses} currency={currency} />
          </tbody>
        </table>

        <div
          className={`px-4 py-3 flex items-center justify-between gap-2 ${
            report.netProfit >= 0 ? 'bg-[#107c41] text-white' : 'bg-red-700 text-white'
          }`}
        >
          <span className="text-xs font-bold uppercase tracking-wider">Net Profit</span>
          <span className="text-lg font-bold font-mono tabular-nums">{money(report.netProfit, currency)}</span>
        </div>
      </div>
    </div>
  );
}

// ---- Balance Sheet ----

function StatementList({ title, rows, totalLabel, total, currency, emptyText }: {
  title: string;
  rows: StatementRow[];
  totalLabel: string;
  total: number;
  currency: CurrencyCode;
  emptyText?: string;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">{title}</h3>
        <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{money(total, currency)}</span>
      </div>
      <div className="divide-y divide-slate-100">
        {rows.length === 0 ? (
          <p className="px-4 py-3 text-xs italic text-slate-400">{emptyText ?? 'No balances.'}</p>
        ) : (
          rows.map((row, idx) => (
            <div key={`${row.accountId}-${idx}`} className="flex items-center justify-between gap-3 px-4 py-2 text-[13px]">
              <span className="min-w-0 truncate text-slate-800">
                {row.code && <span className="font-mono text-[11px] text-slate-400 mr-2">{row.code}</span>}
                {row.name}
                {row.accountId === '' && (
                  <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">unclosed</span>
                )}
              </span>
              <span className="font-mono tabular-nums text-slate-900 whitespace-nowrap">{money(row.amount, currency)}</span>
            </div>
          ))
        )}
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-800">
        <span>{totalLabel}</span>
        <span className="font-mono tabular-nums">{money(total, currency)}</span>
      </div>
    </section>
  );
}

export function BalanceSheetView({ report, currency }: { report: BalanceSheetReport; currency: CurrencyCode }) {
  const check = report.balanced && Math.abs(r2(report.totalAssets - report.totalLiabilitiesAndEquity)) < 0.005;
  return (
    <div className="p-4 overflow-auto">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Balance Sheet</h2>
            <p className="text-[11px] text-slate-500">As of {report.asOf ?? 'all dates'}</p>
          </div>
          <div className="flex items-center gap-2">
            <BalancedBadge balanced={check} />
            {check && <CheckCircle2 className="w-4 h-4 text-emerald-600 hidden" aria-hidden="true" />}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <StatementList
            title="Assets"
            rows={report.assets}
            totalLabel="Total Assets"
            total={report.totalAssets}
            currency={currency}
            emptyText="No assets yet."
          />
          <div className="space-y-4">
            <StatementList
              title="Liabilities"
              rows={report.liabilities}
              totalLabel="Total Liabilities"
              total={report.totalLiabilities}
              currency={currency}
              emptyText="No liabilities."
            />
            <StatementList
              title="Equity"
              rows={report.equity}
              totalLabel="Total Equity"
              total={report.totalEquity}
              currency={currency}
              emptyText="No equity yet."
            />
            <div className="bg-slate-900 text-white rounded-lg px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide">Total Liabilities &amp; Equity</span>
              <span className="font-mono text-base font-bold tabular-nums">
                {money(report.totalLiabilitiesAndEquity, currency)}
              </span>
            </div>
          </div>
        </div>
        <p className="text-[11px] text-slate-400 px-1">
          Current earnings (unclosed) is net profit up to {report.asOf ?? 'the report date'} that has not yet been closed to
          equity.
        </p>
      </div>
    </div>
  );
}
