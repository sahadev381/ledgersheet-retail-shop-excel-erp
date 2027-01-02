import { useMemo, useState } from 'react';
import { Plus, Search, Download, Printer, X, RotateCcw } from 'lucide-react';
import {
  BillTemplate,
  CurrencyCode,
  Customer,
  PAN_PATTERN,
  PAYMENT_METHODS,
  PaymentMethod,
  Product,
  SALE_STATUSES,
  Sale,
  SaleStatus,
  createDefaultBillTemplate,
  formatMoney,
  todayIso,
} from '../types/erp';
import { SaleInput, createCreditNote } from '../lib/erpService';
import { exportSheetFile } from '../lib/excelIO';
import { adToBs, fiscalYearStartBs } from '../lib/nepaliDate';
import { ActiveCellInfo, GridColumn, SpreadsheetGrid } from './SpreadsheetGrid';
import { BillPreview } from './BillPreview';

interface SalesSheetProps {
  currency: CurrencyCode;
  shopName: string;
  sales: Sale[];
  products: Product[];
  customers: Customer[];
  billTemplate?: BillTemplate;
  vatRegistered?: boolean;
  priceIncludesVat?: boolean;
  onUpdateSaleStatus: (sale: Sale, status: SaleStatus, paymentMethod: PaymentMethod) => Promise<void>;
  onDeleteSale: (sale: Sale) => Promise<void>;
  onOpenNewSale: () => void;
  onActiveCellChange: (info: ActiveCellInfo | null) => void;
  onSaleReturned?: () => Promise<void> | void;
}

export function SalesSheet({
  currency,
  shopName,
  sales,
  customers,
  billTemplate,
  vatRegistered = true,
  priceIncludesVat = false,
  onUpdateSaleStatus,
  onDeleteSale,
  onOpenNewSale,
  onActiveCellChange,
  onSaleReturned,
}: SalesSheetProps) {
  const effectiveTemplate = billTemplate ?? createDefaultBillTemplate(shopName);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SaleStatus>('all');
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [returnSale, setReturnSale] = useState<Sale | null>(null);
  const [returnQty, setReturnQty] = useState(1);
  const [returnDate, setReturnDate] = useState(todayIso());
  const [returnReason, setReturnReason] = useState('');
  const [returnRefundMode, setReturnRefundMode] = useState('Adjust due');
  const [returnBusy, setReturnBusy] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);

  const openReturn = (sale: Sale) => {
    const creditedRatio = sale.totalAmount > 0 ? Math.min(1, (sale.creditedAmount ?? 0) / sale.totalAmount) : 0;
    const remaining = Math.max(0, Math.round(sale.qty * (1 - creditedRatio) * 100) / 100);
    setReturnSale(sale);
    setReturnQty(remaining > 0 ? remaining : sale.qty);
    setReturnDate(todayIso());
    setReturnReason('');
    setReturnRefundMode('Adjust due');
    setReturnError(null);
  };

  const submitReturn = async () => {
    if (!returnSale) return;
    setReturnBusy(true);
    setReturnError(null);
    try {
      await createCreditNote({
        saleId: returnSale.id,
        qty: returnQty,
        date: returnDate,
        reason: returnReason.trim() || undefined,
        refundMode: returnRefundMode,
      });
      setReturnSale(null);
      await onSaleReturned?.();
    } catch (err) {
      setReturnError(err instanceof Error ? err.message : 'Could not record the return.');
    } finally {
      setReturnBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.invoiceNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.sku.toLowerCase().includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        (s.buyerPan ?? '').toLowerCase().includes(q)
      );
    });
  }, [sales, search, statusFilter]);

  const columns: GridColumn<Sale>[] = useMemo(
    () => [
      { key: 'invoiceNo', header: 'Invoice #', mono: true, getValue: (r) => r.invoiceNo },
      { key: 'date', header: 'Date', mono: true, getValue: (r) => r.date },
      {
        key: 'customerName',
        header: 'Customer',
        getValue: (r) => r.customerName,
        summary: (rows) => `${rows.filter((x) => x.status !== 'Voided').length} active`,
      },
      { key: 'sku', header: 'SKU', mono: true, getValue: (r) => r.sku },
      { key: 'productName', header: 'Product', getValue: (r) => r.productName },
      {
        key: 'qty',
        header: 'Qty',
        mono: true,
        align: 'right',
        getValue: (r) => r.qty,
        summary: (rows) => rows.filter((x) => x.status !== 'Voided').reduce((a, x) => a + x.qty, 0),
      },
      {
        key: 'unitPrice',
        header: 'Unit Price',
        mono: true,
        align: 'right',
        getValue: (r) => r.unitPrice,
        format: (v) => formatMoney(Number(v), currency),
      },
      {
        key: 'discount',
        header: 'Discount',
        mono: true,
        align: 'right',
        getValue: (r) => r.discount,
        format: (v) => formatMoney(Number(v), currency),
      },
      {
        key: 'taxAmount',
        header: 'Tax',
        mono: true,
        align: 'right',
        getValue: (r) => r.taxAmount,
        format: (v) => formatMoney(Number(v), currency),
      },
      {
        key: 'totalAmount',
        header: 'Total',
        mono: true,
        align: 'right',
        getValue: (r) => r.totalAmount,
        format: (v, row) => (
          <span className={row.status === 'Voided' ? 'line-through text-slate-400' : 'font-semibold text-slate-900'}>
            {formatMoney(Number(v), currency)}
          </span>
        ),
        formulaHint: (r) => `=(F${r}*G${r})-H${r}+I${r}`,
        summary: (rows) =>
          formatMoney(
            rows.filter((x) => x.status !== 'Voided').reduce((a, x) => a + x.totalAmount, 0),
            currency
          ),
      },
      {
        key: 'grossProfit',
        header: 'Gross Profit',
        mono: true,
        align: 'right',
        getValue: (r) => r.grossProfit,
        format: (v, row) => (
          <span className={row.status === 'Voided' ? 'text-slate-400' : Number(v) >= 0 ? 'text-[#107c41]' : 'text-red-700'}>
            {formatMoney(Number(v), currency)}
          </span>
        ),
        summary: (rows) =>
          formatMoney(
            rows.filter((x) => x.status !== 'Voided').reduce((a, x) => a + x.grossProfit, 0),
            currency
          ),
      },
      {
        key: 'paymentMethod',
        header: 'Payment',
        editable: true,
        type: 'select',
        options: PAYMENT_METHODS,
        getValue: (r) => r.paymentMethod,
      },
      {
        key: 'status',
        header: 'Status',
        editable: true,
        type: 'select',
        options: SALE_STATUSES,
        align: 'center',
        getValue: (r) => r.status,
        format: (v) => {
          const s = String(v);
          const cls =
            s === 'Paid'
              ? 'text-emerald-700 font-medium'
              : s === 'Voided'
              ? 'text-red-700 font-medium'
              : 'text-amber-700 font-medium';
          return <span className={`text-xs ${cls}`}>{s}</span>;
        },
      },
      {
        key: 'return',
        header: 'Return',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button
            type="button"
            title={row.status === 'Voided' ? 'Voided sale return hunna' : 'Record sales return (credit note)'}
            disabled={row.status === 'Voided'}
            onClick={() => openReturn(row)}
            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:text-[#107c41] hover:bg-slate-100 disabled:opacity-40"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        ),
      },
    ],
    [currency]
  );

  const handleEditCell = async (row: Sale, key: string, nextValue: string) => {
    if (row.status === 'Voided') return;
    if (key === 'status') {
      await onUpdateSaleStatus(row, nextValue as SaleStatus, row.paymentMethod);
    } else if (key === 'paymentMethod') {
      await onUpdateSaleStatus(row, row.status, nextValue as PaymentMethod);
    }
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    exportSheetFile(
      'Sales',
      ['Invoice No', 'Date (AD)', 'Date (BS)', 'Customer', 'Buyer PAN', 'SKU', 'Product', 'Qty', 'Unit Price', 'Discount', 'Tax', 'Total', 'Gross Profit', 'Payment', 'Status'],
      filtered.map((s) => [
        s.invoiceNo,
        s.date,
        s.dateBs ?? '',
        s.customerName,
        s.buyerPan ?? '',
        s.sku,
        s.productName,
        s.qty,
        s.unitPrice,
        s.discount,
        s.taxAmount,
        s.totalAmount,
        s.grossProfit,
        s.paymentMethod,
        s.status,
      ]),
      format
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white ls-scrollbar-safe">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, customer, SKU..."
              className="pl-8 pr-3 py-1.5 w-56 text-xs bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md text-xs">
            {(['all', ...SALE_STATUSES] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'All' : st}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={onOpenNewSale}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            <Plus className="w-3.5 h-3.5" />
            New Sale
          </button>
        </div>
      </div>

      <SpreadsheetGrid
        rows={filtered}
        columns={columns}
        onEditCell={handleEditCell}
        onDeleteRow={(row) => {
          onDeleteSale(row);
        }}
        rowActions={(row) => (
          <button
            type="button"
            onClick={() => setReceiptSale(row)}
            title="View printable receipt"
            aria-label="View receipt"
            className="p-1.5 text-slate-400 hover:text-[#107c41] hover:bg-[#e6f4ec] rounded transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
        )}
        onActiveCellChange={onActiveCellChange}
        emptyTitle="No sales recorded yet"
        emptyDescription="Create a sale invoice to automatically deduct inventory stock, calculate tax and gross profit, and update your summary charts."
        emptyAction={
          <button
            type="button"
            onClick={onOpenNewSale}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            Record First Sale
          </button>
        }
      />

      {returnSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Sales Return — {returnSale.invoiceNo}</h2>
              <button type="button" onClick={() => setReturnSale(null)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                <span className="font-medium text-slate-800">{returnSale.customerName}</span> · {returnSale.productName} · Qty {returnSale.qty} · Total {formatMoney(returnSale.totalAmount, currency)}
                {(returnSale.creditedAmount ?? 0) > 0 && (
                  <span className="text-slate-400"> · Already credited {formatMoney(returnSale.creditedAmount ?? 0, currency)}</span>
                )}
              </p>
              <p className="text-[11px] text-slate-400">Return le stock restock garchha, sales + VAT reversal huncha (credit note), ra customer udhaaro ghatchha.</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Return Qty</label>
                  <input type="number" step="any" min="0.01" max={returnSale.qty} value={returnQty} onChange={(e) => setReturnQty(Number(e.target.value))} className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Date</label>
                  <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Refund Mode</label>
                <select value={returnRefundMode} onChange={(e) => setReturnRefundMode(e.target.value)} className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white outline-none focus:border-[#107c41]">
                  <option>Adjust due</option>
                  <option>Cash refund</option>
                  <option>Exchange</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Reason (optional)</label>
                <input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="e.g. Damaged item" maxLength={200} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              {returnError && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{returnError}</p>}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={() => setReturnSale(null)} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
                <button
                  type="button"
                  disabled={returnBusy || !(returnQty > 0)}
                  onClick={() => void submitReturn()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                >
                  {returnBusy ? 'Recording…' : 'Record Return'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {receiptSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-auto">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl shadow-xl overflow-hidden my-auto">
            <div className="no-print px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <span className="text-xs font-semibold text-slate-700">
                Bill Preview · {receiptSale.invoiceNo} ({effectiveTemplate.paperSize})
              </span>
              <button type="button" onClick={() => setReceiptSale(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 bg-slate-50 overflow-auto max-h-[75vh] print:p-0 print:bg-white print:max-h-none">
              <BillPreview
                template={effectiveTemplate}
                sale={receiptSale}
                customer={customers.find((c) => c.name === receiptSale.customerName)}
                currency={currency}
                vatRegistered={vatRegistered}
                priceIncludesVat={priceIncludesVat}
              />
            </div>
            <div className="no-print px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReceiptSale(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Bill
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface NewSaleModalProps {
  currency: CurrencyCode;
  defaultTaxRate: number;
  vatRegistered: boolean;
  priceIncludesVat: boolean;
  products: Product[];
  customers: Customer[];
  invoicePrefix: string;
  /** Leave empty to auto-number from the gap-free fiscal-year sequence. */
  nextInvoiceNo?: string;
  onCreateSale: (input: SaleInput, currentStock?: number) => Promise<void>;
  onClose: () => void;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const cleanPanInput = (val: string) => val.replace(/[\s-]/g, '').trim();

function safeBsDate(adDate: string): string {
  try {
    return adToBs(adDate);
  } catch {
    return '';
  }
}

export function NewSaleModal({
  currency,
  defaultTaxRate,
  vatRegistered,
  priceIncludesVat,
  products,
  customers,
  invoicePrefix,
  nextInvoiceNo = '',
  onCreateSale,
  onClose,
}: NewSaleModalProps) {
  const firstProduct = products[0];
  const [selectedProductId, setSelectedProductId] = useState(firstProduct?.id ?? '');
  const [invoiceNo, setInvoiceNo] = useState(nextInvoiceNo);
  const [date, setDate] = useState(todayIso());
  const [selectedCustomer, setSelectedCustomer] = useState('Walk-in Customer');
  const [customCustomerName, setCustomCustomerName] = useState('');
  const [buyerPan, setBuyerPan] = useState('');
  const [buyerAddress, setBuyerAddress] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualSku, setManualSku] = useState('MANUAL');
  const [qty, setQty] = useState(1);
  const [unitPrice, setUnitPrice] = useState(firstProduct?.sellPrice ?? 0);
  const [unitCost, setUnitCost] = useState(firstProduct?.costPrice ?? 0);
  const [discount, setDiscount] = useState(0);
  const [applyTax, setApplyTax] = useState(vatRegistered && defaultTaxRate > 0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [status, setStatus] = useState<SaleStatus>('Paid');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const selectedProduct = products.find((p) => p.id === selectedProductId);
  const taxTreatment = selectedProduct?.taxTreatment ?? 'taxable';
  const productIsTaxable = taxTreatment === 'taxable';
  const effectiveVatRate = vatRegistered && productIsTaxable ? selectedProduct?.vatRate ?? defaultTaxRate : 0;
  const taxApplied = vatRegistered && productIsTaxable && applyTax;
  const vatInclusive = taxApplied && priceIncludesVat && effectiveVatRate > 0;

  const grossSubtotal = Math.max(0, qty * unitPrice - discount);
  let taxableAmount: number;
  let taxAmount: number;
  let total: number;
  let invoiceUnitPrice: number;
  if (vatInclusive) {
    // Entered rate is MRP (VAT-inclusive): extract VAT and store the VAT-exclusive rate.
    taxableAmount = round2((grossSubtotal * 100) / (100 + effectiveVatRate));
    taxAmount = round2(grossSubtotal - taxableAmount);
    total = round2(taxableAmount + taxAmount);
    invoiceUnitPrice = qty > 0 ? round2((taxableAmount + discount) / qty) : unitPrice;
  } else {
    taxableAmount = grossSubtotal;
    taxAmount = taxApplied ? round2((grossSubtotal * effectiveVatRate) / 100) : 0;
    total = round2(grossSubtotal + taxAmount);
    invoiceUnitPrice = unitPrice;
  }
  const profit = taxableAmount - qty * unitCost;
  const bsDate = safeBsDate(date);
  const todayBs = safeBsDate(todayIso());
  const fyStart = fiscalYearStartBs(todayIso()) ?? 2083;
  const prefix = (invoicePrefix || 'INV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'INV';
  const autoPlaceholder = `Auto: ${prefix}-${fyStart}-0001`;

  const handleProductChange = (pid: string) => {
    setSelectedProductId(pid);
    const prod = products.find((p) => p.id === pid);
    if (prod) {
      setUnitPrice(prod.sellPrice);
      setUnitCost(prod.costPrice);
    }
  };

  const handleCustomerChange = (name: string) => {
    setSelectedCustomer(name);
    const c = customers.find((x) => x.name === name);
    setBuyerPan(c?.pan ?? '');
    setBuyerAddress(c?.address ?? '');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!safeBsDate(date)) {
      setError('Invalid sale date. Choose a valid AD date supported by the Nepali calendar.');
      return;
    }
    const cleanPan = cleanPanInput(buyerPan);
    if (cleanPan && !PAN_PATTERN.test(cleanPan)) {
      setError('Buyer PAN must be exactly 9 digits (leave blank if not provided).');
      return;
    }
    setSaving(true);
    try {
      await onCreateSale(
        {
          invoiceNo: invoiceNo.trim(),
          date,
          customerName:
            selectedCustomer === '__custom__'
              ? customCustomerName.trim() || 'Walk-in Customer'
              : selectedCustomer,
          productId: selectedProduct?.id ?? '',
          sku: selectedProduct?.sku ?? (manualSku.trim() || 'MANUAL'),
          productName: selectedProduct?.name ?? (manualName.trim() || 'Retail Item'),
          qty,
          unitPrice: invoiceUnitPrice,
          unitCost,
          discount,
          taxAmount,
          paymentMethod,
          status,
          buyerPan: cleanPan,
          buyerAddress: buyerAddress.trim(),
        },
        selectedProduct?.stockQty
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record sale.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-slate-900">Record Retail Sale</h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 grid grid-cols-2 gap-3 text-xs overflow-auto">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Invoice #</label>
            <input
              type="text"
              maxLength={40}
              placeholder={autoPlaceholder}
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
              className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
            <p className="text-[10.5px] text-slate-500 mt-1">
              {invoiceNo.trim() ? 'Manual invoice number' : 'Blank = auto-numbered per fiscal year'}
            </p>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Date (AD)</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
            <p className="text-[10.5px] text-slate-500 mt-1 font-mono">
              BS: {bsDate || '—'} <span className="font-sans">(today {todayBs || '—'})</span>
            </p>
          </div>
          <div className="col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Select Product (auto-deducts stock)</label>
            <select
              value={selectedProductId}
              onChange={(e) => handleProductChange(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name} ({p.stockQty} {p.unit} in stock · {formatMoney(p.sellPrice, currency)}
                  {p.taxTreatment !== 'taxable' ? ` · ${p.taxTreatment === 'exempt' ? 'Exempt' : 'Zero-rated'}` : ''})
                </option>
              ))}
              <option value="">Manual / Custom Line Item</option>
            </select>
          </div>
          {!selectedProduct && (
            <>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Item Name</label>
                <input
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">SKU</label>
                <input
                  type="text"
                  value={manualSku}
                  onChange={(e) => setManualSku(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
            </>
          )}
          <div className="col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Customer</label>
            <select
              value={selectedCustomer}
              onChange={(e) => handleCustomerChange(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
            >
              <option value="Walk-in Customer">Walk-in Customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                  {c.phone ? ` · ${c.phone}` : ''}
                </option>
              ))}
              <option value="__custom__">Other / Type Customer Name...</option>
            </select>
            {selectedCustomer === '__custom__' && (
              <input
                type="text"
                required
                autoFocus
                maxLength={100}
                placeholder="Enter customer name"
                value={customCustomerName}
                onChange={(e) => setCustomCustomerName(e.target.value)}
                className="mt-2 w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
            )}
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Buyer PAN (9 digits)</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={15}
              placeholder="Optional; required for VAT buyers"
              value={buyerPan}
              onChange={(e) => setBuyerPan(e.target.value)}
              className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Buyer Address</label>
            <input
              type="text"
              maxLength={160}
              placeholder="City / District"
              value={buyerAddress}
              onChange={(e) => setBuyerAddress(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Unit Price{vatInclusive ? ' (incl. VAT)' : ''}
            </label>
            <input
              type="number"
              step="any"
              min="0"
              required
              value={unitPrice}
              onChange={(e) => setUnitPrice(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Quantity</label>
            <input
              type="number"
              step="any"
              min="0.01"
              required
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Discount</label>
            <input
              type="number"
              step="any"
              min="0"
              value={discount}
              onChange={(e) => setDiscount(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Unit Cost (for COGS)</label>
            <input
              type="number"
              step="any"
              min="0"
              value={unitCost}
              onChange={(e) => setUnitCost(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Payment Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
            >
              {PAYMENT_METHODS.map((pm) => (
                <option key={pm} value={pm}>
                  {pm}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Invoice Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as SaleStatus)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
            >
              {SALE_STATUSES.filter((s) => s !== 'Voided').map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          {vatRegistered ? (
            <label className="col-span-2 inline-flex items-start gap-2 text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={applyTax && productIsTaxable}
                disabled={!productIsTaxable}
                onChange={(e) => setApplyTax(e.target.checked)}
                className="mt-0.5 accent-[#107c41]"
              />
              <span>
                {productIsTaxable ? (
                  <>
                    Apply VAT ({effectiveVatRate}%)
                    {priceIncludesVat ? ' — price includes VAT, extracted automatically' : ' on top of price'}
                  </>
                ) : (
                  <>
                    {selectedProduct?.taxTreatment === 'exempt' ? 'Exempt supply' : 'Zero-rated supply'} — VAT not
                    charged
                  </>
                )}
              </span>
            </label>
          ) : (
            <p className="col-span-2 text-[11px] text-slate-500 pt-1">
              PAN-only shop (not VAT registered) — no VAT is charged on this invoice.
            </p>
          )}

          <div className="col-span-2 bg-slate-50 border border-slate-200 rounded-md p-3 font-mono tabular-nums flex items-center justify-between gap-4">
            <div className="shrink-0">
              <div className="text-[11px] font-sans text-slate-500">Est. Gross Profit</div>
              <div className={profit >= 0 ? 'font-semibold text-[#107c41]' : 'font-semibold text-red-700'}>
                {formatMoney(profit, currency)}
              </div>
            </div>
            <div className="text-right space-y-0.5">
              <div className="text-[11px] text-slate-600 flex justify-between gap-6">
                <span className="font-sans">Taxable Value</span>
                <span>{formatMoney(taxableAmount, currency)}</span>
              </div>
              <div className="text-[11px] text-slate-600 flex justify-between gap-6">
                <span className="font-sans">{vatRegistered ? `VAT (${taxApplied ? effectiveVatRate : 0}%)` : 'Tax'}</span>
                <span>{formatMoney(taxAmount, currency)}</span>
              </div>
              <div className="text-base font-bold text-slate-900 flex justify-between gap-6 pt-0.5 border-t border-slate-200">
                <span className="font-sans">Invoice Total</span>
                <span>{formatMoney(total, currency)}</span>
              </div>
            </div>
          </div>

          {error && (
            <p className="col-span-2 text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="col-span-2 pt-2 flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
            >
              {saving ? 'Recording...' : 'Save Sale'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
