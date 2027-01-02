import { useCallback, useEffect, useMemo, useState } from 'react';
import { authApi, apiRequest, ApiError, type AuthUser } from './lib/api';
import {
  ExpenseInput,
  ProductInput,
  PurchaseInput,
  SaleInput,
  batchImportExpenses,
  batchImportProducts,
  batchImportSales,
  createCustomer,
  createExpense,
  createProduct,
  createPurchase,
  createSale,
  createSupplier,
  deleteCustomer,
  deleteExpense,
  deleteProduct,
  deletePurchase,
  deleteSale,
  deleteSupplier,
  ensureShopProfile,
  publishFrontpage,
  applyCustomerDeposit,
  createCheque,
  createCustomerDeposit,
  createRecurringInvoice,
  deleteCheque,
  deleteCustomerDeposit,
  deleteRecurringInvoice,
  fetchAccounts,
  fetchAllWorkbookData,
  refundCustomerDeposit,
  updateChequeStatus,
  updateRecurringInvoice,
  fetchAuditLog,
  fetchBillTemplate,
  saveBillTemplate,
  saveScratchCell,
  seedSampleRetailData,
  updateCustomer,
  updateExpense,
  updateProduct,
  updatePurchaseStatus,
  updateSaleStatus,
  updateShopSettings,
  updateSupplier,
} from './lib/erpService';
import { exportFullWorkbook } from './lib/excelIO';
import {
  Account,
  AuditLog,
  BillTemplate,
  Cheque,
  CurrencyCode,
  Customer,
  CustomerDeposit,
  DeliveryChallan,
  Expense,
  PaymentMethod,
  PaymentStatus,
  Product,
  Purchase,
  PurchaseStatus,
  RecurringInvoice,
  Sale,
  SaleStatus,
  ScratchCell,
  SheetId,
  ShopProfile,
  Supplier,
  computeMetrics,
  createDefaultBillTemplate,
  todayIso,
} from './types/erp';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { WorkbookShell } from './components/WorkbookShell';
import { ActiveCellInfo } from './components/SpreadsheetGrid';
import { DashboardView } from './components/DashboardView';
import { DaybookSheet } from './components/DaybookSheet';
import { AccountingSheet } from './components/AccountingSheet';
import { InventorySheet } from './components/InventorySheet';
import { NewSaleModal, SalesSheet } from './components/SalesSheet';
import { PurchasesSheet } from './components/PurchasesSheet';
import { ExpensesSheet } from './components/ExpensesSheet';
import { CustomersSheet, SuppliersSheet } from './components/PartiesSheet';
import { OrdersSheet } from './components/OrdersSheet';
import { PosSheet } from './components/PosSheet';
import { FrontpageBuilderSheet } from './components/FrontpageBuilderSheet';
import { EstimatesSheet } from './components/EstimatesSheet';
import { ChallansSheet } from './components/ChallansSheet';
import { PaymentsSheet } from './components/PaymentsSheet';
import { AccountsSheet } from './components/AccountsSheet';
import { ReportsSheet } from './components/ReportsSheet';
import { Storefront } from './components/Storefront';
import { BillDesignerSheet } from './components/BillDesignerSheet';
import { FormulaSheet } from './components/FormulaSheet';
import { ExcelImportModal } from './components/ExcelImportModal';
import { SettingsModal } from './components/SettingsModal';
import { SaasAdminPanel } from './components/SaasAdminPanel';
import { ChequesSheet } from './components/ChequesSheet';
import { DepositsSheet } from './components/DepositsSheet';
import { RecurringSheet } from './components/RecurringSheet';
import { IrdRegisterSheet } from './components/IrdRegisterSheet';
import { StaffRolesSheet } from './components/StaffRolesSheet';
import type { OpsAlertItem } from './components/OpsAlertsBell';
import { AuditLogModal } from './components/AuditLogModal';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { OfflineIndicator } from './components/OfflineIndicator';

function RetailErpApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);

  const [profile, setProfile] = useState<ShopProfile | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [challans, setChallans] = useState<DeliveryChallan[]>([]);
  const [cheques, setCheques] = useState<Cheque[]>([]);
  const [deposits, setDeposits] = useState<CustomerDeposit[]>([]);
  const [recurringTemplates, setRecurringTemplates] = useState<RecurringInvoice[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [sales, setSales] = useState<Sale[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [scratchCells, setScratchCells] = useState<ScratchCell[]>([]);
  const [billTemplate, setBillTemplate] = useState<BillTemplate>(() => createDefaultBillTemplate());

  const [activeSheet, setActiveSheet] = useState<SheetId>('dashboard');
  const [activeCell, setActiveCell] = useState<ActiveCellInfo | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [showNewSale, setShowNewSale] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearch((v) => !v);
      } else if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        setShowSearch(true);
      } else if (e.key === 'Escape') {
        setShowSearch(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    let cancelled = false;
    authApi
      .me()
      .then((me) => {
        if (!cancelled) setUser(me);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          setUser(null);
          setAuthLoadError(null);
        } else {
          setAuthLoadError(err instanceof Error ? err.message : 'Unable to verify server session.');
        }
      })
      .finally(() => {
        if (!cancelled) setAuthReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadWorkbook = useCallback(async (silent = false) => {
    if (!silent) setLoadingData(true);
    try {
      const shop = await ensureShopProfile();
      setProfile(shop);
      const [data, savedBill] = await Promise.all([fetchAllWorkbookData(), fetchBillTemplate()]);
      setProducts(data.products);
      setChallans(data.challans ?? []);
      setCheques(data.cheques ?? []);
      setDeposits(data.deposits ?? []);
      setRecurringTemplates(data.recurring ?? []);
      // Money accounts power Cheques/Deposits pickers (owner/manager only).
      fetchAccounts()
        .then(setAccounts)
        .catch(() => notify('Cash and bank accounts could not refresh; showing the last loaded values.'));
      setSales(data.sales);
      setPurchases(data.purchases);
      setExpenses(data.expenses);
      setCustomers(data.customers);
      setSuppliers(data.suppliers);
      setScratchCells(data.scratchCells);
      setBillTemplate(savedBill);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load workbook data.');
    } finally {
      if (!silent) setLoadingData(false);
    }
  }, [notify]);

  useEffect(() => {
    if (authReady && user) {
      loadWorkbook();
    } else if (authReady && !user) {
      setProfile(null);
      setProducts([]);
      setChallans([]);
      setCheques([]);
      setDeposits([]);
      setRecurringTemplates([]);
      setAccounts([]);
      setIsSuperAdmin(false);
      setSales([]);
      setPurchases([]);
      setExpenses([]);
      setCustomers([]);
      setSuppliers([]);
      setScratchCells([]);
    }
  }, [authReady, user, loadWorkbook]);

  useEffect(() => {
    setActiveCell(null);
  }, [activeSheet]);

  // SaaS super-admin visibility (Platform → SaaS Admin) for the operator account.
  useEffect(() => {
    if (!user) {
      setIsSuperAdmin(false);
      return;
    }
    let cancelled = false;
    apiRequest<{ isSuperAdmin: boolean }>('/admin/me')
      .then((r) => {
        if (!cancelled) setIsSuperAdmin(Boolean(r.isSuperAdmin));
      })
      .catch(() => {
        // Never infer privileges client-side. Hide SaaS controls until /admin/me confirms.
        if (!cancelled) setIsSuperAdmin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Phase 5: cashiers land on POS (their workbook sheets are POS/Sales/Orders).
  useEffect(() => {
    const cashierSheets: SheetId[] = ['pos', 'sales', 'estimates', 'challans', 'online-orders', 'orders', 'customers', 'payments', 'deposits', 'daybook'];
    if (user?.role === 'cashier' && !cashierSheets.includes(activeSheet)) {
      setActiveSheet('pos');
    }
  }, [user?.role, activeSheet]);

  const metrics = useMemo(
    () => computeMetrics(products, sales, purchases, expenses, customers, suppliers),
    [products, sales, purchases, expenses, customers, suppliers]
  );

  const sheetCounts: Partial<Record<SheetId, number>> = useMemo(
    () => ({
      inventory: products.length,
      sales: sales.length,
      purchases: purchases.length,
      expenses: expenses.length,
      customers: customers.length,
      suppliers: suppliers.length,
      challans: challans.length,
      cheques: cheques.filter((c) => c.status === 'Pending').length,
      deposits: deposits.filter((d) => d.status === 'Open' || d.status === 'Partially Applied').length,
      recurring: recurringTemplates.filter((r) => r.active).length,
    }),
    [products.length, sales.length, purchases.length, expenses.length, customers.length, suppliers.length, challans.length, cheques, deposits, recurringTemplates]
  );

  const lowStockProducts = useMemo(
    () => products.filter((p) => p.stockQty > 0 && p.stockQty <= p.reorderLevel),
    [products]
  );
  const outOfStockProducts = useMemo(() => products.filter((p) => p.stockQty <= 0), [products]);

  const opsAlerts = useMemo<OpsAlertItem[]>(() => {
    const alerts: OpsAlertItem[] = [];
    const today = todayIso();
    for (const p of outOfStockProducts.slice(0, 5)) {
      alerts.push({ id: `stock-out-${p.id}`, sheet: 'inventory', title: `${p.sku} out of stock`, detail: p.name, tone: 'red', icon: 'stock' });
    }
    for (const p of lowStockProducts.slice(0, 5)) {
      alerts.push({ id: `stock-low-${p.id}`, sheet: 'inventory', title: `${p.sku} low stock (${p.stockQty})`, detail: p.name, tone: 'amber', icon: 'stock' });
    }
    for (const c of cheques.filter((x) => x.status === 'Pending' && x.chequeDate && x.chequeDate < today).slice(0, 5)) {
      alerts.push({ id: `cheque-${c.id}`, sheet: 'cheques', title: `Cheque ${c.chequeNo} due`, detail: `${c.partyName} · ${c.chequeDate}`, tone: 'amber', icon: 'cheque' });
    }
    for (const r of recurringTemplates.filter((x) => x.active && x.nextRunDate && x.nextRunDate <= today).slice(0, 5)) {
      alerts.push({ id: `recurring-${r.id}`, sheet: 'recurring', title: `${r.templateName} due`, detail: `${r.customerName} · ${r.nextRunDate}`, tone: 'blue', icon: 'recurring' });
    }
    return alerts;
  }, [outOfStockProducts, lowStockProducts, cheques, recurringTemplates]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs text-slate-500">
        Loading workspace...
      </div>
    );
  }

  if (!user && authLoadError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 text-center shadow-sm">
          <h1 className="text-sm font-bold text-slate-900">Cannot verify session</h1>
          <p className="mt-2 text-xs text-slate-500">{authLoadError}</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 px-3 py-2 rounded-md bg-[#107c41] text-xs font-semibold text-white">Retry connection</button>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthenticated={(next) => {
      setUser(next);
      if (typeof window !== 'undefined' && window.location.pathname.replace(/\/+$/, '') === '/login') {
        window.history.replaceState({}, '', '/');
        window.location.reload();
      }
    }} />;
  }

  const uid = user.uid;
  const currency: CurrencyCode = 'NPR';
  const shopName = profile?.shopName ?? 'My Retail Shop';

  const handleSignOut = async () => {
    try {
      await authApi.logout();
      setUser(null);
    } catch (err) {
      notify(err instanceof Error ? `Sign out failed: ${err.message}` : 'Sign out failed. Server session may still be active.');
    }
  };

  const handleSeedSample = async () => {
    setSeeding(true);
    try {
      await seedSampleRetailData();
      await loadWorkbook();
      notify('Sample retail data loaded (10 records).');
    } finally {
      setSeeding(false);
    }
  };

  const handleExportWorkbook = () => {
    exportFullWorkbook({
      shopName,
      currency: 'NRS',
      products,
      sales,
      purchases,
      expenses,
      customers,
      suppliers,
    });
    notify('Exported full .xlsx workbook with live Excel formulas.');
  };

  const handleAddProduct = async (input: ProductInput) => {
    const created = await createProduct(input);
    setProducts((prev) => [...prev, created].sort((a, b) => a.sku.localeCompare(b.sku)));
    notify(`Added SKU ${created.sku}.`);
  };

  const handleUpdateProduct = async (id: string, patch: Partial<ProductInput>) => {
    await updateProduct(id, patch);
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleDeleteProduct = async (product: Product) => {
    await deleteProduct(product.id);
    setProducts((prev) => prev.filter((p) => p.id !== product.id));
    notify(`Deleted SKU ${product.sku}.`);
  };

  const handleCreateSale = async (input: SaleInput, currentStock?: number) => {
    const created = await createSale(input);
    setSales((prev) => [created, ...prev]);
    if (created.productId && currentStock !== undefined && created.status !== 'Voided') {
      const nextStock = Math.max(0, Math.round((currentStock - created.qty) * 100) / 100);
      setProducts((prev) => prev.map((p) => (p.id === created.productId ? { ...p, stockQty: nextStock } : p)));
    }
    notify(`Recorded invoice ${created.invoiceNo}.`);
  };

  const handleUpdateSaleStatus = async (sale: Sale, status: SaleStatus, paymentMethod: PaymentMethod) => {
    const linked = products.find((p) => p.id === sale.productId);
    await updateSaleStatus(sale.id, status, paymentMethod);
    setSales((prev) => prev.map((s) => (s.id === sale.id ? { ...s, status, paymentMethod } : s)));
    if (status === 'Voided' && sale.status !== 'Voided' && linked) {
      setProducts((prev) => prev.map((p) => (p.id === linked.id ? { ...p, stockQty: linked.stockQty + sale.qty } : p)));
    }
    notify(`Updated ${sale.invoiceNo} → ${status}.`);
  };

  const handleDeleteSale = async (sale: Sale) => {
    await deleteSale(sale.id);
    setSales((prev) => prev.filter((s) => s.id !== sale.id));
    notify(`Deleted invoice ${sale.invoiceNo}.`);
  };

  const handleAddPurchase = async (input: PurchaseInput, currentStock?: number) => {
    const created = await createPurchase(input);
    setPurchases((prev) => [created, ...prev]);
    if (created.status === 'Received' && created.productId && currentStock !== undefined) {
      setProducts((prev) =>
        prev.map((p) =>
          p.id === created.productId
            ? { ...p, stockQty: Math.round((currentStock + created.qty) * 100) / 100, costPrice: created.unitCost }
            : p
        )
      );
    }
    notify(`Saved purchase order ${created.poNo}.`);
  };

  const handleUpdatePurchaseStatus = async (
    purchase: Purchase,
    status: PurchaseStatus,
    paymentStatus: PaymentStatus
  ) => {
    const linked = products.find((p) => p.id === purchase.productId);
    await updatePurchaseStatus(purchase.id, status, paymentStatus);
    setPurchases((prev) => prev.map((p) => (p.id === purchase.id ? { ...p, status, paymentStatus } : p)));
    if (status === 'Received' && purchase.status !== 'Received' && linked) {
      setProducts((prev) =>
        prev.map((p) =>
          p.id === linked.id
            ? { ...p, stockQty: linked.stockQty + purchase.qty, costPrice: purchase.unitCost }
            : p
        )
      );
      notify(`Received ${purchase.poNo} — added ${purchase.qty} units to stock.`);
    } else {
      notify(`Updated ${purchase.poNo}.`);
    }
  };

  const handleDeletePurchase = async (purchase: Purchase) => {
    await deletePurchase(purchase.id);
    setPurchases((prev) => prev.filter((p) => p.id !== purchase.id));
    notify(`Deleted ${purchase.poNo}.`);
  };

  const handleSaveScratchCell = async (
    cellKey: string,
    row: number,
    col: number,
    raw: string,
    existsAlready: boolean
  ) => {
    await saveScratchCell(cellKey, row, col, raw);
    setScratchCells((prev) => {
      const rest = prev.filter((c) => c.id.toUpperCase() !== cellKey.toUpperCase());
      if (!raw.trim()) return rest;
      return [...rest, { id: cellKey.toUpperCase(), ownerId: uid, row, col, raw }];
    });
  };

  return (
    <WorkbookShell
      shopName={shopName}
      userLabel={user.username}
      userEmail={user.username}
      role={user.role}
      activeSheet={activeSheet}
      onSelectSheet={setActiveSheet}
      onOpenImport={() => setShowImport(true)}
      onExportWorkbook={handleExportWorkbook}
      onOpenSettings={() => setShowSettings(true)}
      onQuickSale={() => setShowNewSale(true)}
      onQuickPaymentIn={() => setActiveSheet('payments')}
      onOpenSearch={() => setShowSearch(true)}
      onSignOut={handleSignOut}
      activeCell={activeCell}
      sheetCounts={sheetCounts}
      lowStockCount={lowStockProducts.length + outOfStockProducts.length}
      outOfStockCount={outOfStockProducts.length}
      isSuperAdmin={isSuperAdmin}
      opsAlerts={opsAlerts}
    >
      {profile &&
        (() => {
          const nowMs = Date.now();
          const subEndMs = profile.subscriptionEndsAt ? Date.parse(profile.subscriptionEndsAt) : NaN;
          const trialEndMs = profile.trialEndsAt ? Date.parse(profile.trialEndsAt) : NaN;
          const subActive = !Number.isNaN(subEndMs) && subEndMs > nowMs;
          const trialLocked = profile.planStatus === 'trial' && !subActive && !Number.isNaN(trialEndMs) && trialEndMs <= nowMs;
          const subLocked = profile.planStatus === 'active' && !Number.isNaN(subEndMs) && subEndMs <= nowMs;
          const daysLeft = !Number.isNaN(trialEndMs) ? Math.ceil((trialEndMs - nowMs) / 86400000) : null;
          if (trialLocked || subLocked) {
            return (
              <div className="no-print bg-red-50 border-b border-red-200 text-red-800 text-xs px-4 py-2">
                Subscription ended — shop is read-only. Contact LedgerSheet support to activate your plan.
              </div>
            );
          }
          if (profile.planStatus === 'trial' && !subActive && daysLeft !== null && daysLeft <= 3 && daysLeft >= 0) {
            return (
              <div className="no-print bg-amber-50 border-b border-amber-200 text-amber-800 text-xs px-4 py-2">
                Free trial ends in {daysLeft} day{daysLeft === 1 ? '' : 's'}. Contact support to activate your subscription before it locks.
              </div>
            );
          }
          return null;
        })()}
      {loadingData ? (
        <div className="flex-1 flex items-center justify-center bg-slate-50 text-xs text-slate-500">
          Syncing retail workbook...
        </div>
      ) : activeSheet === 'dashboard' ? (
        <DashboardView
          currency={currency}
          products={products}
          sales={sales}
          purchases={purchases}
          expenses={expenses}
          customers={customers}
          suppliers={suppliers}
          sampleSeeded={profile?.sampleSeeded ?? false}
          seeding={seeding}
          onSeedSample={handleSeedSample}
          onNavigate={setActiveSheet}
          onOpenNewSale={() => setShowNewSale(true)}
          onOpenImport={() => setShowImport(true)}
        />
      ) : activeSheet === 'daybook' ? (
        <DaybookSheet
          shopName={shopName}
          currency={currency}
          sales={sales}
          purchases={purchases}
          expenses={expenses}
          customers={customers}
          billTemplate={billTemplate}
        />
      ) : activeSheet === 'reports' ? (
        <ReportsSheet currency={currency} suppliers={suppliers} shopName={shopName} />
      ) : activeSheet === 'accounting' || activeSheet === 'journals' ? (
        <AccountingSheet
          currency={currency}
          shopName={shopName}
          onDataChanged={() => loadWorkbook(true)}
          notify={notify}
        />
      ) : activeSheet === 'inventory' ? (
        <InventorySheet
          currency={currency}
          products={products}
          suppliers={suppliers}
          onAddProduct={handleAddProduct}
          onUpdateProduct={handleUpdateProduct}
          onDeleteProduct={handleDeleteProduct}
          onActiveCellChange={setActiveCell}
          onBatchesChanged={() => void loadWorkbook(true)}
          shopName={shopName}
        />
      ) : activeSheet === 'pos' ? (
        <PosSheet
          products={products}
          customers={customers}
          shopName={shopName}
          vatRegistered={profile?.vatRegistered ?? false}
          taxRate={profile?.taxRate ?? 13}
          priceIncludesVat={profile?.priceIncludesVat ?? false}
          role={user.role}
          onChanged={() => void loadWorkbook(true)}
          notify={notify}
        />
      ) : activeSheet === 'sales' ? (
        <SalesSheet
          currency={currency}
          shopName={shopName}
          sales={sales}
          products={products}
          customers={customers}
          billTemplate={billTemplate}
          vatRegistered={profile?.vatRegistered ?? false}
          priceIncludesVat={profile?.priceIncludesVat ?? false}
          onUpdateSaleStatus={handleUpdateSaleStatus}
          onDeleteSale={handleDeleteSale}
          onOpenNewSale={() => setShowNewSale(true)}
          onActiveCellChange={setActiveCell}
          onSaleReturned={async () => {
            await loadWorkbook(true);
            notify('Sales return recorded (credit note).');
          }}
        />
      ) : activeSheet === 'purchases' ? (
        <PurchasesSheet
          currency={currency}
          purchases={purchases}
          products={products}
          suppliers={suppliers}
          onAddPurchase={handleAddPurchase}
          onUpdatePurchaseStatus={handleUpdatePurchaseStatus}
          onDeletePurchase={handleDeletePurchase}
          onActiveCellChange={setActiveCell}
        />
      ) : activeSheet === 'expenses' ? (
        <ExpensesSheet
          currency={currency}
          expenses={expenses}
          onAddExpense={async (input) => {
            const c = await createExpense(input);
            setExpenses((prev) => [c, ...prev]);
            notify(`Logged expense ${c.refNo}.`);
          }}
          onUpdateExpense={async (id, patch) => {
            await updateExpense(id, patch);
            setExpenses((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
          }}
          onDeleteExpense={async (exp) => {
            await deleteExpense(exp.id);
            setExpenses((prev) => prev.filter((e) => e.id !== exp.id));
            notify(`Deleted expense ${exp.refNo}.`);
          }}
          onActiveCellChange={setActiveCell}
        />
      ) : activeSheet === 'customers' ? (
        <CustomersSheet
          currency={currency}
          customers={customers}
          sales={sales}
          shopName={shopName}
          onAdd={async (input) => {
            const c = await createCustomer(input);
            setCustomers((prev) => [...prev, c].sort((a, b) => a.name.localeCompare(b.name)));
            notify(`Added customer ${c.name}.`);
          }}
          onUpdate={async (id, patch) => {
            await updateCustomer(id, patch);
            setCustomers((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
          }}
          onDelete={async (c) => {
            await deleteCustomer(c.id);
            setCustomers((prev) => prev.filter((x) => x.id !== c.id));
            notify(`Deleted customer ${c.name}.`);
          }}
          onActiveCellChange={setActiveCell}
        />
      ) : activeSheet === 'suppliers' ? (
        <SuppliersSheet
          currency={currency}
          suppliers={suppliers}
          purchases={purchases}
          shopName={shopName}
          onAdd={async (input) => {
            const s = await createSupplier(input);
            setSuppliers((prev) => [...prev, s].sort((a, b) => a.name.localeCompare(b.name)));
            notify(`Added supplier ${s.name}.`);
          }}
          onUpdate={async (id, patch) => {
            await updateSupplier(id, patch);
            setSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
          }}
          onDelete={async (s) => {
            await deleteSupplier(s.id);
            setSuppliers((prev) => prev.filter((x) => x.id !== s.id));
            notify(`Deleted supplier ${s.name}.`);
          }}
          onActiveCellChange={setActiveCell}
        />
      ) : activeSheet === 'orders' || activeSheet === 'online-orders' ? (
        <OrdersSheet
          shopUsername={profile?.storeSlug || user.username}
          shopName={shopName}
          storeEnabled={profile?.storeEnabled ?? false}
          canCustomizePage={user.role !== 'cashier'}
          onChanged={() => void loadWorkbook(true)}
          onOpenSettings={() => setShowSettings(true)}
          onOpenFrontpage={() => setActiveSheet('storefront')}
        />
      ) : activeSheet === 'estimates' ? (
        <EstimatesSheet
          currency={currency}
          products={products}
          customers={customers}
          vatRegistered={profile?.vatRegistered ?? false}
          taxRate={profile?.taxRate ?? 13}
          priceIncludesVat={profile?.priceIncludesVat ?? true}
          onChanged={() => void loadWorkbook(true)}
          notify={notify}
        />
      ) : activeSheet === 'challans' ? (
        <ChallansSheet
          currency={currency}
          shopName={profile?.shopName ?? ''}
          defaultTaxRate={profile?.taxRate ?? 13}
          challans={challans}
          products={products}
          customers={customers}
          billTemplate={billTemplate}
          onCreateChallan={async (input) => {
            await apiRequest('/challans', { method: 'POST', body: input });
            await loadWorkbook(true);
            notify('Challan created.');
          }}
          onUpdateStatus={async (id, status) => {
            await apiRequest(`/challans/${id}/status`, { method: 'PATCH', body: { status } });
            await loadWorkbook(true);
          }}
          onConvertToSale={async () => {
            notify('Convert to sale not yet wired.');
          }}
          onDeleteChallan={async (id) => {
            await apiRequest(`/challans/${id}`, { method: 'DELETE' });
            await loadWorkbook(true);
          }}
        />
      ) : activeSheet === 'cheques' ? (
        <ChequesSheet
          currency={currency}
          dateMode="ad_bs"
          cheques={cheques}
          customers={customers}
          suppliers={suppliers}
          accounts={accounts}
          onCreateCheque={async (input) => {
            const created = await createCheque(input);
            setCheques((prev) => [created, ...prev]);
            notify(`Added cheque ${created.chequeNo}.`);
          }}
          onUpdateChequeStatus={async (cheque, status, opts) => {
            const updated = await updateChequeStatus(cheque.id, status, {
              clearedDate: opts?.clearedDate,
              notes: opts?.notes,
            });
            setCheques((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
            notify(`Cheque ${updated.chequeNo} → ${updated.status}.`);
          }}
          onDeleteCheque={async (cheque) => {
            await deleteCheque(cheque.id);
            setCheques((prev) => prev.filter((c) => c.id !== cheque.id));
            notify(`Deleted cheque ${cheque.chequeNo}.`);
          }}
        />
      ) : activeSheet === 'deposits' ? (
        <DepositsSheet
          currency={currency}
          dateMode="ad_bs"
          deposits={deposits}
          customers={customers}
          accounts={accounts}
          onCreateDeposit={async (input) => {
            const created = await createCustomerDeposit(input);
            setDeposits((prev) => [created, ...prev]);
            notify(`Deposit ${created.refNo} recorded.`);
          }}
          onApplyDeposit={async (deposit, amount, _customer, notes) => {
            const updated = await applyCustomerDeposit(deposit.id, amount, notes);
            setDeposits((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
            notify(`Applied ${amount} from ${updated.refNo}.`);
          }}
          onRefundDeposit={async (deposit, _account, notes) => {
            const updated = await refundCustomerDeposit(deposit.id, notes);
            setDeposits((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
            notify(`Refunded deposit ${updated.refNo}.`);
          }}
          onDeleteDeposit={async (deposit) => {
            await deleteCustomerDeposit(deposit.id);
            setDeposits((prev) => prev.filter((d) => d.id !== deposit.id));
            notify(`Deleted deposit ${deposit.refNo}.`);
          }}
        />
      ) : activeSheet === 'recurring' ? (
        <RecurringSheet
          currency={currency}
          defaultTaxRate={profile?.taxRate ?? 13}
          dateMode="ad_bs"
          templates={recurringTemplates}
          products={products}
          customers={customers}
          onCreateTemplate={async (input) => {
            const created = await createRecurringInvoice(input);
            setRecurringTemplates((prev) => [created, ...prev]);
            notify(`Recurring template “${created.templateName}” created.`);
          }}
          onToggleActive={async (tpl) => {
            const updated = await updateRecurringInvoice(tpl.id, { active: !tpl.active });
            setRecurringTemplates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          }}
          onGenerateInvoice={async (tpl, nextRunDate) => {
            const invoiceNo = `${profile?.invoicePrefix ?? 'INV'}-${Date.now().toString().slice(-6)}`;
            const today = todayIso();
            for (const item of tpl.items) {
              await createSale({
                invoiceNo,
                date: today,
                customerName: tpl.customerName,
                productId: item.productId,
                sku: item.sku,
                productName: item.productName,
                qty: item.qty,
                unitPrice: item.unitPrice,
                unitCost: item.unitCost,
                discount: item.discount,
                paymentMethod: 'Credit',
                status: 'Pending',
              });
            }
            const updated = await updateRecurringInvoice(tpl.id, { lastRunDate: today, nextRunDate });
            setRecurringTemplates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
            await loadWorkbook(true);
            notify(`Generated invoice ${invoiceNo} from “${tpl.templateName}”.`);
          }}
          onDeleteTemplate={async (id) => {
            await deleteRecurringInvoice(id);
            setRecurringTemplates((prev) => prev.filter((x) => x.id !== id));
            notify('Recurring template deleted.');
          }}
        />
      ) : activeSheet === 'ird-register' ? (
        <IrdRegisterSheet
          shopName={shopName}
          currency={currency}
          sales={sales}
          purchases={purchases}
          onNotify={notify}
        />
      ) : activeSheet === 'staff' ? (
        <StaffRolesSheet
          currentUsername={user.username}
          canManage={user.role === 'owner'}
          onNotify={notify}
        />
      ) : activeSheet === 'saas-admin' ? (
        <SaasAdminPanel
          currentUserUid={user.uid}
          currentUserEmail={user.username}
          onNotify={notify}
          onOwnTenantChanged={() => {
            void loadWorkbook(true);
          }}
        />
      ) : activeSheet === 'payments' ? (
        <PaymentsSheet
          currency={currency}
          sales={sales}
          purchases={purchases}
          onChanged={() => void loadWorkbook(true)}
          notify={notify}
        />
      ) : activeSheet === 'accounts' ? (
        <AccountsSheet
          currency={currency}
          onChanged={() => void loadWorkbook(true)}
          notify={notify}
        />
      ) : activeSheet === 'frontpage' || activeSheet === 'storefront' ? (
        <FrontpageBuilderSheet
          shopName={shopName}
          frontpage={profile?.frontpage ?? { bannerText: '', bannerEnabled: false, heroTitle: '', heroSubtitle: '', heroImageUrl: '', storyTitle: '', storyText: '', storyEnabled: false, footerText: '', showStockBadge: true, showOutOfStock: true, themePreset: 'minimal', accentColor: '#107c41', blocks: [] }}
          frontpageDraft={profile?.frontpageDraft}
          webPriceTier={profile?.webPriceTier ?? 'retail'}
          products={products}
          onPublish={async () => {
            const fresh = await publishFrontpage();
            setProfile(fresh);
            notify('Storefront published live.');
          }}
          onSaveDraft={async (frontpage, webPriceTier) => {
            await updateShopSettings({
              shopName: profile?.shopName ?? shopName,
              currency: 'NPR',
              taxRate: profile?.taxRate ?? 13,
              pan: profile?.pan ?? '',
              vatRegistered: profile?.vatRegistered ?? false,
              address: profile?.address ?? '',
              vatReturnFrequency: profile?.vatReturnFrequency ?? 'monthly',
              priceIncludesVat: profile?.priceIncludesVat ?? true,
              invoicePrefix: profile?.invoicePrefix ?? 'INV',
              phone: profile?.phone ?? '',
              webPriceTier,
              frontpage,
            });
            const fresh = await ensureShopProfile();
            setProfile(fresh);
            notify('Storefront page published.');
          }}
        />
      ) : activeSheet === 'bill-designer' ? (
        <BillDesignerSheet
          shopName={shopName}
          currency={currency}
          template={billTemplate}
          sales={sales}
          customers={customers}
          shopPanVatNo={profile?.pan ?? ''}
          shopAddress={profile?.address ?? ''}
          vatRegistered={profile?.vatRegistered ?? false}
          priceIncludesVat={profile?.priceIncludesVat ?? false}
          onSaveTemplate={async (next) => {
            const saved = await saveBillTemplate(next);
            setBillTemplate(saved);
            notify('Bill design saved.');
          }}
        />
      ) : (
        <FormulaSheet
          cells={scratchCells}
          metrics={metrics}
          onSaveCell={handleSaveScratchCell}
        />
      )}

      {showNewSale && (
        <NewSaleModal
          currency={currency}
          defaultTaxRate={profile?.taxRate ?? 0}
          vatRegistered={profile?.vatRegistered ?? false}
          priceIncludesVat={profile?.priceIncludesVat ?? false}
          products={products}
          customers={customers}
          invoicePrefix={profile?.invoicePrefix ?? 'INV'}
          nextInvoiceNo=""
          onCreateSale={handleCreateSale}
          onClose={() => setShowNewSale(false)}
        />
      )}

      {showImport && (
        <ExcelImportModal
          onImportProducts={async (rows) => {
            const added = await batchImportProducts(rows);
            setProducts((prev) => [...prev, ...added].sort((a, b) => a.sku.localeCompare(b.sku)));
            setActiveSheet('inventory');
            notify(`Imported ${added.length} inventory SKUs.`);
          }}
          onImportSales={async (rows) => {
            const added = await batchImportSales(rows);
            setSales((prev) => [...added, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
            setActiveSheet('sales');
            notify(`Imported ${added.length} sales rows.`);
          }}
          onImportExpenses={async (rows) => {
            const added = await batchImportExpenses(rows);
            setExpenses((prev) => [...added, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
            setActiveSheet('expenses');
            notify(`Imported ${added.length} expense rows.`);
          }}
          onClose={() => setShowImport(false)}
        />
      )}

      <OfflineIndicator />

      {showAuditLog && (
        <AuditLogModal
          logs={auditLogs}
          currency={currency}
          onClose={() => setShowAuditLog(false)}
        />
      )}

      {showSearch && (
        <GlobalSearchModal
          activeRole={user?.role ?? 'owner'}
          products={products}
          sales={sales}
          purchases={purchases}
          customers={customers}
          suppliers={suppliers}
          onSelectSheet={(s) => { setActiveSheet(s); setShowSearch(false); }}
          onClose={() => setShowSearch(false)}
        />
      )}

      {showSettings && profile && (
        <SettingsModal
          profile={profile}
          currentRole={user.role}
          onSave={async (updates) => {
            const prev = profile;
            await updateShopSettings(updates);
            const fresh = await ensureShopProfile();
            setProfile(fresh);
            // Carry shop identity changes (name, address, PAN/VAT) into the bill header
            // unless the user has customised those fields in Bill Designer.
            try {
              const current = await fetchBillTemplate();
              const next = { ...current };
              const followsShop = (templateValue: string, previousShopValue: string) =>
                !templateValue.trim() || templateValue === previousShopValue;
              let dirty = false;
              if (followsShop(next.shopName, prev.shopName) && next.shopName !== fresh.shopName) {
                next.shopName = fresh.shopName;
                dirty = true;
              }
              if (followsShop(next.address, prev.address) && next.address !== fresh.address) {
                next.address = fresh.address;
                dirty = true;
              }
              if (followsShop(next.panVatNo, prev.pan) && next.panVatNo !== fresh.pan) {
                next.panVatNo = fresh.pan;
                dirty = true;
              }
              setBillTemplate(dirty ? await saveBillTemplate(next) : current);
            } catch {
              // Settings are already saved; a failed bill-header sync must not block closing the modal.
            }
            notify('Saved workbook & tax settings.');
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div
          role="status"
          className="no-print fixed bottom-14 right-5 z-50 bg-slate-900 text-white text-xs font-medium px-3.5 py-2 rounded-md shadow-lg"
        >
          {toast}
        </div>
      )}
    </WorkbookShell>
  );
}

function SaasRoute() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const me = await authApi.me();
        if (cancelled) return;
        setUser(me);
        const admin = await apiRequest<{ isSuperAdmin: boolean }>('/admin/me');
        if (!cancelled) setIsAdmin(admin.isSuperAdmin);
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs text-slate-500">Loading SaaS admin…</div>;
  }
  if (!user) {
    return <AuthGate onAuthenticated={async (next) => {
      setUser(next);
      try {
        const admin = await apiRequest<{ isSuperAdmin: boolean }>('/admin/me');
        setIsAdmin(admin.isSuperAdmin);
      } catch {
        setIsAdmin(false);
      }
    }} />;
  }
  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-lg p-6 text-center shadow-sm">
          <h1 className="text-base font-bold text-slate-900">SaaS Admin access required</h1>
          <p className="mt-2 text-xs text-slate-500">यो account सँग platform administrator permission छैन।</p>
          <button type="button" onClick={() => { window.history.pushState({}, '', '/'); window.location.reload(); }} className="mt-4 px-3 py-2 text-xs font-semibold text-white bg-[#107c41] rounded-md">Shop panel मा जानुहोस्</button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full bg-slate-50 overflow-hidden">
      {toast && <div role="status" className="fixed top-4 right-4 z-[80] rounded-md bg-slate-900 px-3 py-2 text-xs text-white">{toast}</div>}
      <SaasAdminPanel
        currentUserUid={user.uid}
        currentUserEmail={user.username}
        onNotify={(message) => {
          setToast(message);
          window.setTimeout(() => setToast(null), 2800);
        }}
      />
    </div>
  );
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') || '/' : '/';
  // Public online storefront — no login required.
  if (pathname === '/shop') return <ErrorBoundary><Storefront /></ErrorBoundary>;
  // Dedicated SaaS operator route.
  if (pathname === '/saas') return <ErrorBoundary><SaasRoute /></ErrorBoundary>;
  // `/login` is the company login route; `/` is the company workbook.
  return <ErrorBoundary><RetailErpApp /></ErrorBoundary>;
}
