// Online storefront (Phase 4) shared types — used by the public shop page,
// the admin Orders sheet, and the server store routes.
import type { FrontpageConfig } from './erp';
export type { FrontpageConfig };

export type StoreOrderStatus = 'pending' | 'confirmed' | 'packed' | 'delivered' | 'cancelled';

/** How the customer intends to pay. `cod` = cash on delivery.
 *  `esewa`/`khalti`/`bank` are recorded only in this MVP — no payment
 *  gateway verification happens server-side (shop confirms by phone). */
export type StorePaymentMethod = 'cod' | 'esewa' | 'khalti' | 'bank';

export const STORE_PAYMENT_METHODS: { value: StorePaymentMethod; label: string }[] = [
  { value: 'cod', label: 'Cash on Delivery (COD)' },
  { value: 'esewa', label: 'eSewa (pay shop, then confirm)' },
  { value: 'khalti', label: 'Khalti (pay shop, then confirm)' },
  { value: 'bank', label: 'Bank Transfer (pay shop, then confirm)' },
];

export interface StoreProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  price: number;
  compareAtPrice?: number;
  imageUrl?: string;
  featured?: boolean;
  stockQty: number;
  inStock: boolean;
}

export interface StoreCatalog {
  shopName: string;
  address: string;
  phone: string;
  vatRegistered: boolean;
  priceIncludesVat: boolean;
  frontpage: FrontpageConfig;
  paymentQrLabel: string;
  paymentQrId: string;
  products: StoreProduct[];
}

export type CouponDiscountType = 'percent' | 'fixed';

export interface StoreCoupon {
  id: string;
  code: string;
  discountType: CouponDiscountType;
  discountValue: number;
  minSubtotal: number;
  active: boolean;
  expiresDate: string;
}

export interface StoreOrderTracking {
  orderNo: string;
  status: StoreOrderStatus;
  date: string;
  items: StoreOrderItem[];
  subtotal: number;
  discountAmount: number;
  couponCode: string;
  totalAmount: number;
  paymentMethod: StorePaymentMethod;
  city: string;
}

export interface StoreOrderItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

export interface StoreOrder {
  id: string;
  orderNo: string;
  customerName: string;
  phone: string;
  address: string;
  city: string;
  pan: string;
  notes: string;
  items: StoreOrderItem[];
  subtotal: number;
  discountAmount: number;
  couponCode: string;
  deliveryCharge: number;
  totalAmount: number;
  paymentMethod: StorePaymentMethod;
  paymentRef: string;
  status: StoreOrderStatus;
  saleIds: string[];
  date: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoreOrderInput {
  customerName: string;
  phone: string;
  address: string;
  city?: string;
  pan?: string;
  notes?: string;
  paymentMethod?: StorePaymentMethod;
  paymentRef?: string;
  couponCode?: string;
  items: { productId: string; qty: number }[];
}
