import { useEffect, useMemo, useState } from 'react';
import { ShoppingBasket, Search, Store, Minus, Plus, Trash2, CheckCircle2, MapPin, Truck, MessageCircle, X } from 'lucide-react';
import QRCode from 'qrcode';
import { fetchStoreCatalog, placeStoreOrder, trackStoreOrder, validateStoreCoupon } from '../lib/erpService';
import { formatMoney } from '../types/erp';
import { STORE_PAYMENT_METHODS } from '../types/store';
import type { StoreCatalog, StoreOrder, StoreOrderTracking, StorePaymentMethod, StoreProduct } from '../types/store';
import { waPhone } from './PartyLedgerModal';

type CartLine = { productId: string; qty: number };

const inputCls =
  'w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white';

export function Storefront() {
  const shopParam = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('shop') ?? '';
    } catch {
      return '';
    }
  }, []);

  const [shop, setShop] = useState(shopParam);
  const [catalog, setCatalog] = useState<StoreCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const cartStorageKey = `ls_store_cart_${(shopParam || shop || 'shop').trim().toLowerCase()}`;
  const [cart, setCart] = useState<Record<string, CartLine>>(() => {
    try {
      const raw = localStorage.getItem(`ls_store_cart_${(shopParam || '').trim().toLowerCase()}`);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [placed, setPlaced] = useState<StoreOrder | null>(null);
  const [placing, setPlacing] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountAmount: number } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [view, setView] = useState<'shop' | 'track'>('shop');
  const [trackOrderNo, setTrackOrderNo] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackResult, setTrackResult] = useState<StoreOrderTracking | null>(null);
  const [trackBusy, setTrackBusy] = useState(false);

  // Persist cart across refreshes (per shop link).
  useEffect(() => {
    try {
      localStorage.setItem(cartStorageKey, JSON.stringify(cart));
    } catch {
      // storage unavailable — cart stays in memory
    }
  }, [cart, cartStorageKey]);

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [pan, setPan] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<StorePaymentMethod>('cod');
  const [paymentRef, setPaymentRef] = useState('');
  const [detailProduct, setDetailProduct] = useState<StoreProduct | null>(null);
  const [detailQty, setDetailQty] = useState(1);
  const [paymentQrUrl, setPaymentQrUrl] = useState('');

  useEffect(() => {
    const payload = (catalog?.paymentQrId ?? '').trim();
    if (!payload) {
      setPaymentQrUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(payload, { width: 220, margin: 1 })
      .then((url) => { if (!cancelled) setPaymentQrUrl(url); })
      .catch(() => { if (!cancelled) setPaymentQrUrl(''); });
    return () => { cancelled = true; };
  }, [catalog?.paymentQrId]);

  const load = async (shopName: string) => {
    setLoading(true);
    setError(null);
    setPlaced(null);
    try {
      const data = await fetchStoreCatalog(shopName);
      setCatalog(data);
      setCategory('All');
      // Prune persisted cart against fresh catalog (unknown items out, qty clamped to stock).
      setCart((prev) => {
        const next: Record<string, CartLine> = {};
        for (const line of Object.values(prev)) {
          const p = data.products.find((x) => x.id === line.productId);
          if (p && p.stockQty > 0) next[line.productId] = { productId: line.productId, qty: Math.min(line.qty, p.stockQty) };
        }
        return next;
      });
    } catch (err) {
      setCatalog(null);
      setError(err instanceof Error ? err.message : 'Could not load this shop.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (shopParam) void load(shopParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopParam]);

  const categories = useMemo(() => {
    if (!catalog) return ['All'];
    return ['All', ...Array.from(new Set(catalog.products.map((p) => p.category || 'General')))];
  }, [catalog]);

  const visible = useMemo(() => {
    if (!catalog) return [];
    const q = search.trim().toLowerCase();
    return catalog.products.filter(
      (p) =>
        (category === 'All' || (p.category || 'General') === category) &&
        (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))
    );
  }, [catalog, search, category]);

  const cartLines = useMemo(() => {
    if (!catalog) return [];
    return catalog.products
      .filter((p) => cart[p.id])
      .map((p) => ({ product: p, qty: cart[p.id].qty, lineTotal: Math.round(p.price * cart[p.id].qty * 100) / 100 }));
  }, [catalog, cart]);

  const cartTotal = cartLines.reduce((sum, l) => sum + l.lineTotal, 0);
  const cartCount = cartLines.reduce((sum, l) => sum + l.qty, 0);
  const displayTotal = Math.max(0, Math.round((cartTotal - (appliedCoupon?.discountAmount ?? 0)) * 100) / 100);

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const res = await validateStoreCoupon(shop || shopParam, code, cartTotal);
      setAppliedCoupon(res);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err instanceof Error ? err.message : 'Invalid coupon code.');
    } finally {
      setCouponBusy(false);
    }
  };

  const handleTrack = async () => {
    setTrackBusy(true);
    setError(null);
    setTrackResult(null);
    try {
      const res = await trackStoreOrder(shop || shopParam, trackOrderNo.trim(), trackPhone.trim());
      setTrackResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not find that order.');
    } finally {
      setTrackBusy(false);
    }
  };

  const setQty = (productId: string, qty: number, maxStock: number) => {
    setCart((prev) => {
      const next = { ...prev };
      const clamped = Math.max(0, Math.min(maxStock, Math.round(qty * 100) / 100));
      if (clamped <= 0) delete next[productId];
      else next[productId] = { productId, qty: clamped };
      return next;
    });
  };

  const placeOrder = async () => {
    if (!catalog || cartLines.length === 0) return;
    setPlacing(true);
    setError(null);
    try {
      const order = await placeStoreOrder(shop || shopParam, {
        customerName: customerName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        city: city.trim(),
        pan: pan.trim(),
        paymentMethod,
        paymentRef: paymentMethod === 'cod' ? undefined : paymentRef.trim() || undefined,
        couponCode: appliedCoupon?.code,
        items: cartLines.map((l) => ({ productId: l.product.id, qty: l.qty })),
      });
      setPlaced(order);
      setCart({});
      setAppliedCoupon(null);
      setCouponInput('');
      void load(shop || shopParam);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place your order.');
    } finally {
      setPlacing(false);
    }
  };

  const frontpage = catalog?.frontpage;
  const hasBlocks = Boolean(frontpage?.blocks && frontpage.blocks.length > 0);
  const theme = frontpage?.themePreset ?? 'minimal';
  const accent = frontpage?.accentColor || '#107c41';

  const renderBlock = (block: NonNullable<typeof frontpage>['blocks'][number]) => {
    if (!block.visible) return null;
    switch (block.type) {
      case 'hero':
        return (
          <section key={block.id} className="bg-white border border-slate-200 rounded-lg mb-5 overflow-hidden grid md:grid-cols-2">
            <div className="p-6 flex flex-col justify-center">
              <h1 className={`text-2xl font-bold leading-tight ${theme === 'boutique' ? 'font-serif' : ''}`} style={{ color: accent }}>{block.title || catalog?.shopName}</h1>
              {block.text && <p className="text-sm text-slate-600 mt-2 leading-relaxed">{block.text}</p>}
            </div>
            {block.imageUrl && <img src={block.imageUrl} alt="" className="w-full h-44 md:h-full object-cover" />}
          </section>
        );
      case 'categories':
        return (
          <section key={block.id} className="mb-5">
            {block.title && <h2 className="text-sm font-bold text-slate-900 mb-2">{block.title}</h2>}
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-full border ${category === c ? 'text-white border-transparent' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                  style={category === c ? { backgroundColor: accent } : undefined}
                >
                  {c}
                </button>
              ))}
            </div>
          </section>
        );
      case 'featured': {
        const featured = (catalog?.products ?? []).filter((p) => p.featured);
        const list = featured.length > 0 ? featured : (catalog?.products ?? []).filter((p) => p.inStock).slice(0, 8);
        return (
          <section key={block.id} className="mb-5">
            <h2 className="text-sm font-bold text-slate-900 mb-2">{block.title || 'Featured Products'}</h2>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {list.map((p) => (
                <div key={p.id} className="w-36 shrink-0 bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <button type="button" onClick={() => { setDetailProduct(p); setDetailQty(cart[p.id]?.qty ?? 1); }} className="block w-full">
                    {p.imageUrl ? <img src={p.imageUrl} alt={p.name} className="w-full h-24 object-cover bg-slate-100" /> : <span className="block w-full h-24 bg-slate-100" />}
                  </button>
                  <div className="p-2">
                    <p className="text-[11px] font-semibold text-slate-800 truncate">{p.name}</p>
                    <p className="text-[11px] font-bold" style={{ color: accent }}>{formatMoney(p.price)}</p>
                    <button
                      type="button"
                      disabled={!p.inStock}
                      onClick={() => setQty(p.id, (cart[p.id]?.qty ?? 0) + 1, p.stockQty)}
                      className="mt-1 w-full px-2 py-1 text-[11px] font-semibold text-white rounded-md disabled:opacity-50"
                      style={{ backgroundColor: accent }}
                    >
                      {p.inStock ? 'Add' : 'Out of stock'}
                    </button>
                  </div>
                </div>
              ))}
              {list.length === 0 && <p className="text-xs text-slate-400">No featured products yet.</p>}
            </div>
          </section>
        );
      }
      case 'trust':
        return (
          <section key={block.id} className="bg-white border border-slate-200 rounded-lg p-4 mb-5 text-center">
            {block.title && <h2 className="text-sm font-bold text-slate-900">{block.title}</h2>}
            <p className="text-xs text-slate-500 mt-1 whitespace-pre-line">{block.text || 'Cash on Delivery · Fonepay · eSewa · Khalti · Delivery all over Nepal'}</p>
          </section>
        );
      case 'story':
        return (
          <section key={block.id} className="mb-5 max-w-2xl">
            {block.title && <h2 className="text-base font-bold text-slate-900">{block.title}</h2>}
            {block.text && <p className="text-sm text-slate-600 mt-1 leading-relaxed whitespace-pre-line">{block.text}</p>}
          </section>
        );
      case 'info':
        return (
          <section key={block.id} className="mb-5 text-center">
            <p className="text-xs text-slate-500 whitespace-pre-line">{block.text || [catalog?.phone, catalog?.address].filter(Boolean).join(' · ')}</p>
          </section>
        );
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800" style={theme === 'boutique' ? { backgroundColor: '#faf9f6' } : undefined}>
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-md bg-[#107c41] text-white flex items-center justify-center shrink-0">
            <Store className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-slate-900 truncate">{catalog?.shopName ?? 'Online Shop'}</p>
            {catalog?.address && (
              <p className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                <MapPin className="w-3 h-3 shrink-0" /> {catalog.address}
              </p>
            )}
          </div>
          <span className="ml-auto text-xs text-slate-500 hidden lg:block">
            {catalog?.priceIncludesVat ? 'Prices include VAT' : 'Prices exclude VAT'}
          </span>
          {catalog && (
            <button
              type="button"
              onClick={() => { setView(view === 'track' ? 'shop' : 'track'); setError(null); }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border shrink-0 ${
                view === 'track' ? 'bg-[#107c41] text-white border-[#107c41]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Truck className="w-3.5 h-3.5" /> Track Order
            </button>
          )}
        </div>
      </header>

      {hasBlocks ? (
        frontpage?.blocks.filter((b) => b.type === 'announcement' && b.visible && b.text).map((b) => (
          <div key={b.id} className="text-white text-center text-xs sm:text-sm font-medium px-4 py-2" style={{ backgroundColor: accent }}>{b.text}</div>
        ))
      ) : catalog?.frontpage.bannerEnabled && catalog.frontpage.bannerText ? (
        <div className="text-white text-center text-xs sm:text-sm font-medium px-4 py-2" style={{ backgroundColor: accent }}>{catalog.frontpage.bannerText}</div>
      ) : null}

      <main className="max-w-6xl mx-auto px-4 py-5">
        {catalog && view === 'shop' && !hasBlocks && (catalog.frontpage.heroTitle || catalog.frontpage.heroSubtitle || catalog.frontpage.heroImageUrl) && (
          <section className="bg-white border border-slate-200 rounded-lg mb-5 overflow-hidden grid md:grid-cols-2">
            <div className="p-6 flex flex-col justify-center">
              <h1 className="text-2xl font-bold text-slate-900 leading-tight">{catalog.frontpage.heroTitle || catalog.shopName}</h1>
              {catalog.frontpage.heroSubtitle && <p className="text-sm text-slate-600 mt-2 leading-relaxed">{catalog.frontpage.heroSubtitle}</p>}
            </div>
            {catalog.frontpage.heroImageUrl && (
              <img src={catalog.frontpage.heroImageUrl} alt="" className="w-full h-44 md:h-full object-cover" />
            )}
          </section>
        )}
        {catalog && view === 'shop' && hasBlocks && (frontpage?.blocks ?? []).filter((b) => b.type !== 'announcement' && b.type !== 'trust' && b.type !== 'info').map((b) => renderBlock(b))}
        {catalog && view === 'shop' && !hasBlocks && catalog.frontpage.storyEnabled && (catalog.frontpage.storyTitle || catalog.frontpage.storyText) && (
          <section className="mb-5 max-w-2xl">
            {catalog.frontpage.storyTitle && <h2 className="text-base font-bold text-slate-900">{catalog.frontpage.storyTitle}</h2>}
            {catalog.frontpage.storyText && <p className="text-sm text-slate-600 mt-1 leading-relaxed whitespace-pre-line">{catalog.frontpage.storyText}</p>}
          </section>
        )}
        {!shopParam && !catalog && (
          <form
            className="bg-white border border-slate-200 rounded-lg p-5 max-w-md mx-auto mt-10"
            onSubmit={(e) => {
              e.preventDefault();
              if (shop.trim()) void load(shop.trim());
            }}
          >
            <h1 className="font-semibold text-slate-900 mb-1">Visit a shop</h1>
            <p className="text-xs text-slate-500 mb-3">Enter the shop link name from your shop link (for example <span className="font-mono">/shop?shop=my-shop</span>).</p>
            <input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="Shop link name" className={inputCls} />
            <button type="submit" className="mt-3 w-full px-4 py-2 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
              Open Shop
            </button>
          </form>
        )}

        {loading && <p className="text-sm text-slate-500 py-10 text-center">Loading shop…</p>}
        {error && !placed && (
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 max-w-xl mx-auto">{error}</p>
        )}

        {placed ? (
          <div className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg mx-auto mt-8 text-center">
            <CheckCircle2 className="w-10 h-10 text-[#107c41] mx-auto mb-2" />
            <h1 className="font-bold text-slate-900">Order placed — {placed.orderNo}</h1>
            <p className="text-sm text-slate-600 mt-2">
              Thank you, {placed.customerName}. The shop will call {placed.phone} to confirm your order
              {placed.paymentMethod === 'cod' ? ' and delivery. Please keep cash ready.' : '. Please complete payment as agreed with the shop.'}
            </p>
            <p className="text-sm font-semibold text-slate-900 mt-3">Total: {formatMoney(placed.totalAmount)}</p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setPlaced(null)}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
              >
                Continue Shopping
              </button>
              <button
                type="button"
                onClick={() => { setTrackOrderNo(placed.orderNo); setTrackPhone(placed.phone); setView('track'); setPlaced(null); }}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5"
              >
                <Truck className="w-4 h-4" /> Track Order
              </button>
              {catalog?.phone && (
                <a
                  href={`https://wa.me/${waPhone(catalog.phone)}?text=${encodeURIComponent(
                    `Namaskar, maile online order rakheko chhu.\nOrder: ${placed.orderNo}\nItems: ${placed.items.map((i) => `${i.name} x${i.qty}`).join(', ')}\nTotal: ${formatMoney(placed.totalAmount)}${placed.paymentRef ? `\nPayment ref: ${placed.paymentRef}` : ''}\nName: ${placed.customerName}, Phone: ${placed.phone}`
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-2 text-sm font-medium text-white bg-[#25D366] hover:opacity-90 rounded-md inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-4 h-4" /> Send on WhatsApp
                </a>
              )}
            </div>
          </div>
        ) : view === 'track' && catalog ? (
          <div className="max-w-lg mx-auto">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <h1 className="font-bold text-slate-900 flex items-center gap-2"><Truck className="w-5 h-5 text-[#107c41]" /> Track your order</h1>
              <p className="text-xs text-slate-500 mt-1">Order number ra order garda diye ko phone number halnus.</p>
              <form
                className="mt-3 space-y-2"
                onSubmit={(e) => { e.preventDefault(); void handleTrack(); }}
              >
                <input required value={trackOrderNo} onChange={(e) => setTrackOrderNo(e.target.value)} placeholder="Order number (e.g. ORD-2083-0001)" className={`${inputCls} font-mono`} />
                <input required type="tel" value={trackPhone} onChange={(e) => setTrackPhone(e.target.value)} placeholder="Phone number" className={inputCls} />
                <button type="submit" disabled={trackBusy} className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                  {trackBusy ? 'Checking…' : 'Check Status'}
                </button>
              </form>
            </div>
            {trackResult && (
              <div className="bg-white border border-slate-200 rounded-lg p-5 mt-4">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-slate-900">{trackResult.orderNo}</p>
                  <span className="text-[11px] font-semibold px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 capitalize">{trackResult.status}</span>
                </div>
                <div className="flex items-center gap-1 mt-4" aria-label="Order progress">
                  {(['Received', 'Confirmed', 'Packed', 'Delivered'] as const).map((label, idx) => {
                    const stageByStatus: Record<string, number> = { pending: 0, confirmed: 1, packed: 2, delivered: 3 };
                    const reached = (stageByStatus[trackResult.status] ?? 0) >= idx && trackResult.status !== 'cancelled';
                    return (
                      <span key={label} className="flex-1 text-center">
                        <span className={`block h-1.5 rounded-full ${reached ? 'bg-[#107c41]' : 'bg-slate-200'}`} />
                        <span className={`block text-[10px] mt-1 ${reached ? 'text-[#107c41] font-semibold' : 'text-slate-400'}`}>{label}</span>
                      </span>
                    );
                  })}
                </div>
                {trackResult.status === 'cancelled' && <p className="text-xs text-red-600 mt-3">Yo order cancel bhaisakeko chha.</p>}
                <ul className="mt-4 space-y-1 text-xs text-slate-600">
                  {trackResult.items.map((i) => (
                    <li key={i.productId} className="flex justify-between"><span>{i.name} × {i.qty}</span><span className="tabular-nums">{formatMoney(i.lineTotal)}</span></li>
                  ))}
                </ul>
                <div className="border-t border-slate-200 mt-3 pt-2 space-y-1 text-xs">
                  <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{formatMoney(trackResult.subtotal)}</span></div>
                  {trackResult.discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700"><span>Coupon {trackResult.couponCode}</span><span className="tabular-nums">−{formatMoney(trackResult.discountAmount)}</span></div>
                  )}
                  <div className="flex justify-between font-bold text-slate-900 text-sm"><span>Total</span><span className="tabular-nums">{formatMoney(trackResult.totalAmount)}</span></div>
                  <p className="text-slate-400">{trackResult.date}{trackResult.city ? ` · ${trackResult.city}` : ''}</p>
                </div>
              </div>
            )}
          </div>
        ) : catalog ? (
          <div className="grid lg:grid-cols-[1fr_340px] gap-5 items-start">
            <section>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products…" className={`${inputCls} pl-8`} />
                </div>
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-full border ${
                      category === c ? 'bg-[#107c41] text-white border-[#107c41]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {visible.length === 0 ? (
                <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-lg px-4 py-8 text-center">No products match your search.</p>
              ) : (
                <div className={`grid gap-3 ${theme === 'market' ? 'sm:grid-cols-3 xl:grid-cols-4' : 'sm:grid-cols-2 xl:grid-cols-3'}`}>
                  {visible.map((p) => {
                    const line = cart[p.id];
                    return (
                      <article key={p.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
                        <button type="button" onClick={() => { setDetailProduct(p); setDetailQty(cart[p.id]?.qty ?? 1); }} className="block w-full text-left" aria-label={`View ${p.name}`}>
                          {p.imageUrl ? (
                            <img src={p.imageUrl} alt={p.name} className={`w-full ${theme === 'market' ? 'h-28' : 'h-36'} object-cover bg-slate-100`} />
                          ) : (
                            <span className="w-full h-36 bg-slate-100 flex items-center justify-center text-3xl font-bold text-slate-300">{p.name.slice(0, 1).toUpperCase()}</span>
                          )}
                        </button>
                        <div className="p-3.5 flex flex-col flex-1">
                        <p className="text-[10px] font-mono text-slate-400">{p.sku}</p>
                        <button type="button" onClick={() => { setDetailProduct(p); setDetailQty(cart[p.id]?.qty ?? 1); }} className="text-left">
                          <h3 className="text-sm font-semibold text-slate-900 leading-snug hover:text-[#107c41]">{p.name}</h3>
                        </button>
                        <p className="text-[11px] text-slate-500">{p.category || 'General'} · per {p.unit || 'pcs'}</p>
                        <div className="mt-auto pt-3 flex items-end justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-[#107c41]">
                              {formatMoney(p.price)}
                              {p.compareAtPrice && p.compareAtPrice > p.price && (
                                <span className="ml-1.5 text-[11px] font-normal text-slate-400 line-through">{formatMoney(p.compareAtPrice)}</span>
                              )}
                            </p>
                            {catalog.frontpage.showStockBadge ? (
                              <p className={`text-[11px] ${p.inStock ? 'text-slate-500' : 'text-red-600 font-medium'}`}>
                                {p.inStock ? `${p.stockQty} in stock` : 'Out of stock'}
                              </p>
                            ) : !p.inStock ? (
                              <p className="text-[11px] text-red-600 font-medium">Out of stock</p>
                            ) : null}
                          </div>
                          {!p.inStock ? (
                            <span className="text-xs text-slate-400">Unavailable</span>
                          ) : line ? (
                            <div className="flex items-center gap-1">
                              <button type="button" aria-label="Decrease quantity" onClick={() => setQty(p.id, line.qty - 1, p.stockQty)} className="w-7 h-7 border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100">
                                {line.qty <= 1 ? <Trash2 className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                              </button>
                              <span className="w-8 text-center text-sm font-semibold tabular-nums">{line.qty}</span>
                              <button type="button" aria-label="Increase quantity" onClick={() => setQty(p.id, line.qty + 1, p.stockQty)} className="w-7 h-7 border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100">
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setQty(p.id, 1, p.stockQty)}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md flex items-center gap-1.5"
                            >
                              <ShoppingBasket className="w-3.5 h-3.5" /> Add
                            </button>
                          )}
                        </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <aside className="bg-white border border-slate-200 rounded-lg p-4 lg:sticky lg:top-20">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShoppingBasket className="w-4 h-4" /> Your Cart {cartCount > 0 && <span className="text-slate-400 font-normal">({cartCount})</span>}
              </h2>
              {cartLines.length === 0 ? (
                <p className="text-xs text-slate-500 mt-3">Your cart is empty. Add products to place an order.</p>
              ) : (
                <>
                  <ul className="mt-3 space-y-2 text-xs">
                    {cartLines.map((l) => (
                      <li key={l.product.id} className="flex justify-between gap-2">
                        <span className="text-slate-700">{l.product.name} × {l.qty}</span>
                        <span className="font-medium tabular-nums">{formatMoney(l.lineTotal)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2 mt-3">
                    <input
                      value={couponInput}
                      onChange={(e) => { setCouponInput(e.target.value.toUpperCase()); setCouponError(null); }}
                      placeholder="Coupon code"
                      className={`${inputCls} font-mono uppercase`}
                    />
                    <button
                      type="button"
                      disabled={couponBusy || !couponInput.trim()}
                      onClick={() => void applyCoupon()}
                      className="px-3 text-xs font-semibold text-[#107c41] bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 shrink-0"
                    >
                      {couponBusy ? '…' : 'Apply'}
                    </button>
                  </div>
                  {couponError && <p className="text-[11px] text-red-600 mt-1">{couponError}</p>}
                  {appliedCoupon && (
                    <p className="text-[11px] text-emerald-700 mt-1">
                      Coupon {appliedCoupon.code} applied (−{formatMoney(appliedCoupon.discountAmount)})
                    </p>
                  )}
                  <div className="border-t border-slate-200 mt-3 pt-2 space-y-1 text-sm">
                    <div className="flex justify-between text-slate-600 text-xs">
                      <span>Subtotal</span><span className="tabular-nums">{formatMoney(cartTotal)}</span>
                    </div>
                    {appliedCoupon && (
                      <div className="flex justify-between text-emerald-700 text-xs">
                        <span>Discount</span><span className="tabular-nums">−{formatMoney(appliedCoupon.discountAmount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-slate-900">
                      <span>Total</span>
                      <span className="tabular-nums">{formatMoney(displayTotal)}</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Delivery charge (if any) is confirmed by the shop on call. No delivery charge is added online yet.</p>

                  <form
                    className="mt-4 space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void placeOrder();
                    }}
                  >
                    <input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Your name *" className={inputCls} />
                    <input required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number *" className={inputCls} />
                    <input required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Delivery address *" className={inputCls} />
                    <div className="grid grid-cols-2 gap-2">
                      <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City (optional)" className={inputCls} />
                      <input value={pan} onChange={(e) => setPan(e.target.value)} placeholder="PAN (optional)" inputMode="numeric" maxLength={15} className={inputCls} />
                    </div>
                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as StorePaymentMethod)} className={inputCls}>
                      {STORE_PAYMENT_METHODS.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                    {paymentMethod !== 'cod' && paymentQrUrl && (
                      <div className="border border-slate-200 rounded-md p-3 text-center">
                        <img src={paymentQrUrl} alt="Payment QR" className="mx-auto w-28 h-28" />
                        <p className="text-[11px] font-medium text-slate-600 mt-1">{catalog.paymentQrLabel || 'Scan to pay'}</p>
                        <p className="text-[10px] text-slate-400">Payment garisakepachi tala transaction ref halnus.</p>
                      </div>
                    )}
                    {paymentMethod !== 'cod' && (
                      <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} placeholder="Transaction ref / ID (optional)" maxLength={60} className={`${inputCls} font-mono`} />
                    )}
                    <button
                      type="submit"
                      disabled={placing}
                      className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                    >
                      {placing ? 'Placing order…' : 'Place Order'}
                    </button>
                  </form>
                </>
              )}
            </aside>
          </div>
        ) : null}
        {catalog && view === 'shop' && hasBlocks && (frontpage?.blocks ?? []).filter((b) => b.type === 'trust' || b.type === 'info').map((b) => renderBlock(b))}
        {!hasBlocks && catalog?.frontpage.footerText && (
          <p className="text-center text-[11px] text-slate-400 mt-8">{catalog.frontpage.footerText}</p>
        )}
      </main>

      {detailProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setDetailProduct(null)}>
          <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-lg shadow-xl overflow-hidden max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            {detailProduct.imageUrl ? (
              <img src={detailProduct.imageUrl} alt={detailProduct.name} className="w-full h-56 object-cover bg-slate-100" />
            ) : (
              <div className="w-full h-40 bg-slate-100 flex items-center justify-center text-5xl font-bold text-slate-300">{detailProduct.name.slice(0, 1).toUpperCase()}</div>
            )}
            <div className="p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] font-mono text-slate-400">{detailProduct.sku}</p>
                  <h2 className="text-base font-bold text-slate-900 leading-snug">{detailProduct.name}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">{detailProduct.category || 'General'} · per {detailProduct.unit || 'pcs'}</p>
                </div>
                <button type="button" onClick={() => setDetailProduct(null)} className="p-1 text-slate-400 hover:text-slate-700 shrink-0" aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <p className="text-lg font-bold text-[#107c41] mt-3">
                {formatMoney(detailProduct.price)}
                {detailProduct.compareAtPrice && detailProduct.compareAtPrice > detailProduct.price && (
                  <span className="ml-2 text-sm font-normal text-slate-400 line-through">{formatMoney(detailProduct.compareAtPrice)}</span>
                )}
              </p>
              <p className={`text-xs mt-1 ${detailProduct.inStock ? 'text-slate-500' : 'text-red-600 font-medium'}`}>
                {detailProduct.inStock
                  ? catalog?.frontpage.showStockBadge ? `${detailProduct.stockQty} in stock` : 'In stock'
                  : 'Out of stock'}
              </p>
              <div className="flex items-center gap-2 mt-4">
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Decrease" disabled={!detailProduct.inStock} onClick={() => setDetailQty((q) => Math.max(1, q - 1))} className="w-9 h-9 border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100 disabled:opacity-40">
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-10 text-center font-semibold tabular-nums">{detailQty}</span>
                  <button type="button" aria-label="Increase" disabled={!detailProduct.inStock} onClick={() => setDetailQty((q) => Math.min(detailProduct.stockQty, q + 1))} className="w-9 h-9 border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100 disabled:opacity-40">
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!detailProduct.inStock}
                  onClick={() => { setQty(detailProduct.id, detailQty, detailProduct.stockQty); setDetailProduct(null); }}
                  className="flex-1 px-4 py-2.5 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-50 rounded-md inline-flex items-center justify-center gap-1.5"
                >
                  <ShoppingBasket className="w-4 h-4" /> Add to Bag
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
