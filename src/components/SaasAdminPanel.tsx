import { useEffect, useState } from 'react';
import { Shield, CheckCircle2, Clock, XCircle, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';

const ADMIN_TOKEN = 'ls_admin_redeploy_2026';

interface ShopRow {
  shopOwnerId: string;
  shopName: string;
  planStatus: string;
  trialEndsAt: string;
  subscriptionEndsAt: string;
  createdAt: string;
}

export function SaasAdminPanel() {
  const [shops, setShops] = useState<ShopRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activating, setActivating] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/shops', {
        headers: { 'x-admin-token': ADMIN_TOKEN },
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = (await res.json()) as ShopRow[];
      setShops(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load shops.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const activate = async (shopOwnerId: string, days: number) => {
    setActivating(shopOwnerId);
    try {
      const res = await fetch(`/api/admin/subscriptions/${encodeURIComponent(shopOwnerId)}/activate`, {
        method: 'POST',
        headers: { 'x-admin-token': ADMIN_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Activation failed.');
    } finally {
      setActivating(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#107c41]" />
          <h2 className="text-sm font-bold text-slate-900">SaaS Admin Panel</h2>
          <span className="text-xs text-slate-500">· {shops.length} shops</span>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mx-4 mt-3 px-3 py-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>
      )}

      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
            <tr>
              <th className="px-4 py-2.5 text-left font-semibold">Shop</th>
              <th className="px-4 py-2.5 text-left font-semibold">Owner ID</th>
              <th className="px-4 py-2.5 text-center font-semibold">Plan Status</th>
              <th className="px-4 py-2.5 text-left font-semibold">Trial Ends</th>
              <th className="px-4 py-2.5 text-left font-semibold">Subscription Ends</th>
              <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-400">Loading...</td>
              </tr>
            ) : shops.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-400">No shops registered yet.</td>
              </tr>
            ) : (
              shops.map((s) => (
                <tr key={s.shopOwnerId} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-medium text-slate-900">{s.shopName}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 text-[11px]">{s.shopOwnerId}</td>
                  <td className="px-4 py-2.5 text-center">
                    <span
                      className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${
                        s.planStatus === 'active'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : s.planStatus === 'trial'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {s.planStatus}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 text-[11px]">
                    {s.trialEndsAt ? new Date(s.trialEndsAt).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 text-[11px]">
                    {s.subscriptionEndsAt ? new Date(s.subscriptionEndsAt).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={activating === s.shopOwnerId}
                        onClick={() => activate(s.shopOwnerId, 30)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-50 rounded-md"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {activating === s.shopOwnerId ? 'Activating...' : 'Activate 30d'}
                      </button>
                      <button
                        type="button"
                        disabled={activating === s.shopOwnerId}
                        onClick={() => activate(s.shopOwnerId, 365)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md"
                      >
                        1 Year
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}