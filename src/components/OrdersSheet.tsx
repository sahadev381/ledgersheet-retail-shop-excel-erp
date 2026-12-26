import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Globe, MessageCircle, Printer, QrCode, RefreshCw, ShoppingBag, TicketPercent, Trash2, X } from 'lucide-react';
import QRCode from 'qrcode';
import { createStoreCoupon, deleteStoreCoupon, fetchStoreCoupons, fetchStoreOrders, updateStoreOrderStatus } from '../lib/erpService';
import { formatMoney } from '../types/erp';
import type { StoreCoupon, StoreOrder, StoreOrderStatus } from '../types/store';
import { waPhone } from './PartyLedgerModal';

interface OrdersSheetProps {
  shopUsername: string;
  shopName?: string;
  storeEnabled: boolean;
  canCustomizePage?: boolean;
  onChanged: () => void;
  onOpenSettings: () => void;
  onOpenFrontpage?: () => void;
}

const STATUS_STYLES: Record<StoreOrderStatus, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  confirmed: 'bg-sky-50 text-sky-700 border-sky-200',
  packed: 'bg-violet-50 text-violet-700 border-violet-200',
  delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
};

const PAYMENT_LABELS: Record<StoreOrder['paymentMethod'], string> = {
  cod: 'Cash on Delivery',
  esewa: 'eSewa (to confirm)',
  khalti: 'Khalti (to confirm)',
  bank: 'Bank Transfer (to confirm)',
};

export function OrdersSheet({ shopUsername, shopName = 'My Shop', storeEnabled, canCustomizePage = true, onChanged, onOpenSettings, onOpenFrontpage }: OrdersSheetProps) {
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [coupons, setCoupons] = useState<StoreCoupon[] | null>(null);
  const [couponForm, setCouponForm] = useState({ code: '', discountType: 'percent' as 'percent' | 'fixed', discountValue: '', minSubtotal: '', expiresDate: '' });

  const loadCoupons = useCallback(async () => {
    try {
      setCoupons(await fetchStoreCoupons());
    } catch {
      setCoupons(null); // cashier (403) — section hidden
    }
  }, []);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  const handleAddCoupon = async () => {
    setError(null);
    try {
      const created = await createStoreCoupon({
        code: couponForm.code.trim(),
        discountType: couponForm.discountType,
        discountValue: Number(couponForm.discountValue),
        minSubtotal: couponForm.minSubtotal === '' ? 0 : Number(couponForm.minSubtotal),
        expiresDate: couponForm.expiresDate || undefined,
      });
      setCoupons((prev) => [...(prev ?? []), created].sort((a, b) => a.code.localeCompare(b.code)));
      setCouponForm({ code: '', discountType: 'percent', discountValue: '', minSubtotal: '', expiresDate: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create coupon.');
    }
  };

  const handleDeleteCoupon = async (coupon: StoreCoupon) => {
    setError(null);
    try {
      await deleteStoreCoupon(coupon.id);
      setCoupons((prev) => (prev ?? []).filter((c) => c.id !== coupon.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete coupon.');
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOrders(await fetchStoreOrders());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load orders.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const [statusFilter, setStatusFilter] = useState<'all' | StoreOrderStatus>('all');
  const filteredOrders = statusFilter === 'all' ? orders : orders.filter((o) => o.status === statusFilter);
  const statusCount = (s: StoreOrderStatus) => orders.filter((o) => o.status === s).length;

  const shopUrl = `/shop?shop=${encodeURIComponent(shopUsername)}`;

  const [selectedOrder, setSelectedOrder] = useState<StoreOrder | null>(null);
  const [standeeOpen, setStandeeOpen] = useState(false);
  const [standeeQrUrl, setStandeeQrUrl] = useState('');

  const changeStatus = async (order: StoreOrder, status: StoreOrderStatus) => {
    setBusyId(order.id);
    setError(null);
    try {
      const updated = await updateStoreOrderStatus(order.id, status);
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
      setSelectedOrder((prev) => (prev?.id === updated.id ? updated : prev));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update this order.');
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    if (!standeeOpen) return;
    let cancelled = false;
    QRCode.toDataURL(`${window.location.origin}/shop?shop=${encodeURIComponent(shopUsername)}`, { width: 440, margin: 2 })
      .then((url) => { if (!cancelled) setStandeeQrUrl(url); })
      .catch(() => { if (!cancelled) setStandeeQrUrl(''); });
    return () => { cancelled = true; };
  }, [standeeOpen, shopUsername]);

  const whatsappCustomer = (order: StoreOrder): string => {
    const statusText =
      order.status === 'delivered'
        ? 'tapainko order deliver bhaisakyo. Dhanyabad!'
        : order.status === 'packed'
          ? 'tapainko order pack bhaisakyo, delivery ko lagi ready chha.'
          : order.status === 'confirmed'
            ? 'tapainko order confirm bhayo, pack gardai chau.'
            : order.status === 'cancelled'
              ? 'tapainko order cancel bhayo. Kirsta sampark garnuhos.'
              : 'tapainko order receive bhayo, ma confirm gardai chau.';
    const text = `Namaskar ${order.customerName}, ${shopName} bata update: Order ${order.orderNo} — ${statusText} Total ${formatMoney(order.totalAmount)}.`;
    return `https://wa.me/${waPhone(order.phone)}?text=${encodeURIComponent(text)}`;
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShoppingBag className="w-4 h-4" /> Online Shop — Orders
          </h2>
          <span className="text-[11px] text-slate-500">
            {orders.filter((o) => o.status === 'pending').length} pending · {orders.length} total
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
            {canCustomizePage && onOpenFrontpage && (
              <button
                type="button"
                onClick={onOpenFrontpage}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                <Globe className="w-3.5 h-3.5" /> Customize Page
              </button>
            )}
            <button
              type="button"
              onClick={() => setStandeeOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              <QrCode className="w-3.5 h-3.5" /> Shop QR Standee
            </button>
            <a
              href={shopUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open my shop
            </a>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-3">
          {([
            ['all', `All (${orders.length})`],
            ['pending', `New (${statusCount('pending')})`],
            ['confirmed', `Confirmed (${statusCount('confirmed')})`],
            ['packed', `Packed (${statusCount('packed')})`],
            ['delivered', `Delivered (${statusCount('delivered')})`],
            ['cancelled', `Cancelled (${statusCount('cancelled')})`],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatusFilter(value)}
              className={`px-2.5 py-1.5 text-[11px] font-medium rounded-full border ${
                statusFilter === value ? 'bg-[#107c41] text-white border-[#107c41]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <p className="text-[11px] text-slate-500 mb-3 bg-white border border-slate-200 rounded-md px-3 py-2">
          Share this link with customers: <span className="font-mono text-slate-700">{window.location.origin}{shopUrl}</span>
          {!storeEnabled && (
            <>
              {' '}— online storefront is currently <strong>off</strong>.{' '}
              <button type="button" onClick={onOpenSettings} className="text-[#107c41] font-semibold underline underline-offset-2">
                Turn it on in Settings
              </button>
              .
            </>
          )}
        </p>

        {coupons && (
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 mb-3">
            <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5 mb-2">
              <TicketPercent className="w-4 h-4 text-[#107c41]" /> Store Coupons
            </h3>
            {coupons.length === 0 ? (
              <p className="text-[11px] text-slate-400 mb-2">No coupons yet — create one below (customer checkout ma code halda discount lagchha).</p>
            ) : (
              <ul className="space-y-1 mb-2">
                {coupons.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5">
                    <span className="font-mono font-bold text-slate-800">{c.code}</span>
                    <span className="text-slate-600">
                      {c.discountType === 'percent' ? `${c.discountValue}% off` : `${formatMoney(c.discountValue)} off`}
                      {c.minSubtotal > 0 ? ` · min ${formatMoney(c.minSubtotal)}` : ''}
                      {c.expiresDate ? ` · exp ${c.expiresDate}` : ''}
                    </span>
                    {!c.active && <span className="text-[10px] text-slate-400">inactive</span>}
                    <button type="button" onClick={() => void handleDeleteCoupon(c)} className="ml-auto text-red-500 hover:text-red-700" aria-label={`Delete coupon ${c.code}`}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Code</label>
                <input value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })} placeholder="DASHpx10" maxLength={20} className="w-32 px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Type</label>
                <select value={couponForm.discountType} onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value as 'percent' | 'fixed' })} className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41]">
                  <option value="percent">Percent %</option>
                  <option value="fixed">Fixed amount</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Value</label>
                <input value={couponForm.discountValue} onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })} inputMode="decimal" placeholder="10" className="w-20 px-2 py-1.5 text-xs border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min subtotal</label>
                <input value={couponForm.minSubtotal} onChange={(e) => setCouponForm({ ...couponForm, minSubtotal: e.target.value })} inputMode="decimal" placeholder="0" className="w-24 px-2 py-1.5 text-xs border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Expiry (optional)</label>
                <input type="date" value={couponForm.expiresDate} onChange={(e) => setCouponForm({ ...couponForm, expiresDate: e.target.value })} className="px-2 py-1.5 text-xs border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
              </div>
              <button
                type="button"
                disabled={!couponForm.code.trim() || !(Number(couponForm.discountValue) > 0)}
                onClick={() => void handleAddCoupon()}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
              >
                Add Coupon
              </button>
            </div>
          </div>
        )}

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}
        {loading ? (
          <p className="text-sm text-slate-500 py-8 text-center">Loading orders…</p>
        ) : filteredOrders.length === 0 ? (
          <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-lg px-4 py-8 text-center">
            {statusFilter === 'all'
              ? 'No online orders yet. Customers placing orders on your shop link will appear here.'
              : 'Yo status ma kunai order chaina.'}
          </p>
        ) : (
          <div className="space-y-3">
            {filteredOrders.map((o) => (
              <article key={o.id} className="bg-white border border-slate-200 rounded-lg p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => setSelectedOrder(o)} className="text-sm font-bold text-slate-900 hover:text-[#107c41] hover:underline underline-offset-2">
                    {o.orderNo}
                  </button>
                  <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full border capitalize ${STATUS_STYLES[o.status]}`}>{o.status}</span>
                  <span className="text-[11px] text-slate-500">
                    {o.date} · {PAYMENT_LABELS[o.paymentMethod]}
                  </span>
                  <span className="ml-auto text-sm font-bold tabular-nums text-slate-900">{formatMoney(o.totalAmount)}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5">
                  <span className="font-medium text-slate-800">{o.customerName}</span> · {o.phone} · {[o.address, o.city].filter(Boolean).join(', ')}
                  {o.pan ? ` · PAN ${o.pan}` : ''}
                  {o.notes ? ` · “${o.notes}”` : ''}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {o.items.map((i) => `${i.name} × ${i.qty}`).join(' · ')}
                  {o.discountAmount > 0 && (
                    <span className="text-emerald-700 font-medium"> · Subtotal {formatMoney(o.subtotal)} − coupon {o.couponCode} ({formatMoney(o.discountAmount)})</span>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  {o.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void changeStatus(o, 'confirmed')}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                      >
                        Confirm &amp; create sale
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void changeStatus(o, 'cancelled')}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-md"
                      >
                        Cancel order
                      </button>
                    </>
                  )}
                  {o.status === 'confirmed' && (
                    <button
                      type="button"
                      disabled={busyId === o.id}
                      onClick={() => void changeStatus(o, 'packed')}
                      className="px-3 py-1.5 text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 disabled:opacity-60 rounded-md"
                    >
                      Mark Packed
                    </button>
                  )}
                  {(o.status === 'confirmed' || o.status === 'packed') && (
                    <button
                      type="button"
                      disabled={busyId === o.id}
                      onClick={() => void changeStatus(o, 'delivered')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                    >
                      {o.paymentMethod === 'cod' ? 'Delivered — cash collected' : 'Mark delivered'}
                    </button>
                  )}
                  {o.saleIds.length > 0 && (
                    <span className="text-[11px] text-slate-400">
                      {o.saleIds.length} sale invoice(s) created — see the Sales sheet
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end" onClick={() => setSelectedOrder(null)}>
          <div className="bg-white w-full max-w-md h-full overflow-y-auto shadow-xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{selectedOrder.orderNo}</h3>
              <button type="button" onClick={() => setSelectedOrder(null)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {selectedOrder.date} · <span className="capitalize font-medium">{selectedOrder.status}</span> · {PAYMENT_LABELS[selectedOrder.paymentMethod]}
              {selectedOrder.paymentRef ? ` · Ref ${selectedOrder.paymentRef}` : ''}
            </p>
            <div className="mt-4 text-xs space-y-1">
              <p><span className="font-semibold text-slate-800">{selectedOrder.customerName}</span> · {selectedOrder.phone}</p>
              <p className="text-slate-500">{[selectedOrder.address, selectedOrder.city].filter(Boolean).join(', ')}{selectedOrder.pan ? ` · PAN ${selectedOrder.pan}` : ''}</p>
              {selectedOrder.notes && <p className="text-slate-500">“{selectedOrder.notes}”</p>}
            </div>
            <ul className="mt-4 space-y-1.5 text-xs border-t border-slate-200 pt-3">
              {selectedOrder.items.map((i) => (
                <li key={i.productId} className="flex justify-between gap-2">
                  <span className="text-slate-700">{i.name} × {i.qty}</span>
                  <span className="tabular-nums font-medium">{formatMoney(i.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <div className="border-t border-slate-200 mt-3 pt-2 space-y-1 text-xs">
              <div className="flex justify-between text-slate-500"><span>Subtotal</span><span className="tabular-nums">{formatMoney(selectedOrder.subtotal)}</span></div>
              {selectedOrder.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700"><span>Coupon {selectedOrder.couponCode}</span><span className="tabular-nums">−{formatMoney(selectedOrder.discountAmount)}</span></div>
              )}
              <div className="flex justify-between font-bold text-slate-900 text-sm"><span>Total</span><span className="tabular-nums">{formatMoney(selectedOrder.totalAmount)}</span></div>
            </div>

            <div className="flex flex-wrap gap-2 mt-4">
              {selectedOrder.status === 'pending' && (
                <>
                  <button type="button" disabled={busyId === selectedOrder.id} onClick={() => void changeStatus(selectedOrder, 'confirmed')} className="px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                    Confirm &amp; create sale
                  </button>
                  <button type="button" disabled={busyId === selectedOrder.id} onClick={() => void changeStatus(selectedOrder, 'cancelled')} className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-60">
                    Cancel
                  </button>
                </>
              )}
              {selectedOrder.status === 'confirmed' && (
                <button type="button" disabled={busyId === selectedOrder.id} onClick={() => void changeStatus(selectedOrder, 'packed')} className="px-3 py-2 text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 disabled:opacity-60 rounded-md">
                  Mark Packed
                </button>
              )}
              {(selectedOrder.status === 'confirmed' || selectedOrder.status === 'packed') && (
                <button type="button" disabled={busyId === selectedOrder.id} onClick={() => void changeStatus(selectedOrder, 'delivered')} className="px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                  {selectedOrder.paymentMethod === 'cod' ? 'Delivered — cash collected' : 'Mark delivered'}
                </button>
              )}
              <a href={whatsappCustomer(selectedOrder)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#25D366] hover:opacity-90 rounded-md">
                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp Customer
              </a>
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold text-slate-800">Packing Slip</h4>
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
                  <Printer className="w-3.5 h-3.5" /> Print Slip
                </button>
              </div>
              <div className="thermal-receipt bg-white border border-slate-200 rounded-md p-4 font-mono text-[11px] mx-auto w-[280px]">
                <p className="text-center font-bold text-sm">{shopName}</p>
                <p className="text-center text-slate-500">PACKING SLIP</p>
                <div className="border-t border-dashed border-slate-300 my-2" />
                <p>Order: {selectedOrder.orderNo}</p>
                <p>Date: {selectedOrder.date}</p>
                <p>Customer: {selectedOrder.customerName}</p>
                <p>Phone: {selectedOrder.phone}</p>
                <p>Address: {[selectedOrder.address, selectedOrder.city].filter(Boolean).join(', ')}</p>
                <div className="border-t border-dashed border-slate-300 my-2" />
                {selectedOrder.items.map((i) => (
                  <div key={i.productId} className="flex justify-between gap-2 py-0.5">
                    <span className="truncate">{i.name} × {i.qty}</span>
                    <span className="tabular-nums shrink-0">{formatMoney(i.lineTotal)}</span>
                  </div>
                ))}
                <div className="border-t border-dashed border-slate-300 my-2" />
                <p className="text-right font-bold">TOTAL {formatMoney(selectedOrder.totalAmount)}</p>
                <p className="text-center text-slate-500 mt-2">Payment: {PAYMENT_LABELS[selectedOrder.paymentMethod]}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {standeeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-xs shadow-xl p-6 text-center">
            <div className="shop-standee-print">
              <p className="font-bold text-slate-900 text-lg">{shopName}</p>
              <p className="text-xs text-slate-500 mt-0.5">Scan garera online order garnuhos</p>
              {standeeQrUrl ? (
                <img src={standeeQrUrl} alt="Shop QR" className="mx-auto w-52 h-52 mt-3" />
              ) : (
                <div className="mx-auto w-52 h-52 mt-3 bg-slate-100 flex items-center justify-center text-xs text-slate-400">QR generating…</div>
              )}
              <p className="text-[11px] font-mono text-slate-500 mt-2 break-all">{shopUrl}</p>
            </div>
            <div className="no-print flex items-center justify-center gap-2 mt-5">
              <button type="button" onClick={() => setStandeeOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">Close</button>
              <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
                <Printer className="w-3.5 h-3.5" /> Print Standee
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
