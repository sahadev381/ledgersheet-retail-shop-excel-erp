import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';
import { createSale, ensureShopProfile, nextDocNumber, updateSaleStatus } from './erpRepo.ts';
import { makeSafeId, PAN_PATTERN, todayIso } from '../src/types/erp.ts';
import type { PaymentMethod } from '../src/types/erp.ts';
import type {
  StoreCatalog,
  StoreCoupon,
  StoreOrder,
  StoreOrderInput,
  StoreOrderItem,
  StoreOrderStatus,
  StoreOrderTracking,
  StorePaymentMethod,
} from '../src/types/store.ts';
import { STORE_PAYMENT_METHODS } from '../src/types/store.ts';

// ---- Phase 4: public storefront + orders ----
// Flow: public catalog/order (no login, prices always re-read from DB) ->
// shop owner confirms in the Orders sheet -> one normal Sale per item line
// (existing stock deduction, VAT and double-entry postings apply unchanged).
// COD sales stay `Pending` (receivable) until delivery, when they flip to Paid.

const ORDER_STATUSES: StoreOrderStatus[] = ['pending', 'confirmed', 'packed', 'delivered', 'cancelled'];

interface StoreOrderRow {
  id: string;
  owner_id: string;
  order_no: string;
  customer_name: string;
  phone: string;
  address: string;
  city: string;
  pan: string;
  notes: string;
  items_json: string;
  subtotal: number;
  discount_amount: number;
  coupon_code: string;
  payment_ref: string;
  delivery_charge: number;
  total_amount: number;
  payment_method: string;
  status: string;
  sale_ids_json: string;
  created_at: string;
  updated_at: string;
}

interface ProductLiteRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  wholesale_price?: number;
  mrp_price?: number;
  image_url?: string;
  show_online?: number;
  is_featured?: number;
  stock_qty: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

/** Resolves the public shop link id (custom slug first, then owner username) to a uid. */
export function resolveShopOwner(usernameRaw: unknown): string {
  const username = String(usernameRaw ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!username) throw new HttpError(400, 'Missing shop name. Open the shop link given by the shop.');
  const bySlug = db.prepare('SELECT owner_id FROM shops WHERE store_slug = ?').get(username) as unknown as
    | { owner_id: string }
    | undefined;
  if (bySlug) return bySlug.owner_id;
  const row = db.prepare('SELECT id FROM users WHERE username = ?').get(username) as unknown as
    | { id: string }
    | undefined;
  if (!row) throw new HttpError(404, 'Shop not found.');
  return row.id;
}

function requireStoreEnabled(uid: string) {
  const profile = ensureShopProfile(uid);
  if (!profile.storeEnabled) throw new HttpError(403, 'This shop has not enabled its online storefront yet.');
  return profile;
}

export function getStoreCatalog(usernameRaw: unknown): StoreCatalog {
  const uid = resolveShopOwner(usernameRaw);
  const profile = requireStoreEnabled(uid);
  const bill = db.prepare('SELECT phone, qr_label, qr_payment_id FROM bill_templates WHERE owner_id = ?').get(uid) as unknown as
    | { phone: string; qr_label: string; qr_payment_id: string }
    | undefined;
  const rows = db
    .prepare('SELECT id, sku, name, category, unit, cost_price, sell_price, wholesale_price, mrp_price, image_url, show_online, is_featured, stock_qty FROM products WHERE owner_id = ? ORDER BY name')
    .all(uid) as unknown as ProductLiteRow[];
  const tier = profile.webPriceTier;
  const tierPrice = (r: ProductLiteRow): number => {
    if (tier === 'wholesale') return r.wholesale_price && r.wholesale_price > 0 ? r.wholesale_price : r.sell_price;
    if (tier === 'mrp') return r.mrp_price && r.mrp_price > 0 ? r.mrp_price : r.sell_price;
    return r.sell_price;
  };
  const visible = rows.filter(
    (r) => r.show_online === undefined || r.show_online !== 0
  ).filter((r) => profile.frontpage.showOutOfStock || r.stock_qty > 0);
  return {
    shopName: profile.shopName,
    address: profile.address,
    phone: profile.phone || bill?.phone || '',
    vatRegistered: profile.vatRegistered,
    priceIncludesVat: profile.priceIncludesVat,
    frontpage: profile.frontpage,
    paymentQrLabel: bill?.qr_label ?? '',
    paymentQrId: bill?.qr_payment_id ?? '',
    products: visible.map((r) => {
      const price = tierPrice(r);
      const compareAt = r.mrp_price && r.mrp_price > price ? r.mrp_price : undefined;
      return {
        id: r.id,
        sku: r.sku,
        name: r.name,
        category: r.category,
        unit: r.unit,
        price,
        compareAtPrice: compareAt,
        imageUrl: r.image_url || undefined,
        featured: Boolean(r.is_featured),
        stockQty: r.stock_qty,
        inStock: r.sell_price > 0 && r.stock_qty > 0,
      };
    }),
  };
}

function safePaymentMethod(val: unknown): StorePaymentMethod {
  return STORE_PAYMENT_METHODS.some((m) => m.value === val) ? (val as StorePaymentMethod) : 'cod';
}

function rowToOrder(r: StoreOrderRow): StoreOrder {
  return {
    id: r.id,
    orderNo: r.order_no,
    customerName: r.customer_name,
    phone: r.phone,
    address: r.address,
    city: r.city,
    pan: r.pan,
    notes: r.notes,
    items: JSON.parse(r.items_json || '[]') as StoreOrderItem[],
    subtotal: r.subtotal,
    discountAmount: r.discount_amount ?? 0,
    couponCode: r.coupon_code ?? '',
    paymentRef: r.payment_ref ?? '',
    deliveryCharge: r.delivery_charge,
    totalAmount: r.total_amount,
    paymentMethod: safePaymentMethod(r.payment_method),
    status: ORDER_STATUSES.includes(r.status as StoreOrderStatus) ? (r.status as StoreOrderStatus) : 'pending',
    saleIds: JSON.parse(r.sale_ids_json || '[]') as string[],
    date: r.created_at.slice(0, 10),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---- Coupons (Phase 5f) ----

interface CouponRow {
  id: string;
  code: string;
  discount_type: string;
  discount_value: number;
  min_subtotal: number;
  active: number;
  expires_date: string;
}

function rowToCoupon(r: CouponRow): StoreCoupon {
  return {
    id: r.id,
    code: r.code,
    discountType: r.discount_type === 'fixed' ? 'fixed' : 'percent',
    discountValue: r.discount_value,
    minSubtotal: r.min_subtotal,
    active: Boolean(r.active),
    expiresDate: r.expires_date,
  };
}

export function listCoupons(uid: string): StoreCoupon[] {
  const rows = db.prepare('SELECT * FROM store_coupons WHERE owner_id = ? ORDER BY code').all(uid) as unknown as CouponRow[];
  return rows.map(rowToCoupon);
}

export function createCoupon(
  uid: string,
  input: { code?: string; discountType?: string; discountValue?: number; minSubtotal?: number; active?: boolean; expiresDate?: string }
): StoreCoupon {
  const code = String(input?.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,20}$/.test(code)) throw new HttpError(400, 'Coupon code must be 3–20 letters, numbers or dashes.');
  const discountType = input?.discountType === 'fixed' ? 'fixed' : 'percent';
  const discountValue = Math.round(Number(input?.discountValue) * 100) / 100;
  if (!Number.isFinite(discountValue) || discountValue <= 0) throw new HttpError(400, 'Coupon value must be positive.');
  if (discountType === 'percent' && discountValue > 100) throw new HttpError(400, 'Percent discount cannot exceed 100.');
  const minSubtotal = Math.max(0, Math.round(Number(input?.minSubtotal ?? 0) * 100) / 100 || 0);
  const expiresDate = String(input?.expiresDate ?? '').trim();
  if (expiresDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiresDate)) throw new HttpError(400, 'Expiry date must be YYYY-MM-DD.');
  const existing = db.prepare('SELECT id FROM store_coupons WHERE owner_id = ? AND code = ?').get(uid, code);
  if (existing) throw new HttpError(409, 'That coupon code already exists.');
  const id = makeSafeId('cpn');
  db.prepare(
    'INSERT INTO store_coupons (id, owner_id, code, discount_type, discount_value, min_subtotal, active, expires_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, uid, code, discountType, discountValue, minSubtotal, input?.active === false ? 0 : 1, expiresDate, nowIso());
  const row = db.prepare('SELECT * FROM store_coupons WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as CouponRow;
  return rowToCoupon(row);
}

export function deleteCoupon(uid: string, couponId: string): void {
  const res = db.prepare('DELETE FROM store_coupons WHERE owner_id = ? AND id = ?').run(uid, couponId);
  if (Number(res.changes) === 0) throw new HttpError(404, 'Coupon not found.');
}

/** Validates a coupon for a shop and returns the discount for a subtotal. */
export function applyCoupon(uid: string, codeRaw: unknown, subtotal: number): { code: string; discountAmount: number } {
  const code = String(codeRaw ?? '').trim().toUpperCase();
  if (!code) return { code: '', discountAmount: 0 };
  const row = db.prepare('SELECT * FROM store_coupons WHERE owner_id = ? AND code = ?').get(uid, code) as unknown as CouponRow | undefined;
  if (!row || !row.active) throw new HttpError(400, 'Invalid coupon code.');
  if (row.expires_date && row.expires_date < todayIso()) throw new HttpError(400, 'This coupon has expired.');
  if (subtotal < row.min_subtotal) throw new HttpError(400, `Coupon needs a minimum order of ${row.min_subtotal}.`);
  const discountAmount =
    row.discount_type === 'fixed'
      ? Math.min(row.discount_value, subtotal)
      : round2((subtotal * Math.min(100, row.discount_value)) / 100);
  return { code: row.code, discountAmount: round2(Math.max(0, discountAmount)) };
}

/** Public coupon preview (server re-validates everything at order time). */
export function validateCouponPublic(
  usernameRaw: unknown,
  input: { code?: string; subtotal?: number }
): { code: string; discountAmount: number } {
  const uid = resolveShopOwner(usernameRaw);
  requireStoreEnabled(uid);
  return applyCoupon(uid, input?.code, Math.max(0, Number(input?.subtotal) || 0));
}

/** Public order tracking by order number + phone (PII-minimal response). */
export function trackStoreOrder(usernameRaw: unknown, orderNoRaw: unknown, phoneRaw: unknown): StoreOrderTracking {
  const uid = resolveShopOwner(usernameRaw);
  const orderNo = String(orderNoRaw ?? '').trim().toUpperCase();
  const phoneDigits = String(phoneRaw ?? '').replace(/\D/g, '');
  if (!orderNo || phoneDigits.length < 7) throw new HttpError(400, 'Enter your order number and phone number.');
  const row = db.prepare('SELECT * FROM store_orders WHERE owner_id = ? AND order_no = ?').get(uid, orderNo) as unknown as
    | StoreOrderRow
    | undefined;
  if (!row || row.phone.replace(/\D/g, '') !== phoneDigits) throw new HttpError(404, 'Order not found. Check the order number and phone.');
  const order = rowToOrder(row);
  return {
    orderNo: order.orderNo,
    status: order.status,
    date: order.date,
    items: order.items,
    subtotal: order.subtotal,
    discountAmount: order.discountAmount,
    couponCode: order.couponCode,
    totalAmount: order.totalAmount,
    paymentMethod: order.paymentMethod,
    city: order.city,
  };
}

export function createStoreOrder(usernameRaw: unknown, input: StoreOrderInput): StoreOrder {
  const uid = resolveShopOwner(usernameRaw);
  const profile = requireStoreEnabled(uid);
  const webTier = profile.webPriceTier;
  const tierPrice = (p: ProductLiteRow): number => {
    if (webTier === 'wholesale') return p.wholesale_price && p.wholesale_price > 0 ? p.wholesale_price : p.sell_price;
    if (webTier === 'mrp') return p.mrp_price && p.mrp_price > 0 ? p.mrp_price : p.sell_price;
    return p.sell_price;
  };

  const customerName = clampStr(input?.customerName, 120);
  const phone = clampStr(input?.phone, 30);
  const address = clampStr(input?.address, 200);
  const city = clampStr(input?.city, 80);
  const panRaw = String(input?.pan ?? '').replace(/[\s-]/g, '').trim();
  if (!customerName) throw new HttpError(400, 'Please enter your name.');
  if (phone.replace(/\D/g, '').length < 7) throw new HttpError(400, 'Please enter a valid phone number.');
  if (!address) throw new HttpError(400, 'Please enter your delivery address.');
  if (panRaw && !PAN_PATTERN.test(panRaw)) throw new HttpError(400, 'PAN must be exactly 9 digits (or leave it blank).');
  if (!Array.isArray(input?.items) || input.items.length === 0) throw new HttpError(400, 'Your cart is empty.');
  if (input.items.length > 50) throw new HttpError(400, 'Too many different items in one order.');

  const paymentMethod = safePaymentMethod(input?.paymentMethod);
  const date = todayIso();
  const now = nowIso();

  return withTx(() => {
    const items: StoreOrderItem[] = [];
    let subtotal = 0;
    for (const raw of input.items) {
      const productId = clampStr(raw?.productId, 128);
      const qty = Math.round(Number(raw?.qty) * 100) / 100;
      if (!productId || !Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Invalid item in cart.');
      const p = db
        .prepare('SELECT id, sku, name, category, unit, cost_price, sell_price, wholesale_price, mrp_price, image_url, show_online, stock_qty FROM products WHERE owner_id = ? AND id = ?')
        .get(uid, productId) as unknown as ProductLiteRow | undefined;
      if (!p) throw new HttpError(404, 'A product in your cart is no longer available.');
      if (p.show_online === 0) throw new HttpError(400, `${p.name} is not available online.`);
      const unitPrice = tierPrice(p);
      if (unitPrice <= 0) throw new HttpError(400, `${p.name} is not priced for online sale.`);
      if (qty > p.stock_qty) throw new HttpError(409, `Only ${p.stock_qty} x ${p.name} in stock.`);
      const lineTotal = round2(qty * unitPrice);
      items.push({ productId: p.id, sku: p.sku, name: p.name, qty, unitPrice, lineTotal });
      subtotal = round2(subtotal + lineTotal);
    }

    const applied = applyCoupon(uid, input?.couponCode, subtotal);
    const totalAmount = round2(Math.max(0, subtotal - applied.discountAmount));

    const id = makeSafeId('ord');
    const orderNo = nextDocNumber(uid, 'store_order', date, 'ORD');
    db.prepare(
      `INSERT INTO store_orders (id, owner_id, order_no, customer_name, phone, address, city, pan, notes,
         items_json, subtotal, discount_amount, coupon_code, payment_ref, delivery_charge, total_amount, payment_method, status, sale_ids_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'pending', '[]', ?, ?)`
    ).run(
      id, uid, orderNo, customerName, phone, address, city, panRaw, clampStr(input?.notes, 300),
      JSON.stringify(items), subtotal, applied.discountAmount, applied.code, clampStr(input?.paymentRef, 60), totalAmount, paymentMethod, now, now
    );

    const row = db.prepare('SELECT * FROM store_orders WHERE owner_id = ? AND id = ?').get(uid, id) as unknown as StoreOrderRow;
    return rowToOrder(row);
  });
}

export function listStoreOrders(uid: string): StoreOrder[] {
  const rows = db
    .prepare('SELECT * FROM store_orders WHERE owner_id = ? ORDER BY created_at DESC')
    .all(uid) as unknown as StoreOrderRow[];
  return rows.map(rowToOrder);
}

function salePaymentMethod(orderPayment: StorePaymentMethod): PaymentMethod {
  if (orderPayment === 'esewa' || orderPayment === 'khalti') return 'Digital Wallet';
  if (orderPayment === 'bank') return 'Bank Transfer';
  return 'Cash'; // COD: cash is collected on delivery (sale flips Pending -> Paid then)
}

export function updateStoreOrderStatus(uid: string, orderId: string, nextRaw: unknown): StoreOrder {
  const next = ORDER_STATUSES.includes(nextRaw as StoreOrderStatus) ? (nextRaw as StoreOrderStatus) : null;
  if (!next) throw new HttpError(400, 'Invalid order status.');

  return withTx(() => {
    const row = db.prepare('SELECT * FROM store_orders WHERE owner_id = ? AND id = ?').get(uid, orderId) as unknown as
      | StoreOrderRow
      | undefined;
    if (!row) throw new HttpError(404, 'Order not found.');
    const order = rowToOrder(row);
    if (order.status === next) return order;

    const now = nowIso();
    let saleIds = order.saleIds;

    if (next === 'confirmed') {
      if (order.status !== 'pending') throw new HttpError(409, `Only a pending order can be confirmed (now ${order.status}).`);
      // Re-check stock for every line before creating any sale (tx rolls back atomically).
      for (const item of order.items) {
        const p = db.prepare('SELECT name, cost_price, stock_qty FROM products WHERE owner_id = ? AND id = ?').get(uid, item.productId) as unknown as
          | { name: string; cost_price: number; stock_qty: number }
          | undefined;
        if (!p) throw new HttpError(404, `${item.name} no longer exists.`);
        if (item.qty > p.stock_qty) throw new HttpError(409, `Not enough stock for ${item.name} (have ${p.stock_qty}, need ${item.qty}).`);
      }
      const prepaid = order.paymentMethod !== 'cod';
      saleIds = [];
      for (const item of order.items) {
        const p = db.prepare('SELECT cost_price FROM products WHERE owner_id = ? AND id = ?').get(uid, item.productId) as unknown as
          | { cost_price: number }
          | undefined;
        const sale = createSale(uid, {
          invoiceNo: '',
          date: todayIso(),
          customerName: order.customerName,
          productId: item.productId,
          sku: item.sku,
          productName: item.name,
          qty: item.qty,
          unitPrice: item.unitPrice,
          unitCost: p?.cost_price ?? 0,
          // Prorate the order-level coupon discount across lines.
          discount: order.subtotal > 0 ? round2((item.lineTotal / order.subtotal) * order.discountAmount) : 0,
          paymentMethod: salePaymentMethod(order.paymentMethod),
          status: prepaid ? 'Paid' : 'Pending',
          buyerPan: order.pan,
          buyerAddress: [order.address, order.city].filter(Boolean).join(', '),
        });
        saleIds.push(sale.id);
      }
    } else if (next === 'packed') {
      if (order.status !== 'confirmed') throw new HttpError(409, 'Confirm the order before packing it.');
    } else if (next === 'delivered') {
      if (order.status !== 'confirmed' && order.status !== 'packed') throw new HttpError(409, 'Confirm (and pack) the order before marking it delivered.');
      // COD: cash collected at the door -> settle every linked sale as Paid.
      if (order.paymentMethod === 'cod') {
        for (const saleId of order.saleIds) {
          updateSaleStatus(uid, saleId, 'Paid', 'Cash');
        }
      }
    } else if (next === 'cancelled') {
      if (order.status !== 'pending') {
        throw new HttpError(409, 'A confirmed order cannot be cancelled here — void its sale(s) in the Sales sheet instead.');
      }
    } else {
      throw new HttpError(400, 'A confirmed/delivered order cannot go back to pending.');
    }

    db.prepare('UPDATE store_orders SET status = ?, sale_ids_json = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
      .run(next, JSON.stringify(saleIds), now, uid, order.id);
    const updated = db.prepare('SELECT * FROM store_orders WHERE owner_id = ? AND id = ?').get(uid, order.id) as unknown as StoreOrderRow;
    return rowToOrder(updated);
  });
}
