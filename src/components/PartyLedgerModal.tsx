import { useMemo, useState } from 'react';
import { Copy, MessageCircle, Printer, X } from 'lucide-react';
import { CurrencyCode, Purchase, Sale, formatMoney } from '../types/erp';

export interface PartyLedgerParty {
  name: string;
  phone: string;
  pan?: string;
  address?: string;
}

interface PartyLedgerModalProps {
  party: PartyLedgerParty;
  kind: 'customer' | 'supplier';
  currency: CurrencyCode;
  shopName: string;
  sales?: Sale[];
  purchases?: Purchase[];
  balance?: number;
  onClose: () => void;
}

interface LedgerLine {
  date: string;
  ref: string;
  label: string;
  debit: number;
  credit: number;
  balance: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Nepal phone -> wa.me international digits (977XXXXXXXXX). */
export function waPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('9')) return `977${digits}`;
  if (digits.startsWith('977')) return digits;
  if (digits.startsWith('0')) return `977${digits.slice(1)}`;
  return digits;
}

export function PartyLedgerModal({ party, kind, currency, shopName, sales = [], purchases = [], balance, onClose }: PartyLedgerModalProps) {
  const [lang, setLang] = useState<'en' | 'ne'>('ne');
  const [copied, setCopied] = useState(false);

  const { lines, totalBilled, totalPaid, computedBalance } = useMemo(() => {
    let running = 0;
    let billed = 0;
    let paid = 0;
    const out: LedgerLine[] = [];
    const push = (date: string, ref: string, label: string, debit: number, credit: number) => {
      running = round2(running + debit - credit);
      out.push({ date, ref, label, debit, credit, balance: running });
    };

    if (kind === 'customer') {
      const rows = sales
        .filter((s) => s.customerName === party.name && s.status !== 'Voided')
        .sort((a, b) => a.date.localeCompare(b.date) || a.invoiceNo.localeCompare(b.invoiceNo));
      for (const s of rows) {
        push(s.date, s.invoiceNo, s.productName, s.totalAmount, 0);
        billed = round2(billed + s.totalAmount);
        if ((s.creditedAmount ?? 0) > 0) {
          push(s.date, s.invoiceNo, 'Credit note / return', 0, s.creditedAmount ?? 0);
          paid = round2(paid + (s.creditedAmount ?? 0));
        }
        if ((s.paidAmount ?? 0) > 0) {
          push(s.date, s.invoiceNo, 'Payment received', 0, s.paidAmount ?? 0);
          paid = round2(paid + (s.paidAmount ?? 0));
        }
      }
    } else {
      const rows = purchases
        .filter((p) => p.supplierName === party.name && p.status !== 'Cancelled')
        .sort((a, b) => a.date.localeCompare(b.date) || a.poNo.localeCompare(b.poNo));
      for (const p of rows) {
        push(p.date, p.poNo, p.productName, p.totalCost, 0);
        billed = round2(billed + p.totalCost);
        if ((p.debitedAmount ?? 0) > 0) {
          push(p.date, p.poNo, 'Debit note / return', 0, p.debitedAmount ?? 0);
          paid = round2(paid + (p.debitedAmount ?? 0));
        }
        if ((p.paidAmount ?? 0) > 0) {
          push(p.date, p.poNo, 'Payment made', 0, p.paidAmount ?? 0);
          paid = round2(paid + (p.paidAmount ?? 0));
        }
      }
    }
    return { lines: out, totalBilled: billed, totalPaid: paid, computedBalance: running };
  }, [kind, party.name, sales, purchases]);

  const balanceDue = balance !== undefined ? balance : computedBalance;

  const reminderText = useMemo(() => {
    const kindWord = kind === 'customer' ? 'uthna baki' : 'tirn baki';
    if (lang === 'en') {
      return `Namaste ${party.name}, this is a friendly payment reminder from ${shopName}. Our ledger shows ${formatMoney(balanceDue, currency)} outstanding. Please contact us to settle. Thank you!`;
    }
    return `Namaskar ${party.name}, ${shopName} bata reminder: tapai bata ${formatMoney(balanceDue, currency)} ${kindWord} chha. Kripaya baki rakam tirera sahayog garnuhos. Dhanyabad!`;
  }, [lang, party.name, balanceDue, currency, shopName, kind]);

  const waHref = `https://wa.me/${waPhone(party.phone)}?text=${encodeURIComponent(reminderText)}`;

  const copyReminder = async () => {
    try {
      await navigator.clipboard.writeText(reminderText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — user can read the text above
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-slate-900">Party Ledger — {party.name}</h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-auto p-5">
          <div className="party-ledger-print">
            <p className="font-bold text-slate-900">{shopName}</p>
            <p className="text-sm text-slate-600 mt-0.5">
              {party.name}
              {party.pan ? ` · PAN ${party.pan}` : ''}
              {party.address ? ` · ${party.address}` : ''}
              {party.phone ? ` · ${party.phone}` : ''}
            </p>
            <div className="grid grid-cols-3 gap-2 mt-3 text-center">
              <div className="border border-slate-200 rounded-md py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-400">Total Billed</p>
                <p className="text-sm font-bold tabular-nums">{formatMoney(totalBilled, currency)}</p>
              </div>
              <div className="border border-slate-200 rounded-md py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-400">Total Paid</p>
                <p className="text-sm font-bold tabular-nums text-emerald-700">{formatMoney(totalPaid, currency)}</p>
              </div>
              <div className="border border-slate-200 rounded-md py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-400">Balance Due</p>
                <p className={`text-sm font-bold tabular-nums ${balanceDue > 0 ? 'text-amber-700' : 'text-slate-900'}`}>{formatMoney(balanceDue, currency)}</p>
              </div>
            </div>

            {lines.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No invoices found for this party yet.</p>
            ) : (
              <table className="w-full text-xs mt-4">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-200">
                    <th className="py-1.5 pr-2 font-medium">Date</th>
                    <th className="py-1.5 pr-2 font-medium">Ref</th>
                    <th className="py-1.5 pr-2 font-medium">Details</th>
                    <th className="py-1.5 pr-2 font-medium text-right">Debit</th>
                    <th className="py-1.5 pr-2 font-medium text-right">Credit</th>
                    <th className="py-1.5 font-medium text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-mono tabular-nums text-slate-500">{l.date}</td>
                      <td className="py-1.5 pr-2 font-mono text-slate-600">{l.ref}</td>
                      <td className="py-1.5 pr-2 text-slate-700">{l.label}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{l.debit > 0 ? formatMoney(l.debit, currency) : '—'}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{l.credit > 0 ? formatMoney(l.credit, currency) : '—'}</td>
                      <td className="py-1.5 text-right tabular-nums font-medium">{formatMoney(l.balance, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="no-print mt-5 border-t border-slate-200 pt-4">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700">Payment Reminder</span>
              <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md ml-auto">
                <button type="button" onClick={() => setLang('ne')} className={`px-2 py-1 rounded text-[11px] font-medium ${lang === 'ne' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>नेपाली</button>
                <button type="button" onClick={() => setLang('en')} className={`px-2 py-1 rounded text-[11px] font-medium ${lang === 'en' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>English</button>
              </div>
            </div>
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">{reminderText}</p>
            <div className="flex flex-wrap gap-2 mt-3">
              <a
                href={party.phone && balanceDue > 0 ? waHref : undefined}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => { if (!party.phone || balanceDue <= 0) e.preventDefault(); }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md ${
                  party.phone && balanceDue > 0 ? 'bg-[#25D366] text-white hover:opacity-90' : 'bg-slate-100 text-slate-400 pointer-events-none'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp Reminder
              </a>
              <button type="button" onClick={() => void copyReminder()} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md">
                <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied!' : 'Copy Text'}
              </button>
              <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md">
                <Printer className="w-3.5 h-3.5" /> Print Statement
              </button>
            </div>
            {balanceDue <= 0 && <p className="text-[11px] text-slate-400 mt-2">Balance clear chha — reminder pathauna milne chaina.</p>}
            {!party.phone && balanceDue > 0 && <p className="text-[11px] text-slate-400 mt-2">WhatsApp ko lagi party ko phone number add garnuhos.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
