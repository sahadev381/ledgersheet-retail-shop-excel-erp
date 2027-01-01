import { useState } from 'react';
import { Printer, Save, RotateCcw } from 'lucide-react';
import {
  BillPaperSize,
  BillTemplate,
  CurrencyCode,
  Customer,
  Sale,
  createDefaultBillTemplate,
  todayIso,
} from '../types/erp';
import { BillPreview } from './BillPreview';
import { adToBs } from '../lib/nepaliDate';

const ACCENT_SWATCHES = [
  { hex: '#107c41', name: 'Emerald' },
  { hex: '#0f172a', name: 'Slate' },
  { hex: '#1d4ed8', name: 'Royal Blue' },
  { hex: '#b91c1c', name: 'Crimson' },
  { hex: '#0f766e', name: 'Teal' },
];

const PAPER_SIZES: { id: BillPaperSize; label: string }[] = [
  { id: 'A4', label: 'A4 Invoice' },
  { id: '80mm', label: '80mm Thermal' },
  { id: '58mm', label: '58mm Mini' },
];

interface BillDesignerSheetProps {
  shopName: string;
  currency: CurrencyCode;
  template: BillTemplate;
  sales: Sale[];
  customers: Customer[];
  /** Shop PAN/VAT and address used when resetting the template to defaults. */
  shopPanVatNo?: string;
  shopAddress?: string;
  vatRegistered?: boolean;
  priceIncludesVat?: boolean;
  onSaveTemplate: (next: BillTemplate) => Promise<void>;
}

export function BillDesignerSheet({
  shopName,
  currency,
  template,
  sales,
  customers,
  shopPanVatNo = '',
  shopAddress = '',
  vatRegistered = true,
  priceIncludesVat = false,
  onSaveTemplate,
}: BillDesignerSheetProps) {
  const [draft, setDraft] = useState<BillTemplate>(template);
  const [saving, setSaving] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState<string>(sales[0]?.id ?? '');
  const today = todayIso();

  const sampleSale: Sale = {
    id: 'preview',
    ownerId: 'preview',
    invoiceNo: 'INV-2083-0001',
    date: today,
    dateBs: adToBs(today),
    customerName: customers[0]?.name ?? 'Sita Sharma',
    productId: '',
    sku: 'BEV-101',
    productName: 'Organic Arabica Coffee 500g',
    qty: 2,
    unitPrice: 1450,
    unitCost: 720,
    discount: 100,
    taxAmount: 364,
    totalAmount: 3164,
    grossProfit: 1360,
    paymentMethod: 'Cash',
    status: 'Paid',
    buyerPan: customers[0]?.pan || '301234567',
    buyerAddress: customers[0]?.address || 'New Road, Kathmandu',
  };

  const previewSale = sales.find((s) => s.id === selectedSaleId) ?? sampleSale;
  const previewCustomer = customers.find((c) => c.name === previewSale.customerName);

  const updateField = <K extends keyof BillTemplate>(key: K, value: BillTemplate[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveTemplate(draft);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDraft(createDefaultBillTemplate(shopName, { panVatNo: shopPanVatNo, address: shopAddress }));
  };

  const toggles: { key: keyof BillTemplate; label: string }[] = [
    { key: 'showPanVat', label: 'Show PAN / VAT Number' },
    { key: 'showBsDate', label: 'Show BS Date' },
    { key: 'showBuyerPan', label: 'Show Buyer PAN' },
    { key: 'showAmountInWords', label: 'Show Amount in Words' },
    { key: 'showCustomerPhone', label: 'Show Customer Phone' },
    { key: 'showSku', label: 'Show SKU Column' },
    { key: 'showDiscount', label: 'Show Discount Line' },
    { key: 'showTax', label: 'Show VAT / Tax Line' },
    { key: 'showPaymentMethod', label: 'Show Payment Method' },
    { key: 'showSignature', label: 'Show Signature Lines' },
    { key: 'showTerms', label: 'Show Terms & Conditions' },
  ];

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden bg-slate-50 ls-scrollbar-safe">
      {/* Left Controls Panel */}
      <aside className="no-print w-full lg:w-[360px] xl:w-[390px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-0 max-h-[50vh] lg:max-h-none">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Bill Designer</h2>
            <p className="text-[11px] text-slate-500">Applied automatically to printed bills</p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            title="Reset to default layout"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4 space-y-5 text-xs">
          {/* Paper Format */}
          <div>
            <label className="block font-semibold text-slate-800 mb-2">Paper Format</label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
              {PAPER_SIZES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => updateField('paperSize', p.id)}
                  className={`py-1.5 px-2 rounded text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    draft.paperSize === p.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Accent Color */}
          <div>
            <label className="block font-semibold text-slate-800 mb-2">Accent Color</label>
            <div className="flex items-center gap-2.5">
              {ACCENT_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  title={s.name}
                  onClick={() => updateField('accentColor', s.hex)}
                  style={{ backgroundColor: s.hex }}
                  className={`w-7 h-7 rounded-md transition-transform ${
                    draft.accentColor.toLowerCase() === s.hex.toLowerCase()
                      ? 'ring-2 ring-offset-2 ring-slate-900 scale-105'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Business Header */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <p className="font-semibold text-slate-800">Shop &amp; Invoice Header</p>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1">Bill Heading</label>
                <input
                  type="text"
                  maxLength={60}
                  value={draft.invoiceTitle}
                  onChange={(e) => updateField('invoiceTitle', e.target.value)}
                  placeholder="TAX INVOICE / CASH MEMO"
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1">Shop Name</label>
                <input
                  type="text"
                  maxLength={100}
                  value={draft.shopName}
                  onChange={(e) => updateField('shopName', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1">Tagline</label>
                <input
                  type="text"
                  maxLength={120}
                  value={draft.tagline}
                  onChange={(e) => updateField('tagline', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1">Address</label>
                <input
                  type="text"
                  maxLength={180}
                  value={draft.address}
                  onChange={(e) => updateField('address', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Phone</label>
                <input
                  type="text"
                  maxLength={40}
                  value={draft.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">PAN / VAT No.</label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="601234567"
                  value={draft.panVatNo}
                  onChange={(e) => updateField('panVatNo', e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1">Email (optional)</label>
                <input
                  type="email"
                  maxLength={120}
                  value={draft.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-2 pt-3 border-t border-slate-200">
            <p className="font-semibold text-slate-800 mb-1">Visible Sections</p>
            <div className="grid grid-cols-1 gap-1.5">
              {toggles.map((t) => (
                <label key={t.key} className="flex items-center justify-between py-1 cursor-pointer">
                  <span className="text-slate-700">{t.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(draft[t.key])}
                    onChange={(e) => updateField(t.key, e.target.checked as never)}
                    className="w-4 h-4 accent-[#107c41] rounded"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Payment QR */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200">
            <p className="font-semibold text-slate-800">Payment QR (bill + web shop checkout)</p>
            <div>
              <label className="block text-slate-600 mb-1">QR Label</label>
              <input
                type="text"
                maxLength={80}
                placeholder="Scan to pay (Fonepay/eSewa)"
                value={draft.qrLabel ?? ''}
                onChange={(e) => updateField('qrLabel', e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Payment ID / QR Payload</label>
              <input
                type="text"
                maxLength={300}
                placeholder="e.g. MERCHANT@fonepay or full QR string"
                value={draft.qrPaymentId ?? ''}
                onChange={(e) => updateField('qrPaymentId', e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
              <p className="text-[10px] text-slate-400 mt-1">Khali rakhyo bhane bill ma QR dekhdaina.</p>
            </div>
          </div>

          {/* Footer & Terms */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200">
            <p className="font-semibold text-slate-800">Footer Notes</p>
            <div>
              <label className="block text-slate-600 mb-1">Thank You Message</label>
              <input
                type="text"
                maxLength={180}
                value={draft.footerNote}
                onChange={(e) => updateField('footerNote', e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Terms &amp; Conditions</label>
              <textarea
                rows={2}
                maxLength={240}
                value={draft.termsNote}
                onChange={(e) => updateField('termsNote', e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
            </div>
          </div>
        </div>

        {/* Save Bar */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Design'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </aside>

      {/* Right Live Preview Canvas */}
      <section className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="no-print h-11 shrink-0 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-slate-600">
            Live Preview · <span className="font-mono text-slate-900">{draft.paperSize}</span>
          </span>
          {sales.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-slate-500 hidden sm:inline">Preview invoice:</span>
              <select
                value={selectedSaleId}
                onChange={(e) => setSelectedSaleId(e.target.value)}
                className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono outline-none focus:border-[#107c41]"
              >
                {sales.slice(0, 30).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.invoiceNo} · {s.customerName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-auto p-6 lg:p-10 bg-slate-100 print:p-0 print:bg-white">
          <BillPreview
            template={draft}
            sale={previewSale}
            customer={previewCustomer}
            currency={currency}
            vatRegistered={vatRegistered}
            priceIncludesVat={priceIncludesVat}
          />
        </div>
      </section>
    </div>
  );
}
