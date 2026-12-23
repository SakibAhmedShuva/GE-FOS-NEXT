# AMOGE Commercial Operations Platform — Track 1 (Backend, DB, Auth & Rules)

Next.js 15 App Router + TypeScript (strict) + PostgreSQL 16 (`pgvector` + `pg_trgm`) + Drizzle ORM backend replacing the legacy Flask/CSV/JSON application for **AMO Green Energy Limited (AMOGE)**.

## Quick Start

1. Copy `.env.example` to `.env` and set a strong `SESSION_SECRET` (32+ chars) and `SEED_ADMIN_PASSWORD`.
2. Start PostgreSQL 16 with `pgvector`:
   ```bash
   docker compose up -d postgres
   ```
3. Install dependencies, push schema, and seed defaults:
   ```bash
   npm install
   npm run db:push
   npm run db:seed
   ```
4. Run unit tests for AMOGE commercial rules:
   ```bash
   npm test
   ```
5. (Optional) Run idempotent legacy ETL migration:
   ```bash
   npm run etl:legacy -- --data-dir=./legacy_data
   ```
6. Start the server:
   ```bash
   npm run dev
   ```

## Architecture Highlights

- **Security:** Argon2id password hashing, HTTP-only signed session cookies (`jose` + PostgreSQL `sessions` table), strict server-side RBAC (`admin`, `bd_manager`, `sales_engineer`, `accounts`, `viewer`), field-level `poPrice` / `poUnitUsd` / margin stripping for non-admins, and `sanitize-html` BOQ allowlisting (`<b>`, `<strong>`, `<i>`, `<em>`, `<br>`).
- **Commercial Rules (`src/lib/amoge-rules.ts`):**
  - `$20,000` payment terms guardrail (`> 20000` -> `LC_AT_SIGHT`, `<= 20000` -> `ADVANCE_TT`).
  - Strict `DD-MMM-YYYY` date formatting.
  - Integer-cent `amountToWordsUSD` (`XX/100`, carry-over safe, never `100/100`, never `"Cents"`).
  - South Asian `amountToWordsBDT` (`Lac` / `Crore`, never `Lakh`).
  - Natural commercial rounding (`whole` `.00`, `half` `.50`, `ten` nearest 10).
  - Fire Door bundle calculator (`supplyUnitPrice = listPrice / 2`, `UL-120` = 2-Hour, `UL-180` = 3-Hour, Single Leaf = `1 VP + 1 EMDH`, Double Leaf = `1 VP + 2 EMDH`).
  - Concise PI description formatter (`<Short Product Name>, Model: <Model>, Brand: <Brand>, <Country>`).
  - Sent-only revision guard (`assertCanCreateRevision` throws unless `sentAt !== null`).
  - Pre-flight QA checker.
- **Database Schema (`src/db/schema.ts`):** Full normalized PostgreSQL 16 schema with `NUMERIC(12,3)` quantities, `NUMERIC(14,2)` prices, `vector(384)` catalog embeddings, immutable `snapshotJson` on sent documents, and Banani DOHS corporate profile defaults.
