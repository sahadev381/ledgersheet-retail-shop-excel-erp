import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Search, Download, X, Trash2, Camera, QrCode, Star } from 'lucide-react';
import { CurrencyCode, InventoryAlerts, Product, ProductBatch, Supplier, TAX_TREATMENTS, TaxTreatment, formatMoney } from '../types/erp';
import { ProductInput, createBatch, deleteBatch, fetchBatches, fetchInventoryAlerts } from '../lib/erpService';
import { THUMBNAIL_MAX_PX, fileToThumbnail, formatBytes } from '../lib/productImage';
import type { ProcessedPhoto } from '../lib/productImage';
import { QrLabelsModal } from './QrLabelsModal';
import { waPhone } from './PartyLedgerModal';
import { exportSheetFile } from '../lib/excelIO';
import { ActiveCellInfo, GridColumn, SpreadsheetGrid } from './SpreadsheetGrid';

interface InventorySheetProps {
  currency: CurrencyCode;
  products: Product[];
  suppliers: Supplier[];
  onAddProduct: (input: ProductInput) => Promise<void>;
  onUpdateProduct: (id: string, patch: Partial<ProductInput>) => Promise<void>;
  onDeleteProduct: (product: Product) => Promise<void>;
  onActiveCellChange: (info: ActiveCellInfo | null) => void;
  onBatchesChanged?: () => void;
  shopName?: string;
}

type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'out';

export function InventorySheet({
  currency,
  products,
  suppliers,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onActiveCellChange,
  onBatchesChanged,
  shopName,
}: InventorySheetProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [showAdd, setShowAdd] = useState(false);

  const [form, setForm] = useState<ProductInput>({
    sku: '',
    name: '',
    category: 'General',
    supplierName: '',
    unit: 'pcs',
    costPrice: 0,
    sellPrice: 0,
    stockQty: 0,
    reorderLevel: 10,
    taxTreatment: 'taxable',
    vatRate: null,
  });
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState('');

  // Phase 5f: product photos + QR labels
  const [addPhoto, setAddPhoto] = useState<ProcessedPhoto | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoProduct, setPhotoProduct] = useState<Product | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<ProcessedPhoto | null>(null);
  const [qrProducts, setQrProducts] = useState<Product[] | null>(null);

  const handlePhotoFile = async (file: File | undefined, target: 'add' | 'edit') => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const processed = await fileToThumbnail(file);
      if (target === 'add') setAddPhoto(processed);
      else setPendingPhoto(processed);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not process that photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSaveEditPhoto = async (imageUrl: string) => {
    if (!photoProduct) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      await onUpdateProduct(photoProduct.id, { imageUrl });
      setPhotoProduct(null);
      setPendingPhoto(null);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not save photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  // Phase 5d: alerts + batches
  const [alerts, setAlerts] = useState<InventoryAlerts | null>(null);
  const [batches, setBatches] = useState<ProductBatch[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [batchForm, setBatchForm] = useState({ batchNo: '', expiryDate: '', qty: '', unitCost: '' });
  const [batchError, setBatchError] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);

  const loadAlertsAndBatches = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([fetchInventoryAlerts(), fetchBatches()]);
      setAlerts(a);
      setBatches(b);
    } catch {
      // Alerts/batches are ancillary to the grid; keep grid usable offline.
    }
  }, []);

  useEffect(() => {
    void loadAlertsAndBatches();
  }, [loadAlertsAndBatches]);

  // WhatsApp reorder groups: low/out products grouped by supplier (with phone).
  const reorderGroups = useMemo(() => {
    if (!alerts) return [];
    const needIds = new Set([...alerts.lowStock.map((x) => x.productId), ...alerts.outOfStock.map((x) => x.productId)]);
    const groups = new Map<string, { supplierName: string; phone: string; lines: string[] }>();
    for (const p of products) {
      if (!needIds.has(p.id) || !p.supplierName) continue;
      const supplier = suppliers.find((s) => s.name === p.supplierName);
      const qtyNeeded = Math.max(1, Math.round(p.reorderLevel * 2 - p.stockQty));
      const g = groups.get(p.supplierName) ?? { supplierName: p.supplierName, phone: supplier?.phone ?? '', lines: [] };
      g.lines.push(`${p.name} (${p.sku}) x${qtyNeeded}`);
      groups.set(p.supplierName, g);
    }
    return [...groups.values()].filter((g) => g.phone);
  }, [alerts, products, suppliers]);

  const selectedProduct = products.find((p) => p.id === selectedProductId) ?? products[0];
  const selectedBatches = selectedProduct ? batches.filter((b) => b.productId === selectedProduct.id) : [];

  const handleAddBatch = async () => {
    if (!selectedProduct) return;
    setBatchBusy(true);
    setBatchError('');
    try {
      await createBatch({
        productId: selectedProduct.id,
        batchNo: batchForm.batchNo.trim(),
        expiryDate: batchForm.expiryDate,
        qty: Number(batchForm.qty),
        unitCost: batchForm.unitCost === '' ? selectedProduct.costPrice : Number(batchForm.unitCost),
      });
      setBatchForm({ batchNo: '', expiryDate: '', qty: '', unitCost: '' });
      await loadAlertsAndBatches();
      onBatchesChanged?.();
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Could not add batch.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleDeleteBatch = async (batch: ProductBatch) => {
    setBatchBusy(true);
    setBatchError('');
    try {
      await deleteBatch(batch.id);
      await loadAlertsAndBatches();
      onBatchesChanged?.();
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Could not remove batch.');
    } finally {
      setBatchBusy(false);
    }
  };

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category))).sort(),
    [products]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (stockFilter === 'out' && p.stockQty > 0) return false;
      if (stockFilter === 'low_stock' && !(p.stockQty > 0 && p.stockQty <= p.reorderLevel)) return false;
      if (stockFilter === 'in_stock' && p.stockQty <= p.reorderLevel) return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter, stockFilter]);

  const columns: GridColumn<Product>[] = useMemo(
    () => [
      {
        key: 'photo',
        header: 'Photo',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button
            type="button"
            title="Update photo"
            onClick={() => { setPhotoError(''); setPendingPhoto(null); setPhotoProduct(row); }}
            className="inline-flex items-center justify-center w-9 h-9 rounded-md overflow-hidden border border-slate-200 bg-slate-50 hover:border-[#107c41] shrink-0"
          >
            {row.imageUrl ? (
              <img src={row.imageUrl} alt={row.name} className="w-full h-full object-cover" />
            ) : (
              <Camera className="w-4 h-4 text-slate-300" />
            )}
          </button>
        ),
      },
      {
        key: 'qr',
        header: 'QR',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button
            type="button"
            title="Print QR label"
            onClick={() => setQrProducts([row])}
            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:text-[#107c41] hover:bg-slate-100"
          >
            <QrCode className="w-4 h-4" />
          </button>
        ),
      },
      {
        key: 'sku',
        header: 'SKU',
        mono: true,
        editable: true,
        getValue: (r) => r.sku,
      },
      {
        key: 'name',
        header: 'Product Name',
        editable: true,
        getValue: (r) => r.name,
        summary: (rows) => `${rows.length} SKUs`,
      },
      {
        key: 'category',
        header: 'Category',
        editable: true,
        getValue: (r) => r.category,
      },
      {
        key: 'supplierName',
        header: 'Supplier',
        editable: true,
        getValue: (r) => r.supplierName,
      },
      {
        key: 'unit',
        header: 'Unit',
        editable: true,
        align: 'center',
        getValue: (r) => r.unit,
      },
      {
        key: 'costPrice',
        header: 'Cost Price',
        mono: true,
        align: 'right',
        editable: true,
        type: 'number',
        getValue: (r) => r.costPrice,
        format: (v) => formatMoney(Number(v), currency),
      },
      {
        key: 'sellPrice',
        header: 'Sell Price',
        mono: true,
        align: 'right',
        editable: true,
        type: 'number',
        getValue: (r) => r.sellPrice,
        format: (v) => formatMoney(Number(v), currency),
      },
      {
        key: 'wholesalePrice',
        header: 'Wholesale',
        mono: true,
        align: 'right',
        editable: true,
        type: 'number',
        getValue: (r) => r.wholesalePrice ?? 0,
        format: (v) => (Number(v) > 0 ? formatMoney(Number(v), currency) : '—'),
      },
      {
        key: 'mrpPrice',
        header: 'MRP',
        mono: true,
        align: 'right',
        editable: true,
        type: 'number',
        getValue: (r) => r.mrpPrice ?? 0,
        format: (v) => (Number(v) > 0 ? formatMoney(Number(v), currency) : '—'),
      },
      {
        key: 'stockQty',
        header: 'Stock Qty',
        mono: true,
        align: 'right',
        editable: true,
        type: 'number',
        getValue: (r) => r.stockQty,
        format: (v, row) => {
          const n = Number(v);
          const cls =
            n <= 0 ? 'text-red-700 font-semibold' : n <= row.reorderLevel ? 'text-amber-700 font-semibold' : 'text-slate-900';
          return <span className={cls}>{n}</span>;
        },
        summary: (rows) => rows.reduce((a, r) => a + r.stockQty, 0).toLocaleString(),
      },
      {
        key: 'reorderLevel',
        header: 'Reorder Lvl',
        mono: true,
        align: 'right',
        editable: true,
        type: 'number',
        getValue: (r) => r.reorderLevel,
      },
      {
        key: 'taxTreatment',
        header: 'Tax',
        editable: true,
        type: 'select',
        options: TAX_TREATMENTS.map((t) => t.value),
        getValue: (r) => r.taxTreatment,
        format: (v, row) => {
          const s = String(v);
          const cls =
            s === 'taxable'
              ? 'text-slate-700'
              : s === 'zero_rated'
              ? 'text-sky-700 font-medium'
              : 'text-slate-500 font-medium';
          const label = TAX_TREATMENTS.find((t) => t.value === s)?.label ?? s;
          const rate = row.vatRate === null ? '' : ` ${row.vatRate}%`;
          return <span className={`text-xs whitespace-nowrap ${cls}`}>{label}{rate}</span>;
        },
      },
      {
        key: 'margin',
        header: 'Margin %',
        mono: true,
        align: 'right',
        getValue: (r) => (r.sellPrice > 0 ? Number((((r.sellPrice - r.costPrice) / r.sellPrice) * 100).toFixed(1)) : 0),
        format: (v) => `${Number(v).toFixed(1)}%`,
        formulaHint: (rowNum) => `=IF(G${rowNum}>0,ROUND(((G${rowNum}-F${rowNum})/G${rowNum})*100,1),0)`,
        summary: (rows) => {
          const cost = rows.reduce((a, r) => a + r.costPrice * r.stockQty, 0);
          const retail = rows.reduce((a, r) => a + r.sellPrice * r.stockQty, 0);
          return retail > 0 ? `${(((retail - cost) / retail) * 100).toFixed(1)}%` : '0.0%';
        },
      },
      {
        key: 'stockValue',
        header: 'Stock Value',
        mono: true,
        align: 'right',
        getValue: (r) => Number((r.costPrice * r.stockQty).toFixed(2)),
        format: (v) => formatMoney(Number(v), currency),
        formulaHint: (rowNum) => `=F${rowNum}*H${rowNum}`,
        summary: (rows) => formatMoney(rows.reduce((a, r) => a + r.costPrice * r.stockQty, 0), currency),
      },
      {
        key: 'showOnline',
        header: 'Online',
        align: 'center',
        getValue: (r) => (r.showOnline === false ? 'Hidden' : 'Shown'),
        format: (_v, row) => {
          const shown = row.showOnline !== false;
          return (
            <button
              type="button"
              title={shown ? 'Web shop ma dekhinchha — click garda lukauchha' : 'Web shop bata lukeko chha — click garda dekhaunchha'}
              onClick={() => void onUpdateProduct(row.id, { showOnline: !shown })}
              className={`px-2 py-0.5 text-[10px] font-semibold rounded-full border ${
                shown ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
            >
              {shown ? 'Shown' : 'Hidden'}
            </button>
          );
        },
      },
      {
        key: 'featured',
        header: 'Featured',
        align: 'center',
        getValue: (r) => (r.featured ? 'Yes' : 'No'),
        format: (_v, row) => (
          <button
            type="button"
            title={row.featured ? 'Featured mathi click = hataune' : 'Web shop Featured section ma dekhaune'}
            onClick={() => void onUpdateProduct(row.id, { featured: !row.featured })}
            className={`p-1.5 rounded-md ${row.featured ? 'text-amber-500 bg-amber-50' : 'text-slate-300 hover:text-amber-500 hover:bg-slate-50'}`}
          >
            <Star className="w-4 h-4" fill={row.featured ? 'currentColor' : 'none'} />
          </button>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        align: 'center',
        getValue: (r) => (r.stockQty <= 0 ? 'Out of Stock' : r.stockQty <= r.reorderLevel ? 'Low Stock' : 'In Stock'),
        format: (v) => {
          const s = String(v);
          const cls =
            s === 'Out of Stock' ? 'text-red-700 font-medium' : s === 'Low Stock' ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium';
          return <span className={`text-xs ${cls}`}>{s}</span>;
        },
      },
    ],
    [currency]
  );

  const handleEditCell = async (row: Product, key: string, nextValue: string) => {
    const numericKeys = ['costPrice', 'sellPrice', 'wholesalePrice', 'mrpPrice', 'stockQty', 'reorderLevel'];
    if (numericKeys.includes(key)) {
      const n = Number(nextValue);
      if (!Number.isFinite(n) || n < 0) return;
      await onUpdateProduct(row.id, { [key]: n } as Partial<ProductInput>);
    } else if (key === 'taxTreatment') {
      if (!TAX_TREATMENTS.some((t) => t.value === nextValue)) return;
      await onUpdateProduct(row.id, { taxTreatment: nextValue as TaxTreatment });
    } else {
      await onUpdateProduct(row.id, { [key]: nextValue } as Partial<ProductInput>);
    }
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    exportSheetFile(
      'Inventory',
      ['SKU', 'Product Name', 'Category', 'Supplier', 'Unit', 'Cost Price', 'Sell Price', 'Stock Qty', 'Reorder Level', 'Stock Value', 'Tax Treatment', 'VAT Rate %'],
      filtered.map((p) => [
        p.sku,
        p.name,
        p.category,
        p.supplierName,
        p.unit,
        p.costPrice,
        p.sellPrice,
        p.stockQty,
        p.reorderLevel,
        Number((p.costPrice * p.stockQty).toFixed(2)),
        p.taxTreatment,
        p.vatRate ?? '',
      ]),
      format
    );
  };

  const submitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    setSaving(true);
    try {
      await onAddProduct({
        ...form,
        sku: form.sku.trim() || `SKU-${products.length + 101}`,
        imageUrl: addPhoto?.dataUrl ?? '',
      });
      setAddPhoto(null);
      setPhotoError('');
      setShowAdd(false);
      setForm({
        sku: '',
        name: '',
        category: 'General',
        supplierName: '',
        unit: 'pcs',
        costPrice: 0,
        sellPrice: 0,
        stockQty: 0,
        reorderLevel: 10,
        taxTreatment: 'taxable',
        vatRate: null,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Could not add product.');
    } finally {
      setSaving(false);
    }
  };

  const openAddModal = () => {
    setAddError('');
    setPhotoError('');
    setAddPhoto(null);
    setShowAdd(true);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white ls-scrollbar-safe">
      {/* Sheet Toolbar */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter SKU, product, supplier..."
              className="pl-8 pr-3 py-1.5 w-56 text-xs bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41]"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md text-xs">
            {(
              [
                ['all', 'All'],
                ['in_stock', 'In Stock'],
                ['low_stock', 'Low'],
                ['out', 'Out'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStockFilter(val)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  stockFilter === val ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => setQrProducts(filtered)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <QrCode className="w-3.5 h-3.5" />
            QR Labels
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Product
          </button>
        </div>
      </div>

      {alerts && (alerts.lowStock.length > 0 || alerts.outOfStock.length > 0 || alerts.deadStock.length > 0 || alerts.expiringBatches.length > 0) && (
        <div className="px-4 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-700">Alerts:</span>
          {alerts.lowStock.length > 0 && (
            <button type="button" onClick={() => setStockFilter('low_stock')} className="px-2 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium">
              Low stock: {alerts.lowStock.length}
            </button>
          )}
          {alerts.outOfStock.length > 0 && (
            <button type="button" onClick={() => setStockFilter('out')} className="px-2 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 font-medium">
              Out of stock: {alerts.outOfStock.length}
            </button>
          )}
          {alerts.deadStock.length > 0 && (
            <span className="px-2 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
              No sale 90+ days: {alerts.deadStock.length}
            </span>
          )}
          {alerts.expiringBatches.length > 0 && (
            <span className="px-2 py-1 rounded-full bg-orange-50 text-orange-700 border border-orange-200 font-medium">
              Expiring ≤30d: {alerts.expiringBatches.map((b) => `${b.sku} (${b.daysToExpiry}d)`).join(', ')}
            </span>
          )}
          {reorderGroups.map((g) => {
            const text = `Namaskar ${g.supplierName}, ${shopName ?? 'hamro pasal'} bata reorder order: ${g.lines.join(', ')}. Kripaya price ra delivery time confirm garnuhos. Dhanyabad!`;
            return (
              <a
                key={g.supplierName}
                href={`https://wa.me/${waPhone(g.phone)}?text=${encodeURIComponent(text)}`}
                target="_blank"
                rel="noreferrer"
                className="px-2 py-1 rounded-full bg-[#25D366]/15 text-emerald-700 border border-emerald-200 font-medium hover:bg-[#25D366]/25"
              >
                WhatsApp reorder → {g.supplierName}
              </a>
            );
          })}
        </div>
      )}

      <SpreadsheetGrid
        rows={filtered}
        columns={columns}
        onEditCell={handleEditCell}
        onDeleteRow={(row) => {
          onDeleteProduct(row);
        }}
        onActiveCellChange={onActiveCellChange}
        emptyTitle="No inventory SKUs match"
        emptyDescription="Add your first retail product or import a spreadsheet to start tracking stock quantities, costs, and margins."
        emptyAction={
          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            Add First Product
          </button>
        }
      />

      {/* Phase 5d: batches & expiry for the selected product */}
      <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-4 py-3 max-h-[300px] overflow-auto">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h3 className="text-xs font-bold text-slate-800">Batches &amp; Expiry</h3>
          <select
            value={selectedProduct?.id ?? ''}
            onChange={(e) => setSelectedProductId(e.target.value)}
            className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41] max-w-[280px]"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
            ))}
          </select>
          <span className="text-[11px] text-slate-400">Sales consume earliest-expiry batch first. Batch entry adds stock.</span>
        </div>

        {batchError && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-1.5 mb-2">{batchError}</p>}

        {selectedBatches.length === 0 ? (
          <p className="text-[11px] text-slate-400 mb-2">No batches for this product yet — add one below when stock arrives.</p>
        ) : (
          <ul className="space-y-1 mb-2">
            {selectedBatches.map((b) => {
              const days = b.expiryDate ? Math.round((Date.parse(b.expiryDate) - Date.now()) / 86400000) : null;
              return (
                <li key={b.id} className="flex items-center gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs">
                  <span className="font-mono font-medium text-slate-800">{b.batchNo || '(no batch no)'}</span>
                  <span className="text-slate-500">Qty {b.qtyOnHand} · {formatMoney(b.unitCost, currency)}</span>
                  {b.expiryDate ? (
                    <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-medium ${days !== null && days < 0 ? 'bg-red-50 text-red-700 border-red-200' : days !== null && days <= 30 ? 'bg-orange-50 text-orange-700 border-orange-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                      Exp {b.expiryDate}{days !== null ? ` (${days}d)` : ''}
                    </span>
                  ) : (
                    <span className="text-slate-400">No expiry</span>
                  )}
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => void handleDeleteBatch(b)}
                    className="ml-auto text-red-500 hover:text-red-700 disabled:opacity-60"
                    aria-label="Remove batch"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {selectedProduct && (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Batch No</label>
              <input value={batchForm.batchNo} onChange={(e) => setBatchForm({ ...batchForm, batchNo: e.target.value })} placeholder="B-2026-01" className="w-32 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Expiry Date</label>
              <input type="date" value={batchForm.expiryDate} onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })} className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Qty</label>
              <input value={batchForm.qty} onChange={(e) => setBatchForm({ ...batchForm, qty: e.target.value })} inputMode="decimal" placeholder="0" className="w-20 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Unit Cost</label>
              <input value={batchForm.unitCost} onChange={(e) => setBatchForm({ ...batchForm, unitCost: e.target.value })} inputMode="decimal" placeholder={String(selectedProduct.costPrice)} className="w-24 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
            </div>
            <button
              type="button"
              disabled={batchBusy || !(Number(batchForm.qty) > 0)}
              onClick={() => void handleAddBatch()}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
            >
              {batchBusy ? 'Adding…' : 'Add Batch'}
            </button>
          </div>
        )}
      </div>

      {photoProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Update Photo — {photoProduct.sku}</h2>
              <button type="button" onClick={() => setPhotoProduct(null)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 text-xs space-y-3">
              <p className="text-slate-600 font-medium">{photoProduct.name}</p>
              <div className="flex items-start gap-3">
                {(pendingPhoto || photoProduct.imageUrl) && (
                  <img
                    src={pendingPhoto?.dataUrl ?? photoProduct.imageUrl}
                    alt="Product photo"
                    className="w-24 h-24 rounded-md object-cover border border-slate-200 bg-slate-50 shrink-0"
                  />
                )}
                {!pendingPhoto && !photoProduct.imageUrl && (
                  <div className="w-24 h-24 rounded-md border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-300 shrink-0">
                    <Camera className="w-6 h-6" />
                  </div>
                )}
                <div className="flex-1">
                  <input
                    type="file"
                    accept="image/*"
                    disabled={photoBusy}
                    onChange={(e) => void handlePhotoFile(e.target.files?.[0], 'edit')}
                    className="text-xs"
                  />
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    Auto-resize: max {THUMBNAIL_MAX_PX}px JPEG thumbnail. Original photo store hudaina.
                  </p>
                  {pendingPhoto && (
                    <p className="text-[10.5px] text-slate-500 mt-0.5">
                      Original {formatBytes(pendingPhoto.originalBytes)} → Compressed {formatBytes(pendingPhoto.compressedBytes)} ({pendingPhoto.width}×{pendingPhoto.height})
                    </p>
                  )}
                  {photoError && <p className="text-[11px] text-red-700 mt-1">{photoError}</p>}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                {photoProduct.imageUrl && (
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => void handleSaveEditPhoto('')}
                    className="px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md disabled:opacity-60"
                  >
                    Remove Photo
                  </button>
                )}
                <button type="button" onClick={() => setPhotoProduct(null)} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={photoBusy || !pendingPhoto}
                  onClick={() => void handleSaveEditPhoto(pendingPhoto!.dataUrl)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                >
                  {photoBusy ? 'Saving…' : 'Save Photo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {qrProducts && (
        <QrLabelsModal
          products={qrProducts}
          shopName={shopName ?? 'My Shop'}
          currency={currency}
          onClose={() => setQrProducts(null)}
        />
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Add Inventory SKU</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submitAdd} className="ls-form-grid p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">SKU</label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  placeholder="BEV-101"
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Category</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Product Photo (optional)</label>
                <div className="flex items-start gap-3">
                  {addPhoto ? (
                    <img src={addPhoto.dataUrl} alt="Product preview" className="w-16 h-16 rounded-md object-cover border border-slate-200 shrink-0" />
                  ) : (
                    <div className="w-16 h-16 rounded-md border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-300 shrink-0">
                      <Camera className="w-5 h-5" />
                    </div>
                  )}
                  <div className="flex-1">
                    <input
                      type="file"
                      accept="image/*"
                      disabled={photoBusy}
                      onChange={(e) => void handlePhotoFile(e.target.files?.[0], 'add')}
                      className="text-xs"
                    />
                    <p className="text-[10.5px] text-slate-500 mt-1">
                      Jun sukai size ko photo pani auto-resize bhayera max {THUMBNAIL_MAX_PX}px thumbnail banera save huncha.
                    </p>
                    {addPhoto && (
                      <p className="text-[10.5px] text-slate-500 mt-0.5">
                        Original {formatBytes(addPhoto.originalBytes)} → Compressed {formatBytes(addPhoto.compressedBytes)} ({addPhoto.width}×{addPhoto.height})
                        {' '}
                        <button type="button" onClick={() => setAddPhoto(null)} className="text-red-600 font-medium hover:text-red-700">Remove</button>
                      </p>
                    )}
                  </div>
                </div>
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  placeholder="Organic Arabica Coffee 500g"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Supplier</label>
                <input
                  type="text"
                  list="inventory-suppliers-list"
                  maxLength={100}
                  placeholder="Optional"
                  value={form.supplierName}
                  onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
                <datalist id="inventory-suppliers-list">
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Unit</label>
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Cost Price</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={form.costPrice}
                  onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sell Price</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={form.sellPrice}
                  onChange={(e) => setForm({ ...form, sellPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Wholesale Price (optional)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Retail bhanda kam"
                  value={form.wholesalePrice ?? ''}
                  onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value === '' ? undefined : Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">MRP (optional)</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Printed MRP"
                  value={form.mrpPrice ?? ''}
                  onChange={(e) => setForm({ ...form, mrpPrice: e.target.value === '' ? undefined : Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Opening Stock Qty</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={form.stockQty}
                  onChange={(e) => setForm({ ...form, stockQty: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Reorder Level</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={form.reorderLevel}
                  onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tax Treatment</label>
                <select
                  value={form.taxTreatment}
                  onChange={(e) => setForm({ ...form, taxTreatment: e.target.value as TaxTreatment })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
                >
                  {TAX_TREATMENTS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">VAT Rate Override (%)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  placeholder="Shop default"
                  value={form.vatRate === null ? '' : form.vatRate}
                  onChange={(e) =>
                    setForm({ ...form, vatRate: e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) })
                  }
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
                <p className="text-[10.5px] text-slate-500 mt-1">Leave blank to use the shop default VAT rate.</p>
              </div>
              {photoError && (
                <p className="col-span-2 text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {photoError}
                </p>
              )}
              {addError && (
                <p className="col-span-2 text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {addError}
                </p>
              )}
              <div className="col-span-2 pt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                >
                  {saving ? 'Adding...' : 'Save Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
