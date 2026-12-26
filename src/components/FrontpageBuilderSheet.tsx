import { useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, Copy, Eye, EyeOff, Globe, Image as ImageIcon, Monitor, Plus, Rocket, Smartphone, Trash2,
} from 'lucide-react';
import { DEFAULT_FRONTPAGE_CONFIG } from '../types/erp';
import type { FrontpageBlock, FrontpageBlockType, FrontpageConfig, FrontpageTheme, Product, WebPriceTier } from '../types/erp';
import { fileToThumbnail, formatBytes } from '../lib/productImage';

interface FrontpageBuilderSheetProps {
  shopName: string;
  /** Published (live) config. */
  frontpage: FrontpageConfig;
  /** Unpublished draft (falls back to published when never saved). */
  frontpageDraft?: FrontpageConfig;
  webPriceTier?: WebPriceTier;
  products?: Product[];
  onSaveDraft: (frontpage: FrontpageConfig, webPriceTier: WebPriceTier) => Promise<void>;
  onPublish: () => Promise<void>;
}

const inputCls =
  'w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white';

const BLOCK_LABELS: Record<FrontpageBlockType, string> = {
  announcement: 'Announcement Bar',
  hero: 'Hero Banner',
  categories: 'Category Strip',
  featured: 'Featured Products',
  trust: 'Trust & Payments',
  story: 'Shop Story',
  info: 'Shop Info & Contact',
};

function blocksFromLegacy(cfg: FrontpageConfig): FrontpageBlock[] {
  if (cfg.blocks && cfg.blocks.length > 0) return cfg.blocks.map((b) => ({ ...b }));
  return [
    { id: 'blk-announcement', type: 'announcement', visible: cfg.bannerEnabled, title: '', text: cfg.bannerText, imageUrl: '' },
    { id: 'blk-hero', type: 'hero', visible: true, title: cfg.heroTitle, text: cfg.heroSubtitle, imageUrl: cfg.heroImageUrl },
    { id: 'blk-categories', type: 'categories', visible: true, title: '', text: '', imageUrl: '' },
    { id: 'blk-featured', type: 'featured', visible: true, title: 'Featured Products', text: '', imageUrl: '' },
    { id: 'blk-trust', type: 'trust', visible: true, title: 'Why shop with us', text: '', imageUrl: '' },
    { id: 'blk-story', type: 'story', visible: cfg.storyEnabled, title: cfg.storyTitle, text: cfg.storyText, imageUrl: '' },
    { id: 'blk-info', type: 'info', visible: true, title: '', text: cfg.footerText, imageUrl: '' },
  ];
}

/** Keep legacy fields in sync with blocks so older fallbacks stay consistent. */
function syncLegacy(cfg: FrontpageConfig): FrontpageConfig {
  const find = (t: FrontpageBlockType) => cfg.blocks.find((b) => b.type === t);
  const ann = find('announcement');
  const hero = find('hero');
  const story = find('story');
  const info = find('info');
  return {
    ...cfg,
    bannerText: ann?.text ?? cfg.bannerText,
    bannerEnabled: ann ? ann.visible : cfg.bannerEnabled,
    heroTitle: hero?.title ?? cfg.heroTitle,
    heroSubtitle: hero?.text ?? cfg.heroSubtitle,
    heroImageUrl: hero?.imageUrl ?? cfg.heroImageUrl,
    storyTitle: story?.title ?? cfg.storyTitle,
    storyText: story?.text ?? cfg.storyText,
    storyEnabled: story ? story.visible : cfg.storyEnabled,
    footerText: info?.text ?? cfg.footerText,
  };
}

export function FrontpageBuilderSheet({ shopName, frontpage, frontpageDraft, webPriceTier = 'retail', products = [], onSaveDraft, onPublish }: FrontpageBuilderSheetProps) {
  const initialDraft = useMemo<FrontpageConfig>(
    () => ({ ...DEFAULT_FRONTPAGE_CONFIG, ...(frontpageDraft ?? frontpage) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [draft, setDraft] = useState<FrontpageConfig>(() => ({
    ...initialDraft,
    blocks: blocksFromLegacy(initialDraft),
  }));
  const [tier, setTier] = useState<WebPriceTier>(webPriceTier);
  const [selectedId, setSelectedId] = useState<string>(draft.blocks[1]?.id ?? draft.blocks[0]?.id ?? '');
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [heroInfo, setHeroInfo] = useState<string | null>(null);
  const [addType, setAddType] = useState<FrontpageBlockType>('featured');

  const selected = draft.blocks.find((b) => b.id === selectedId) ?? draft.blocks[0];

  const updateBlock = (id: string, patch: Partial<FrontpageBlock>) => {
    setDraft((prev) => ({ ...prev, blocks: prev.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
    setNotice(null);
  };

  const moveBlock = (id: string, dir: -1 | 1) => {
    setDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === id);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.blocks.length) return prev;
      const blocks = [...prev.blocks];
      const [moved] = blocks.splice(idx, 1);
      blocks.splice(nextIdx, 0, moved);
      return { ...prev, blocks };
    });
  };

  const duplicateBlock = (block: FrontpageBlock) => {
    const copy: FrontpageBlock = { ...block, id: `${block.type}-${Date.now()}` };
    setDraft((prev) => {
      const idx = prev.blocks.findIndex((b) => b.id === block.id);
      const blocks = [...prev.blocks];
      blocks.splice(idx + 1, 0, copy);
      return { ...prev, blocks };
    });
    setSelectedId(copy.id);
  };

  const deleteBlock = (id: string) => {
    setDraft((prev) => {
      const blocks = prev.blocks.filter((b) => b.id !== id);
      return { ...prev, blocks };
    });
    if (selectedId === id) setSelectedId('');
  };

  const addBlock = () => {
    const block: FrontpageBlock = {
      id: `${addType}-${Date.now()}`,
      type: addType,
      visible: true,
      title: addType === 'featured' ? 'Featured Products' : addType === 'trust' ? 'Why shop with us' : '',
      text: '',
      imageUrl: '',
    };
    setDraft((prev) => ({ ...prev, blocks: [...prev.blocks, block] }));
    setSelectedId(block.id);
  };

  const handleHeroFile = async (file: File | undefined) => {
    if (!file || !selected) return;
    setError(null);
    try {
      const processed = await fileToThumbnail(file, 800);
      updateBlock(selected.id, { imageUrl: processed.dataUrl });
      setHeroInfo(`Original ${formatBytes(processed.originalBytes)} → ${formatBytes(processed.compressedBytes)} (${processed.width}×${processed.height})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process that image.');
    }
  };

  const saveDraft = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSaveDraft(syncLegacy(draft), tier);
      setNotice('Draft save bhayo — live shop unchanged chha. Publish garnus live dekhauna.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save draft.');
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSaveDraft(syncLegacy(draft), tier);
      await onPublish();
      setNotice('Published! Live shop update bhayo 🎉');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publish failed.');
    } finally {
      setBusy(false);
    }
  };

  const featuredPreview = products.filter((p) => p.featured).slice(0, 4);
  const featuredFallback = featuredPreview.length > 0 ? featuredPreview : products.slice(0, 4);
  const categoryNames = useMemo(() => Array.from(new Set(products.map((p) => p.category || 'General'))).slice(0, 6), [products]);

  const renderPreviewBlock = (block: FrontpageBlock) => {
    if (!block.visible) return null;
    switch (block.type) {
      case 'announcement':
        return block.text ? (
          <div key={block.id} className="text-white text-center text-[11px] font-medium px-3 py-1.5" style={{ backgroundColor: draft.accentColor }}>{block.text}</div>
        ) : null;
      case 'hero':
        return (
          <div key={block.id} className="bg-white">
            {block.imageUrl && <img src={block.imageUrl} alt="" className="w-full h-28 object-cover" />}
            <div className="p-3">
              <p className="text-sm font-bold leading-tight" style={{ color: draft.accentColor }}>{block.title || shopName}</p>
              {block.text && <p className="text-[11px] text-slate-500 mt-1">{block.text}</p>}
            </div>
          </div>
        );
      case 'categories':
        return (
          <div key={block.id} className="bg-white px-3 py-2 border-t border-slate-100 flex gap-1.5 flex-wrap">
            {categoryNames.length === 0 && <span className="text-[10px] text-slate-300">Categories…</span>}
            {categoryNames.map((c) => (
              <span key={c} className="px-2 py-1 text-[10px] rounded-full border border-slate-200 bg-slate-50">{c}</span>
            ))}
          </div>
        );
      case 'featured':
        return (
          <div key={block.id} className="bg-white px-3 py-2 border-t border-slate-100">
            {block.title && <p className="text-xs font-bold text-slate-900 mb-1.5">{block.title}</p>}
            <div className="flex gap-2 overflow-hidden">
              {featuredFallback.map((p) => (
                <div key={p.id} className="w-20 shrink-0">
                  {p.imageUrl ? <img src={p.imageUrl} alt="" className="w-full h-14 object-cover rounded bg-slate-100" /> : <span className="block w-full h-14 rounded bg-slate-100" />}
                  <p className="text-[9px] text-slate-600 truncate mt-0.5">{p.name}</p>
                </div>
              ))}
              {featuredFallback.length === 0 && <p className="text-[10px] text-slate-300">Featured products…</p>}
            </div>
          </div>
        );
      case 'trust':
        return (
          <div key={block.id} className="bg-slate-50 px-3 py-2.5 border-t border-slate-100 text-center">
            {block.title && <p className="text-xs font-bold text-slate-800">{block.title}</p>}
            <p className="text-[10px] text-slate-500 mt-0.5">{block.text || 'COD · Fonepay · eSewa · Khalti — delivery all over Nepal'}</p>
          </div>
        );
      case 'story':
        return (
          <div key={block.id} className="bg-white px-3 py-3 border-t border-slate-100">
            {block.title && <p className="text-xs font-bold text-slate-900">{block.title}</p>}
            {block.text && <p className="text-[11px] text-slate-500 mt-1 whitespace-pre-line">{block.text}</p>}
          </div>
        );
      case 'info':
        return block.text ? <p key={block.id} className="text-center text-[10px] text-slate-400 py-2.5 px-3 bg-white border-t border-slate-100">{block.text}</p> : null;
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#107c41]" /> Storefront Page Builder
          </h2>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">Editing DRAFT — live shop Publish pachhi matra badlinchha</span>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void saveDraft()} className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-60">
              Save Draft
            </button>
            <button type="button" disabled={busy} onClick={() => void handlePublish()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
              <Rocket className="w-3.5 h-3.5" /> {busy ? 'Publishing…' : 'Publish Live'}
            </button>
          </div>
        </div>

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}
        {notice && <p className="text-[11.5px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2 mb-3">{notice}</p>}

        <div className="grid lg:grid-cols-[260px_1fr_300px] gap-4 items-start">
          {/* Block outline */}
          <section className="bg-white border border-slate-200 rounded-lg p-3">
            <h3 className="text-xs font-bold text-slate-800 mb-2">Sections</h3>
            <div className="space-y-1">
              {draft.blocks.map((b) => (
                <div
                  key={b.id}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs ${selectedId === b.id ? 'border-[#107c41] bg-emerald-50/60' : 'border-slate-200 bg-white'} ${!b.visible ? 'opacity-50' : ''}`}
                >
                  <button type="button" onClick={() => setSelectedId(b.id)} className="flex-1 text-left font-medium text-slate-700 truncate">
                    {BLOCK_LABELS[b.type]}
                  </button>
                  <button type="button" title="Move up" onClick={() => moveBlock(b.id, -1)} className="p-1 text-slate-400 hover:text-slate-700"><ArrowUp className="w-3.5 h-3.5" /></button>
                  <button type="button" title="Move down" onClick={() => moveBlock(b.id, 1)} className="p-1 text-slate-400 hover:text-slate-700"><ArrowDown className="w-3.5 h-3.5" /></button>
                  <button type="button" title={b.visible ? 'Hide' : 'Show'} onClick={() => updateBlock(b.id, { visible: !b.visible })} className="p-1 text-slate-400 hover:text-slate-700">
                    {b.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button type="button" title="Duplicate" onClick={() => duplicateBlock(b)} className="p-1 text-slate-400 hover:text-slate-700"><Copy className="w-3.5 h-3.5" /></button>
                  <button type="button" title="Delete" onClick={() => deleteBlock(b.id)} className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
              {draft.blocks.length === 0 && <p className="text-[11px] text-slate-400">No sections — add one below.</p>}
            </div>
            <div className="flex gap-2 mt-3">
              <select value={addType} onChange={(e) => setAddType(e.target.value as FrontpageBlockType)} className="flex-1 px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white outline-none">
                {(Object.keys(BLOCK_LABELS) as FrontpageBlockType[]).map((t) => (
                  <option key={t} value={t}>{BLOCK_LABELS[t]}</option>
                ))}
              </select>
              <button type="button" onClick={addBlock} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>

            <div className="border-t border-slate-200 mt-4 pt-3 space-y-2.5">
              <h4 className="text-xs font-bold text-slate-800">Web Shop Settings</h4>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Theme Preset</label>
                <select
                  value={draft.themePreset}
                  onChange={(e) => { setDraft((p) => ({ ...p, themePreset: e.target.value as FrontpageTheme })); setNotice(null); }}
                  className={inputCls}
                >
                  <option value="minimal">Minimal — white, calm</option>
                  <option value="market">Market — compact, high-SKU</option>
                  <option value="boutique">Boutique — warm editorial</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Accent Color</label>
                <div className="flex items-center gap-2">
                  <input type="color" value={draft.accentColor} onChange={(e) => { setDraft((p) => ({ ...p, accentColor: e.target.value })); setNotice(null); }} className="w-10 h-8 rounded border border-slate-200 cursor-pointer" />
                  <input value={draft.accentColor} onChange={(e) => { setDraft((p) => ({ ...p, accentColor: e.target.value })); setNotice(null); }} maxLength={7} className={`${inputCls} font-mono`} />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Price Tier (web shop)</label>
                <select value={tier} onChange={(e) => { setTier(e.target.value as WebPriceTier); setNotice(null); }} className={inputCls}>
                  <option value="retail">Retail (sell price)</option>
                  <option value="wholesale">Wholesale price</option>
                  <option value="mrp">MRP</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" checked={draft.showStockBadge} onChange={(e) => { setDraft((p) => ({ ...p, showStockBadge: e.target.checked })); setNotice(null); }} className="accent-[#107c41]" />
                Show stock count on products
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" checked={draft.showOutOfStock} onChange={(e) => { setDraft((p) => ({ ...p, showOutOfStock: e.target.checked })); setNotice(null); }} className="accent-[#107c41]" />
                Show out-of-stock products
              </label>
            </div>
          </section>

          {/* Live preview canvas */}
          <section className="bg-slate-100 border border-slate-200 rounded-lg p-3">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold text-slate-800">Live Preview (Draft)</h3>
              <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md">
                <button type="button" onClick={() => setPreviewMode('desktop')} className={`px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1 ${previewMode === 'desktop' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>
                  <Monitor className="w-3 h-3" /> Desktop
                </button>
                <button type="button" onClick={() => setPreviewMode('mobile')} className={`px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1 ${previewMode === 'mobile' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>
                  <Smartphone className="w-3 h-3" /> Mobile
                </button>
              </div>
            </div>
            <div className={`mx-auto border border-slate-200 rounded-lg overflow-hidden bg-white shadow-sm transition-all ${previewMode === 'mobile' ? 'max-w-[240px]' : 'max-w-full'}`}>
              <div className="px-3 py-2 bg-white border-b border-slate-200 flex items-center gap-2">
                <span className="w-6 h-6 rounded text-white flex items-center justify-center text-[10px] font-bold shrink-0" style={{ backgroundColor: draft.accentColor }}>{shopName.slice(0, 1)}</span>
                <span className="text-xs font-bold truncate">{shopName}</span>
                <span className="ml-auto text-[10px] text-slate-400">Search · Bag</span>
              </div>
              {draft.blocks.map((b) => renderPreviewBlock(b))}
              <p className="text-center text-[10px] text-slate-300 py-2 bg-white">… products grid …</p>
            </div>
          </section>

          {/* Inspector */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-800">Inspector{selected ? ` — ${BLOCK_LABELS[selected.type]}` : ''}</h3>
            {!selected ? (
              <p className="text-[11px] text-slate-400">Select a section on the left to edit it.</p>
            ) : (
              <>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={selected.visible} onChange={(e) => updateBlock(selected.id, { visible: e.target.checked })} className="accent-[#107c41]" />
                  Section visible on live shop
                </label>
                {(selected.type === 'hero' || selected.type === 'story' || selected.type === 'featured' || selected.type === 'trust') && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Title</label>
                    <input value={selected.title} onChange={(e) => updateBlock(selected.id, { title: e.target.value })} maxLength={200} className={inputCls} />
                  </div>
                )}
                {selected.type !== 'categories' && selected.type !== 'featured' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{selected.type === 'hero' ? 'Subtitle' : selected.type === 'announcement' ? 'Announcement text' : 'Text'}</label>
                    <textarea value={selected.text} onChange={(e) => updateBlock(selected.id, { text: e.target.value })} rows={selected.type === 'story' || selected.type === 'trust' || selected.type === 'info' ? 4 : 2} maxLength={2000} className={inputCls} />
                  </div>
                )}
                {selected.type === 'hero' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1 flex items-center gap-1.5"><ImageIcon className="w-3.5 h-3.5" /> Hero image</label>
                    <input type="file" accept="image/*" onChange={(e) => void handleHeroFile(e.target.files?.[0])} className="text-xs" />
                    <input
                      value={selected.imageUrl.startsWith('data:') ? '' : selected.imageUrl}
                      onChange={(e) => updateBlock(selected.id, { imageUrl: e.target.value })}
                      placeholder="…or paste image URL"
                      maxLength={500}
                      className={`${inputCls} mt-2 font-mono`}
                    />
                    {heroInfo && <p className="text-[10.5px] text-slate-400 mt-1">{heroInfo}</p>}
                  </div>
                )}
                {selected.type === 'featured' && (
                  <p className="text-[11px] text-slate-400">Inventory ma Featured toggle gareka products yaha dekhinchhan (nabhaye pahila 8 in-stock dekhinechhan).</p>
                )}
                {selected.type === 'categories' && (
                  <p className="text-[11px] text-slate-400">Category chips automatically inventory categories bata banchhan.</p>
                )}
              </>
            )}
            <div className="border-t border-slate-200 pt-3 flex items-center gap-2">
              <button type="button" disabled={busy} onClick={() => void saveDraft()} className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-60">
                Save Draft
              </button>
              <button type="button" disabled={busy} onClick={() => void handlePublish()} className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                <Rocket className="w-3.5 h-3.5" /> Publish Live
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
