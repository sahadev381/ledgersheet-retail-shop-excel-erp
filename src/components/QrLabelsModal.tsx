import { useEffect, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import QRCode from 'qrcode';
import { CurrencyCode, Product, formatMoney } from '../types/erp';

interface QrLabelsModalProps {
  products: Product[];
  shopName: string;
  currency: CurrencyCode;
  onClose: () => void;
}

type LayoutId = 'a4-3x8' | 'a4-4x10' | 'thermal50';
type CopiesMode = 'stock' | 'one' | 'custom';

const LAYOUTS: Record<LayoutId, { label: string; cols: number; labelW: string; labelH: string }> = {
  'a4-3x8': { label: 'A4 · 3 × 8 (24/page)', cols: 3, labelW: '63mm', labelH: '32mm' },
  'a4-4x10': { label: 'A4 · 4 × 10 (40/page)', cols: 4, labelW: '47mm', labelH: '25mm' },
  thermal50: { label: 'Thermal 50mm roll', cols: 1, labelW: '50mm', labelH: '32mm' },
};

const MAX_LABELS = 500;

export function QrLabelsModal({ products, shopName, currency, onClose }: QrLabelsModalProps) {
  const [layout, setLayout] = useState<LayoutId>('a4-3x8');
  const [copiesMode, setCopiesMode] = useState<CopiesMode>('one');
  const [customCopies, setCustomCopies] = useState(2);
  const [showShop, setShowShop] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [qrUrls, setQrUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const entries: [string, string][] = [];
      for (const p of products) {
        if (qrUrls[p.sku]) continue;
        try {
          const url = await QRCode.toDataURL(p.sku, { width: 260, margin: 1, errorCorrectionLevel: 'M' });
          entries.push([p.sku, url]);
        } catch {
          entries.push([p.sku, '']);
        }
      }
      if (!cancelled && entries.length > 0) {
        setQrUrls((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products]);

  const spec = LAYOUTS[layout];

  const labels = useMemo(() => {
    const out: Product[] = [];
    for (const p of products) {
      const copies =
        copiesMode === 'stock' ? Math.max(1, Math.round(p.stockQty)) : copiesMode === 'custom' ? Math.max(1, customCopies) : 1;
      for (let i = 0; i < copies && out.length < MAX_LABELS; i++) out.push(p);
    }
    return out;
  }, [products, copiesMode, customCopies]);

  const toggleCls = 'inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-slate-900">Printable Stock QR Labels</h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="no-print px-5 py-3 border-b border-slate-200 flex flex-wrap items-end gap-3 text-xs shrink-0">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Layout</label>
            <select value={layout} onChange={(e) => setLayout(e.target.value as LayoutId)} className="px-2 py-1.5 border border-slate-200 rounded-md bg-white outline-none focus:border-[#107c41]">
              {Object.entries(LAYOUTS).map(([id, l]) => (
                <option key={id} value={id}>{l.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Copies per product</label>
            <div className="flex items-center gap-2">
              <select value={copiesMode} onChange={(e) => setCopiesMode(e.target.value as CopiesMode)} className="px-2 py-1.5 border border-slate-200 rounded-md bg-white outline-none focus:border-[#107c41]">
                <option value="one">1 copy</option>
                <option value="stock">Match stock qty</option>
                <option value="custom">Custom</option>
              </select>
              {copiesMode === 'custom' && (
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={customCopies}
                  onChange={(e) => setCustomCopies(Math.max(1, Number(e.target.value) || 1))}
                  className="w-16 px-2 py-1.5 border border-slate-200 rounded-md outline-none focus:border-[#107c41]"
                />
              )}
            </div>
          </div>
          <div className="flex items-center gap-3 pb-1.5">
            <label className={toggleCls}><input type="checkbox" checked={showShop} onChange={(e) => setShowShop(e.target.checked)} className="accent-[#107c41]" /> Shop name</label>
            <label className={toggleCls}><input type="checkbox" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} className="accent-[#107c41]" /> SKU</label>
            <label className={toggleCls}><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="accent-[#107c41]" /> Price / MRP</label>
          </div>
          <span className="text-slate-400 pb-1.5">{labels.length} label{labels.length === 1 ? '' : 's'}{labels.length >= MAX_LABELS ? ` (max ${MAX_LABELS})` : ''}</span>
        </div>

        <div className="overflow-auto bg-slate-100 p-4 flex justify-center">
          {labels.length === 0 ? (
            <p className="text-xs text-slate-400 py-10">No products to label.</p>
          ) : (
            <div
              className="qr-labels-print bg-white shadow-sm"
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${spec.cols}, ${spec.labelW})`,
                gap: '2mm',
                padding: '4mm',
                width: 'fit-content',
              }}
            >
              {labels.map((p, i) => (
                <div
                  key={`${p.id}-${i}`}
                  style={{ width: spec.labelW, height: spec.labelH }}
                  className="border border-dashed border-slate-300 flex items-center gap-[2mm] px-[2mm] overflow-hidden"
                >
                  {qrUrls[p.sku] ? (
                    <img src={qrUrls[p.sku]} alt={p.sku} style={{ width: '16mm', height: '16mm' }} className="shrink-0" />
                  ) : (
                    <div style={{ width: '16mm', height: '16mm' }} className="shrink-0 bg-slate-100 flex items-center justify-center text-[8px] text-slate-400">QR…</div>
                  )}
                  <div className="min-w-0 leading-tight">
                    {showShop && <p className="text-[8px] uppercase tracking-wide text-slate-400 truncate">{shopName}</p>}
                    <p className="text-[10px] font-semibold text-slate-900 truncate">{p.name}</p>
                    {showSku && <p className="text-[9px] font-mono text-slate-600 truncate">{p.sku}</p>}
                    {showPrice && <p className="text-[10px] font-bold text-slate-900">MRP {formatMoney(p.mrpPrice && p.mrpPrice > 0 ? p.mrpPrice : p.sellPrice, currency)}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="no-print px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <p className="text-[11px] text-slate-400 mr-auto">QR ma SKU encode huncha — POS/New Sale ma scan garda product milchha.</p>
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
          <button
            type="button"
            disabled={labels.length === 0}
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
          >
            <Printer className="w-3.5 h-3.5" /> Print Labels
          </button>
        </div>
      </div>
    </div>
  );
}
