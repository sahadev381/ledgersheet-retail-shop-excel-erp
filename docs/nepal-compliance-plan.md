# Nepal Compliance + Double-Entry Accounting — Plan

> Working plan for evolving LedgerSheet from a single-entry retail spreadsheet into a
> Nepal-compliant bookkeeping app (double-entry + VAT + TDS + statutory reports).
> **Disclaimer:** this is an engineering plan, not tax advice. Rates, thresholds and
> filing dates change with each Finance Act — confirm every figure below with the
> current Finance Act / Inland Revenue Department (IRD) notices and a Nepali CA before
> we hard-code them.

---

## 1. Where LedgerSheet stands today

| Area | Current state | Compliance gap |
| --- | --- | --- |
| Records | Single-entry style sheets: products, sales, purchases, expenses, customers, suppliers | No double-entry; no ledger, trial balance, P&L or balance sheet |
| Tax | Shop `taxRate`, sale `taxAmount` typed in manually | No VAT rate/category per product, no input vs output VAT split, no VAT return |
| Invoice | Bill designer with `panVatNo` text and a few toggles | Missing Rule 17 particulars: buyer PAN/address, BS date, taxable/VAT breakdown, amount in words, proper "Tax Invoice" copy marks |
| Parties | Name, phone, email, running `balanceDue`/`balanceOwed` | No PAN/VAT registration status, no payment/allocation records, no aging |
| Dates | AD ISO strings only | No Bikram Sambat dates, no fiscal-year (Shrawan–Ashad) awareness, no period lock |
| Inventory | Static `costPrice`, `stockQty`; COGS = `unitCost * qty` on sale | Inventory asset is not tracked on the books; no valuation method; no stock ledger |
| TDS / Income tax | None | No TDS deduction/payable tracking, no advance tax or annual return support |
| e-Billing | None | No CBMS / QR invoice upload |
| Audit | None | No journal/voucher audit trail or immutable documents |

The current schema, tables and UI should be **evolved, not thrown away** — the
spreadsheet sheets stay the data-entry front end; a double-entry engine posts behind
them automatically.

---

## 2. What "Nepal compliance" means for a retail shop

### 2.1 Applicable laws / frameworks

- **Value Added Tax Act 2052** and **VAT Rules 2054** — VAT 13% standard rate, zero-rated
  (exports etc.) and exempt supplies, tax invoice under Rule 17, monthly/quarterly
  returns, input tax credit rules, credit/debit notes.
- **Income Tax Act 2058** — books of accounts on accrual basis, fiscal year
  **Shrawan 1 – Ashad end**, TDS withholding and deposit, advance tax installments
  (40% / 70% / 100% by Poush end / Chaitra end / Ashad end), annual return filing,
  record retention.
- **IRD Central Billing Monitoring System (CBMS)** / e-billing — for VAT-registered
  taxpayers within the applicable turnover/class, invoices are uploaded with a QR code.
  Applicability is phased — confirm current threshold.
- **Double-entry accounting** — Chart of Accounts, Journal, General Ledger, Trial
  Balance, Profit & Loss, Balance Sheet; NFRS for SMEs / Nepal Accounting Standards as
  applicable to the entity's size.
- **PAN** — 9-digit Permanent Account Number; VAT-registered businesses use PAN as VAT
  number. PAN required on invoices for registered buyers / above threshold (confirm
  current limit).
- **Bikram Sambat (BS)** dates on tax invoices and for VAT periods, alongside AD dates
  for records.

### 2.2 Typical obligations to support in-app

| Obligation | What the app must produce |
| --- | --- |
| VAT invoice (Rule 17) | Tax invoice with seller name/address/PAN/VAT, unique sequential number, BS + AD date, buyer name/address/PAN (when registered), item description, qty, unit, rate, taxable value, discount, VAT 13%, total, amount in words, "Tax Invoice" heading, signature |
| VAT purchase register | Purchases with supplier invoice no/date, supplier VAT no, eligible vs ineligible input tax credit |
| Credit / debit notes | Sales returns against an original invoice; purchase returns; VAT reversal |
| VAT return worksheet | Per BS month/fiscal period: taxable sales, exempt/zero-rated sales, output VAT; eligible purchases/imports, input VAT; net VAT payable or credit carried forward |
| TDS | Deduction at source on rent, salary, service fees, contract, commission etc.; TDS payable account; TDS certificate data |
| Financial statements | Trial balance, P&L (with VAT-exclusive revenue), balance sheet, cash/bank book, party aging |
| Fiscal close | Year-end lock, closing entries, opening balances carried into next fiscal year |
| Backup | Single-file SQLite DB backup; columnar/Excel export of registers |

---

## 3. Target design

### 3.1 Core principle: source documents → balanced journal entries

Every business event creates its source row (existing tables) **and** a balanced journal
entry **inside the same SQLite transaction**. No manual "posting" step needed. Voids and
returns create reversal entries — never edit posted history silently.

### 3.2 Chart of Accounts (Nepal retail template, seeded per shop)

| Group | Example accounts |
| --- | --- |
| Assets | Cash in Hand, Bank, Card / Digital Wallet Clearing, Accounts Receivable, Inventory, Input VAT (Credit), TDS Receivable, Furniture & Equipment, Accumulated Depreciation |
| Liabilities | Accounts Payable, Output VAT (Payable), TDS Payable, Loans, Accrued Expenses |
| Equity | Owner's Capital, Owner's Drawings, Retained Earnings |
| Income | Sales — Taxable, Sales — Zero-rated, Sales — Exempt, Sales Returns, Discount Received, Other Income |
| Expenses | Cost of Goods Sold, Rent, Salary & Wages, Utilities, Logistics, Marketing, Supplies, Maintenance, Depreciation, Other |

Accounts carry a system code (`cash`, `bank`, `ar`, `inventory`, `input_vat`,
`output_vat`, `ap`, `sales`, `cogs`, `tds_payable`, ...) so auto-posting rules and
settings can map "default cash account", "digital wallet clearing account", etc.

### 3.3 Auto-posting rules (balanced debits = credits)

**Sale (Paid, on credit, or partial)** — price VAT-exclusive, tax computed per line:

```
Dr  Cash / Bank / Wallet / AR              [total incl. VAT]
  Cr  Sales — Taxable                          [taxable value]
  Cr  Output VAT (Payable)                     [VAT amount]
Dr  Cost of Goods Sold                     [qty × weighted avg cost]
  Cr  Inventory                                [same]
```

- **Void sale** → reverse all four lines (restock + reverse COGS).
- **Sales return / credit note** → same reversal limited to returned qty, linked to
  original invoice; VAT return shows it as a reduction.
- **Payment received on credit sale** → Dr Cash/Bank, Cr AR (allocated against invoice).

**Purchase received:**

```
Dr  Inventory                              [taxable value]
Dr  Input VAT (Credit)                     [VAT if eligible for credit]
  Cr  Accounts Payable / Cash / Bank         [total incl. VAT]
```

- Ordered purchase → **no** journal and no stock (commitment only).
- Cancelled → no entry if never received; if received, reverse with a debit note.
- Purchase return (debit note) → Dr AP, Cr Inventory, Cr Input VAT reversal.

**Expense:**

```
Dr  Expense category account               [gross amount]
  Cr  Cash / Bank / Wallet                   [net paid]
  Cr  TDS Payable                            [withheld amount, if any]
```

- Payroll: gross salary → Dr Salary & Wages; Cr TDS Payable (as per slab), Cr
  SSF/other deductions if applicable, Cr Cash/Bank.
- Rent: 10% TDS threshold/rules to be confirmed and configurable per expense.

**Owner capital / drawings, opening balances, stock adjustment** → standard journals.

**Sale calculation with VAT-inclusive MRP:** taxable = gross × 100/(100+rate); VAT =
gross − taxable. Support both VAT-inclusive and VAT-exclusive price entry per product.

### 3.4 Schema additions (SQLite, same DB)

```text
-- master data extensions
shops            + pan, vat_registered, vat_effective_date, address, district/province,
                   vat_return_frequency (monthly | quarterly), price_includes_vat default,
                   invoice_series_prefix, fiscal_year_start (default Shrawan)
products         + tax_treatment ('taxable' | 'zero_rated' | 'exempt'), vat_rate (default 13),
                   price_includes_vat, is_service
customers        + pan, address, is_vat_registered
suppliers        + pan, address, is_vat_registered

-- doc numbers
doc_sequences    owner_id, doc_type ('sales_invoice' | 'credit_note' | 'purchase' | 'journal'),
                 fiscal_year, prefix, next_number          -- gap-free per FY: INV-2083-0001

-- new sales/purchase/expense columns
sales            + taxable_amount, tax_treatment, vat_rate, vat_amount, vat_inclusive,
                   paid_amount, due_amount, document_type ('tax_invoice' | 'abbreviated' | 'bill_of_supply'),
                   original_sale_id (credit note ref), buyer_pan, buyer_address, date_bs
purchases        + tax_treatment, vat_rate, vat_amount, input_credit_eligible, supplier_invoice_no,
                   supplier_invoice_date, paid_amount, status flow + Received/Cancelled,
                   return_of_purchase_id, date_bs
expenses         + tds_section, tds_rate, tds_amount, vat_amount, vendor_pan, vendor_invoice_no, date_bs

-- double-entry core
accounts         id, owner_id, code, name, type (asset/liability/equity/income/expense),
                 system_key, is_active, opening_debit, opening_credit
journal_entries  id, owner_id, fiscal_year, voucher_no, date_ad, date_bs, entry_type,
                 source_type ('sale' | 'sale_return' | 'purchase' | 'purchase_return' |
                 'expense' | 'payment' | 'receipt' | 'contra' | 'opening' | 'adjustment' | 'closing'),
                 source_id, narration, is_reversal, reversal_of, created_at, created_by
journal_lines    id, entry_id, line_no, account_id, debit, credit, party_type, party_id,
                 narration
payments         id, owner_id, kind ('receipt' | 'payment'), party_type, party_id, date_ad,
                 date_bs, amount, mode, account_id, reference, allocation_json
stock_moves      id, owner_id, product_id, date_ad, direction (in/out), qty, unit_cost,
                 value, source_type, source_id, balance_qty, balance_value   -- for valuation & COGS
```

All monetary values rounded consistently (store rupees with 2 decimals, compute VAT per
line then sum).

### 3.5 Bikram Sambat / fiscal year

- Store canonical `date_ad` (ISO) everywhere; derive `date_bs`.
- Add a small pure-JS AD↔BS converter (e.g. `nepali-date-converter`, no native deps) as
  a single module with tests around month boundaries and the Ashwin/Kartik transition.
- Fiscal year = Shrawan 1 to Ashad end; helpers `fiscalYearOf(dateAd)` → `"2083/84"`.
- UI: a global AD/BS display toggle (default BS for Nepal), BS date inputs for
  documents, all reports filter by BS month/fiscal year.

### 3.6 Reports & screens to add

- **Accounting** group: Journal Book, General Ledger, Trial Balance, Profit & Loss,
  Balance Sheet, Cash Book / Bank Book, Day Book (already exists, expand).
- **VAT** group: Sales Register, Purchase Register, VAT Return Worksheet (per BS month),
  Input Credit Disallowance, Credit/Debit Notes list.
- **TDS**: Deduction register, TDS Payable summary, certificate data export.
- **Parties**: AR/AP aging, statement of account, payment/receipt entry.
- **Inventory**: Stock ledger / valuation (weighted average first; FIFO later),
  stock adjustment with journal.
- **Opening balances wizard**: capital, bank/cash, inventory (qty + cost), receivables,
  payables, fixed assets, VAT/TDS carry-forward → one opening journal.
- **Settings**: PAN/VAT, address, invoice numbering, default accounts (cash/bank/wallet),
  VAT return frequency, fiscal year, lock periods.
- **Dashboard cards**: VAT payable for current month, TDS payable, deadlines
  (VAT 25th of next month, advance tax Poush/Chaitra/Ashad end, annual return).

### 3.7 Invoice (Tax Invoice) — Rule 17 checklist

- Heading "Tax Invoice" / "बिल" (bilingual option).
- Seller: name, address, PAN/VAT no.
- Unique sequential invoice no. and BS + AD date.
- Buyer: name, address, PAN if registered (collected on invoice when needed).
- Item lines: description, SKU optional, qty, unit, rate, discount, taxable amount,
  VAT rate 13% (or 0%/exempt note), VAT amount, line total.
- Totals: taxable value, VAT, grand total; amount in words (English + Nepali numerals
  optional); "VAT included in MRP" note when applicable.
- Payment mode, signature line, footer/terms.
- Copy marks: Original for Buyer / Duplicate for Seller.
- CBMS QR block (phase 5) optional slot on the template.

---

## 4. Phased delivery plan

Each phase is shippable on its own and ends with tests.

### Phase 0 — Decisions (before code) — 0.5 day
Lock answers to: VAT-registered? VAT-inclusive pricing? TDS scope? inventory costing
method? CBMS now/later? fresh start vs migrate current demo data into opening balances?
Invoice language (English / bilingual)?

### Phase 1 — Compliance master data & BS dates — ✅ delivered
- Schema migrations (SQLite `ALTER TABLE` / new tables; a tiny `migrations` table).
- Shop settings (PAN/VAT validation — 9 digits — address, fiscal year, VAT frequency,
  default accounts mapping).
- Product tax fields; customer/supplier PAN/address/VAT status.
- AD↔BS converter module + tests; AD/BS toggle.
- Gap-free document numbering per fiscal year.
- Invoice template v2 with Rule 17 fields and amount in words.
- Checks: existing 193 API tests stay green; new tests for PAN validation, BS
  conversion boundaries, fiscal year boundaries, sequence reset on Shrawan 1.

### Phase 2 — Double-entry engine + financial statements — ✅ delivered
- `accounts`, `journal_entries`, `journal_lines`, `payments`, `stock_moves` tables.
- Seeded chart of accounts; account-mapping settings.
- Auto-posting for sales/purchases/expenses/voids/returns/payments, all inside the
  existing transactions; backfill opening entries for any existing data.
- Weighted-average inventory valuation; COGS from stock_moves.
- Reports: Journal, Ledger, Trial Balance, P&L, Balance Sheet, Cash/Bank book,
  AR/AP aging; Excel export.
- Accounting-sheet UI (new workbook sheet(s), keeping existing sheets unchanged for data entry).
- **Acceptance invariant tests:** trial balance debits = credits after every operation;
  inventory ledger value = Σ stock_moves; AR balance = Σ unpaid sales; void of any
  document returns trial balance to prior state; multi-user isolation still holds.

**Implemented (Phase 2 notes)**
- Migration `phase2_double_entry` adds `accounts`, `journal_entries`, `journal_lines`,
  `payments`, `stock_moves`, `ledger_state` and `paid_amount` / `due_amount` on
  `sales` and `purchases`.
- **Chart of accounts** — 34 deterministic accounts seeded per shop (`acc_<code>`):
  assets 1000–1510 (cash, bank, card/wallet clearing, AR 1100, inventory 1200,
  input VAT 1300, TDS receivable 1400, fixed assets 1500/1510), liabilities 2000–2400
  (AP 2000, output VAT 2100, TDS payable 2200, loans 2300, accrued expenses 2400),
  equity 3000–3200, income 4000–4910 (taxable/zero-rated/exempt sales, returns,
  discount received, other income), COGS 5000 and expenses 6000–6080 (each expense
  category maps to its own account).
- **Automatic posting** (inside the same DB transaction as the document):
  - Sales — Dr tender (Cash / Card clearing / Bank / Wallet; credit sales paid portion → Cash)
    and/or Dr AR 1100, Cr sales by product tax treatment (4000 / 4010 / 4020),
    Cr output VAT 2100; stock out at weighted-average cost → Dr COGS 5000 / Cr Inventory 1200.
  - Purchases — only `Received` orders post: Dr Inventory 1200, Cr AP 2000 for the unpaid
    portion and Cr tender for any amount paid now. `Ordered` and `Cancelled` post nothing.
  - Expenses — Dr mapped expense account / Cr tender.
  - Products — opening stock (`product_opening`) and stock edits/imports
    (`stock_adjustment`) move Inventory 1200 against Owner's Capital 3000.
  - Receipts (`POST /api/accounting/receipts`) and supplier payments
    (`POST /api/accounting/supplier-payments`) — Dr tender / Cr AR, Dr AP / Cr tender;
    they update `paid_amount`/`due_amount` and the sale/purchase settlement status.
  - Manual journal vouchers (`POST /api/accounting/journal`) — validated balanced,
    at least two lines, active owned accounts only; numbered `JV-<FY>-0001`.
- **Voids, reclassifications and deletes** — voiding a sale posts a reversal voucher at the
  original document date and restocks via a stock-in move; Received → Ordered/Cancelled
  reverses the purchase entries and stock. A non-void status change (e.g. Pending → Paid)
  reverses the prior entries and reposts at the document date, and resets recorded receipts
  for that document. Deleting a sale/purchase/expense/product purges its entries, stock moves
  and receipts. Changing status via `PATCH` does not carry a paid amount — record actual
  money received/paid through the receipts/supplier-payments endpoints afterwards.
- **Stock ledger** — weighted-average cost from `stock_moves`; schema keeps per-layer
  fields so FIFO can be added later. Legacy behaviour is preserved: deleting a sale keeps the
  product master `stock_qty` unchanged, so the Stock Valuation tab flags product master
  quantity when it differs from the stock ledger; the GL Inventory balance always equals
  the stock ledger value.
- **Existing shops (lazy backfill)** — on the first authenticated request after upgrade,
  `ensureLedgerReady` seeds the COA and reconstructs opening stock (current stock + active
  sales − received purchases) plus replays active sales, received purchases and expenses
  chronologically. Guarded by `ledger_state` so it runs once per shop. The demo seed
  re-syncs its fixed-id documents idempotently.
- **Reports & UI** — API under `/api/accounting/*`: summary, accounts, journal (list/detail/
  create), ledger, trial balance, profit-loss, balance-sheet, cash-book, aging, stock-valuation
  (all accept `from`/`to`/`asOf` where meaningful; invalid dates → 400). The workbook gains an
  **Accounting** sheet with tabs Overview (KPI cards + invariant health checks), Trial Balance,
  Profit & Loss, Balance Sheet, Journal, Ledger, Cash & Bank, AR / AP Aging (record receipts
  and supplier payments per invoice), Stock Valuation and Chart of Accounts. Period/as-of
  filters, CSV/Excel export and print header are included.
- **Tests** — `scripts/smoke-api.ts` covers the Phase 2 acceptance invariants (balanced TB
  after every operation, GL inventory = stock ledger, AR = unpaid sales, AP = unpaid received
  purchases, void restoring prior TB/P&L, manual journal validation, receipts overpayment
  rejection, multi-user isolation) plus a legacy-shop backfill simulation. Phase 2 does not
  include VAT returns, TDS registers or CBMS (Phases 3–5).

### Phase 3 — Nepal VAT + TDS — ✅ delivered
- Idempotent `phase3_vat_tds` migration; DB-owned effective-FY TDS sections/slabs and tax payment records.
- Sale/purchase VAT split, eligible ineligible input VAT, and gross expense/TDS payable posting.
- Sales/Purchase Registers, VAT Return worksheet, TDS register/payable summary, credit/debit notes and tax deposit endpoints.
- VAT-inclusive/exclusive line math on sales & purchases (13% / 0% / exempt).
- Purchase VAT details (supplier invoice no/date, credit eligibility) and sales buyer
  PAN/address; credit & debit notes.
- Input VAT / Output VAT ledgers and VAT Return Worksheet per BS month (and quarterly
  view), including carried-forward credit.
- TDS on expenses (configurable sections/rates: rent 10%, service fee/contract
  registered 1.5% / unregistered 15%, salary slab, etc.) + TDS Payable register.
- Reports: Sales Register, Purchase Register, VAT Return, TDS register.
- **Acceptance:** sample month: sales 113,000 incl. VAT → taxable 100,000, output VAT
  13,000; purchases 56,500 incl. VAT → input 6,500; net VAT payable 6,500; return
  worksheet totals tie to GL. TDS 10% on 50,000 rent → Dr Rent 50,000 / Cr Cash 45,000 /
  Cr TDS Payable 5,000.

### Phase 4 — Period close, statutory reports & reminders — ~medium
- Fiscal-year close & next-year carry-forward; period lock (edit old dates blocked or
  via reversal voucher only).
- Dashboard tax calendar: monthly VAT due 25th of following month; advance income tax
  Poush end 40% / Chaitra end 70% / Ashad end 100%; annual return within 3 months of
  FY end; TDS deposit deadlines.
- Reports polish: P&L with VAT-exclusive revenue, BS as of BS date, party statements,
  stock valuation, register exports in Excel; backup/restore button for the SQLite file.

### Phase 5 — CBMS / e-billing integration & hardening — ~large, external dependency
- Adapter boundary for IRD CBMS: queue invoices locally, upload when online, store
  response/QR payload, retry failed uploads; offline-first.
- Requires real taxpayer credentials and IRD-approved flow — confirm current CBMS
  mandate and technical requirements first. Keep it isolated so the app works fully
  offline without it.
- Extras: audit log, optional multi-user roles (cashier/accountant/owner), DB encryption
  at rest, automated backups.

---

## 5. Compliance numbers to confirm before hard-coding

| Item | Working assumption (verify with current Finance Act / IRD / CA) |
| --- | --- |
| Standard VAT rate | 13% |
| VAT registration threshold | Rs 5 million turnover (goods) / Rs 2 million (services) — has changed before; confirm latest |
| VAT return due | 25th of the following Nepali month (monthly); quarterly option for small taxpayers |
| TDS — rent | 10% |
| TDS — service fee / contract / commission | 1.5% for VAT-registered payee, 15% for non-registered (confirm thresholds) |
| TDS — salary | Per slab (monthly) — needs slab table configurable by fiscal year |
| TDS — interest / dividend | 15% / 5% (typical) |
| Advance income tax installments | 40% by Poush end, 70% by Chaitra end, 100% by Ashad end |
| Annual income tax return | Within 3 months of fiscal year end (Ashoj end) |
| Fiscal year | Shrawan 1 – Ashad end |
| CBMS / e-billing | Mandatory by taxpayer class/turnover — confirm current threshold before building Phase 5 |
| Record retention | 6 years (confirm) |
| PAN | 9 digits; required on invoices for registered buyers / above threshold |

---

## 6. Risks & guardrails

- **Tax law changes yearly** → keep every rate, slab and due date in DB config with an
  effective fiscal year, never in code constants.
- **Money precision** → never float-compare in tests; compare to the paisa (round to 2
  decimals) and store integers or fixed 2-decimal rounded values.
- **Existing data** → SQLite is a live local DB; add a lightweight migration mechanism
  and back up before altering. No Firebase/cloud dependency.
- **Voided/cancelled documents are locked** already; journal reversal must follow the same
  rules (no edits to posted entries).
- **CBMS is the only part needing network/external approval** — everything else works
  offline and is exportable to Excel for the tax agent.

---

## 7. Suggested first build (if approved)

1. Phase 1 (master data, PAN/VAT, BS dates, numbering, tax invoice v2).
2. Phase 2 (double-entry engine + trial balance/P&L/BS/ledger).
3. Phase 3 (VAT + TDS + returns/registers).
4. Phase 4 (close, reminders, polish).
5. Phase 5 separately when CBMS requirements are confirmed.
