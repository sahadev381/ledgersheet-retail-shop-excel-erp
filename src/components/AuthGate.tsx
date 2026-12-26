import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Calculator,
  Database,
  Download,
  FileSpreadsheet,
  Lock,
  Store,
  Table2,
  User,
} from 'lucide-react';
import { authApi, type AuthUser } from '../lib/api';

type Mode = 'login' | 'register';

interface AuthGateProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [shopName, setShopName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const switchMode = (next: Mode) => {
    setMode(next);
    setError('');
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setError('Please enter your username.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    if (mode === 'register' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    try {
      const user =
        mode === 'login'
          ? await authApi.login(cleanUsername, password)
          : await authApi.register(cleanUsername, password, shopName.trim());
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="w-full border-b border-slate-200 bg-white px-6 h-16 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-md bg-[#107c41] text-white flex items-center justify-center">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <span className="text-base font-bold tracking-tight text-slate-900">LedgerSheet</span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
          <Database className="w-3.5 h-3.5" />
          Local SQLite edition
        </span>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-6">
          <p className="text-xs font-medium text-[#107c41] tracking-wide mb-3">
            Retail Operations · Spreadsheet-Native ERP
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
            Run your entire retail shop like an Excel workbook.
          </h1>
          <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-lg">
            Edit inventory, sales invoices, supplier purchase orders, and expenses directly inside fast
            keyboard-driven spreadsheets. Import existing .xlsx files and export full formula-ready workbooks in
            one click.
          </p>

          <div className="mt-8 flex items-center gap-2 text-xs text-slate-500">
            <Lock className="w-3.5 h-3.5" />
            <span>Private shop data, stored locally in SQLite on this machine</span>
          </div>

          <div className="mt-10 pt-8 border-t border-slate-200 grid grid-cols-3 gap-6">
            <div>
              <Table2 className="w-4 h-4 text-[#107c41] mb-2" />
              <p className="text-sm font-semibold text-slate-900">7 Linked Sheets</p>
              <p className="text-xs text-slate-500 mt-0.5">Stock auto-syncs on sale &amp; PO receipt</p>
            </div>
            <div>
              <Calculator className="w-4 h-4 text-[#107c41] mb-2" />
              <p className="text-sm font-semibold text-slate-900">Live Formulas</p>
              <p className="text-xs text-slate-500 mt-0.5">SUM, AVG, IF &amp; live KPI references</p>
            </div>
            <div>
              <Download className="w-4 h-4 text-[#107c41] mb-2" />
              <p className="text-sm font-semibold text-slate-900">Real .xlsx I/O</p>
              <p className="text-xs text-slate-500 mt-0.5">Import spreadsheets &amp; export formulas</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-sm max-w-md w-full mx-auto lg:ml-auto">
            <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-100 text-xs font-semibold">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`px-4 py-3 transition-colors ${
                  mode === 'login'
                    ? 'bg-white text-[#107c41] border-b-2 border-b-[#107c41]'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`px-4 py-3 transition-colors ${
                  mode === 'register'
                    ? 'bg-white text-[#107c41] border-b-2 border-b-[#107c41]'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Create shop account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4" noValidate>
              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-900">
                  {mode === 'login' ? 'Welcome back' : 'Open your retail workbook'}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {mode === 'login'
                    ? 'Sign in with your local shop account to load your workbook.'
                    : 'Create a local account — your shop data is saved in the SQLite database.'}
                </p>
              </div>

              <div>
                <label htmlFor="auth-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    autoFocus
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={mode === 'register' ? 'e.g. Ram Shrestha' : 'Your username'}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#107c41]/30 focus:border-[#107c41]"
                  />
                </div>
                {mode === 'register' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    3–32 characters: letters (English or Nepali), numbers, spaces, . _ - @
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password"
                    name="password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'At least 6 characters' : 'Your password'}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#107c41]/30 focus:border-[#107c41]"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-shop-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Shop name <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <div className="relative">
                    <Store className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-shop-name"
                      name="shopName"
                      type="text"
                      autoComplete="organization"
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                      placeholder="My Retail Shop"
                      className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#107c41]/30 focus:border-[#107c41]"
                    />
                  </div>
                </div>
              )}

              {error && (
                <p
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md transition-colors"
              >
                <span>
                  {loading
                    ? mode === 'login'
                      ? 'Signing in...'
                      : 'Creating account...'
                    : mode === 'login'
                      ? 'Sign in to workbook'
                      : 'Create account & open workbook'}
                </span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>

              <p className="text-xs text-slate-500 text-center">
                {mode === 'login' ? (
                  <>
                    New shop?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className="font-semibold text-[#107c41] hover:underline"
                    >
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already registered?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-[#107c41] hover:underline"
                    >
                      Sign in instead
                    </button>
                  </>
                )}
              </p>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
