# Authentication and user management

All API paths are prefixed with `/api`. Requests and responses use JSON unless
refreshing a session, which also uses the `sfhRefreshToken` HttpOnly cookie.
Responses have the form `{ statusCode, status, message, data? }`.

## Initial admin and database setup

Configure PostgreSQL with `DATABASE_URL` or `DB_HOST`, `DB_PORT`, `DB_NAME`,
`DB_USER`, and `DB_PASSWORD`. To keep local and production settings in one `.env`,
set `DB_ENV=local` or `DB_ENV=production` and provide profile-specific values:
`LOCAL_DB_HOST`, `LOCAL_DB_PORT`, `LOCAL_DB_NAME`, `LOCAL_DB_SCHEMA`,
`LOCAL_DB_USER`, `LOCAL_DB_PASSWORD`, and `LOCAL_DB_SSL`, or the equivalent
`PRODUCTION_DB_*` variables. The selected profile can instead use
`LOCAL_DATABASE_URL` or `PRODUCTION_DATABASE_URL`. `DB_ENV` defaults to the
legacy `DB_*`/`DATABASE_URL` settings; `DB_ENV=production` also accepts those
legacy names when no production-prefixed settings are supplied.
`DB_SCHEMA` defaults to `public`; migrations run through
`seeders/applyOneMigration.js` are applied to the selected profile's schema. Set
the selected profile's `*_DB_SSL=true` when the database requires TLS. On
Render, set `PRODUCTION_DATABASE_URL` to the PostgreSQL internal connection
URL and set `PRODUCTION_DB_SCHEMA=sfh` if using the `sfh` schema. Production
startup applies pending numbered SQL migrations in order and records them in
`schema_migrations`; the initial migration creates the users table for a fresh
schema, and automatic Sequelize sync remains reserved for local development.
For an existing database whose migrations were applied before
tracking was introduced, verify that it reflects every migration through
version 026, then initialize its history once with
`npm run migrate:baseline -- 026`. During this baseline, missing menu/cash-drawer
tables are repaired by migrations 006, 007, and 015; other missing schema
changes are not applied. Do not baseline a new or partially migrated database.
`JWT_ACCESS_SECRET` (at least 32 characters;
`JWT_SECRET` is also accepted). Set `JWT_ACCESS_EXPIRES_IN=8h` for an 8-hour
access token; this setting controls JWT signing and the login/refresh response
and defaults to `8h`. `JWT_ACCESS_TTL` is accepted as a compatibility fallback.
Optionally set a distinct `JWT_REFRESH_SECRET`
(at least 32 characters) and `JWT_REFRESH_DAYS` (1-365; default 30). To
initialize an admin, set `ADMIN_FIRST_NAME`, `ADMIN_LAST_NAME`, `ADMIN_EMAIL`,
and `ADMIN_PASSWORD` (6-18 characters), then run:

```sh
npm run seed:admin
```

### Non-production test fixtures

For an explicitly confirmed, disposable test database, add a connected set of
QA users, stock, recipes, and production history. The seed is additive, runs in
a transaction, and refuses to run in production or when this fixture namespace
already exists. It does not create intentionally invalid database rows; use the
API validation endpoints for negative request cases.

In PowerShell:

```powershell
$env:SEED_TEST_DATA_CONFIRM = 'I_CONFIRM_NON_PRODUCTION'
npm run seed:test-data
Remove-Item Env:SEED_TEST_DATA_CONFIRM
```

The command inserts 50 users, 50 stock categories, 53 stock items, 203 stock
movements, 50 menu items, 50 recipes, 50 recipe versions, 50 recipe ingredients,
100 production records, 100 production ingredients, 100 production cost
details, 50 cancellations, and 50 recoveries. It prints a generated QA admin
login for testing the APIs and frontend. Do not run this command against a
production database.

For an existing database, apply `migrations/001_user_registration_identifiers.sql`,
`migrations/002_authentication_user_management.sql`, and
`migrations/003_user_first_last_name.sql` before using the new authentication
endpoints. Migration 003 splits existing `name` values at the first whitespace;
review one-word names after migration. The migration runner applies migrations to `DB_SCHEMA`. Resolve
existing email addresses that differ only by case and phone numbers that differ
only by formatting before applying the unique indexes. Fresh databases receive
their tables from Sequelize sync and the role/permission defaults at startup.

Email verification and password recovery require SMTP configuration:
`SMTP_HOST`, `SMTP_PORT` (defaults to 587), and `EMAIL_FROM`; provide both
`SMTP_USER` and `SMTP_PASSWORD` when authentication is required. Set
`SMTP_SECURE=true` for implicit TLS. Email delivery is optional at registration
time, but verification and recovery require a configured mail service.

## Registration and login

Registration accepts `firstName`, `lastName`, `password`, and at least one of
`email` or `phoneNumber`. Emails are trimmed and lower-cased; phone numbers are
stored as digits. Passwords must be 6-18 characters. Public registration
creates customers only. Creating Admin, Manager, Employee, or legacy Cashier
accounts requires an authenticated Admin.

Login accepts `identifier` (email or phone number), or `email` / `phoneNumber`,
and `password`. A successful response contains the sanitized user, role,
permissions, and access token. The refresh token is only set in an HttpOnly
cookie, and is rotated on refresh. Send the access token as
`Authorization: Bearer <accessToken>`.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | Public customer; Admin for privileged roles | Unified registration |
| POST | `/api/auth/customer/register` | Public | Legacy customer registration |
| POST | `/api/auth/login` | Public | Login for any role |
| POST | `/api/auth/customer/login` | Public | Customer-only login |
| POST | `/api/auth/admin/login` | Public | Admin-only login |
| POST | `/api/auth/staff/login` | Public | Manager, Cashier, or Employee login |
| POST | `/api/auth/refresh` | Refresh cookie or request token | Rotate refresh token |
| POST | `/api/auth/logout` | Same-origin; refresh cookie or signed access token | Revoke this session and clear refresh cookie |
| POST | `/api/auth/logout-all` | Authenticated | Revoke all sessions |
| GET | `/api/auth/me` | Authenticated | Get current user and permissions |
| PATCH / PUT | `/api/auth/profile` | Authenticated | Update firstName, lastName, email, or phone |
| POST | `/api/auth/change-password` | Authenticated | Change password and revoke sessions |
| POST | `/api/auth/forgot-password` | Public | Email a one-time reset code |
| POST | `/api/auth/verify-reset-token` | Public | Verify reset code |
| POST | `/api/auth/reset-password` | Public | Reset password with verified code |
| POST | `/api/auth/verify-email` | Public | Verify email using emailed token |
| POST | `/api/auth/resend-email-verification` | Authenticated | Resend verification email |

Phone OTP sign-in is not enabled, so there is no phone-verification endpoint.
Account status must be `active` to authenticate; inactive and blocked accounts
are rejected.

## Branch management

Branch routes require an authenticated user. Admins can create, edit, list, and
delete branches; staff can read only their assigned branch. Send
`X-Branch-Id: <uuid>` with stock, menu, recipe, production, and staff requests
to select a branch. If omitted, Admin requests use the Main Branch; non-admin
users are always restricted to their assigned branch. Existing data is assigned
to Main Branch by migration 027. Branches are hard-deleted only when they have
no dependent records, and at least one branch must remain.
Production startup applies migration 027 automatically. For a local database
with migration history already baselined through 026, run
`npm run migrate:027`; for older existing databases, baseline only after
verifying their schema through migration 026. A new sync-managed local database
can create its first branch from the Branch management screen.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/api/admin/branches` | Authenticated Admin or staff | List available branches |
| POST | `/api/admin/branches` | Admin | Create a branch |
| PATCH | `/api/admin/branches/:branchId` | Admin | Update branch details |
| DELETE | `/api/admin/branches/:branchId` | Admin | Delete an empty branch |

Create and update accept `name`, `code`, `address`, `phone`, and `email`.
`name` and `code` are required on create; codes are case-insensitive and allow
letters, digits, underscores, and hyphens. Deletion returns HTTP 409 with
`BRANCH_HAS_DEPENDENCIES` when branch-owned stock balances, stock history, menu,
recipe, production, or staff records remain. Empty local copies of shared stock
items are removed when an otherwise empty branch is deleted.

## Stock management

Stock routes require an Admin bearer access token and branch context. Apply
`migrations/004_stock_management.sql` and then
`migrations/005_stock_categories_and_cost_history.sql` before deploying. Existing databases
that were created without the stock-item `sku` column should also apply
`migrations/013_stock_item_sku.sql`. Items are archived
instead of deleted so movement history remains available. Quantities support
up to three decimal places; costs support up to two.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/stock/summary` | Active item, low-stock, out-of-stock, daily-usage, and stock-value totals |
| GET / POST | `/api/admin/stock/categories` | List or create categories |
| GET / PATCH / DELETE | `/api/admin/stock/categories/:categoryId` | Read, update, or delete an unused category |
| GET / POST | `/api/admin/stock/items` | Search/paginate items or create an item |
| GET / PATCH / DELETE | `/api/admin/stock/items/:itemId` | Read, update, or archive an item |
| PATCH | `/api/admin/stock/items/:itemId/restore` | Restore an archived item |
| POST | `/api/admin/stock/items/:itemId/movements` | Receive (`in`), issue (`out`), or count (`count`) stock |
| GET | `/api/admin/stock/movements` | Paginated stock movement history |
| GET | `/api/admin/stock/transfer-destination-items?branchId=:branchId&q=:query` | Search active stock items in a destination branch |
| POST | `/api/admin/stock/items/:itemId/transfer` | Transfer stock to another branch |

Apply `migrations/021_stock_category_code.sql` after the other stock migrations.
Stock category codes are generated by PostgreSQL in the `CAT-000001` format and
returned as `categoryCode` by category create, list, and get responses. They are
server-managed and must not be sent in create or update requests.

Apply `migrations/022_stock_item_fields.sql` after the stock category migrations.
Stock item codes are generated as `ITM-000001` and returned as `itemCode`;
`imageUrl`, `expiryDate`, and `displayOrder` can be set when creating or updating
stock items. Items are listed by display order, then name.

Apply `migrations/023_stock_category_ordering.sql` to enforce positive unique
category display orders. When omitted on create, the service assigns the lowest
available positive order; explicit positions are preserved and conflicts are
shifted transactionally. Updates shift affected categories, and deletion
compacts the remaining category orders.

Apply `migrations/041_shared_stock_categories.sql` to make stock categories
shared across branches.
Apply `migrations/043_shared_stock_item_catalog.sql` after the preceding stock
migrations. Stock item definitions (item code, name, SKU, category, unit, image,
and display order) are shared across branches. Creating an item makes it
available in every branch; each branch starts with its own zero-balance stock
record. Quantities, reorder levels, costs, expiry dates, active status, and
movements remain branch-specific. Updating shared item fields in any branch
updates the item definition across branches. New branches receive the existing
shared items with zero balances.

If the shared menu category table is missing, apply
`migrations/044_restore_missing_menu_categories.sql` to recreate it and recover
category names and item links from existing menu items.

Create categories before assigning items. Category names are unique without
regard to case, and categories with assigned items cannot be deleted. Item
creation sets its weighted-average unit cost to zero; cost is computed from
receipts, not edited directly.

Receipt requests use
`{ "type": "in", "quantity": 10, "totalCost": 600, "reason": "Supplier delivery" }`.
`totalCost` is the purchase cost for the entire received quantity; this example
records a weighted-average unit cost of 60. Existing API clients may continue
to send `unitCost` instead, which is interpreted as the price per stock unit.
Provide exactly one of `totalCost` or `unitCost` for an `in` movement. Issue and
count requests use `type`, `quantity`, and `reason`; for `count`, `quantity` is
the new counted balance. Stock cannot be issued below zero, and every movement
records the before/after balance and acting user. The current stock value uses
on-hand quantity multiplied by weighted average cost. Daily usage counts
distinct items issued today and reports each item's total issued quantity; the
business day uses `STOCK_TIME_ZONE`, defaulting to `Asia/Kolkata`.

Inter-branch transfers are Admin-only and use the selected branch as the source.
They require `migrations/006_recipe_production.sql` for stock-movement references.
The request body is `{ "destinationBranchId": "...", "destinationStockItemId": "...", "quantity": 5 }`.
Source and destination items must use the same unit. A successful transfer updates
both balances in one transaction and writes linked outgoing/incoming movements
with `referenceType: "branch_transfer"`; transfers are not treated as stock purchases.

## Recipes and daily production

Menu, recipe, production, and staff records are scoped to the selected branch.

Apply `migrations/006_recipe_production.sql` after the stock migrations, then
`migrations/007_menu_categories.sql` to create menu categories and associate
existing menu items, `migrations/008_menu_item_price.sql` to add menu-item
pricing, and `migrations/009_daily_production_pos.sql` to enable daily
availability, POS sales, closing, and expenses. Apply
`migrations/010_drop_duplicate_user_indexes.sql` to remove duplicate
non-constraint indexes on user email and phone while retaining their unique
constraints. Apply `migrations/011_application_settings_and_split_payments.sql`
to initialize shared billing settings, sequential invoice numbering,
configurable charges, and split-payment snapshots. Migration 024 adds generated
menu category/item codes and menu item display ordering. The production startup
runner applies it automatically once earlier migrations are present in
`schema_migrations`; `npm run migrate:menu` remains
available for explicit, tracked application of migrations 006, 007, and 024.
Migration 025 adds nullable menu-category `imageUrl` support; production startup
applies it automatically after the previously recorded migrations.
Migration 026 repairs a missing `menu_items.price` column and its nonnegative
constraint; production startup applies it automatically as a forward fix.
For local development, use `npm run dev`, which watches `src` and `migrations`
and restarts the server when files change. Production
permissions are seeded at startup: Admins and Managers can maintain production,
close days, record expenses and read reports; Cashiers can read POS availability
and complete cashier-confirmed bills; Employees can read recipes, preview and
confirm production, update actual yield and read daily availability. All
endpoints require a bearer access token and the permission listed below.

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET / POST | `/api/admin/production/menu-categories` | `menu:read` / `menu:create` | Search, filter, sort, paginate, or create menu categories |
| GET / PUT / PATCH / DELETE | `/api/admin/production/menu-categories/:categoryId` | `menu:read` / `menu:update` | Read, update, or delete/deactivate a category |
| GET / POST | `/api/admin/production/menu-items` | `menu:read` / `menu:create` | List or create menu items |
| PATCH | `/api/admin/production/menu-items/:menuItemId` | `menu:update` | Update or activate/deactivate a menu item |
| GET | `/api/admin/production/stock-items` | `recipes:read` | List active stock items for recipe mapping |
| GET / POST | `/api/admin/production/recipes` | `recipes:read` / `recipes:create` | List or create recipes and their first version |
| GET | `/api/admin/production/recipes/:recipeId` | `recipes:read` | Read a recipe and its current version |
| POST | `/api/admin/production/recipes/:recipeId/versions` | `recipes:update` | Add a new immutable version |
| PATCH | `/api/admin/production/recipes/:recipeId/archive` | `recipes:archive` | Archive or restore a recipe (`isArchived` boolean) |
| POST | `/api/admin/production/preview` | `production:preview` | Preview scaled ingredients, availability, yield, and cost |
| GET / POST | `/api/admin/production/records` | `production:read` / `production:create` | List records or confirm a batch |
| GET | `/api/admin/production/records/:productionId` | `production:read` | Read a production record and ingredient snapshots |
| PATCH | `/api/admin/production/records/:productionId/yield` | `production:update` | Record actual plate yield |
| POST | `/api/admin/production/records/:productionId/cancel` | `production:cancel` | Cancel a batch and optionally recover unused ingredients |
| GET | `/api/admin/production/reports?from=YYYY-MM-DD&to=YYYY-MM-DD` | `production:reports:read` | Summarize production, menu item cost, and ingredient use |
| GET | `/api/admin/production/availability?productionDate=YYYY-MM-DD` | `production:pos:read` | Read date-specific produced, sold, and available plate counts |
| POST | `/api/admin/production/sales` | `production:pos:checkout` | Complete an idempotent cash/UPI/card/split sale against available plates |
| GET | `/api/admin/production/sales?from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=25&paymentStatus=all&search=` | Admin or Manager with `production:pos:read` | Search branch bill history |
| GET | `/api/admin/production/sales/:saleId` | Admin or Manager with `production:pos:read` | Read a bill and its correction audit history |
| POST | `/api/admin/production/sales/:saleId/corrections` | Manager | Submit a correction request for Admin review |
| GET | `/api/admin/production/sale-corrections?status=pending` | Admin | List correction requests |
| POST | `/api/admin/production/sale-corrections/:correctionId/decision` | Admin | Approve/edit or decline a Manager request |
| POST | `/api/admin/production/sales/:saleId/corrections/direct` | Admin | Make and audit a direct bill correction |
| POST | `/api/admin/production/sale-corrections/:correctionId/settle` | Admin | Record the payment adjustment; cash requires an open, confirmed drawer |
| POST | `/api/admin/production/close` | `production:close` | Close a production date and persist unsold plates and wastage cost |
| GET | `/api/admin/production/financial-reports?from=YYYY-MM-DD&to=YYYY-MM-DD` | `production:reports:read` | Production, sales, wastage, payment, expenses, gross/net profit and loss |
| GET | `/api/admin/settings` | `production:pos:read` | Read shared billing, payment, regional, and staff ID settings |
| PUT | `/api/admin/settings` | Admin | Update shared billing, payment, regional, and staff ID settings |

Apply `npm run migrate:037` before enabling bill history and corrections on an
existing database. Migration 037 adds order type persistence, immutable
correction snapshots, Admin notification links, and cash-drawer correction
transaction types. Item quantity changes and voids are blocked after the
production day is closed; cash refunds or collections must be entered against a
currently open and confirmed drawer rather than rewriting a closed session.

## Branch-wise daily expenses

Apply `npm run migrate:034` before deploying this workflow to an existing
database. The migration extends the existing operating-expense ledger and
backfills historical records as approved and paid; it does not create a second
expense ledger. Migration 032's daily-cost settings are retained for historical
compatibility, but recurring expenses are now entered manually and are not
automatically accrued.

Admins can select any branch or use `branchId=all` for consolidated reads.
Managers and Employees are restricted to their assigned branch. Expenses are
created as drafts when `intent=draft` is supplied, otherwise they are submitted
for Manager approval. Only an authorized Manager may approve or reject, and a
Manager cannot decide on their own submission. Admin overrides require a reason
and are recorded in approval history and audit logs. Payments are separate
transactions; credit is an expense method, not a payment tender. Receipts are
limited to 8 MiB and stored with their verified media type.

| Method | Path | Access / Permission | Purpose |
| --- | --- | --- | --- |
| GET / POST | `/api/admin/expenses` | `expenses:read` / `expenses:create` | List expenses or create a draft/submission |
| GET / PATCH | `/api/admin/expenses/:expenseId` | `expenses:read` / `expenses:create` | Read details or edit a draft |
| POST | `/api/admin/expenses/:expenseId/submit` | `expenses:create` | Submit a draft for Manager approval |
| POST | `/api/admin/expenses/:expenseId/approve` | Manager + `expenses:approve` | Approve a pending expense |
| POST | `/api/admin/expenses/:expenseId/reject` | Manager + `expenses:approve` | Reject a pending expense (reason required) |
| POST | `/api/admin/expenses/:expenseId/admin-override` | Admin + `expenses:override` | Override a decision with a required reason |
| POST | `/api/admin/expenses/:expenseId/payments` | Admin/Manager + `expenses:payments:manage` | Record a partial or final payment |
| POST | `/api/admin/expenses/:expenseId/payments/:paymentId/reverse` | Admin/Manager + `expenses:payments:manage` | Reverse a payment with a required reason |
| POST | `/api/admin/expenses/:expenseId/cancel` | Admin/Manager | Cancel an expense and reverse its payments |
| POST | `/api/admin/expenses/:expenseId/attachments` | `expenses:create` | Add a receipt |
| GET | `/api/admin/expenses/:expenseId/attachments/:attachmentId` | `expenses:read` | Download a receipt |
| GET | `/api/admin/expenses/:expenseId/audit` | `expenses:read` | Read expense audit history |
| GET | `/api/admin/expenses/categories` | `expenses:read` | List categories |
| POST | `/api/admin/expenses/categories` | Admin | Create a custom category |
| PATCH / DELETE | `/api/admin/expenses/categories/:categoryId` | Admin | Update/deactivate or delete an unused custom category |
| GET / POST | `/api/admin/expenses/vendors` | `expenses:read` / Admin or Manager | List or create branch vendors |
| PATCH | `/api/admin/expenses/vendors/:vendorId` | Admin or Manager | Update a branch vendor |
| GET | `/api/admin/expenses/dashboard` | `expenses:read` | Read branch-filtered dashboard metrics |
| GET | `/api/admin/expenses/reports` | `expenses:read` | Read daily, weekly, monthly, quarterly, half-yearly, yearly, category, employee, vendor, payment, pending, unpaid, audit, or Admin-only consolidated reports |
| GET | `/api/admin/expenses/settings` | `expenses:read` | Read branch limits and receipt rules |
| PUT | `/api/admin/expenses/settings/:branchId` | Admin + `expenses:settings:manage` | Configure branch expense limits and receipt threshold |

List and report endpoints accept branch/date/status/category/vendor/employee
filters where applicable. Expense lists are paginated (`page`, `limit`, `sort`,
`order`). Create and payment requests accept an optional UUID
`Idempotency-Key`. Approved expenses are immutable; corrections require
cancellation and a new record. The expense page exports spreadsheet-compatible
data and uses the browser print dialog for PDF output.

Financial-report purchase totals use recorded incoming stock movement costs;
closing balances use branch-scoped cash drawers. Existing installations should
apply `npm run migrate:030` before using branch closing balances. To remove the
retired staff profit-sharing and payment schema and data, apply
`npm run migrate:031`; this permanently removes those records.
Migration 032 introduced effective-dated daily branch expense settings. Those
settings are no longer accrued; use the manual expense workflow from migration
034 instead.

## Branch cash drawer management

Apply migrations 035 and 036 in order on databases that have not recorded them.
Migration 036 reuses `cash_drawers` as the one-per-branch/day session and adds
immutable cash transactions, opening/closing denomination counts, approval
records, and two-party handovers. It refuses to apply if duplicate branch/day
drawers exist; reconcile duplicates before retrying. The frontend module is
available at `/admin/cash-drawer`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/cash-drawer/recipients` | List active branch users and Admins eligible to receive cash |
| GET | `/api/admin/cash-drawer/session?businessDate=YYYY-MM-DD` | Read the selected branch's session, ledger, adjustments, and handovers |
| POST | `/api/admin/cash-drawer/open` | Admin/Manager records opening denominations and issues a float for receiver confirmation |
| POST | `/api/admin/cash-drawer/additional-float` | Issue additional cash for receiver confirmation |
| POST | `/api/admin/cash-drawer/:drawerId/adjustments` | Request a cash-in correction or withdrawal |
| POST | `/api/admin/cash-drawer/adjustments/:adjustmentId/decision` | Admin/Manager approves or rejects another user's adjustment |
| POST | `/api/admin/cash-drawer/:drawerId/close` | Submit closing denominations, return the opening float, and hand over sales cash |
| POST | `/api/admin/cash-drawer/handovers/:handoverId/confirm` | Designated receiver confirms receipt |
| POST | `/api/admin/cash-drawer/:drawerId/verify` | Admin verifies a fully handed-over closing session |
| GET | `/api/admin/cash-drawer/reports?from=YYYY-MM-DD&to=YYYY-MM-DD&allBranches=true` | Read daily or monthly session summaries; consolidated reports are Admin-only |

Cash POS checkouts record actual cash received and change given against the sale
in the same database transaction. If a bill has a ₹100 cash tender and the
customer gives ₹500, the drawer ledger records +₹500 received and −₹400 change,
leaving ₹100 net cash. Non-cash tenders do not affect the drawer. Cash POS
requires an open session whose opening float has been confirmed.

The configured policy requires a fresh cash issue each business date and
returns the full opening float at close (or all counted cash if a shortage
leaves less than the float). Sales cash is handed over separately. Each receiver
must confirm; Admin verification locks the final session. Submitted or verified
sessions cannot be edited or closed twice. Closing shortage/excess is retained
as a signed variance, while withdrawals and corrections require a separate
review and are not deleted from the audit trail.

## Branch investment recovery

Apply `npm run migrate:035` to create the branch investment settings and
collection ledger. Investment settings are scoped to the branch selected in
`X-Branch-Id`. Admins configure the total amount invested and the percentage
of positive daily net profit to recover:

| Method | Path | Purpose |
| --- | --- | --- |
| GET / PUT | `/api/admin/branch-investment/settings` | Read or update the selected branch's investment amount and recovery percentage |
| GET | `/api/admin/branch-investment/report?productionDate=YYYY-MM-DD&page=1&limit=20` | Read lifetime totals, selected-day eligibility, and paginated collection history |
| POST | `/api/admin/branch-investment/collections` | Confirm one recovery for a closed production date |

The collection body is `{ "productionDate": "YYYY-MM-DD" }`. The backend
calculates net profit from completed sales less confirmed production costs,
approved expenses, and configured daily rent, electricity, and maintenance
charges on active business dates; client-supplied amounts are not accepted.
Admin confirmation is allowed only after the branch production day is closed.
Recovery is limited to the configured percentage and the pending investment balance, and a unique
branch/date constraint prevents duplicate collections. Loss or zero-profit days
cannot be collected. The history stores the profit, rate, calculated amount,
collected amount, remaining balance, and confirming Admin.

Menu categories are ordered by `display_order` ascending by default. List queries
accept `page`, `limit` (1-100), `q`, `status=all|active|inactive`,
`sort=displayOrder|name|createdAt`, and `order=asc|desc`. Category names are
unique without regard to case. If `displayOrder` is omitted on create, PostgreSQL
assigns the next order value. Updating a category name also updates the
denormalized menu-item category labels. Deleting a category with linked menu
items deactivates it and returns the associated-item count; an unused category
is deleted.

Create a category:

```json
{
  "name": "Breakfast",
  "description": "Morning dishes"
}
```

Successful create response:

```json
{
  "statusCode": 201,
  "status": "CREATED",
  "message": "Menu category created.",
  "data": {
    "id": "f86b4b4c-d96d-497c-8d3f-8fd5d8a2145a",
    "name": "Breakfast",
    "description": "Morning dishes",
    "displayOrder": 6,
    "isActive": true,
    "menuItemCount": 0
  }
}
```

For partial updates, send only changed fields. Menu-item creation accepts either
`categoryId` or the legacy `category` name; new clients should use `categoryId`.
Menu-item `price` is a non-negative number with at most two decimal places. It
defaults to zero for existing clients that omit it; the admin form supplies it.
The machine-readable OpenAPI contract is in [openapi.yaml](./openapi.yaml).

Confirm production with the same fields as the preview plus a unique
`idempotencyKey` (8-100 characters), optional `actualPlateCount`, `notes`, and
`additionalCosts: [{ "name": "Fuel", "amount": 12.5 }]`. Repeating the same key
and data returns the original record; reusing it for different data returns
409. New records snapshot the current menu selling price. Confirmation locks the
production date and stock rows, checks availability, deducts all ingredients,
and records stock movements and weighted-average cost snapshots in one database
transaction. Quantities use up to three decimals and monetary values use two.
Units convert only within a known mass, volume, or count dimension; unsupported
unit combinations are rejected rather than silently mixed. Cost per kilogram is
null for non-mass production units.

The POS accepts `{ "productionDate": "2026-11-20", "idempotencyKey":
"checkout-unique-01", "paymentMethod": "upi", "items": [{ "menuItemId":
"uuid", "quantity": 2 }], "discountAmount": 0 }`. A split payment uses
`"paymentMethod": "split"` and a `paymentBreakdown` object containing exactly
two distinct enabled tender types and positive amounts, for example
`{ "cash": 30, "card": 70 }`. The tender amounts must equal the final bill total.
Quantities are whole plates. The server prices items from the current menu price,
validates availability under a transaction lock, allocates the bill to production
batches, and stores historical sale price and cost snapshots. Discount is
allocated proportionally across bill lines; enabled tax is calculated on the
discounted item subtotal. `orderType` may be `dine_in` or `takeaway` (omitted
legacy requests default to `takeaway`); the configured packing charge is added
only to takeaway bills. Packing settings support `fixed` charges, which use the
Admin-configured amount, and `custom` charges, which require `packingCharge` on
each takeaway checkout. Dine-in bills have no packing charge. Enabled
additional charges are added from shared settings. Each completed bill receives a sequential reference using
the configured invoice prefix. Settings and invoice-number allocation are locked
inside the checkout transaction. Legacy `taxRate` values must match the
configured rate. For fixed packing mode, any supplied `packingCharge` must
match settings; custom mode uses the entered amount. The checkout is
cashier-confirmed: no UPI/card gateway is configured in
this project. A successful confirmation creates a completed bill and deducts
plates once; a failed request creates no bill and deducts no plates. Retrying an
identical request with the same idempotency key returns its original receipt.

Application settings are shared across registers. Only Admins can update them;
users with POS read permission can read them. Billing settings support a prefix,
sequential bill number, independently enabled tax and packing fees (with fixed
or custom packing mode), and up to ten optional fixed or percentage charges.
At least one tender must remain
enabled, and split payments can only use two enabled tenders. Date formats,
12/24-hour time, and an IANA time-zone identifier are stored with the settings.
The staff settings contain the employee ID prefix. Employee IDs are generated
by the backend from that prefix and a shared transaction-locked sequence; the
preview endpoint is `GET /api/admin/staff/employee-id/next`. A preview is
informational only and is never accepted as the ID on staff creation.

Closing a date locks the same production-day row used by checkout and production
confirmation. It snapshots per-menu produced/sold/wasted plates, production
cost, net item sales and wastage cost, then makes all remaining plates
unavailable. The gross profit calculation is sales revenue less the complete
production cost; wastage is already inside production cost and is not subtracted
again. Operating expenses affect net profit only. New production, yield edits,
cancellations and checkout are rejected after a date is closed. Yield edits and
batch cancellation are also rejected once that batch has sold plates.

Financial reports accept date ranges up to ten years and the optional filters
`categoryId`, `menuItemId`, `paymentMethod=cash|upi|card|all`, and
`paymentStatus=completed|failed|cancelled|all`. The API returns payment summaries
and item/day-level production, sales and wastage. `paymentsReceived` and tender
totals use the original amounts while a bill correction is awaiting settlement;
the summary separately reports `paymentsPending` and `refundsPending`. Reports expose CSV for
spreadsheet use; the admin UI can print or save a PDF from the browser. The
admin UI provides daily, weekly, monthly, quarterly, half-yearly and yearly
shortcuts.

To cancel, send a required `reason`. Cancellation atomically returns every
ingredient quantity recorded as deducted for the batch, including recipe and
ingredient wastage:

```json
{
  "reason": "Batch cancelled before service"
}
```

Returned quantities are written as separate stock-in movements at the original
consumed cost. The stock update, recovery records, and cancellation status are
committed together. Production-only reports support `format=csv`.

## Admin user management

All routes below require a bearer access token and the matching permission.
Staff attendance can also be recorded by Managers, limited to their assigned
branch.

| Method | Path | Request | Purpose |
| --- | --- | --- | --- |
| POST | `/api/admin/users` | Registration fields plus `role` | Create Admin or any staff/customer account |
| GET | `/api/admin/roles` | — | List roles with distinct active staff assignment counts |
| POST | `/api/admin/staff` | Registration fields plus `role` | Create Manager, Cashier, or Employee |
| GET | `/api/admin/staff` | — | Admins: list all staff and admin accounts across branches; other roles: list staff in their assigned branch |
| GET | `/api/admin/staff/attendance?date=YYYY-MM-DD` | — | List branch staff and attendance for a date |
| GET | `/api/admin/staff/attendance/report?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD` | — | Return branch staff and recorded attendance for an inclusive range of up to 31 days |
| PUT | `/api/admin/staff/attendance` | `attendanceDate`, `records` (`staffId`, `status`) | Save branch attendance (`present`, `absent`, `half_day`, or `leave`) |
| GET | `/api/admin/staff/employee-id/next` | — | Preview the next backend-generated employee ID |
| GET | `/api/admin/staff/:userId` | — | Get one staff profile |
| PATCH | `/api/admin/staff/:userId` | Staff and employment profile fields | Update staff account |
| DELETE | `/api/admin/staff/:userId` | — | Deactivate staff account |

Roles and permissions are stored in `roles`, `permissions`, and
`role_permissions`. The default permissions are seeded at startup. The
`authenticateToken`, `authorizeRole`, and `authorizePermission` middleware
exports can be used to protect additional routes.

Staff attendance is recorded per branch and business date. Administrators may
select the active branch; managers are restricted to their assigned branch.
Only active staff accounts in that branch can be marked. Apply the schema with
`npm run migrate:033`. The attendance report returns `staff` and `records`
arrays; dates without a saved record are unmarked, not implicitly absent.

## cURL examples

Windows PowerShell `curl.exe` examples for every endpoint are maintained in
[apiCurls.md](./apiCurls.md).

## Operational notes

Login, registration, refresh, reset, and verification routes have in-process
rate limits. In a multi-instance deployment, configure a shared rate-limit
store before scaling out. Cookies default to `SameSite=Strict`; set
`AUTH_COOKIE_SAME_SITE=none` when a cross-site frontend must send cookies, and
configure `ENABLE_CORS=true` with exact allowed origins. `SameSite=None` always
requires HTTPS.

The service writes important authentication events to `auth_audit_logs`.
Refresh sessions and password-reset / email-verification challenges are
persisted in PostgreSQL; passwords and challenge codes are never stored in
plaintext.
Staff attendance is recorded per branch and business date. Administrators may
select the active branch; managers are restricted to their assigned branch.
Only active staff accounts in that branch can be marked. The migration is
`npm run migrate:033`.
