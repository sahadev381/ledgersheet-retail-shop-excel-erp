import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScanBarcode, ShoppingBasket, Trash2, Minus, Plus, Printer, X, Wallet, Camera } from 'lucide-react';
import { CameraQrScannerModal } from './CameraQrScannerModal';
import {
  closePosShift,
  createSale,
  fetchCurrentShift,
  managerApprove,
  openPosShift,
} from '../lib/erpService';
import { formatMoney, todayIso } from '../types/erp';
import type { Customer, PaymentMethod, PosShift, Product, Sale } from '../types/erp';

interface PosSheetProps {
  products: Product[];
  customers: Customer[];
  shopName: string;
  vatRegistered: boolean;
  taxRate: number;
  priceIncludesVat: boolean;
  role?: string;
  onChanged: () => void;
  notify: (msg: string) => void;
}

type CartLine = { product: Product; qty: number };

const inputCls =
  'px-3 py-2 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white w-full';
const CASHIER_DISCOUNT_LIMIT_PCT = 5;

export function PosSheet({
  products,
  customers,
  shopName,
  vatRegistered,
  taxRate,
  priceIncludesVat,
  role,
  onChanged,
  notify,
}: PosSheetProps) {
  const [shift, setShift] = useState<PosShift | null>(null);
  const [lastClosed, setLastClosed] = useState<PosShift | null>(null);
  const [openingCash, setOpeningCash] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [scanTerm, setScanTerm] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [discountPctText, setDiscountPctText] = useState('0');
  const [customerId, setCustomerId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [managerPin, setManagerPin] = useState('');
  const [needPin, setNeedPin] = useState(false);
  const [receipt, setReceipt] = useState<{ sales: Sale[]; total: number; discountPct: number } | null>(null);
  const scanRef = useRef<HTMLInputElement | null>(null);
  const [priceTier, setPriceTier] = useState<'retail' | 'wholesale' | 'mrp'>('retail');
  const [showCamera, setShowCamera] = useState(false);

  const tierPrice = useCallback(
    (p: Product): number => {
      if (priceTier === 'wholesale') return p.wholesalePrice && p.wholesalePrice > 0 ? p.wholesalePrice : p.sellPrice;
      if (priceTier === 'mrp') return p.mrpPrice && p.mrpPrice > 0 ? p.mrpPrice : p.sellPrice;
      return p.sellPrice;
    },
    [priceTier]
  );

  const loadShift = useCallback(async () => {
    try {
      setShift(await fetchCurrentShift());
    } catch {
      setShift(null);
    }
  }, []);

  useEffect(() => {
    void loadShift();
    scanRef.current?.focus();
  }, [loadShift]);

  const lines: CartLine[] = useMemo(
    () =>
      products
        .filter((p) => cart[p.id])
        .map((p) => ({ product: p, qty: cart[p.id] })),
    [products, cart]
  );

  const matches = useMemo(() => {
    const q = scanTerm.trim().toLowerCase();
    return q
      ? products.filter((p) => p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 8)
      : [];
  }, [products, scanTerm]);

  const discountPct = Math.max(0, Math.min(100, Number(discountPctText) || 0));

  const estimateLineTotal = useCallback(
    (line: CartLine): number => {
      const gross = line.qty * tierPrice(line.product) * (1 - discountPct / 100);
      if (!vatRegistered || line.product.taxTreatment !== 'taxable') return Math.round(gross * 100) / 100;
      const rate = line.product.vatRate ?? taxRate;
      return Math.round((priceIncludesVat ? gross : gross * (1 + rate / 100)) * 100) / 100;
    },
    [discountPct, vatRegistered, taxRate, priceIncludesVat, tierPrice]
  );

  const estimatedTotal = lines.reduce((sum, l) => sum + estimateLineTotal(l), 0);
  const grossTotal = lines.reduce((sum, l) => sum + l.qty * tierPrice(l.product), 0);

  const setQty = (product: Product, qty: number) => {
    setCart((prev) => {
      const next = { ...prev };
      const clamped = Math.max(0, Math.min(product.stockQty, Math.round(qty * 100) / 100));
      if (clamped <= 0) delete next[product.id];
      else next[product.id] = clamped;
      return next;
    });
  };

  const addByCode = (rawCode: string): boolean => {
    const q = rawCode.trim().toLowerCase();
    if (!q) return false;
    const exact = products.find((p) => p.sku.toLowerCase() === q);
    const target = exact ?? products.find((p) => p.name.toLowerCase().includes(q));
    if (!target) {
      setError(`No product matches "${rawCode.trim()}".`);
      return false;
    }
    if (target.stockQty <= 0) {
      setError(`${target.name} is out of stock.`);
      return false;
    }
    setError(null);
    setQty(target, (cart[target.id] ?? 0) + 1);
    return true;
  };

  const addByScan = () => {
    if (addByCode(scanTerm)) {
      setScanTerm('');
      scanRef.current?.focus();
    }
  };

  const handleOpenShift = async () => {
    setBusy(true);
    setError(null);
    try {
      const opened = await openPosShift(Number(openingCash) || 0);
      setShift(opened);
      setOpeningCash('');
      notify('POS shift opened.');
      scanRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open shift.');
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async () => {
    setBusy(true);
    setError(null);
    try {
      const closed = await closePosShift(Number(countedCash));
      setLastClosed(closed);
      setShift(null);
      setCountedCash('');
      notify('POS shift closed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close shift.');
    } finally {
      setBusy(false);
    }
  };

  const doCheckout = async (approvalToken?: string) => {
    if (!shift) {
      setError('Open a POS shift before billing.');
      return;
    }
    if (lines.length === 0) return;
    const customer = customers.find((c) => c.id === customerId);
    if (paymentMethod === 'Credit' && !customer) {
      setError('Select a registered customer for credit sales.');
      return;
    }
    for (const l of lines) {
      if (l.qty > l.product.stockQty) {
        setError(`Only ${l.product.stockQty} x ${l.product.name} in stock.`);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const created: Sale[] = [];
      for (const l of lines) {
        const lineUnitPrice = tierPrice(l.product);
        const lineGross = l.qty * lineUnitPrice;
        const lineDiscount = Math.round(lineGross * (discountPct / 100) * 100) / 100;
        const sale = await createSale(
          {
            invoiceNo: '',
            date: todayIso(),
            customerName: customer?.name ?? 'Walk-in Customer',
            productId: l.product.id,
            sku: l.product.sku,
            productName: l.product.name,
            qty: l.qty,
            unitPrice: lineUnitPrice,
            unitCost: l.product.costPrice,
            discount: lineDiscount,
            paymentMethod,
            status: paymentMethod === 'Credit' ? 'Pending' : 'Paid',
          },
          approvalToken
        );
        created.push(sale);
      }
      setReceipt({ sales: created, total: created.reduce((s, x) => s + x.totalAmount, 0), discountPct });
      setCart({});
      setDiscountPctText('0');
      setCustomerId('');
      setPaymentMethod('Cash');
      setNeedPin(false);
      setManagerPin('');
      onChanged();
      await loadShift();
      scanRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = () => {
    if (role === 'cashier' && discountPct > CASHIER_DISCOUNT_LIMIT_PCT) {
      setNeedPin(true);
      setError(null);
      return;
    }
    void doCheckout();
  };

  const handleApprovePin = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await managerApprove(managerPin.trim());
      await doCheckout(res.approvalToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manager approval failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-6xl mx-auto">
        {/* Shift bar */}
        {shift ? (
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 mb-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">
              <Wallet className="w-3.5 h-3.5" /> Shift open · {shift.openedBy || 'staff'}
            </span>
            <span className="text-xs text-slate-500">
              Opening cash {formatMoney(shift.openingCash)} · since {shift.openedAt.slice(0, 16).replace('T', ' ')}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <input
                value={countedCash}
                onChange={(e) => setCountedCash(e.target.value)}
                inputMode="decimal"
                placeholder="Counted cash (NPR)"
                className="w-40 px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41]"
              />
              <button
                type="button"
                disabled={busy || countedCash === ''}
                onClick={() => void handleCloseShift()}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-md"
              >
                Close Shift
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 mb-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">No open shift</span>
            <span className="text-[11px] text-slate-500">Billing needs an open shift. Enter the opening cash float to start.</span>
            <div className="ml-auto flex items-center gap-2">
              <input
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                inputMode="decimal"
                placeholder="Opening cash (NPR)"
                className="w-44 px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41]"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleOpenShift()}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
              >
                Open Shift
              </button>
            </div>
          </div>
        )}

        {lastClosed && (
          <div className="mb-3 flex items-center gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
            <span className="text-slate-600">
              Last shift closed · Expected{' '}
              <strong className="tabular-nums">{formatMoney(lastClosed.expectedCash ?? 0)}</strong> · Counted{' '}
              <strong className="tabular-nums">{formatMoney(lastClosed.countedCash ?? 0)}</strong> · Difference{' '}
              <strong className={`tabular-nums ${(lastClosed.difference ?? 0) !== 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                {formatMoney(lastClosed.difference ?? 0)}
              </strong>
            </span>
            <button type="button" onClick={() => setLastClosed(null)} className="ml-auto text-slate-400 hover:text-slate-600" aria-label="Dismiss">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}

        <div className="ls-card-grid grid lg:grid-cols-[1fr_360px] gap-4 items-start">
          <section className="bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <ScanBarcode className="w-4 h-4" /> Scan barcode or search SKU / product
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={priceTier}
                  onChange={(e) => setPriceTier(e.target.value as 'retail' | 'wholesale' | 'mrp')}
                  className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white outline-none focus:border-[#107c41]"
                  aria-label="Price tier"
                >
                  <option value="retail">Retail</option>
                  <option value="wholesale">Wholesale</option>
                  <option value="mrp">MRP</option>
                </select>
                <button
                  type="button"
                  onClick={() => setShowCamera(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                >
                  <Camera className="w-3.5 h-3.5" /> Camera Scan
                </button>
              </div>
            </div>
            <input
              ref={scanRef}
              value={scanTerm}
              onChange={(e) => setScanTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addByScan();
                }
              }}
              placeholder="Scanner ma scan garnus, wa SKU type garera Enter…"
              className={`${inputCls} font-mono`}
            />
            <p className="text-[11px] text-slate-400 mt-1">
              USB barcode scanner huncha bhane yei field ma scan garda product cart ma add hunchha. Exact SKU match pahila, tyas pachi first search result.
            </p>

            {matches.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-md overflow-hidden">
                {matches.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={p.stockQty <= 0}
                      onClick={() => {
                        setQty(p, (cart[p.id] ?? 0) + 1);
                        setScanTerm('');
                        scanRef.current?.focus();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:opacity-50"
                    >
                      {p.imageUrl ? (
                        <img src={p.imageUrl} alt="" className="w-9 h-9 rounded-md object-cover border border-slate-200 shrink-0" />
                      ) : (
                        <span className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-400 shrink-0">
                          {p.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-slate-400 w-20 shrink-0">{p.sku}</span>
                      <span className="font-medium text-slate-800 truncate">{p.name}</span>
                      <span className="ml-auto text-slate-500 tabular-nums shrink-0">{formatMoney(tierPrice(p))}</span>
                      <span className={`text-[11px] shrink-0 ${p.stockQty > 0 ? 'text-slate-400' : 'text-red-600'}`}>
                        {p.stockQty > 0 ? `${p.stockQty} in stock` : 'Out of stock'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {lines.length === 0 ? (
              <p className="text-sm text-slate-400 py-10 text-center">Cart khali cha — scan garera suru garnus.</p>
            ) : (
              <ul className="mt-4 space-y-2">
                {lines.map((l) => (
                  <li key={l.product.id} className="flex items-center gap-2 border border-slate-200 rounded-md px-3 py-2">
                    {l.product.imageUrl && (
                      <img src={l.product.imageUrl} alt="" className="w-9 h-9 rounded-md object-cover border border-slate-200 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-800 truncate">{l.product.name}</p>
                      <p className="text-[11px] text-slate-400 font-mono">{l.product.sku} · {formatMoney(tierPrice(l.product))} each</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" aria-label="Decrease" onClick={() => setQty(l.product, l.qty - 1)} className="w-7 h-7 border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100">
                        {l.qty <= 1 ? <Trash2 className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                      </button>
                      <input
                        value={l.qty}
                        onChange={(e) => setQty(l.product, Number(e.target.value) || 0)}
                        inputMode="decimal"
                        className="w-14 px-1 py-1 text-sm text-center border border-slate-200 rounded-md outline-none focus:border-[#107c41] tabular-nums"
                      />
                      <button type="button" aria-label="Increase" onClick={() => setQty(l.product, l.qty + 1)} className="w-7 h-7 border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100">
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <span className="w-24 text-right text-sm font-semibold tabular-nums shrink-0">{formatMoney(estimateLineTotal(l))}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="bg-white border border-slate-200 rounded-lg p-4 lg:sticky lg:top-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBasket className="w-4 h-4" /> Bill
            </h2>
            <div className="space-y-1 text-xs text-slate-600">
              <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{formatMoney(grossTotal)}</span></div>
              <div className="flex justify-between"><span>Discount {discountPct > 0 ? `(${discountPct}%)` : ''}</span><span className="tabular-nums">−{formatMoney(Math.round(grossTotal * discountPct) / 100)}</span></div>
              <div className="flex justify-between text-sm font-bold text-slate-900 border-t border-slate-200 pt-2">
                <span>Total payable</span><span className="tabular-nums">{formatMoney(estimatedTotal)}</span>
              </div>
              <p className="text-[10px] text-slate-400">
                {vatRegistered ? (priceIncludesVat ? 'VAT included tala bill ma breakdown aauchha.' : 'VAT bill ma add huncha.') : 'Non-VAT shop: VAT lagdaina.'}
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Discount %</label>
              <input value={discountPctText} onChange={(e) => setDiscountPctText(e.target.value)} inputMode="decimal" className={inputCls} />
              {role === 'cashier' && discountPct > CASHIER_DISCOUNT_LIMIT_PCT && (
                <p className="text-[11px] text-amber-600 mt-1">5% bhanda mathi manager PIN chahinchha.</p>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Customer {paymentMethod === 'Credit' ? '(required for credit)' : '(optional)'}</label>
              <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={inputCls}>
                <option value="">Walk-in Customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Payment</label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['Cash', 'Card', 'Digital Wallet', 'Bank Transfer', 'Credit'] as PaymentMethod[]).slice(0, 3).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`px-2 py-2 text-xs font-medium rounded-md border ${paymentMethod === m ? 'bg-[#107c41] text-white border-[#107c41]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                {(['Bank Transfer', 'Credit'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`px-2 py-2 text-xs font-medium rounded-md border ${paymentMethod === m ? 'bg-[#107c41] text-white border-[#107c41]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {needPin ? (
              <div className="border border-amber-200 bg-amber-50 rounded-md p-3 space-y-2">
                <p className="text-xs font-medium text-amber-800">Discount {discountPct}% — manager PIN chahiyo</p>
                <input
                  value={managerPin}
                  onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  inputMode="numeric"
                  placeholder="Manager PIN"
                  className={inputCls}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleApprovePin();
                    }
                  }}
                />
                <div className="flex gap-2">
                  <button type="button" disabled={busy || managerPin.length < 4} onClick={() => void handleApprovePin()} className="flex-1 px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                    Approve &amp; Bill
                  </button>
                  <button type="button" onClick={() => { setNeedPin(false); setManagerPin(''); }} className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy || lines.length === 0 || !shift}
                onClick={handleCheckout}
                className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-50 rounded-md"
              >
                {busy ? 'Billing…' : !shift ? 'Open shift to bill' : 'Bill & Print'}
              </button>
            )}
            {!shift && lines.length > 0 && <p className="text-[11px] text-slate-400">Shift kholepachi bill garnus.</p>}
          </aside>
        </div>
      </div>

      {showCamera && (
        <CameraQrScannerModal
          onCode={(code) => {
            addByCode(code);
          }}
          onClose={() => {
            setShowCamera(false);
            scanRef.current?.focus();
          }}
        />
      )}

      {receipt && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="thermal-receipt bg-white border border-slate-200 rounded-lg w-full max-w-[340px] shadow-xl p-5 text-xs font-mono">
            <p className="text-center font-bold text-sm">{shopName}</p>
            <p className="text-center text-slate-500">{todayIso()}</p>
            <div className="border-t border-dashed border-slate-300 my-2" />
            {receipt.sales.map((s) => (
              <div key={s.id} className="flex justify-between gap-2 py-0.5">
                <span className="truncate">{s.invoiceNo} · {s.productName} × {s.qty}</span>
                <span className="tabular-nums shrink-0">{formatMoney(s.totalAmount)}</span>
              </div>
            ))}
            <div className="border-t border-dashed border-slate-300 my-2" />
            {receipt.discountPct > 0 && <p className="text-right">Discount: {receipt.discountPct}%</p>}
            <p className="text-right font-bold text-sm">TOTAL {formatMoney(receipt.total)}</p>
            <p className="text-center text-slate-500 mt-2">Thank you! · LedgerSheet POS</p>
            <div className="no-print flex gap-2 mt-4 font-sans">
              <button type="button" onClick={() => window.print()} className="flex-1 px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md inline-flex items-center justify-center gap-1.5">
                <Printer className="w-3.5 h-3.5" /> Print (80mm)
              </button>
              <button type="button" onClick={() => { setReceipt(null); scanRef.current?.focus(); }} className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md">
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
