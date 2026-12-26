// Unit checks for the Bikram Sambat date helpers and amount-in-words.
// Usage: node scripts/test-dates.ts   (or: bun run test:dates)
import assert from 'node:assert/strict';
import {
  adToBs,
  bsToAd,
  fiscalYearOf,
  fiscalYearStartBs,
  formatBsLong,
} from '../src/lib/nepaliDate.ts';
import { amountInWordsNpr, numberToWordsIndian } from '../src/lib/numberToWords.ts';

let checks = 0;
function eq(actual: unknown, expected: unknown, msg: string): void {
  checks++;
  assert.deepEqual(actual, expected, msg);
}

// ---- Known AD <-> BS reference dates (Nepali New Year = Baisakh 1) ----
const known: [string, string][] = [
  ['1943-04-14', '2000-01-01'],
  ['2013-04-14', '2070-01-01'],
  ['2023-04-14', '2080-01-01'],
  ['2024-04-13', '2081-01-01'],
  ['2025-04-14', '2082-01-01'],
  ['2026-04-14', '2083-01-01'],
  ['2026-07-16', '2083-03-32'], // Asar 32 exists
  ['2026-07-17', '2083-04-01'], // Shrawan 1 = fiscal year start
  ['2026-12-22', '2083-09-07'],
  ['2026-01-15', '2082-10-01'],
];
for (const [ad, bs] of known) {
  eq(adToBs(ad), bs, `adToBs(${ad})`);
  eq(bsToAd(bs), ad, `bsToAd(${bs})`);
}

// ---- Round-trip every AD date for several years ----
{
  const start = new Date(2023, 0, 1);
  const end = new Date(2029, 11, 31);
  let days = 0;
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bs = adToBs(iso);
    assert.ok(bs, `adToBs produced value for ${iso}`);
    eq(bsToAd(bs), iso, `round-trip ${iso} -> ${bs}`);
    days++;
    checks++;
  }
  eq(days, 2557, 'checked all days 2023-2029');
}

// ---- Fiscal year (Shrawan 1 – Ashad end) ----
eq(fiscalYearOf('2026-07-16'), '2082/83', 'day before Shrawan 1 is previous FY');
eq(fiscalYearOf('2026-07-17'), '2083/84', 'Shrawan 1 starts new FY');
eq(fiscalYearOf('2026-12-22'), '2083/84', 'Poush is in FY 2083/84');
eq(fiscalYearOf('2026-04-14'), '2082/83', 'Baisakh still belongs to previous FY');
eq(fiscalYearStartBs('2026-01-15'), 2082, 'Jan 2026 FY start year 2082');
eq(fiscalYearStartBs('2027-04-13'), 2083, 'day before 2084 Baisakh 1 still FY 2083');
eq(fiscalYearStartBs('not-a-date'), 0, 'invalid date -> 0');

// ---- Formatting ----
eq(formatBsLong('2083-09-07'), '7 Poush 2083', 'long BS format');
eq(formatBsLong('bad'), '', 'invalid BS -> empty');
eq(adToBs(''), '', 'empty AD -> empty');
eq(adToBs('2026-02-30'), '', 'impossible AD date -> empty');
eq(bsToAd('2083-13-01'), '', 'invalid BS month -> empty');

// ---- Amount in words ----
eq(numberToWordsIndian(0), 'Zero', '0 words');
eq(numberToWordsIndian(15), 'Fifteen', '15 words');
eq(numberToWordsIndian(345), 'Three Hundred Forty Five', '345 words');
eq(numberToWordsIndian(1000), 'One Thousand', '1000 words');
eq(numberToWordsIndian(100000), 'One Lakh', '1 lakh words');
eq(numberToWordsIndian(12345678), 'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight', 'crore words');
eq(amountInWordsNpr(525), 'Nepali Rupees Five Hundred Twenty Five Only', 'NPR words');
eq(amountInWordsNpr(1130.5), 'Nepali Rupees One Thousand One Hundred Thirty and Fifty Paise Only', 'NPR paise words');
eq(amountInWordsNpr(0), 'Nepali Rupees Zero Only', 'zero NPR words');

console.log(`All date/words checks passed (${checks} assertions).`);
