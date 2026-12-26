import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { BillTemplate, CurrencyCode, Customer, Sale, formatMoney } from '../types/erp';
import { adToBs } from '../lib/nepaliDate';
import { amountInWordsNpr } from '../lib/numberToWords';

interface BillPreviewProps {
  template: BillTemplate;
  sale: Sale;
  customer?: Customer;
  currency: CurrencyCode;
  /** Shop VAT registration status; controls VAT vs Tax labels and the MRP-inclusive note. */
  vatRegistered?: boolean;
  priceIncludesVat?: boolean;
}

function resolveBsDate(sale: Sale): string {
  if (sale.dateBs) return sale.dateBs;
  try {
    return adToBs(sale.date);
  } catch {
    return '';
  }
}

export function BillPreview({
  template,
  sale,
  customer,
  currency,
  vatRegistered = true,
  priceIncludesVat = false,
}: BillPreviewProps) {
  const isThermal58 = template.paperSize === '58mm';
  const isThermal80 = template.paperSize === '80mm';
  const isThermal = isThermal58 || isThermal80;
  const lineSubtotal = sale.qty * sale.unitPrice;
  const taxableAmount = Math.max(0, lineSubtotal - sale.discount);
  const accent = /^#[0-9a-fA-F]{6}$/.test(template.accentColor) ? template.accentColor : '#107c41';
  const dateBs = resolveBsDate(sale);
  const buyerPan = (sale.buyerPan || customer?.pan || '').trim();
  const buyerAddress = (sale.buyerAddress || customer?.address || '').trim();
  const buyerPhone = customer?.phone || '';
  const taxLabel = vatRegistered ? 'VAT' : 'Tax';
  const amountInWords = amountInWordsNpr(sale.totalAmount);
  const vatNoLabel = vatRegistered ? 'PAN / VAT No' : 'PAN No';
  const [qrDataUrl, setQrDataUrl] = useState('');
  useEffect(() => {
    const payload = (template.qrPaymentId ?? '').trim();
    if (!payload) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(payload, { width: 220, margin: 1 })
      .then((url) => { if (!cancelled) setQrDataUrl(url); })
      .catch(() => { if (!cancelled) setQrDataUrl(''); });
    return () => { cancelled = true; };
  }, [template.qrPaymentId]);

  if (isThermal) {
    return (
      <div
        className={`bg-white text-slate-900 border border-slate-200 mx-auto font-mono shadow-sm print:shadow-none print:border-0 ${
          isThermal58 ? 'w-[240px] p-3 text-[10.5px]' : 'w-[310px] p-4 text-[11.5px]'
        }`}
      >
        {/* Header */}
        <div className="text-center border-b border-dashed border-slate-400 pb-2.5">
          <div className="font-sans font-bold text-sm leading-tight" style={{ color: accent }}>
            {template.shopName}
          </div>
          {template.tagline && <div className="font-sans text-[10px] text-slate-600 mt-0.5">{template.tagline}</div>}
          {template.address && <div className="font-sans text-[10px] text-slate-600 mt-0.5">{template.address}</div>}
          {template.phone && <div className="text-[10px] text-slate-600">Tel: {template.phone}</div>}
          {template.showPanVat && template.panVatNo && (
            <div className="text-[10px] font-semibold text-slate-800 mt-0.5">
              {vatNoLabel}: {template.panVatNo}
            </div>
          )}
          <div className="mt-2 pt-1.5 border-t border-dotted border-slate-300 font-sans font-bold text-[11px] tracking-wider uppercase text-slate-900">
            {template.invoiceTitle}
          </div>
          <div className="font-sans text-[9px] uppercase tracking-wider text-slate-500 mt-0.5">
            Original for Buyer · Duplicate for Seller
          </div>
        </div>

        {/* Meta */}
        <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Bill No:</span>
            <span className="font-semibold">{sale.invoiceNo}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Date (AD):</span>
            <span>{sale.date}</span>
          </div>
          {template.showBsDate && dateBs && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Date (BS):</span>
              <span>{dateBs}</span>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Customer:</span>
            <span className="font-sans text-right truncate max-w-[150px]">{sale.customerName}</span>
          </div>
          {buyerAddress && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Address:</span>
              <span className="font-sans text-right max-w-[150px]">{buyerAddress}</span>
            </div>
          )}
          {template.showBuyerPan && buyerPan && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Buyer PAN:</span>
              <span className="font-semibold">{buyerPan}</span>
            </div>
          )}
          {template.showCustomerPhone && buyerPhone && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Phone:</span>
              <span>{buyerPhone}</span>
            </div>
          )}
        </div>

        {/* Items */}
        <div className="py-2 border-b border-dashed border-slate-400">
          <div className="flex justify-between font-bold pb-1 border-b border-dotted border-slate-300 mb-1">
            <span>Item</span>
            <span>Amt</span>
          </div>
          <div>
            <div className="font-sans font-medium text-slate-900 leading-snug">{sale.productName}</div>
            <div className="flex justify-between text-slate-700 mt-0.5 tabular-nums">
              <span>
                {template.showSku ? `${sale.sku} · ` : ''}
                {sale.qty} × {formatMoney(sale.unitPrice, currency)}
              </span>
              <span className="font-semibold text-slate-900">{formatMoney(lineSubtotal, currency)}</span>
            </div>
          </div>
        </div>

        {/* Totals */}
        <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5 tabular-nums">
          <div className="flex justify-between">
            <span className="text-slate-600">Subtotal</span>
            <span>{formatMoney(lineSubtotal, currency)}</span>
          </div>
          {template.showDiscount && (
            <div className="flex justify-between">
              <span className="text-slate-600">Discount</span>
              <span>−{formatMoney(sale.discount, currency)}</span>
            </div>
          )}
          {template.showTax && (
            <>
              <div className="flex justify-between">
                <span className="text-slate-600">Taxable Value</span>
                <span>{formatMoney(taxableAmount, currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">{taxLabel}</span>
                <span>{formatMoney(sale.taxAmount, currency)}</span>
              </div>
            </>
          )}
          <div
            className="flex justify-between font-bold text-xs pt-1.5 mt-1 border-t border-slate-300"
            style={{ color: accent }}
          >
            <span>NET TOTAL</span>
            <span>{formatMoney(sale.totalAmount, currency)}</span>
          </div>
          {template.showTax && vatRegistered && priceIncludesVat && sale.taxAmount > 0 && (
            <div className="font-sans text-[9px] text-slate-500 pt-0.5">{taxLabel} included in MRP.</div>
          )}
          {template.showPaymentMethod && (
            <div className="flex justify-between text-[10px] text-slate-600 pt-1">
              <span>Payment</span>
              <span>
                {sale.paymentMethod} ({sale.status})
              </span>
            </div>
          )}
        </div>

        {template.showAmountInWords && (
          <div className="py-2 border-b border-dashed border-slate-400 font-sans text-[10px] leading-snug">
            <span className="text-slate-500">Amount in Words: </span>
            <span className="font-medium text-slate-900">{amountInWords}</span>
          </div>
        )}

        {qrDataUrl && (
          <div className="pt-3 text-center font-sans">
            <img src={qrDataUrl} alt="Payment QR" className="mx-auto w-[86px] h-[86px]" />
            <p className="text-[9.5px] font-medium text-slate-700 mt-1">{template.qrLabel || 'Scan to pay'}</p>
          </div>
        )}

        {/* Signature & Footer */}
        {template.showSignature && (
          <div className="pt-6 text-right">
            <div className="inline-block border-t border-slate-400 pt-1 text-[9.5px] font-sans text-slate-600">
              Authorized Signatory
            </div>
          </div>
        )}
        <div className="pt-3 text-center font-sans space-y-1">
          {template.footerNote && <p className="text-[10.5px] font-medium text-slate-800">{template.footerNote}</p>}
          {template.showTerms && template.termsNote && (
            <p className="text-[9.5px] text-slate-500 leading-snug">{template.termsNote}</p>
          )}
        </div>
      </div>
    );
  }

  // A4 Tax Invoice Layout
  return (
    <div className="bg-white text-slate-900 border border-slate-200 mx-auto w-full max-w-[680px] p-8 shadow-sm print:shadow-none print:border-0 print:max-w-none print:p-6">
      {/* Top Color Strip */}
      <div className="h-1.5 w-full rounded-sm mb-6" style={{ backgroundColor: accent }} />

      {/* Header */}
      <div className="flex items-start justify-between gap-6 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight" style={{ color: accent }}>
            {template.shopName}
          </h2>
          {template.tagline && <p className="text-xs text-slate-600">{template.tagline}</p>}
          {template.address && <p className="text-xs text-slate-600">{template.address}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
            {template.phone && <span>Phone: {template.phone}</span>}
            {template.email && <span>Email: {template.email}</span>}
          </div>
          {template.showPanVat && template.panVatNo && (
            <p className="text-xs font-mono font-semibold text-slate-800 pt-1">
              {vatNoLabel}: {template.panVatNo}
            </p>
          )}
        </div>

        <div className="text-right shrink-0 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 pb-0.5">
            Original for Buyer · Duplicate for Seller
          </div>
          <div className="text-base font-bold tracking-wider uppercase text-slate-900">
            {template.invoiceTitle}
          </div>
          <div className="text-xs font-mono text-slate-700">
            Bill No: <span className="font-semibold text-slate-900">{sale.invoiceNo}</span>
          </div>
          <div className="text-xs font-mono text-slate-600">Date (AD): {sale.date}</div>
          {template.showBsDate && dateBs && (
            <div className="text-xs font-mono text-slate-600">Date (BS): {dateBs}</div>
          )}
          {template.showPaymentMethod && (
            <div className="text-xs text-slate-600">
              {sale.paymentMethod} · <span className="font-semibold text-slate-800">{sale.status}</span>
            </div>
          )}
        </div>
      </div>

      {/* Bill To */}
      <div className="py-4 flex items-start justify-between gap-6 text-xs">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-1">Billed To</p>
          <p className="text-sm font-semibold text-slate-900">{sale.customerName}</p>
          {buyerAddress && <p className="text-slate-600 mt-0.5">{buyerAddress}</p>}
          {template.showCustomerPhone && buyerPhone && (
            <p className="font-mono text-slate-600 mt-0.5">Tel: {buyerPhone}</p>
          )}
          {customer?.email && <p className="text-slate-500">{customer.email}</p>}
          {template.showBuyerPan && (
            <p className="font-mono text-slate-700 mt-0.5">
              Buyer PAN: <span className="font-semibold">{buyerPan || '—'}</span>
            </p>
          )}
        </div>
      </div>

      {/* Line Items Table */}
      <div className="border border-slate-200 rounded-md overflow-hidden">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="text-white" style={{ backgroundColor: accent }}>
              <th className="px-3 py-2 text-left font-semibold w-10">S.N.</th>
              {template.showSku && <th className="px-3 py-2 text-left font-semibold w-28">SKU</th>}
              <th className="px-3 py-2 text-left font-semibold">Particulars / Description</th>
              <th className="px-3 py-2 text-right font-semibold w-16">Qty</th>
              <th className="px-3 py-2 text-right font-semibold w-28">Rate</th>
              <th className="px-3 py-2 text-right font-semibold w-32">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            <tr>
              <td className="px-3 py-3 font-mono text-slate-500">1</td>
              {template.showSku && <td className="px-3 py-3 font-mono text-slate-600">{sale.sku}</td>}
              <td className="px-3 py-3 font-medium text-slate-900">{sale.productName}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums">{sale.qty}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums">{formatMoney(sale.unitPrice, currency)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                {formatMoney(lineSubtotal, currency)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {qrDataUrl && (
        <div className="mt-4 text-center">
          <img src={qrDataUrl} alt="Payment QR" className="mx-auto w-[104px] h-[104px]" />
          <p className="text-[11px] font-medium text-slate-700 mt-1">{template.qrLabel || 'Scan to pay'}</p>
        </div>
      )}

      {/* Totals */}
      <div className="mt-5 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
        <div className="text-xs text-slate-500 max-w-xs space-y-1">
          {template.footerNote && <p className="font-medium text-slate-800">{template.footerNote}</p>}
          {template.showTerms && template.termsNote && <p className="leading-relaxed">{template.termsNote}</p>}
        </div>

        <div className="w-full sm:w-64 space-y-1.5 text-xs font-mono tabular-nums">
          <div className="flex justify-between text-slate-600">
            <span className="font-sans">Subtotal</span>
            <span>{formatMoney(lineSubtotal, currency)}</span>
          </div>
          {template.showDiscount && (
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">Discount</span>
              <span>−{formatMoney(sale.discount, currency)}</span>
            </div>
          )}
          {template.showTax && (
            <>
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">Taxable Value</span>
                <span>{formatMoney(taxableAmount, currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">{taxLabel}</span>
                <span>{formatMoney(sale.taxAmount, currency)}</span>
              </div>
            </>
          )}
          <div
            className="flex justify-between text-sm font-bold pt-2 border-t-2"
            style={{ borderColor: accent, color: accent }}
          >
            <span className="font-sans">Grand Total</span>
            <span>{formatMoney(sale.totalAmount, currency)}</span>
          </div>
          {template.showTax && vatRegistered && priceIncludesVat && sale.taxAmount > 0 && (
            <div className="text-[10px] font-sans text-slate-500 text-right">{taxLabel} included in MRP.</div>
          )}
        </div>
      </div>

      {/* Amount in words */}
      {template.showAmountInWords && (
        <div className="mt-4 border border-slate-200 rounded-md px-3.5 py-2.5 text-xs">
          <span className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold block mb-0.5">
            Amount in Words
          </span>
          <span className="font-medium text-slate-900">{amountInWords}</span>
        </div>
      )}

      {/* Signatures */}
      {template.showSignature && (
        <div className="mt-14 pt-4 flex items-end justify-between text-xs text-slate-600">
          <div className="border-t border-slate-400 pt-1.5 w-40 text-center">Customer Signature</div>
          <div className="border-t border-slate-400 pt-1.5 w-44 text-center font-medium text-slate-800">
            Authorized Signatory
          </div>
        </div>
      )}
    </div>
  );
}
