import NepaliDate from 'nepali-date-converter';
import { amountInWordsNpr } from './numberToWords.ts';

/**
 * Bikram Sambat (BS) helpers used by both the API server (Node) and the frontend.
 * AD dates are always stored as ISO `YYYY-MM-DD` strings; BS dates are derived
 * `YYYY-MM-DD` strings (e.g. `2083-09-07` for 2026-12-22 AD).
 *
 * The Nepali fiscal year runs Shrawan 1 to Ashad end (BS months 4..12 then 1..3),
 * so `fiscalYearStartBs('2026-12-22') === 2083` (FY 2083/84).
 */

export const BS_MONTHS = [
  'Baisakh',
  'Jestha',
  'Asar',
  'Shrawan',
  'Bhadra',
  'Aswin',
  'Kartik',
  'Mangsir',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

export const BS_MONTHS_NE = [
  'वैशाख', 'जेठ', 'असार', 'साउन', 'भदौ', 'असोज',
  'कार्तिक', 'मंसिर', 'पुस', 'माघ', 'फागुन', 'चैत',
] as const;

export const AD_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export const AD_WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const BS_WEEKDAYS_SHORT_NE = ['आइत', 'सोम', 'मंगल', 'बुध', 'बिहि', 'शुक्र', 'शनि'] as const;

export const BS_YEAR_MIN = 2070;
export const BS_YEAR_MAX = 2090;

const BS_MONTH_DAYS: Record<number, number[]> = {
  2070: [31,31,31,32,31,31,29,30,30,29,30,30],
  2071: [31,31,32,31,31,31,30,29,30,29,30,30],
  2072: [31,32,31,32,31,30,30,29,30,29,30,30],
  2073: [31,32,31,32,31,30,30,30,29,29,30,31],
  2074: [31,31,31,32,31,31,30,29,30,29,30,30],
  2075: [31,31,32,31,31,31,30,29,30,29,30,30],
  2076: [31,32,31,32,31,30,30,30,29,29,30,30],
  2077: [31,32,31,32,31,30,30,30,29,30,29,31],
  2078: [31,31,31,32,31,31,30,29,30,29,30,30],
  2079: [31,31,32,31,31,31,30,29,30,29,30,30],
  2080: [31,32,31,32,31,30,30,30,29,29,30,30],
  2081: [31,32,31,32,31,30,30,30,29,30,29,31],
  2082: [31,31,32,31,31,31,30,29,30,29,30,30],
  2083: [31,31,32,31,31,31,30,29,30,29,30,30],
  2084: [31,32,31,32,31,30,30,30,29,29,30,31],
  2085: [31,31,31,32,31,31,30,29,30,29,30,30],
  2086: [31,31,32,31,31,31,30,29,30,29,30,30],
  2087: [31,32,31,32,31,30,30,30,29,29,30,30],
  2088: [31,32,31,32,31,30,30,30,29,30,29,31],
  2089: [31,31,31,32,31,31,30,29,30,29,30,30],
  2090: [31,31,32,31,31,31,30,29,30,29,30,30],
};

export function getBsMonthDays(by: number, bm: number): number {
  const row = BS_MONTH_DAYS[by];
  if (!row || bm < 1 || bm > 12) return 30;
  return row[bm - 1];
}

export function getAdMonthDays(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function getDayOfWeekFromIso(adIso: string): number {
  const m = adIso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 0;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

export function formatBsCompactNe(adIso: string): string {
  const bs = adToBs(adIso);
  if (!bs) return adIso;
  const month = Number(bs.slice(5, 7));
  const day = Number(bs.slice(8, 10));
  const year = Number(bs.slice(0, 4));
  return `${BS_MONTHS_NE[month - 1]} ${String(day).padStart(2, '0')}, ${year} BS`;
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIso(value: string, maxDay = 31): [number, number, number] | null {
  const m = ISO_RE.exec(String(value ?? '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > maxDay) return null;
  return [y, mo, d];
}

/** AD ISO date (`YYYY-MM-DD`) -> BS ISO date (`YYYY-MM-DD`), or '' if invalid/out of range. */
export function adToBs(isoAd: string): string {
  const p = parseIso(isoAd);
  if (!p) return '';
  const dt = new Date(p[0], p[1] - 1, p[2]);
  // Reject impossible Gregorian dates like 2026-02-30 (Date would roll them over).
  if (dt.getFullYear() !== p[0] || dt.getMonth() !== p[1] - 1 || dt.getDate() !== p[2]) return '';
  try {
    const nd = NepaliDate.fromAD(dt);
    return nd.format('YYYY-MM-DD', 'en');
  } catch {
    return '';
  }
}

/** BS ISO date (`YYYY-MM-DD`) -> AD ISO date (`YYYY-MM-DD`), or '' if invalid/out of range. */
export function bsToAd(isoBs: string): string {
  // BS months can have 32 days (e.g. Asar 32).
  const p = parseIso(isoBs, 32);
  if (!p) return '';
  try {
    const nd = new NepaliDate(p[0], p[1] - 1, p[2]);
    const js = nd.toJsDate();
    return `${js.getFullYear()}-${pad2(js.getMonth() + 1)}-${pad2(js.getDate())}`;
  } catch {
    return '';
  }
}

/** Starting BS year of the Nepali fiscal year that contains the given AD date (Shrawan–Ashad). */
export function fiscalYearStartBs(isoAd: string): number {
  const bs = adToBs(isoAd);
  if (!bs) return 0;
  const year = Number(bs.slice(0, 4));
  const month = Number(bs.slice(5, 7));
  return month >= 4 ? year : year - 1;
}

/** Nepali fiscal year label, e.g. `2083/84`. */
export function fiscalYearOf(isoAd: string): string {
  const start = fiscalYearStartBs(isoAd);
  if (!start) return '';
  return `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Short BS date for an AD ISO date, e.g. `2083-09-07 BS`. Falls back to the AD input. */
export function formatBsShort(adIso: string): string {
  const bs = adToBs(adIso);
  return bs ? `${bs} BS` : adIso;
}

/** Human readable BS date for an AD ISO date, e.g. `Poush 07, 2083 BS`. */
export function formatBsLong(adIso: string): string {
  const bs = adToBs(adIso);
  if (!bs) return adIso;
  const p = parseIso(bs, 32);
  if (!p) return bs;
  return `${BS_MONTHS[p[1] - 1]} ${String(p[2]).padStart(2, '0')}, ${p[0]} BS`;
}

/** Date label respecting the shop's AD/BS display mode. */
export function formatDisplayDate(
  adIso: string,
  mode: 'ad_bs' | 'bs' | 'ad' = 'ad_bs'
): string {
  if (!adIso) return '';
  if (mode === 'ad') return adIso;
  const bs = formatBsShort(adIso);
  if (mode === 'bs') return bs;
  return `${adIso} (${bs.replace(' BS', '')} BS)`;
}

/** Nepali fiscal year label, e.g. `2083/84`. */
export function getNepaliFiscalYear(adIso: string): string {
  return fiscalYearOf(adIso);
}

/** AD date range (Shrawan 1 .. Ashad end) for a fiscal-year label like `2083/84`. */
export function getFiscalYearAdRange(fyLabel: string): { start: string; end: string } | null {
  const m = fyLabel.match(/^(\d{4})\/(\d{2})$/);
  if (!m) return null;
  const startBsYear = Number(m[1]);
  const endBsYear = startBsYear + 1;
  const start = bsToAd(`${startBsYear}-04-01`);
  const endMonthDays = getBsMonthDays(endBsYear, 3);
  const end = bsToAd(`${endBsYear}-03-${String(endMonthDays).padStart(2, '0')}`);
  if (!start || !end) return null;
  return { start, end };
}

/** Amount in words for cheques/invoices (Karobar-compatible alias). */
export function amountInWordsNrs(amount: number): string {
  return amountInWordsNpr(amount);
}

/** Add (or subtract) days from an AD ISO date. */
export function addDaysIso(baseIso: string, days: number): string {
  const p = parseIso(baseIso);
  const d = p ? new Date(p[0], p[1] - 1, p[2]) : new Date();
  d.setDate(d.getDate() + Math.trunc(days));
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Convenience: BS month index (1..12) for an AD date; 0 if invalid. */
export function bsMonthOf(isoAd: string): number {
  const bs = adToBs(isoAd);
  return bs ? Number(bs.slice(5, 7)) : 0;
}

/** Convenience: BS year for an AD date; 0 if invalid. */
export function bsYearOf(isoAd: string): number {
  const bs = adToBs(isoAd);
  return bs ? Number(bs.slice(0, 4)) : 0;
}
