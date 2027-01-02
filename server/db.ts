import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { adToBs } from '../src/lib/nepaliDate.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Project root (parent of /server). */
export const ROOT_DIR = path.resolve(here, '..');

/**
 * SQLite database file. Defaults to <project>/data/ledgersheet.db.
 * Override with the LEDGERSHEET_DB env var (e.g. ":memory:" or an absolute path).
 */
const configuredDb = process.env.LEDGERSHEET_DB?.trim() || (process.env.DATA_DIR ? `${process.env.DATA_DIR}/ledgersheet.db` : undefined);
export const DB_PATH = configuredDb || path.join(ROOT_DIR, 'data', 'ledgersheet.db');

// Restore staging is applied by the next process start, before SQLite opens.
// This avoids replacing a live SQLite file while WAL handles are still open.
if (DB_PATH !== ':memory:') {
  const pendingRestore = path.join(path.dirname(DB_PATH), '.restore-pending.db');
  if (fs.existsSync(pendingRestore)) {
    const now = new Date().toISOString().replace(/[:.]/g, '-');
    const safetyDir = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'backups') : path.join(path.dirname(DB_PATH), 'backups');
    fs.mkdirSync(safetyDir, { recursive: true });
    if (fs.existsSync(DB_PATH)) fs.copyFileSync(DB_PATH, path.join(safetyDir, `pre-startup-restore-${now}.db`));
    fs.renameSync(pendingRestore, DB_PATH);
  }
}

if (DB_PATH !== ':memory:') {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}
// Persistent-volume friendly: backups live next to the DB inside DATA_DIR when set.
if (process.env.DATA_DIR) {
  const backupsDir = path.join(process.env.DATA_DIR, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

/**
 * Daily automatic backup (decided Q7/Q15): VACUUM INTO a dated snapshot in
 * <db-dir>/backups/, keeping the last 30 days. Safe to call repeatedly —
 * one snapshot per calendar day. Returns the snapshot path, or null for
 * in-memory databases.
 */
export function getBackupDir(): string {
  const backupDir = process.env.DATA_DIR
    ? path.join(process.env.DATA_DIR, 'backups')
    : path.join(path.dirname(DB_PATH), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  return backupDir;
}

export function runDailyBackup(): string | null {
  if (DB_PATH === ':memory:') return null;
  const backupDir = getBackupDir();
  fs.mkdirSync(backupDir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const dest = path.join(backupDir, `ledgersheet-${today}.db`);
  if (!fs.existsSync(dest)) {
    db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  }
  const cutoff = Date.now() - 30 * 86400000;
  for (const name of fs.readdirSync(backupDir)) {
    const m = /^ledgersheet-(\d{4}-\d{2}-\d{2})\.db$/.exec(name);
    if (m && Date.parse(m[1]) < cutoff) {
      try { fs.unlinkSync(path.join(backupDir, name)); } catch { /* ignore */ }
    }
  }
  return dest;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS shops (
    owner_id             TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    shop_name            TEXT NOT NULL,
    currency             TEXT NOT NULL DEFAULT 'NPR',
    tax_rate             REAL NOT NULL DEFAULT 13,
    pan                  TEXT NOT NULL DEFAULT '',
    vat_registered       INTEGER NOT NULL DEFAULT 0,
    address              TEXT NOT NULL DEFAULT '',
    vat_return_frequency TEXT NOT NULL DEFAULT 'monthly',
    price_includes_vat   INTEGER NOT NULL DEFAULT 1,
    invoice_prefix       TEXT NOT NULL DEFAULT 'INV',
    store_enabled        INTEGER NOT NULL DEFAULT 0,
    store_slug           TEXT NOT NULL DEFAULT '',
    frontpage_json       TEXT NOT NULL DEFAULT '{}',
    frontpage_draft_json TEXT NOT NULL DEFAULT '{}',
    phone                TEXT NOT NULL DEFAULT '',
    web_price_tier       TEXT NOT NULL DEFAULT 'retail',
    plan_status          TEXT NOT NULL DEFAULT 'active',
    trial_ends_at        TEXT NOT NULL DEFAULT '',
    subscription_ends_at TEXT NOT NULL DEFAULT '',
    sample_seeded        INTEGER NOT NULL DEFAULT 0,
    account_mappings     TEXT NOT NULL DEFAULT '{}',
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sku           TEXT NOT NULL,
    name          TEXT NOT NULL,
    category      TEXT NOT NULL DEFAULT 'General',
    supplier_name TEXT NOT NULL DEFAULT '',
    unit          TEXT NOT NULL DEFAULT 'pcs',
    cost_price    REAL NOT NULL DEFAULT 0,
    sell_price    REAL NOT NULL DEFAULT 0,
    stock_qty     REAL NOT NULL DEFAULT 0,
    reorder_level REAL NOT NULL DEFAULT 0,
    tax_treatment TEXT NOT NULL DEFAULT 'taxable',
    vat_rate      REAL,
    image_url     TEXT NOT NULL DEFAULT '',
    wholesale_price REAL NOT NULL DEFAULT 0,
    mrp_price     REAL NOT NULL DEFAULT 0,
    show_online   INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_products_owner ON products(owner_id);

  CREATE TABLE IF NOT EXISTS sales (
    id             TEXT NOT NULL,
    owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    invoice_no     TEXT NOT NULL,
    date           TEXT NOT NULL,
    date_bs        TEXT NOT NULL DEFAULT '',
    customer_name  TEXT NOT NULL,
    product_id     TEXT NOT NULL DEFAULT '',
    sku            TEXT NOT NULL,
    product_name   TEXT NOT NULL,
    qty            REAL NOT NULL,
    unit_price     REAL NOT NULL,
    unit_cost      REAL NOT NULL,
    discount       REAL NOT NULL DEFAULT 0,
    tax_amount     REAL NOT NULL DEFAULT 0,
    total_amount   REAL NOT NULL,
    gross_profit   REAL NOT NULL,
    payment_method TEXT NOT NULL,
    status         TEXT NOT NULL,
    buyer_pan      TEXT NOT NULL DEFAULT '',
    buyer_address  TEXT NOT NULL DEFAULT '',
    paid_amount    REAL NOT NULL DEFAULT 0,
    due_amount     REAL NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_sales_owner ON sales(owner_id);

  CREATE TABLE IF NOT EXISTS purchases (
    id             TEXT NOT NULL,
    owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    po_no          TEXT NOT NULL,
    date           TEXT NOT NULL,
    date_bs        TEXT NOT NULL DEFAULT '',
    supplier_name  TEXT NOT NULL,
    product_id     TEXT NOT NULL DEFAULT '',
    sku            TEXT NOT NULL,
    product_name   TEXT NOT NULL,
    qty            REAL NOT NULL,
    unit_cost      REAL NOT NULL,
    total_cost     REAL NOT NULL,
    status         TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    paid_amount    REAL NOT NULL DEFAULT 0,
    due_amount     REAL NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_purchases_owner ON purchases(owner_id);

  CREATE TABLE IF NOT EXISTS expenses (
    id             TEXT NOT NULL,
    owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ref_no         TEXT NOT NULL,
    date           TEXT NOT NULL,
    date_bs        TEXT NOT NULL DEFAULT '',
    category       TEXT NOT NULL,
    description    TEXT NOT NULL,
    amount         REAL NOT NULL,
    payment_method TEXT NOT NULL,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_expenses_owner ON expenses(owner_id);

  CREATE TABLE IF NOT EXISTS customers (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    phone       TEXT NOT NULL DEFAULT '',
    email       TEXT NOT NULL DEFAULT '',
    pan         TEXT NOT NULL DEFAULT '',
    address     TEXT NOT NULL DEFAULT '',
    is_vat_registered INTEGER NOT NULL DEFAULT 0,
    balance_due REAL NOT NULL DEFAULT 0,
    notes       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_customers_owner ON customers(owner_id);

  CREATE TABLE IF NOT EXISTS suppliers (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    contact_person TEXT NOT NULL DEFAULT '',
    phone         TEXT NOT NULL DEFAULT '',
    email         TEXT NOT NULL DEFAULT '',
    pan           TEXT NOT NULL DEFAULT '',
    address       TEXT NOT NULL DEFAULT '',
    is_vat_registered INTEGER NOT NULL DEFAULT 0,
    lead_time_days INTEGER NOT NULL DEFAULT 0,
    balance_owed  REAL NOT NULL DEFAULT 0,
    notes         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_suppliers_owner ON suppliers(owner_id);

  CREATE TABLE IF NOT EXISTS scratch_cells (
    owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id         TEXT NOT NULL,
    row_num    INTEGER NOT NULL,
    col_num    INTEGER NOT NULL,
    raw        TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE IF NOT EXISTS bill_templates (
    owner_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    paper_size          TEXT NOT NULL,
    invoice_title       TEXT NOT NULL,
    shop_name           TEXT NOT NULL,
    tagline             TEXT NOT NULL DEFAULT '',
    address             TEXT NOT NULL DEFAULT '',
    phone               TEXT NOT NULL DEFAULT '',
    email               TEXT NOT NULL DEFAULT '',
    pan_vat_no          TEXT NOT NULL DEFAULT '',
    accent_color        TEXT NOT NULL DEFAULT '#107c41',
    footer_note         TEXT NOT NULL DEFAULT '',
    terms_note          TEXT NOT NULL DEFAULT '',
    show_pan_vat        INTEGER NOT NULL DEFAULT 1,
    show_customer_phone INTEGER NOT NULL DEFAULT 1,
    show_sku            INTEGER NOT NULL DEFAULT 1,
    show_discount       INTEGER NOT NULL DEFAULT 1,
    show_tax            INTEGER NOT NULL DEFAULT 1,
    show_payment_method INTEGER NOT NULL DEFAULT 1,
    show_signature      INTEGER NOT NULL DEFAULT 1,
    show_terms          INTEGER NOT NULL DEFAULT 1,
    show_buyer_pan      INTEGER NOT NULL DEFAULT 1,
    show_amount_in_words INTEGER NOT NULL DEFAULT 1,
    show_bs_date        INTEGER NOT NULL DEFAULT 1,
    qr_label            TEXT NOT NULL DEFAULT '',
    qr_payment_id       TEXT NOT NULL DEFAULT '',
    updated_at          TEXT NOT NULL
  );

  -- Gap-free document numbering per shop, document type and fiscal year (e.g. INV-2083-0001).
  CREATE TABLE IF NOT EXISTS doc_sequences (
    owner_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc_type     TEXT NOT NULL,
    fiscal_year  INTEGER NOT NULL,
    next_number  INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (owner_id, doc_type, fiscal_year)
  );

  CREATE TABLE IF NOT EXISTS migrations (
    name       TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );

  -- ---- Phase 2: double-entry accounting core ----

  CREATE TABLE IF NOT EXISTS accounts (
    id         TEXT NOT NULL,
    owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code       TEXT NOT NULL,
    name       TEXT NOT NULL,
    type       TEXT NOT NULL,
    system_key TEXT NOT NULL DEFAULT '',
    is_active  INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_code ON accounts(owner_id, code);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_syskey ON accounts(owner_id, system_key) WHERE system_key <> '';

  CREATE TABLE IF NOT EXISTS journal_entries (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fiscal_year INTEGER NOT NULL,
    voucher_no  TEXT NOT NULL,
    date_ad     TEXT NOT NULL,
    date_bs     TEXT NOT NULL DEFAULT '',
    entry_type  TEXT NOT NULL,
    source_type TEXT NOT NULL,
    source_id   TEXT NOT NULL DEFAULT '',
    narration   TEXT NOT NULL DEFAULT '',
    is_reversal INTEGER NOT NULL DEFAULT 0,
    reversal_of TEXT NOT NULL DEFAULT '',
    reversed_by TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries(owner_id, date_ad);
  CREATE INDEX IF NOT EXISTS idx_journal_entries_source ON journal_entries(owner_id, source_type, source_id);

  CREATE TABLE IF NOT EXISTS journal_lines (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   TEXT NOT NULL,
    entry_id   TEXT NOT NULL,
    line_no    INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    debit      REAL NOT NULL DEFAULT 0,
    credit     REAL NOT NULL DEFAULT 0,
    party_type TEXT NOT NULL DEFAULT '',
    party_id   TEXT NOT NULL DEFAULT '',
    narration  TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (owner_id, entry_id) REFERENCES journal_entries(owner_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(owner_id, entry_id);
  CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(owner_id, account_id);

  CREATE TABLE IF NOT EXISTS payments (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    party_type  TEXT NOT NULL DEFAULT '',
    party_id    TEXT NOT NULL DEFAULT '',
    date_ad     TEXT NOT NULL,
    date_bs     TEXT NOT NULL DEFAULT '',
    amount      REAL NOT NULL,
    mode        TEXT NOT NULL DEFAULT 'Cash',
    account_id  TEXT NOT NULL DEFAULT '',
    reference   TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT '',
    source_id   TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(owner_id, date_ad);

  CREATE TABLE IF NOT EXISTS stock_moves (
    id            TEXT PRIMARY KEY,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id    TEXT NOT NULL,
    date_ad       TEXT NOT NULL,
    date_bs       TEXT NOT NULL DEFAULT '',
    direction     TEXT NOT NULL,
    qty           REAL NOT NULL,
    unit_cost     REAL NOT NULL DEFAULT 0,
    value         REAL NOT NULL DEFAULT 0,
    source_type   TEXT NOT NULL,
    source_id     TEXT NOT NULL DEFAULT '',
    balance_qty   REAL NOT NULL DEFAULT 0,
    balance_value REAL NOT NULL DEFAULT 0,
    narration     TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stock_moves_product ON stock_moves(owner_id, product_id);
  CREATE INDEX IF NOT EXISTS idx_stock_moves_source ON stock_moves(owner_id, source_type, source_id);

  CREATE TABLE IF NOT EXISTS ledger_state (
    owner_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    backfilled_at TEXT NOT NULL
  );

  -- ---- Phase 3: VAT returns (credit/debit notes), TDS config & tax payments ----

  CREATE TABLE IF NOT EXISTS credit_notes (
    id                  TEXT NOT NULL,
    owner_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    note_no             TEXT NOT NULL,
    date                TEXT NOT NULL,
    date_bs             TEXT NOT NULL DEFAULT '',
    sale_id             TEXT NOT NULL,
    original_invoice_no TEXT NOT NULL DEFAULT '',
    customer_name       TEXT NOT NULL,
    product_id          TEXT NOT NULL DEFAULT '',
    sku                 TEXT NOT NULL DEFAULT '',
    product_name        TEXT NOT NULL DEFAULT '',
    qty                 REAL NOT NULL,
    tax_treatment       TEXT NOT NULL DEFAULT 'taxable',
    vat_rate            REAL NOT NULL DEFAULT 0,
    taxable_amount      REAL NOT NULL DEFAULT 0,
    vat_amount          REAL NOT NULL DEFAULT 0,
    total_amount        REAL NOT NULL DEFAULT 0,
    cogs_amount         REAL NOT NULL DEFAULT 0,
    reason              TEXT NOT NULL DEFAULT '',
    refund_amount       REAL NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_credit_notes_sale ON credit_notes(owner_id, sale_id);
  CREATE INDEX IF NOT EXISTS idx_credit_notes_date ON credit_notes(owner_id, date);

  CREATE TABLE IF NOT EXISTS debit_notes (
    id                    TEXT NOT NULL,
    owner_id              TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    note_no               TEXT NOT NULL,
    date                  TEXT NOT NULL,
    date_bs               TEXT NOT NULL DEFAULT '',
    purchase_id           TEXT NOT NULL,
    original_po_no        TEXT NOT NULL DEFAULT '',
    supplier_name         TEXT NOT NULL,
    product_id            TEXT NOT NULL DEFAULT '',
    sku                   TEXT NOT NULL DEFAULT '',
    product_name          TEXT NOT NULL DEFAULT '',
    qty                   REAL NOT NULL,
    tax_treatment         TEXT NOT NULL DEFAULT 'taxable',
    vat_rate              REAL NOT NULL DEFAULT 0,
    taxable_amount        REAL NOT NULL DEFAULT 0,
    vat_amount            REAL NOT NULL DEFAULT 0,
    total_amount          REAL NOT NULL DEFAULT 0,
    inventory_amount      REAL NOT NULL DEFAULT 0,
    input_credit_eligible INTEGER NOT NULL DEFAULT 1,
    reason                TEXT NOT NULL DEFAULT '',
    refund_amount         REAL NOT NULL DEFAULT 0,
    created_at            TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_debit_notes_purchase ON debit_notes(owner_id, purchase_id);
  CREATE INDEX IF NOT EXISTS idx_debit_notes_date ON debit_notes(owner_id, date);

  -- TDS sections: one row per (section, effective BS fiscal year). effective_fy = 0 is the
  -- base rule; a row with effective_fy = 2083 overrides it from FY 2083/84 onward.
  CREATE TABLE IF NOT EXISTS tds_sections (
    owner_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id               TEXT NOT NULL,
    label            TEXT NOT NULL,
    rate             REAL NOT NULL DEFAULT 0,
    payee_type       TEXT NOT NULL DEFAULT 'any',
    threshold_amount REAL NOT NULL DEFAULT 0,
    expense_category TEXT NOT NULL DEFAULT '',
    effective_fy     INTEGER NOT NULL DEFAULT 0,
    is_slab          INTEGER NOT NULL DEFAULT 0,
    is_active        INTEGER NOT NULL DEFAULT 1,
    is_system        INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    PRIMARY KEY (owner_id, id, effective_fy)
  );

  -- Progressive slabs for slab-based TDS sections (e.g. salary). to_amount = 0 means no upper limit.
  CREATE TABLE IF NOT EXISTS tds_slabs (
    owner_id     TEXT NOT NULL,
    section_id   TEXT NOT NULL,
    effective_fy INTEGER NOT NULL,
    slab_no      INTEGER NOT NULL,
    from_amount  REAL NOT NULL DEFAULT 0,
    to_amount    REAL NOT NULL DEFAULT 0,
    rate         REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, section_id, effective_fy, slab_no),
    FOREIGN KEY (owner_id, section_id, effective_fy)
      REFERENCES tds_sections(owner_id, id, effective_fy) ON DELETE CASCADE
  );

  -- Payments of VAT (Dr Output VAT) and TDS deposits (Dr TDS Payable) to the government.
  CREATE TABLE IF NOT EXISTS tax_payments (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    date_ad     TEXT NOT NULL,
    date_bs     TEXT NOT NULL DEFAULT '',
    amount      REAL NOT NULL,
    mode        TEXT NOT NULL DEFAULT 'Cash',
    account_id  TEXT NOT NULL DEFAULT '',
    reference   TEXT NOT NULL DEFAULT '',
    fiscal_year INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_tax_payments_date ON tax_payments(owner_id, date_ad);

  -- Phase 4: online storefront orders (public checkout -> admin confirm -> sale).
  CREATE TABLE IF NOT EXISTS store_orders (
    id             TEXT NOT NULL,
    owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_no       TEXT NOT NULL,
    customer_name  TEXT NOT NULL,
    phone          TEXT NOT NULL DEFAULT '',
    address        TEXT NOT NULL DEFAULT '',
    city           TEXT NOT NULL DEFAULT '',
    pan            TEXT NOT NULL DEFAULT '',
    notes          TEXT NOT NULL DEFAULT '',
    items_json     TEXT NOT NULL DEFAULT '[]',
    subtotal       REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    coupon_code    TEXT NOT NULL DEFAULT '',
    payment_ref    TEXT NOT NULL DEFAULT '',
    delivery_charge REAL NOT NULL DEFAULT 0,
    total_amount   REAL NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'cod',
    status         TEXT NOT NULL DEFAULT 'pending',
    sale_ids_json  TEXT NOT NULL DEFAULT '[]',
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_store_orders_created ON store_orders(owner_id, created_at);

  -- Phase 5: staff roles. The shop owner is implicit ('owner'); managers and
  -- cashiers are members of the owner's shop. pin_hash optionally holds the
  -- manager-approval PIN (also used for an owner self-row when set).
  CREATE TABLE IF NOT EXISTS shop_members (
    owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       TEXT NOT NULL DEFAULT 'cashier',
    pin_hash   TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_shop_members_user ON shop_members(user_id);

  -- Phase 5b: POS cash shifts (open/count/close per shop).
  CREATE TABLE IF NOT EXISTS pos_shifts (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    opened_by     TEXT NOT NULL DEFAULT '',
    opening_cash  REAL NOT NULL DEFAULT 0,
    expected_cash REAL,
    counted_cash  REAL,
    status        TEXT NOT NULL DEFAULT 'open',
    opened_at     TEXT NOT NULL,
    closed_at     TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_pos_shifts_open ON pos_shifts(owner_id, status);

  -- Phase 5d: batch / expiry tracking per product (stock-in via batch entry,
  -- sales consume earliest-expiry batches first).
  CREATE TABLE IF NOT EXISTS product_batches (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id  TEXT NOT NULL,
    batch_no    TEXT NOT NULL DEFAULT '',
    expiry_date TEXT NOT NULL DEFAULT '',
    qty_on_hand REAL NOT NULL DEFAULT 0,
    unit_cost   REAL NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_product_batches_product ON product_batches(owner_id, product_id, expiry_date);

  -- Phase 5f: storefront coupons (percent/fixed, min subtotal, expiry).
  CREATE TABLE IF NOT EXISTS store_coupons (
    id             TEXT NOT NULL,
    owner_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code           TEXT NOT NULL,
    discount_type  TEXT NOT NULL DEFAULT 'percent',
    discount_value REAL NOT NULL DEFAULT 0,
    min_subtotal   REAL NOT NULL DEFAULT 0,
    active         INTEGER NOT NULL DEFAULT 1,
    expires_date   TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_store_coupons_code ON store_coupons(owner_id, code);

  -- Phase 5g: estimates/quotations (convert -> sales), named money accounts
  -- (Cash/Bank/Wallet sub-ledgers) and their payment/transfer movements.
  CREATE TABLE IF NOT EXISTS estimates (
    id              TEXT NOT NULL,
    owner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    estimate_no     TEXT NOT NULL,
    date_ad         TEXT NOT NULL,
    date_bs         TEXT NOT NULL DEFAULT '',
    customer_name   TEXT NOT NULL DEFAULT '',
    customer_phone  TEXT NOT NULL DEFAULT '',
    valid_until     TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'Open',
    subtotal        REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    tax_amount      REAL NOT NULL DEFAULT 0,
    total_amount    REAL NOT NULL DEFAULT 0,
    notes           TEXT NOT NULL DEFAULT '',
    sale_ids_json   TEXT NOT NULL DEFAULT '[]',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_estimates_date ON estimates(owner_id, date_ad);

  CREATE TABLE IF NOT EXISTS estimate_items (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    estimate_id TEXT NOT NULL,
    product_id  TEXT NOT NULL DEFAULT '',
    sku         TEXT NOT NULL DEFAULT '',
    product_name TEXT NOT NULL DEFAULT '',
    qty         REAL NOT NULL DEFAULT 0,
    unit_price  REAL NOT NULL DEFAULT 0,
    discount    REAL NOT NULL DEFAULT 0,
    line_total  REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_estimate_items_est ON estimate_items(owner_id, estimate_id);

  CREATE TABLE IF NOT EXISTS delivery_challans (
    id              TEXT NOT NULL,
    owner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    challan_no      TEXT NOT NULL DEFAULT '',
    date_ad         TEXT NOT NULL DEFAULT '',
    date_bs         TEXT NOT NULL DEFAULT '',
    customer_id     TEXT NOT NULL DEFAULT '',
    customer_name   TEXT NOT NULL DEFAULT '',
    delivery_address TEXT NOT NULL DEFAULT '',
    discount        REAL NOT NULL DEFAULT 0,
    tax_amount      REAL NOT NULL DEFAULT 0,
    total_amount    REAL NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'Draft',
    invoiced_no     TEXT NOT NULL DEFAULT '',
    notes           TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_delivery_challans_date ON delivery_challans(owner_id, date_ad);
  CREATE INDEX IF NOT EXISTS idx_delivery_challans_status ON delivery_challans(owner_id, status);

  CREATE TABLE IF NOT EXISTS delivery_challan_items (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    challan_id    TEXT NOT NULL,
    product_id    TEXT NOT NULL DEFAULT '',
    sku           TEXT NOT NULL DEFAULT '',
    product_name  TEXT NOT NULL DEFAULT '',
    qty           REAL NOT NULL DEFAULT 0,
    unit          TEXT NOT NULL DEFAULT '',
    unit_price    REAL NOT NULL DEFAULT 0,
    unit_cost     REAL NOT NULL DEFAULT 0,
    discount      REAL NOT NULL DEFAULT 0,
    line_total    REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_delivery_challan_items_challan ON delivery_challan_items(owner_id, challan_id);

  CREATE TABLE IF NOT EXISTS cheques (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cheque_no     TEXT NOT NULL DEFAULT '',
    direction     TEXT NOT NULL DEFAULT 'Received',
    bank_name     TEXT NOT NULL DEFAULT '',
    issue_date    TEXT NOT NULL DEFAULT '',
    cheque_date   TEXT NOT NULL DEFAULT '',
    party_type    TEXT NOT NULL DEFAULT 'Other',
    party_id      TEXT NOT NULL DEFAULT '',
    party_name    TEXT NOT NULL DEFAULT '',
    amount        REAL NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'Pending',
    account_id    TEXT NOT NULL DEFAULT '',
    account_name  TEXT NOT NULL DEFAULT '',
    ref_no        TEXT NOT NULL DEFAULT '',
    cleared_date  TEXT NOT NULL DEFAULT '',
    notes         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_cheques_date ON cheques(owner_id, cheque_date);
  CREATE INDEX IF NOT EXISTS idx_cheques_status ON cheques(owner_id, status);

  CREATE TABLE IF NOT EXISTS deposits (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    party_type    TEXT NOT NULL DEFAULT 'Other',
    party_id      TEXT NOT NULL DEFAULT '',
    party_name    TEXT NOT NULL DEFAULT '',
    amount        REAL NOT NULL DEFAULT 0,
    date_ad       TEXT NOT NULL DEFAULT '',
    date_bs       TEXT NOT NULL DEFAULT '',
    kind          TEXT NOT NULL DEFAULT 'Advance',
    notes         TEXT NOT NULL DEFAULT '',
    account_id    TEXT NOT NULL DEFAULT '',
    account_name  TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'Active',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_deposits_date ON deposits(owner_id, date_ad);

  CREATE TABLE IF NOT EXISTS recurring_invoices (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    template_name TEXT NOT NULL DEFAULT '',
    customer_id   TEXT NOT NULL DEFAULT '',
    customer_name TEXT NOT NULL DEFAULT '',
    items_json    TEXT NOT NULL DEFAULT '[]',
    discount      REAL NOT NULL DEFAULT 0,
    tax_rate      REAL NOT NULL DEFAULT 0,
    tax_amount    REAL NOT NULL DEFAULT 0,
    total_amount  REAL NOT NULL DEFAULT 0,
    day_mode      TEXT NOT NULL DEFAULT 'number',
    day_of_month  INTEGER NOT NULL DEFAULT 1,
    next_run_date TEXT NOT NULL DEFAULT '',
    last_run_date TEXT NOT NULL DEFAULT '',
    active        INTEGER NOT NULL DEFAULT 1,
    notes         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_recurring_next ON recurring_invoices(owner_id, next_run_date);

  CREATE TABLE IF NOT EXISTS audit_log (
    id            TEXT NOT NULL,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action        TEXT NOT NULL DEFAULT '',
    entity_type   TEXT NOT NULL DEFAULT '',
    ref_no        TEXT NOT NULL DEFAULT '',
    summary       TEXT NOT NULL DEFAULT '',
    actor_role    TEXT NOT NULL DEFAULT '',
    amount        REAL NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_audit_log_date ON audit_log(owner_id, created_at);

  CREATE TABLE IF NOT EXISTS integration_settings (
    owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    ekmessage_api_key TEXT NOT NULL DEFAULT '',
    ekmessage_sender_id TEXT NOT NULL DEFAULT '',
    ekmessage_whatsapp INTEGER NOT NULL DEFAULT 0,
    email_provider TEXT NOT NULL DEFAULT 'none',
    smtp_host TEXT NOT NULL DEFAULT '',
    smtp_port INTEGER NOT NULL DEFAULT 587,
    smtp_username TEXT NOT NULL DEFAULT '',
    smtp_password TEXT NOT NULL DEFAULT '',
    smtp_from_name TEXT NOT NULL DEFAULT '',
    smtp_from_email TEXT NOT NULL DEFAULT '',
    webhook_url TEXT NOT NULL DEFAULT '',
    webhook_secret TEXT NOT NULL DEFAULT '',
    api_public_enabled INTEGER NOT NULL DEFAULT 0,
    api_public_token TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS money_accounts (
    id              TEXT NOT NULL,
    owner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    kind            TEXT NOT NULL DEFAULT 'cash',
    opening_balance REAL NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE IF NOT EXISTS money_movements (
    id              TEXT NOT NULL,
    owner_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL,
    account_id      TEXT NOT NULL DEFAULT '',
    counter_account_id TEXT NOT NULL DEFAULT '',
    amount          REAL NOT NULL DEFAULT 0,
    date_ad         TEXT NOT NULL DEFAULT '',
    party_name      TEXT NOT NULL DEFAULT '',
    sale_id         TEXT NOT NULL DEFAULT '',
    purchase_id     TEXT NOT NULL DEFAULT '',
    reference       TEXT NOT NULL DEFAULT '',
    notes           TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_money_movements_date ON money_movements(owner_id, date_ad);
`);

// ---- Idempotent migrations for databases created before Phase 1 (Nepal compliance) ----

function tableColumns(table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

function addColumnIfMissing(table: string, column: string, definition: string): void {
  if (!tableColumns(table).has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

addColumnIfMissing('shops', 'pan', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'vat_registered', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('shops', 'address', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'vat_return_frequency', "TEXT NOT NULL DEFAULT 'monthly'");
addColumnIfMissing('shops', 'price_includes_vat', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('shops', 'invoice_prefix', "TEXT NOT NULL DEFAULT 'INV'");

addColumnIfMissing('products', 'tax_treatment', "TEXT NOT NULL DEFAULT 'taxable'");
addColumnIfMissing('products', 'vat_rate', 'REAL');
addColumnIfMissing('products', 'image_url', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('products', 'wholesale_price', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('products', 'mrp_price', 'REAL NOT NULL DEFAULT 0');

addColumnIfMissing('sales', 'date_bs', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('sales', 'buyer_pan', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('sales', 'buyer_address', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('purchases', 'date_bs', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('expenses', 'date_bs', "TEXT NOT NULL DEFAULT ''");

addColumnIfMissing('customers', 'pan', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('customers', 'address', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('customers', 'is_vat_registered', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('suppliers', 'pan', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('suppliers', 'address', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('suppliers', 'is_vat_registered', 'INTEGER NOT NULL DEFAULT 0');

addColumnIfMissing('shops', 'store_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('shops', 'store_slug', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('audit_log', 'before_json', "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing('audit_log', 'after_json', "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing('audit_log', 'reversible', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('audit_log', 'reverted_at', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'custom_domain', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'fiscal_year_start_month', 'INTEGER NOT NULL DEFAULT 4');
addColumnIfMissing('shops', 'frontpage_json', "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing('shops', 'frontpage_draft_json', "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing('products', 'is_featured', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('shops', 'phone', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'web_price_tier', "TEXT NOT NULL DEFAULT 'retail'");
addColumnIfMissing('products', 'show_online', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('store_orders', 'payment_ref', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('bill_templates', 'qr_label', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('bill_templates', 'qr_payment_id', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('store_orders', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('store_orders', 'coupon_code', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'plan_status', "TEXT NOT NULL DEFAULT 'active'");
addColumnIfMissing('shops', 'trial_ends_at', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('shops', 'subscription_ends_at', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('bill_templates', 'show_buyer_pan', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('bill_templates', 'show_amount_in_words', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('bill_templates', 'show_bs_date', 'INTEGER NOT NULL DEFAULT 1');

// ---- Phase 2 migrations (double-entry) ----
addColumnIfMissing('shops', 'account_mappings', "TEXT NOT NULL DEFAULT '{}'");
addColumnIfMissing('sales', 'paid_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('sales', 'due_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('purchases', 'paid_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('purchases', 'due_amount', 'REAL NOT NULL DEFAULT 0');

// ---- Phase 3 migrations (VAT-inclusive/exclusive math, purchase VAT, returns, TDS) ----
addColumnIfMissing('sales', 'taxable_amount', 'REAL');
addColumnIfMissing('sales', 'tax_treatment', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('sales', 'vat_rate', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('sales', 'vat_inclusive', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('sales', 'credited_amount', 'REAL NOT NULL DEFAULT 0');

addColumnIfMissing('purchases', 'supplier_pan', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('purchases', 'supplier_invoice_no', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('purchases', 'supplier_invoice_date', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('purchases', 'taxable_amount', 'REAL');
addColumnIfMissing('purchases', 'tax_treatment', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('purchases', 'vat_rate', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('purchases', 'vat_inclusive', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('purchases', 'vat_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('purchases', 'input_credit_eligible', 'INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('purchases', 'debited_amount', 'REAL NOT NULL DEFAULT 0');

addColumnIfMissing('expenses', 'tds_section', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('expenses', 'tds_rate', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('expenses', 'tds_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('expenses', 'vendor_name', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('expenses', 'vendor_pan', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('expenses', 'vendor_invoice_no', "TEXT NOT NULL DEFAULT ''");

// Backfill derived taxable values for rows written before Phase 3.
db.exec('UPDATE sales SET taxable_amount = MAX(0, ROUND(total_amount - tax_amount, 2)) WHERE taxable_amount IS NULL');
db.exec('UPDATE purchases SET taxable_amount = MAX(0, ROUND(total_cost - vat_amount, 2)) WHERE taxable_amount IS NULL');

// Backfill BS dates for rows written before the date_bs columns existed.
for (const table of ['sales', 'purchases', 'expenses']) {
  const missing = db
    .prepare(`SELECT owner_id, id, date FROM ${table} WHERE date_bs = '' OR date_bs IS NULL`)
    .all() as unknown as { owner_id: string; id: string; date: string }[];
  const upd = db.prepare(`UPDATE ${table} SET date_bs = ? WHERE owner_id = ? AND id = ?`);
  for (const r of missing) {
    const bs = adToBs(r.date);
    if (bs) upd.run(bs, r.owner_id, r.id);
  }
}

// Pre-Phase-1 default VAT rate was 8%; move shops still on that old default to Nepal VAT 13%.
db.exec('UPDATE shops SET tax_rate = 13 WHERE tax_rate = 8');

db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase1_nepal_compliance', ?)").run(
  new Date().toISOString()
);
// Actual per-shop opening-balance backfill runs lazily in accountingRepo.ensureLedgerReady().
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase2_double_entry', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase3_vat_tds', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase4_storefront', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase5_roles', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase5b_pos_shifts', ?)").run(
  new Date().toISOString()
);
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_shops_store_slug ON shops(store_slug) WHERE store_slug != ''");
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase5c_saas_subscription', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase5d_batches', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase6_challans', ?)").run(
  new Date().toISOString()
);

// ---- Karobar UI parity migrations: deposits fields + SaaS admin tables ----
addColumnIfMissing('deposits', 'ref_no', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('deposits', 'applied_amount', 'REAL NOT NULL DEFAULT 0');
addColumnIfMissing('deposits', 'payment_method', "TEXT NOT NULL DEFAULT 'Cash'");

db.exec(`
  CREATE TABLE IF NOT EXISTS saas_payments (
    id             TEXT PRIMARY KEY,
    tenant_id      TEXT NOT NULL,
    shop_name      TEXT NOT NULL DEFAULT '',
    ref_no         TEXT NOT NULL DEFAULT '',
    date           TEXT NOT NULL DEFAULT '',
    plan           TEXT NOT NULL DEFAULT 'Starter',
    months         INTEGER NOT NULL DEFAULT 1,
    amount         REAL NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'Cash',
    status         TEXT NOT NULL DEFAULT 'Paid',
    notes          TEXT NOT NULL DEFAULT '',
    recorded_by    TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_saas_payments_date ON saas_payments(date);

  CREATE TABLE IF NOT EXISTS saas_admins (
    id         TEXT PRIMARY KEY,
    email      TEXT NOT NULL DEFAULT '',
    added_by   TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS saas_tenant_overrides (
    tenant_id             TEXT PRIMARY KEY,
    plan                  TEXT NOT NULL DEFAULT '',
    status                TEXT NOT NULL DEFAULT '',
    monthly_fee           REAL,
    expires_at            TEXT NOT NULL DEFAULT '',
    feature_storefront    INTEGER,
    feature_whatsapp      INTEGER,
    feature_offline_pos   INTEGER,
    feature_barcode_print INTEGER,
    notes                 TEXT NOT NULL DEFAULT '',
    updated_at            TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tds_entries (
    id          TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ref_no      TEXT NOT NULL DEFAULT '',
    date        TEXT NOT NULL DEFAULT '',
    period_bs   TEXT NOT NULL DEFAULT '',
    payee_name  TEXT NOT NULL DEFAULT '',
    payee_pan   TEXT NOT NULL DEFAULT '',
    category    TEXT NOT NULL DEFAULT 'Other',
    base_amount REAL NOT NULL DEFAULT 0,
    tds_rate    REAL NOT NULL DEFAULT 0,
    tds_amount  REAL NOT NULL DEFAULT 0,
    notes       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS tax_filings (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period_bs TEXT NOT NULL,
    tax_type TEXT NOT NULL,
    due_date_ad TEXT NOT NULL DEFAULT '',
    filed_at TEXT NOT NULL DEFAULT '',
    filed_by TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (owner_id, period_bs, tax_type)
  );
`);

db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase7_karobar_parity', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase8_integrations_deep_settings', ?)").run(
  new Date().toISOString()
);
db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase9_bugfixes', ?)").run(
  new Date().toISOString()
);
db.exec(`
  CREATE TABLE IF NOT EXISTS fiscal_year_locks (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fiscal_year INTEGER NOT NULL,
    locked_at TEXT NOT NULL,
    locked_by TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (owner_id, fiscal_year)
  );
`);

db.prepare("INSERT OR IGNORE INTO migrations (name, applied_at) VALUES ('phase10_tax_filing_calendar', ?)").run(
  new Date().toISOString()
);

export function nowIso(): string {
  return new Date().toISOString();
}

let txDepth = 0;

/**
 * Runs `fn` inside a BEGIN IMMEDIATE transaction; rolls back on any thrown error.
 * Re-entrant: nested calls join the enclosing transaction instead of starting a new one.
 */
export function withTx<T>(fn: () => T): T {
  if (txDepth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  txDepth++;
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (rollbackErr) {
      console.error('[db] ROLLBACK_FAILED', rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr));
    }
    throw err;
  } finally {
    txDepth--;
  }
}
