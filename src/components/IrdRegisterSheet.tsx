import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Printer, Search } from 'lucide-react';
import { CurrencyCode, Purchase, Sale, formatMoney, todayIso } from '../types/erp';
import { exportSheetFile } from '../lib/excelIO';
import { formatDisplayDate, getNepaliFiscalYear } from '../lib/nepaliDate';
import { useLanguage } from '../context/LanguageContext';

// IRD Khata — sales & purchase registers for VAT filing (Karobar parity UI,
// backed by the shop's live sales/purchases; voided/cancelled docs excluded).

interface IrdRegisterSheetProps {
  shopName: string;
  currency: CurrencyCode;
  sales: Sale[];
  purchases: Purchase[];
  onNotify: (msg: string) => void;
}

export function IrdRegisterSheet({ shopName, currency, sales, purchases, onNotify }: IrdRegisterSheetProps) {
  const { t } = useLanguage();
  const [tab, setTab] = useState<'sales' | 'purchases'>('sales');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [query, setQuery] = useState('');

  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);

  const salesRows = useMemo(
    () =>
      sales
        .filter((s) => s.status !== 'Voided' && inRange(s.date))
        .filter((s) => !query || `${s.invoiceNo} ${s.customerName} ${s.buyerPan ?? ''}`.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => a.date.localeCompare(b.date)),
    [sales, from, to, query]
  );
  const purchaseRows = useMemo(
    () =>
      purchases
        .filter((p) => p.status !== 'Cancelled' && inRange(p.date))
        .filter((p) => !query || `${p.poNo} ${p.supplierName} ${p.supplierPan ?? ''} ${p.supplierInvoiceNo ?? ''}`.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => a.date.localeCompare(b.date)),
    [purchases, from, to, query]
  );

  const salesTaxable = salesRows.reduce((a, s) => a + (s.taxableAmount ?? Math.max(0, s.totalAmount - s.taxAmount)), 0);
  const salesVat = salesRows.reduce((a, s) => a + (s.taxAmount || 0), 0);
  const purchasesTaxable = purchaseRows.reduce((a, p) => a + (p.taxableAmount ?? Math.max(0, p.totalCost - (p.vatAmount || 0))), 0);
  const purchasesVat = purchaseRows.reduce((a, p) => a + (p.inputCreditEligible === false ? 0 : p.vatAmount || 0), 0);
  const netVat = salesVat - purchasesVat;
  const fy = getNepaliFiscalYear(todayIso());

  const exportSales = () => {
    exportSheetFile(
      'IRD_Sales_Register',
      ['Invoice No', 'Date (AD)', 'Date (BS)', 'Customer', 'Buyer PAN', 'Taxable (NRS)', 'VAT (NRS)', 'Total (NRS)'],
      salesRows.map((s) => [
        s.invoiceNo, s.date, s.dateBs ?? '', s.customerName, s.buyerPan ?? '',
        Math.round((s.taxableAmount ?? Math.max(0, s.totalAmount - s.taxAmount)) * 100) / 100,
        Math.round((s.taxAmount || 0) * 100) / 100,
        Math.round(s.totalAmount * 100) / 100,
      ]),
      'xlsx'
    );
    onNotify(t('बिक्री खाता निर्यात भयो।', 'Sales register exported.'));
  };
  const exportPurchases = () => {
    exportSheetFile(
      'IRD_Purchase_Register',
      ['PO No', 'Supplier Invoice', 'Date (AD)', 'Date (BS)', 'Supplier', 'Supplier PAN', 'Taxable (NRS)', 'Input VAT (NRS)', 'Total (NRS)'],
      purchaseRows.map((p) => [
        p.poNo, p.supplierInvoiceNo ?? '', p.date, p.dateBs ?? '', p.supplierName, p.supplierPan ?? '',
        Math.round((p.taxableAmount ?? Math.max(0, p.totalCost - (p.vatAmount || 0))) * 100) / 100,
        Math.round((p.vatAmount || 0) * 100) / 100,
        Math.round(p.totalCost * 100) / 100,
      ]),
      'xlsx'
    );
    onNotify(t('खरिद खाता निर्यात भयो।', 'Purchase register exported.'));
  };

  const cards: { label: string; value: number; tone?: string }[] = [
    { label: t('करयोग्य बिक्री', 'Taxable Sales'), value: salesTaxable },
    { label: t('आउटपुट VAT', 'Output VAT'), value: salesVat },
    { label: t('करयोग्य खरिद', 'Taxable Purchases'), value: purchasesTaxable },
    { label: t('इनपुट VAT (दाबी योग्य)', 'Input VAT (claimable)'), value: purchasesVat },
    { label: t('खुद VAT देय', 'Net VAT Payable'), value: netVat, tone: netVat > 0 ? 'text-red-700' : 'text-[#0d6835]' },
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-50 ls-scrollbar-safe">
      <div className="px-4 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center gap-2">
        <div className="mr-2">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#107c41]" />
            {t('IRD बिक्री / खरिद खाता', 'IRD Sales & Purchase Register')}
          </div>
          <div className="text-[11px] text-slate-500">
            {shopName} · {t('आ.व.', 'FY')} {fy}
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <label className="text-slate-500">{t('देखि', 'From')}</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-md font-mono" />
          <label className="text-slate-500">{t('सम्म', 'To')}</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-2 py-1.5 border border-slate-200 rounded-md font-mono" />
        </div>
        <div className="flex items-center gap-1.5 px-2 py-1.5 border border-slate-200 rounded-md bg-white flex-1 min-w-[160px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('बिल / पार्टी / PAN खोज्नुहोस्…', 'Search bill, party, PAN…')} className="flex-1 outline-none text-xs" />
        </div>
        <div className="ml-auto flex gap-1.5">
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50">
            <Printer className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{t('छाप्नुहोस्', 'Print')}</span>
          </button>
          <button type="button" onClick={tab === 'sales' ? exportSales : exportPurchases} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
            <Download className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Excel</span>
          </button>
        </div>
      </div>

      <div className="px-4 pt-3 grid grid-cols-2 md:grid-cols-5 gap-2">
        {cards.map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-md p-3">
            <div className="text-[11px] text-slate-500">{c.label}</div>
            <div className={`mt-1 text-sm font-bold font-mono tabular-nums ${c.tone ?? 'text-slate-900'}`}>
              {formatMoney(c.value, currency)}
            </div>
          </div>
        ))}
      </div>

      <div className="px-4 pt-3 flex gap-1">
        {(['sales', 'purchases'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-t-md border border-b-0 ${
              tab === key ? 'bg-white border-slate-200 text-[#0d6835] font-semibold' : 'bg-slate-100 border-transparent text-slate-600 hover:bg-slate-200'
            }`}
          >
            {key === 'sales' ? `${t('बिक्री खाता', 'Sales Register')} (${salesRows.length})` : `${t('खरिद खाता', 'Purchase Register')} (${purchaseRows.length})`}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 px-4 pb-4 overflow-auto">
        <div className="bg-white border border-slate-200 rounded-md rounded-tl-none overflow-auto max-h-full">
          {tab === 'sales' ? (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0">
                <tr>
                  {[t('बिल नं.', 'Invoice No'), t('मिति', 'Date'), t('ग्राहक', 'Customer'), 'PAN', t('करयोग्य', 'Taxable'), 'VAT', t('जम्मा', 'Total')].map((h) => (
                    <th key={h} className="text-left px-3 py-2 font-semibold text-slate-600 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {salesRows.map((s) => (
                  <tr key={s.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono whitespace-nowrap">{s.invoiceNo}</td>
                    <td className="px-3 py-2 whitespace-nowrap" title={s.dateBs ?? ''}>{formatDisplayDate(s.date, 'ad_bs')}</td>
                    <td className="px-3 py-2">{s.customerName}</td>
                    <td className="px-3 py-2 font-mono">{s.buyerPan ?? '—'}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(s.taxableAmount ?? Math.max(0, s.totalAmount - s.taxAmount), currency)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(s.taxAmount || 0, currency)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-medium">{formatMoney(s.totalAmount, currency)}</td>
                  </tr>
                ))}
                {salesRows.length === 0 && (
                  <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">{t('यो अवधिमा बिक्री छैन।', 'No sales in this period.')}</td></tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0">
                <tr>
                  {[t('खरिद नं.', 'PO No'), t('आपूर्तिकर्ता बिल', 'Supplier Invoice'), t('मिति', 'Date'), t('आपूर्तिकर्ता', 'Supplier'), 'PAN', t('करयोग्य', 'Taxable'), t('इनपुट VAT', 'Input VAT'), t('जम्मा', 'Total')].map((h) => (
                    <th key={h} className="text-left px-3 py-2 font-semibold text-slate-600 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {purchaseRows.map((p) => (
                  <tr key={p.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono whitespace-nowrap">{p.poNo}</td>
                    <td className="px-3 py-2 font-mono whitespace-nowrap">{p.supplierInvoiceNo ?? '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap" title={p.dateBs ?? ''}>{formatDisplayDate(p.date, 'ad_bs')}</td>
                    <td className="px-3 py-2">{p.supplierName}</td>
                    <td className="px-3 py-2 font-mono">{p.supplierPan ?? '—'}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatMoney(p.taxableAmount ?? Math.max(0, p.totalCost - (p.vatAmount || 0)), currency)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{p.inputCreditEligible === false ? '—' : formatMoney(p.vatAmount || 0, currency)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-medium">{formatMoney(p.totalCost, currency)}</td>
                  </tr>
                ))}
                {purchaseRows.length === 0 && (
                  <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-400">{t('यो अवधिमा खरिद छैन।', 'No purchases in this period.')}</td></tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        <p className="text-[11px] text-slate-400 mt-2">
          {t('नोट: रद्द (Voided/Cancelled) दस्तावेजहरू बाहिर राखिएका छन्। CBMS e-billing पठाउनु अघि CA बाट पुष्टि गर्नुहोस्।', 'Note: Voided/Cancelled documents are excluded. Confirm with your CA before CBMS e-billing submission.')}
        </p>
      </div>
    </div>
  );
}
