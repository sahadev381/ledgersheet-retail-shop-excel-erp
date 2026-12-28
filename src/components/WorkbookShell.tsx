import { ReactNode, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Download,
  Settings,
  LogOut,
  Plus,
  LayoutDashboard,
  Package,
  ReceiptText,
  Truck,
  Wallet,
  Users,
  Building2,
  Calculator,
  BookOpen,
  ScanBarcode,
  ShoppingBag,
  FilePenLine,
  FileText,
  BarChart3,
  ArrowDownUp,
  Landmark,
  Scale,
  Shield,
} from 'lucide-react';
import { SheetId } from '../types/erp';
import { ActiveCellInfo } from './SpreadsheetGrid';

type SheetTabDef = { id: SheetId; label: string; icon: typeof LayoutDashboard };

const SHEET_GROUPS: { label: string; items: SheetTabDef[] }[] = [
  {
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Summary', icon: LayoutDashboard },
      { id: 'daybook', label: 'Daybook', icon: BookOpen },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
      { id: 'accounting', label: 'Accounting', icon: Scale },
    ],
  },
  {
    label: 'Sales & Billing',
    items: [
      { id: 'pos', label: 'Quick POS', icon: ScanBarcode },
      { id: 'sales', label: 'Sales Invoices', icon: ReceiptText },
      { id: 'estimates', label: 'Estimates', icon: FileText },
      { id: 'orders', label: 'Online Shop', icon: ShoppingBag },
      { id: 'bill-designer', label: 'Bill Designer', icon: FilePenLine },
    ],
  },
  {
    label: 'Stock & Parties',
    items: [
      { id: 'inventory', label: 'Inventory', icon: Package },
      { id: 'purchases', label: 'Purchases', icon: Truck },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'suppliers', label: 'Suppliers', icon: Building2 },
    ],
  },
  {
    label: 'Money & Tools',
    items: [
      { id: 'payments', label: 'Payments', icon: ArrowDownUp },
      { id: 'accounts', label: 'Cash & Banks', icon: Landmark },
      { id: 'expenses', label: 'Expenses', icon: Wallet },
      { id: 'formulas', label: 'Formula Sheet', icon: Calculator },
      { id: 'saas-admin', label: 'SaaS Admin', icon: Shield },
    ],
  },
];

interface WorkbookShellProps {
  shopName: string;
  userLabel: string | null;
  role?: string;
  activeSheet: SheetId;
  onSelectSheet: (sheet: SheetId) => void;
  onOpenImport: () => void;
  onExportWorkbook: () => void;
  onOpenSettings: () => void;
  onQuickSale: () => void;
  onSignOut: () => void;
  activeCell: ActiveCellInfo | null;
  sheetCounts: Partial<Record<SheetId, number>>;
  children: ReactNode;
}

export function WorkbookShell({
  shopName,
  userLabel,
  role,
  activeSheet,
  onSelectSheet,
  onOpenImport,
  onExportWorkbook,
  onOpenSettings,
  onQuickSale,
  onSignOut,
  activeCell,
  sheetCounts,
  children,
}: WorkbookShellProps) {
  const [formulaDraft, setFormulaDraft] = useState('');

  useEffect(() => {
    setFormulaDraft(activeCell?.formulaHint ?? activeCell?.value ?? '');
  }, [activeCell?.ref, activeCell?.value, activeCell?.formulaHint]);

  const isCashier = role === 'cashier';
  const visibleGroups = SHEET_GROUPS.map((g) => ({
    label: g.label,
    items: isCashier ? g.items.filter((t) => t.id === 'pos' || t.id === 'sales' || t.id === 'orders') : g.items,
  })).filter((g) => g.items.length > 0);

  const showFormulaBar =
    activeSheet !== 'dashboard' &&
    activeSheet !== 'daybook' &&
    activeSheet !== 'reports' &&
    activeSheet !== 'accounting' &&
    activeSheet !== 'orders' &&
    activeSheet !== 'pos' &&
    activeSheet !== 'frontpage' &&
    activeSheet !== 'bill-designer' &&
    activeSheet !== 'formulas';

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {/* Top Workbook Bar */}
      <header className="no-print h-14 shrink-0 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-md bg-[#107c41] text-white flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex items-center gap-2">
            <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              LedgerSheet
            </span>
            <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
            <span className="text-sm font-medium text-slate-600 truncate hidden sm:inline max-w-[240px]">
              {shopName}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isCashier && (
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Import Excel</span>
          </button>
          )}
          {!isCashier && (
            <button
              type="button"
              onClick={onExportWorkbook}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Export .xlsx</span>
            </button>
          )}
          <button
            type="button"
            onClick={onQuickSale}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Sale</span>
          </button>
          <div className="h-5 w-px bg-slate-200 mx-1 hidden sm:block" />
          {!isCashier && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Shop settings"
              title="Shop settings"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors shrink-0"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            title={userLabel ? `Sign out (${userLabel})` : 'Sign out'}
            className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Sidebar Menu */}
        <aside className="no-print w-14 md:w-52 shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0">
          <div className="hidden md:block px-3 pt-3 pb-1 shrink-0">
            <p className="text-[13px] font-bold tracking-tight text-slate-900 leading-tight">LedgerSheet</p>
            <p className="text-[11px] text-slate-500 truncate" title={shopName}>{shopName}</p>
          </div>
          <nav className="flex-1 overflow-y-auto overflow-x-hidden p-1.5 md:p-2" aria-label="Workbook sheets">
            {visibleGroups.map((group) => (
              <div key={group.label} className="mb-3 last:mb-1">
                <p className="hidden md:block px-2 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </p>
                <div className="md:hidden border-t border-slate-200 mx-2 mb-1.5" aria-hidden="true" />
                <div className="space-y-0.5">
                  {group.items.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeSheet === tab.id;
                    const count = sheetCounts[tab.id];
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        title={tab.label}
                        onClick={() => onSelectSheet(tab.id)}
                        className={`w-full flex items-center justify-center md:justify-start gap-2 px-2 md:px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
                          active
                            ? 'bg-[#107c41]/10 text-[#107c41] font-semibold shadow-[inset_2px_0_0_#107c41]'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="hidden md:inline truncate">{tab.label}</span>
                        {typeof count === 'number' && (
                          <span className="hidden md:inline ml-auto font-mono tabular-nums text-[11px] text-slate-400">
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
          <div className="hidden md:block border-t border-slate-200 px-3 py-2 text-[10px] leading-relaxed text-slate-400">
            Double-click cells to edit · Enter to save
          </div>
        </aside>

        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Excel Formula Bar */}
          {showFormulaBar && (
            <div className="no-print h-9 shrink-0 bg-white border-b border-slate-200 px-3 flex items-center gap-2 text-xs">
              <div className="w-14 h-6 border border-slate-200 rounded bg-slate-50 flex items-center justify-center font-mono font-semibold text-slate-700 shrink-0">
                {activeCell?.ref ?? '—'}
              </div>
              <span className="font-mono italic text-slate-400 px-1 select-none shrink-0">fx</span>
              <input
                type="text"
                value={formulaDraft}
                readOnly={!activeCell?.editable}
                placeholder={
                  activeCell
                    ? `${activeCell.label} (read-only calculated cell)`
                    : 'Select any cell to inspect or double-click to edit'
                }
                onChange={(e) => setFormulaDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && activeCell?.editable && activeCell.commit) {
                    activeCell.commit(formulaDraft);
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    setFormulaDraft(activeCell?.formulaHint ?? activeCell?.value ?? '');
                    e.currentTarget.blur();
                  }
                }}
                onBlur={() => {
                  if (activeCell?.editable && activeCell.commit && formulaDraft !== activeCell.value) {
                    activeCell.commit(formulaDraft);
                  }
                }}
                className={`flex-1 h-6 px-2 rounded border border-transparent focus:border-[#107c41] outline-none font-mono text-xs ${
                  activeCell?.editable ? 'bg-white text-slate-900' : 'bg-slate-50/60 text-slate-600'
                }`}
              />
              {activeCell && (
                <span className="text-[11px] text-slate-400 hidden sm:inline whitespace-nowrap shrink-0">
                  {activeCell.label}
                  {activeCell.editable ? ' · Editable' : ' · Computed'}
                </span>
              )}
            </div>
          )}

          {/* Main Sheet Viewport */}
          <main className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</main>
        </div>
      </div>
    </div>
  );
}
