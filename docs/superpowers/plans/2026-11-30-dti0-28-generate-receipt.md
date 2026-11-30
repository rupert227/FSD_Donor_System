# DTI0-28 Generate Receipt (thank-you letter builder) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (inline, not subagents). Steps use checkbox (`- [ ]`) syntax for tracking.
> **Leon's rules (override the skill defaults):** execute INLINE in this session, one task at a time. Before each task explain it in plain language (name new concepts the first time) and WAIT for his "ok". After each task show what changed and end with a short "Where this fits" note (what the code does, which of his Jira tickets it serves, which groupmates' files it touches). NO quizzes. Never write to the live database; Leon runs SQL himself in the Supabase SQL editor (read-only `execute_sql` checks are fine, project id `zegzbrsfftxmnippffvl`). No Claude attribution in commits (no `Co-Authored-By`, no "Generated with" line). Pushing, PRs and Jira changes need his explicit OK.

**Goal:** A Donor Care Officer opens `/donor-care/receipts`, picks a transaction in Dispatch Preparation, sees the thank-you letter fill in beside a live preview, and clicks "Generate letter". The letter is saved in a new `thank_you_letters` table and the officer lands on `/donor-care/receipts/send-receipt?letterId=<id>` (DTI0-30).

**Architecture:** A new table plus SQL function `generate_thank_you_letter()` (checks the stage, then inserts or updates the one open letter) mirrors `renewals` / `generate_renewal`. A server page loads Dispatch Preparation transactions, officers, signatories and open letters inside `<Suspense>`; a client `ThankYouBuilder` renders the form and `LetterPreview` and calls the function with `supabase.rpc`. Pure helpers (`thank-you-letter.ts`, `thank-you-data.ts`) hold the template, text builder and data mapping so they can be unit tested.

**Tech Stack:** Next.js (cacheComponents; read `node_modules/next/dist/docs/` before unusual changes), React client components, Supabase (`@supabase/ssr`), Postgres (plpgsql), Tailwind, Playwright test runner (`npx playwright test`; the pure-function tests need no browser).

**Spec:** `docs/superpowers/specs/2026-11-30-dti0-28-generate-receipt-design.md`

## Global Constraints

- Branch `dti0-28-generate-receipt`, cut from `main` at `ddec540`. The spec is committed first, then this plan. `AGENTS.md` stays untracked; never commit it.
- Tests (`e2e/*.spec.ts`) are NOT committed on this branch. They stay untracked here and move to branch `dti0-35-e2e-tests` at the end (Task 7) through a temporary `git worktree`; never switch branches for that. `playwright.config.ts` is already tracked here.
- Do not edit `RenewalBuilder.tsx`, `LetterPreview.tsx`, `renewal-letter.ts` or `letter.ts`. The only teammate-file edit is the Edit Transaction link in `TransactionForm.tsx` (Task 6), shown to Leon first.
- Never print or read `.env.local`. Test credentials come from shell variables `TEST_PASSWORD`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_KEY` that Leon types himself (publishable key, never the secret key). Never ask him to paste the password into chat.
- No mail is sent by this ticket. Never use `MAIL_MODE=send` in tests.
- Roles: letters can be written only by Donor Care Officer and System Administrator; read by those two and Division Head. Everyone else is read-only in the UI (`useUserRole().canWriteModule("donor-care")`), and the database refuses them anyway.
- Receipt wording is "Official Receipt (OR) No." everywhere on screen and in the letter (decision D-3).
- Only transactions with `treasury_clearance_status = 'Dispatch Preparation'` and a real OR no. (not starting with `PENDING-`, see `isPendingReceiptNo` in `src/lib/transactions/constants.ts`) can be selected or get a letter.
- Generating changes nothing on the transaction (no status change, no history row).
- "Cleared amount" is `transactions.amount_collected`.
- Delivery options are the existing `delivery_preference_enum`: `Email PDF (Softcopy)` (default), `Postal Mail`, `Hand Delivered`.
- Table and function names: `thank_you_letters`, `thank_you_letter_status_enum` (`Generated`, `Sent`), `generate_thank_you_letter`.
- PDF file name: `Receipt_<Donor>_<year>.pdf` via `letterFileName("Receipt", ...)`.
- Every button and select gets `cursor-pointer`; navigation uses `<Link>`.
- Whole-project `npm run lint` fails on teammates' files. Lint only the files this plan touches (`npx eslint <files>`). Never call `setState` directly inside an effect (rule `set-state-in-effect`).
- If `npm run build` shows a Next security advisory, compare `node_modules/next/package.json` with the lockfile (`npm ci` fixes a stale install). Do not run `next upgrade`.

## Review Focus

Failure modes the spec implies that no acceptance criterion names (each has its test in the task that owns it):

1. `?transactionId=` that is not a number, not found, or points at a Finalized or Receipt Verification transaction: show "That transaction is not ready for a thank-you letter" and the picker, never crash (Task 5, Task 7).
2. Two clicks (or two officers) on Generate: one open letter only; the button is disabled while saving (Task 1 index, Task 4, Task 7).
3. Partly collected pledge: the letter quotes the collected amount, and the amount string `"450000.00"` from Postgres becomes the number 450000 (Task 2, Task 3).
4. Donor with no title or a missing address: no blank gaps in the recipient block; accented or `&` donor names still make a safe file name (Task 2).
5. A saved letter whose transaction changed afterwards (new OR no. or certificate): "Rebuild from transaction" restores the generated text and the delivery wording (Task 4).

---

## File Structure

| File | Responsibility |
|---|---|
| `supabase/changes/2026-11-30-thank-you-letters.sql` (new) | Table, index, triggers, policies, `generate_thank_you_letter()`; Leon runs it live |
| `supabase/schema.sql`, `docs/01-schema.md`, `src/types/database.ts` (modify) | Mirror and document the table |
| `src/types/thank-you.ts` (new) | `BuilderTransaction`, `OpenLetter` |
| `src/lib/thank-you-letter.ts` (new) | Template, `buildThankYouText`, `thankYouFileName`, `DEFAULT_SIGNATORY` |
| `src/lib/thank-you-data.ts` (new) | Selects, `toBuilderTransaction`, `toOpenLetter`, `matchesTransactionQuery` |
| `src/components/receipts/TransactionPicker.tsx`, `ThankYouBuilder.tsx` (new) | Client picker and builder |
| `src/app/donor-care/receipts/page.tsx` (replace), `skeleton.tsx` (new) | Server page, loader, loading layout |
| `src/app/donor-care/transactions/_components/TransactionForm.tsx` (modify) | Link target and gate of "Generate thank-you letter" |
| `e2e/thank-you-letter.spec.ts`, `e2e/thank-you-data.spec.ts`, `e2e/generate-receipt.spec.ts` (new, untracked here) | Unit and live tests |

---

### Task 1: Table, policies and `generate_thank_you_letter()` (SQL) plus mirrors

**Why (plain language):** The letter needs a home (a table), a rule for who may write to it (row-level security, "RLS": policies the database checks on every read or write), and one function that saves it only when the transaction is really ready. The function runs inside one transaction, so a failure leaves nothing half saved.

**Files:**
- Create: `supabase/changes/2026-11-30-thank-you-letters.sql`
- Modify: `supabase/schema.sql` (after the `generate_renewal` GRANT, line 701), `docs/01-schema.md` (after the `renewals` section, about line 284), `src/types/database.ts` (after `Renewal`, about line 242)

**Interfaces:**
- Produces: table `thank_you_letters` with the columns listed in the spec; `public.generate_thank_you_letter(p_transaction_id BIGINT, p_template_id TEXT, p_letter_date DATE, p_signatory_name TEXT, p_signatory_title TEXT, p_letter_text TEXT, p_delivery delivery_preference_enum) RETURNS thank_you_letters`; TS `ThankYouLetterStatusEnum = 'Generated' | 'Sent'` and `interface ThankYouLetter` (same shape as `Renewal` with `transaction_id` instead of `donor_id`, `cleared_amount` instead of `renewal_amount`, `delivery_preference` NOT null, and no `file_path`).

- [ ] **Step 1: Write `2026-11-30-thank-you-letters.sql`.** Same header style and three numbered sections as `supabase/changes/2026-11-25-renewals.sql`; safe to run again (`DO $$ ... EXCEPTION WHEN duplicate_object`, `IF NOT EXISTS`, `DROP ... IF EXISTS` before each trigger and policy). Content is fixed by the spec's "Database" section:
  1. Enum, table, `idx_thank_you_letters_transaction_id`, the partial unique index `uq_thank_you_letters_one_open ON thank_you_letters (transaction_id) WHERE status = 'Generated'`, `trigger_update_thank_you_letters` (`update_updated_at_column()`), and `set_thank_you_letter_created_by()` plus its BEFORE INSERT trigger (copy of `set_renewal_created_by`).
  2. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` and three policies: SELECT for `('Donor Care Officer','Division Head','System Administrator')`; INSERT for `('Donor Care Officer','System Administrator')` with `status = 'Generated' AND dispatched_at IS NULL`; UPDATE for the same two roles; no DELETE policy. All use `public.jwt_user_role()`.
  3. `generate_thank_you_letter(...)` as in spec steps 1 to 4: raise `'Transaction % was not found'`; raise `'Only transactions in Dispatch Preparation can get a thank-you letter'` unless the stage matches and `official_receipt_no NOT LIKE 'PENDING-%'`; `INSERT ... ON CONFLICT (transaction_id) WHERE status = 'Generated' DO UPDATE SET template_id, letter_date, signatory_name, signatory_title, letter_text, cleared_amount, delivery_preference` with `cleared_amount` read from `transactions.amount_collected`; `RETURNING * INTO saved`. `SET search_path = public`, runs as the caller, `REVOKE EXECUTE ... FROM PUBLIC, anon`, `GRANT EXECUTE ... TO authenticated`.
  End the file with the line `-- (Everything below is mirrored in supabase/schema.sql.)` placed right before section 1, as in the DTI0-32 file, so Step 2 can copy the body.

- [ ] **Step 2: Mirror it into `schema.sql` with a script** (so the two files cannot drift by typing): split the changes file at the marker line, insert the body after the `GRANT EXECUTE ON FUNCTION public.generate_renewal(...) TO authenticated;` line (assert the anchor occurs exactly once). Run `git diff --stat supabase/schema.sql`: expect one file changed, only additions, and no marker line in `schema.sql`.

- [ ] **Step 3: Document in `docs/01-schema.md`.** Add a section `## 6c. thank_you_letters` after the renewals section, in the same column-list style, covering: one row per generated letter, one open (`Generated`) letter per transaction, who can read and write, no delete, `generate_thank_you_letter()` (only Dispatch Preparation with a real OR no., takes the amount from `amount_collected`, no status change), and that DTI0-30 adds sending.

- [ ] **Step 4: Add the TS types** `ThankYouLetterStatusEnum` and `ThankYouLetter` to `src/types/database.ts` (check `src/types/index.ts` re-exports `database.ts`; if it lists names, add these two).

- [ ] **Step 5: Type check.** Run `npx tsc --noEmit`. Expected: no new errors from these files.

- [ ] **Step 6: Commit** `git add supabase docs/01-schema.md src/types/database.ts` then `git commit -m "feat(donor-care): thank-you letters table and generate function (DTI0-28)"`.

- [ ] **Step 7: Leon runs the SQL** in the Supabase SQL editor. Then verify read-only with `execute_sql`: the function exists (`select proname from pg_proc where proname = 'generate_thank_you_letter'` returns one row), three policies exist (read, create, update; there is no delete policy) (`select policyname from pg_policies where tablename = 'thank_you_letters'`), and the index exists (`select indexname from pg_indexes where tablename = 'thank_you_letters'` lists `uq_thank_you_letters_one_open`). Expected: all present. Nothing else can be tested end to end until Task 7.

---

### Task 2: Letter template and text builder (pure, tested)

**Files:**
- Create: `src/types/thank-you.ts`, `src/lib/thank-you-letter.ts`
- Test: `e2e/thank-you-letter.spec.ts` (untracked)

**Interfaces:**
- Consumes: `buildSalutation`, `formatPeso`, `formatLetterDate`, `letterFileName`, `roleTitles` from `@/lib/letter`; `ProposalTemplate`, `Signatory`, `OfficerContact` from `@/types/proposal`; `DeliveryPreferenceEnum` from `@/types`.
- Produces (`src/types/thank-you.ts`):
  ```ts
  export type BuilderTransaction = {
    id: number;
    donor_name: string;
    primary_contact_person: string;
    title_designation: string | null;
    delivery_address: string | null;
    email_address: string | null;
    campaign_name: string;
    amount_collected: number;
    deposit_clearance_date: string | null; // ISO date
    official_receipt_no: string;
    cod: { certificate_no: string; issuance_date: string | null; delivery_preference: DeliveryPreferenceEnum } | null;
    officer: OfficerContact | null;
  };
  export type OpenLetter = {
    id: number; transaction_id: number; letter_text: string; letter_date: string;
    signatory_name: string; delivery_preference: DeliveryPreferenceEnum;
  };
  ```
  (`src/lib/thank-you-letter.ts`)
  ```ts
  export const thankYouTemplates: ProposalTemplate[];            // one entry, id "standard-thank-you"
  export const DEFAULT_SIGNATORY: Signatory;                     // { id: "default", name: "Fr. Anton C.T. Pascual", title: "Executive Director" }
  export function thankYouFileName(donorName: string, isoDate: string): string;
  export function buildThankYouText(tx: BuilderTransaction, template: ProposalTemplate, signatory: Signatory, date: string, delivery: DeliveryPreferenceEnum): string;
  ```
  `date` is the already formatted letter date, as in `buildRenewalText`.

- [ ] **Step 1: Write the failing tests** in `e2e/thank-you-letter.spec.ts` (imports `test, expect` from `@playwright/test` and the functions by relative path `../src/lib/thank-you-letter`), using one fixture `tx` (Elena Jimenez, PHINMA Foundation, `amount_collected: 450000`, OR `OR-2026-0412`, cleared `2026-11-12`, a certificate `COD-2026-017` issued `2026-11-20`, officer Rye Zotomayor with title and email). Test names and assertions:
  - `with a certificate and email delivery`: text contains `Dear Elena Jimenez,`, `**₱450,000.00**`, `received and cleared on November 12, 2026`, `Attached is our Official Receipt (OR) No. **OR-2026-0412**`, `We also attach Certificate of Donation No. **COD-2026-017**, issued on November 20, 2026.`, ends with `**Fr. Anton C.T. Pascual**\nExecutive Director`.
  - `postal mail says Enclosed`: delivery `Postal Mail` gives `Enclosed is our Official Receipt` and `We also enclose Certificate of Donation`; `Hand Delivered` does the same; neither contains `Attached`.
  - `no certificate leaves the COD sentence out`: `cod: null` gives text without `Certificate of Donation` and without a double space or a `{` or `[`.
  - `no clearance date leaves the clause out`: `deposit_clearance_date: null` gives no `cleared on`, and `received.` ends the clause correctly (`gift of **₱450,000.00** to **<campaign>**.`).
  - `missing specialist details become prompts`: officer `null` and `assigned_officer` is not on the transaction, so the text contains `[specialist name]`, `[specialist title]`, `[specialist email]`.
  - `recipient block skips empty lines`: `title_designation: null` and `delivery_address: null` give a recipient block with exactly contact, organization lines (no blank line inside the block).
  - `the collected amount is used, not a pledge`: `amount_collected: 380000` prints `**₱380,000.00**`.
  - `thankYouFileName`: `("PHINMA Foundation", "2026-11-30")` is `Receipt_PHINMA_Foundation_2026.pdf`; `("Peña & Sons", "2026-11-30")` is `Receipt_Pena_Sons_2026.pdf`.

- [ ] **Step 2: Run to verify they fail.** `npx playwright test e2e/thank-you-letter.spec.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement the types and `thank-you-letter.ts`.** Template paragraphs (exact copy; this is the spec's draft, `{...}` placeholders are filled by `buildThankYouText`, `**x**` is bold, text in `[brackets]` is an officer prompt):
  1. `Greetings of Peace and Compassion from Caritas Manila!`
  2. `On behalf of the communities we serve, thank you for your generous gift of **{amount}** to **{campaign}**{cleared_clause}. Because of partners like **{organization}**, families in need continue to receive relief, care and hope.`
  3. `{attach} is our Official Receipt (OR) No. **{or_no}** acknowledging your donation.{cod_sentence}`
  4. `For questions, please contact {specialist}, {specialist_title}, at (02) 8562-0020 or +63 917 800 2274, or via email at {specialist_email}.`
  5. `Thank you for walking with us in serving the least among us.`
  6. `“Whatever you did for one of the least of these brothers and sisters of mine, you did for me.” — Matthew 25:40`
  7. `In opus interesti,`

  Values: `cleared_clause` is `, received and cleared on <formatted date>` or `""`; `attach` is `Attached` for `Email PDF (Softcopy)` else `Enclosed`; `cod_sentence` is ` We also attach|enclose Certificate of Donation No. **<no>**, issued on <date>.` (omit ` issued on ...` if the certificate has no issuance date) or `""`; `specialist` is `officer?.full_name` else `[specialist name]`; title is `officer?.job_title || roleTitles[officer.user_role]` wrapped in `**` else `[specialist title]`; email is `officer?.email_address` else `[specialist email]`. Layout: date, recipient block (`**contact**`, title, organization, address, empty ones skipped), `buildSalutation(contact)`, the paragraphs, then `**<signatory name>**\n<signatory title>`, joined by blank lines like `buildRenewalText`. Unknown placeholders stay visible, as in the renewal builder.

- [ ] **Step 4: Run the tests.** Same command. Expected: all PASS.

- [ ] **Step 5: Lint and commit.** `npx eslint src/lib/thank-you-letter.ts src/types/thank-you.ts` (no errors), then `git add src/types/thank-you.ts src/lib/thank-you-letter.ts` and `git commit -m "feat(donor-care): thank-you letter template and text builder (DTI0-28)"`.

---

### Task 3: Data selects and mappers (pure, tested)

**Files:**
- Create: `src/lib/thank-you-data.ts`
- Test: `e2e/thank-you-data.spec.ts` (untracked)

**Interfaces:**
- Consumes: `BuilderTransaction`, `OpenLetter` (Task 2); `OfficerContact`; `OFFICER_SELECT`, `toOfficerContact` from `@/lib/renewals-data` (reused, not edited).
- Produces:
  ```ts
  export const TRANSACTION_SELECT: string;   // id, donor_id, campaign_name, amount_collected, deposit_clearance_date, official_receipt_no, donor_profiles ( donor_name, primary_contact_person, title_designation, email_address, delivery_address, assigned_officer ), certificate_of_donation ( certificate_no, issuance_date, delivery_preference )
  export const OPEN_LETTER_SELECT: string;   // id, transaction_id, letter_text, letter_date, signatory_name, delivery_preference
  export function toBuilderTransaction(raw: unknown, officers: OfficerContact[]): BuilderTransaction;
  export function toOpenLetter(raw: unknown): OpenLetter;
  export function matchesTransactionQuery(tx: BuilderTransaction, query: string): boolean;
  ```
  `officer` is the officer whose `full_name` equals the donor's `assigned_officer` (first match, as `toBuilderDonor` does).

- [ ] **Step 1: Write the failing tests** in `e2e/thank-you-data.spec.ts`:
  - `maps a joined row`: a raw row with `amount_collected: "450000.00"` (string), `donor_profiles` as an object, `certificate_of_donation` as a one-element array maps to `amount_collected === 450000`, the donor fields, the certificate as `cod`, and the officer matched by name.
  - `certificate can be an object, an empty array or null`: all three map to `cod` set, `null`, `null` respectively.
  - `unmatched specialist gives officer null`.
  - `toOpenLetter keeps the saved fields`.
  - `matchesTransactionQuery`: matches case-insensitively on donor name, OR no. and campaign; an empty query matches everything; a non-matching query returns false.

- [ ] **Step 2: Run to verify they fail.** `npx playwright test e2e/thank-you-data.spec.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Implement `thank-you-data.ts`** to the signatures above; amounts are converted with `Number(...)`, a missing certificate delivery preference falls back to `Email PDF (Softcopy)`.

- [ ] **Step 4: Run the tests.** Expected: PASS. Then `npx eslint src/lib/thank-you-data.ts` (no errors).

- [ ] **Step 5: Commit** `git add src/lib/thank-you-data.ts` and `git commit -m "feat(donor-care): thank-you letter data helpers (DTI0-28)"`.

---

### Task 4: The builder component (`ThankYouBuilder` and `TransactionPicker`)

**Files:**
- Create: `src/components/receipts/TransactionPicker.tsx`, `src/components/receipts/ThankYouBuilder.tsx`

**Interfaces:**
- Consumes: Task 2 and 3 exports; `LetterPreview` (props `text`, `onOverflowChange`, `onTextChange`, `toolbarLeading`, `emptyMessage`); `createClient` from `@/lib/supabase/client`; `showToast`, `setPendingToast` from `@/lib/toast`; `useUserRole` (`canWriteModule("donor-care")`); `findLeftoverPrompts`, `formatLetterDate`, `todayIso` from `@/lib/letter`; `Signatory`.
- Produces:
  ```ts
  export function TransactionPicker(props: { transactions: BuilderTransaction[]; selectedId: number | null; onSelect: (id: number) => void }): JSX.Element;
  export type ThankYouBuilderProps = {
    transactions: BuilderTransaction[];   // Dispatch Preparation only
    signatories: Signatory[];
    openLetters: OpenLetter[];
    initialTransactionId?: number;
    notReady?: boolean;                   // ?transactionId= was given but is not selectable
  };
  export function ThankYouBuilder(props: ThankYouBuilderProps): JSX.Element;
  ```

- [ ] **Step 1: Implement `TransactionPicker.tsx`.** A search box plus a list of buttons (donor name, OR no., campaign, cleared amount), filtered with `matchesTransactionQuery`; the selected row is highlighted; "No transactions match" when the filter is empty. Cursor-pointer on every button.

- [ ] **Step 2: Implement the outer `ThankYouBuilder`.** Keeps the selected transaction id (initialised from `initialTransactionId` when it is in `transactions`). Empty list: "No transactions are waiting for a thank-you letter." `notReady`: an amber note "That transaction is not ready for a thank-you letter" above the picker. Renders the picker and, when a transaction is selected, an inner `LetterForm` with `key={tx.id}`, so switching transactions restarts the form state without any effect (use `useState` initialisers, never `setState` in an effect).

- [ ] **Step 3: Implement the inner `LetterForm`.** Mirror the state pattern of `RenewalBuilderForm` (`mode`, `editedText`, `confirmAsk`/`changeChoice`/`applyChoice`, `today` through `useSyncExternalStore`, `runsPastOnePage`) with these specifics:
  - Initial state comes from the open letter for this transaction when there is one (`letter_text` as `editedText`, `delivery_preference`, `letter_date` as `pickedDate`, signatory matched by `signatory_name`), else from the transaction (`delivery` = `tx.cod?.delivery_preference ?? "Email PDF (Softcopy)"`, signatory = the one containing "Pascual", else the first, else `DEFAULT_SIGNATORY`).
  - Read-only auto-filled fields: recipient, organization, campaign, cleared amount (`formatPeso`), Official Receipt (OR) No., cleared on, COD no. and COD issuance date (shown as "None requested" when `tx.cod` is null), specialist. Editable: delivery select (the three enum values), signatory select, letter date (`ProspectDatePicker` from `@/app/donor-conv/prospects/_components`, as the renewal builder does).
  - `generatedText = buildThankYouText(tx, template, signatory, formattedDate || "[date]", delivery)`; `letterText = editedText ?? generatedText`. Changing the delivery or signatory goes through `changeChoice`, so hand edits are never lost silently.
  - A "Rebuild from transaction" button (`setEditedText(null)` through `changeChoice`) shown when `editedText !== null`.
  - Preview and edit toggle through `LetterPreview`, same toolbar idea as the renewal builder.
  - **Generate** (`generate()`): returns early unless `canWrite` and a date is set; sets `saving`; calls `supabase.rpc("generate_thank_you_letter", { p_transaction_id, p_template_id, p_letter_date, p_signatory_name, p_signatory_title, p_letter_text, p_delivery })`; on error `showToast({ title: "Save Failed", ..., type: "error" })` and an inline message `The letter was not saved: <message>`; on success `setPendingToast({ title: "Letter Generated", message: "Thank-you letter saved for <donor>.", type: "success" })` then `router.push(`/donor-care/receipts/send-receipt?letterId=${row.id}`)`. The button is disabled while `saving` and for read-only roles (a short note says why). If `findLeftoverPrompts(letterText)` is not empty the first click shows an amber "Check before generating" notice with "Generate anyway" (same flow as `handleGenerate` in `RenewalBuilder`).
  - Narrow screens: the form stacks above the preview. Every button and select has `cursor-pointer`.

- [ ] **Step 4: Lint and type check.** `npx eslint src/components/receipts/ThankYouBuilder.tsx src/components/receipts/TransactionPicker.tsx` and `npx tsc --noEmit`. Expected: no errors from these files.

- [ ] **Step 5: Commit** `git add src/components/receipts` and `git commit -m "feat(donor-care): thank-you letter builder component (DTI0-28)"`.

---

### Task 5: The Receipts page (server loader, skeleton) and a first look in the browser

**Files:**
- Replace: `src/app/donor-care/receipts/page.tsx` (server component; the placeholder was a client page)
- Create: `src/app/donor-care/receipts/skeleton.tsx`

**Interfaces:**
- Consumes: `ThankYouBuilder`, `ThankYouBuilderProps`; `TRANSACTION_SELECT`, `OPEN_LETTER_SELECT`, `toBuilderTransaction`, `toOpenLetter`; `OFFICER_SELECT`, `toOfficerContact`; `createClient` from `@/lib/supabase/server`; `getNavbarPreset`, `moduleName` from `@/app/donor-care/struct`; `Signatory`.
- Produces: the page at `/donor-care/receipts`, reading `?transactionId=`.

- [ ] **Step 1: Implement `skeleton.tsx`** as a two-card loading layout (copy the structure of `src/app/donor-retn/renewals/skeleton.tsx`, renamed `ReceiptsSkeleton`).

- [ ] **Step 2: Implement `page.tsx`** like `src/app/donor-retn/renewals/page.tsx`: `export const metadata = { title: `${moduleName} - Receipts` }`; loader `ThankYouBuilderLoader({ searchParams })` inside `<Suspense fallback={<ReceiptsSkeleton />}>` with `await connection()`; `AppShell` with `getNavbarPreset(1)`; heading "New thank-you letter". The loader queries in parallel: `transactions` with `TRANSACTION_SELECT` filtered `.eq("treasury_clearance_status", "Dispatch Preparation").not("official_receipt_no", "like", "PENDING-%")` ordered by `deposit_clearance_date` descending then `id`; `officer_profiles` with `OFFICER_SELECT`; signatories (`is_signatory = true`, ordered by `full_name`, mapped like the renewals page); `thank_you_letters` with `OPEN_LETTER_SELECT` `.eq("status", "Generated")`. A load error shows a `role="alert"` message as the renewals page does. `transactionId` is parsed with `Number`; `initialTransactionId` is set only if it is an integer found in the list; `notReady` is true when a `transactionId` was given but did not qualify.

- [ ] **Step 3: Lint, type check, build.** `npx eslint src/app/donor-care/receipts/page.tsx src/app/donor-care/receipts/skeleton.tsx`, `npx tsc --noEmit`, `npm run build`. Expected: no errors from these files and a successful build.

- [ ] **Step 4: Look at it.** Leon runs `npm run dev` (or uses the running one) and signs in as Donor Care (`haychel.tordecilla@caritas.mnl`, password only in his terminal). Confirm: the Receipts tab is highlighted; the picker lists only Dispatch Preparation rows; picking one fills the fields and the preview; the delivery select changes "Attached" to "Enclosed"; `?transactionId=` for a Finalized transaction shows the not-ready note. Do not click Generate yet if the Task 1 SQL has not been run.

- [ ] **Step 5: Commit** `git add src/app/donor-care/receipts` and `git commit -m "feat(donor-care): receipts page with thank-you letter builder (DTI0-28)"`.

---

### Task 6: Point "Generate thank-you letter" at the builder (teammate's file)

**Why:** The Edit Transaction page's button currently links to `send-receipt`, the DTI0-30 page. It must open the builder for that transaction instead. This is a one-spot edit in `TransactionForm.tsx`, which Rupert (DTI0-34, DTI0-37) and Theodore (DTI0-27) also work in: show Leon the diff and tell him to warn them before committing.

**Files:**
- Modify: `src/app/donor-care/transactions/_components/TransactionForm.tsx` (the block around lines 810-826)

**Interfaces:**
- Consumes: existing `stage`, `stageIndex`, `idParam`, `HEADER_BTN_CLS`.

- [ ] **Step 1: Change the link.** `href` becomes `/donor-care/receipts?transactionId=${idParam}`; the enabled condition becomes `stage === "Dispatch Preparation"` (it was `stageIndex >= 2`); update the comment above it. The disabled `<span>` keeps `cursor-not-allowed opacity-50` and its title reads "Available once the Official Receipt (OR) No. is in (and the certificate is issued, if requested)" before Dispatch Preparation, and "This transaction is already finalized" at Transaction Finalized. Change no other line in the file.

- [ ] **Step 2: Lint and type check.** `npx eslint src/app/donor-care/transactions/_components/TransactionForm.tsx` should report no NEW errors (if it already reports errors, run `git show main:src/app/donor-care/transactions/_components/TransactionForm.tsx` into a temp file in the scratchpad, lint that, and compare the counts) and `npx tsc --noEmit` is clean.

- [ ] **Step 3: Check in the browser.** On a Dispatch Preparation transaction the button opens `/donor-care/receipts?transactionId=<id>` with that transaction selected; on a Finalized one it is disabled with the finalized tooltip.

- [ ] **Step 4: Show Leon `git diff` of this file, wait for his ok, then commit** `git add src/app/donor-care/transactions/_components/TransactionForm.tsx` and `git commit -m "feat(donor-care): open the letter builder from the transaction page (DTI0-28)"`.

---

### Task 7: Live tests, then move the tests to the e2e branch

**Files:**
- Create: `e2e/generate-receipt.spec.ts` (untracked here), plus the already written `e2e/thank-you-letter.spec.ts` and `e2e/thank-you-data.spec.ts`

**Interfaces:**
- Consumes: the running app, the Task 1 SQL already run by Leon, `TEST_PASSWORD`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_KEY` in Leon's terminal. Pick the test transaction by id with a read-only query for one Dispatch Preparation row without a certificate and one with a certificate; do not pick by name.

- [ ] **Step 1: Write the live tests** (model on `origin/dti0-35-e2e-tests:e2e/send-renewal.spec.ts`: `test.describe.serial`, `request.newContext()` instead of the `beforeAll` fixture, retry assertions until the visible effect appears because a dev page may still be hydrating). Tests, signed in as Donor Care `haychel.tordecilla@caritas.mnl` unless stated:
  - the picker lists only Dispatch Preparation transactions (no Finalized donor appears);
  - selecting the no-certificate transaction fills the fields, shows "None requested", and the preview contains `Attached is our Official Receipt (OR) No.` but no `Certificate of Donation`;
  - choosing Postal Mail changes the preview to `Enclosed`;
  - Generate saves one `Generated` row, the page lands on `/donor-care/receipts/send-receipt?letterId=`, and the transaction's `treasury_clearance_status` is still `Dispatch Preparation`;
  - generating again for the same transaction updates the same row (row count for that transaction stays 1);
  - a direct `rpc("generate_thank_you_letter")` call for a Finalized transaction id is refused with "Only transactions in Dispatch Preparation can get a thank-you letter";
  - `?transactionId=<a Finalized id>` and `?transactionId=abc` show "That transaction is not ready for a thank-you letter" and the picker;
  - Division Head `rye.zotomayor@caritas.mnl` can open the page but Generate is disabled, and a direct rpc call is refused by the policy;
  - the Edit Transaction page link for a Dispatch Preparation transaction opens the builder with that transaction selected.

- [ ] **Step 2: Run them.** Stop `npm run dev` first (port 3000). Copy `docker-compose.e2e.yml` from `origin/dti0-35-e2e-tests` into the working tree (untracked). Leon types: `TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... docker compose -f docker-compose.yml -f docker-compose.e2e.yml run --rm e2e`. Expected: all pass, none skipped ("N skipped" means a variable did not reach the command).

- [ ] **Step 3: Check the data and clean up.** Read-only `execute_sql` confirms the saved test rows (status `Generated`, `cleared_amount` equals the transaction's `amount_collected`, transaction stage unchanged). Give Leon cleanup SQL for the test rows (`delete from thank_you_letters where id in (...)`, ids listed) and the next id so he can run it himself.

- [ ] **Step 4: Move the tests to `dti0-35-e2e-tests`** through a temporary worktree (never switch branches): `git worktree add ../e2e-wt dti0-35-e2e-tests`, copy the three spec files into `../e2e-wt/e2e/`, commit them there as `test(e2e): generate receipt (DTI0-28)`, then `git worktree remove ../e2e-wt`. After this ticket is merged to `main`, merge `main` into `dti0-35-e2e-tests` the same way. Pushing needs Leon's explicit ok. Delete the copied `docker-compose.e2e.yml` and spec files from this branch's working tree (they were never tracked).

- [ ] **Step 5: Final checks on this branch.** `npx eslint` on every file listed in File Structure (no errors), `npx tsc --noEmit`, `npm run build`, `git status` shows only the untracked `AGENTS.md`. Ask Leon whether to push the branch and open a PR (squash title `feat(donor-care): generate receipt letters (DTI0-28)`, Rupert reviews); do not push or touch Jira without his ok.

---

## What changed while building (2026-11-30, all approved by Leon)

- **Task 1:** there are three policies, not four (read, create, update; no delete by design). The schema mirror goes after the `send_renewal` GRANT, which now follows the `generate_renewal` one.
- **Task 2:** the template leaves `{amount}` plain; `buildThankYouText` adds the bold, as the renewal template does. A test guards against four asterisks.
- **Task 4:**
  - The picker is a search dropdown like the renewal builder's `DonorSearchBar`, not a search box plus a list.
  - There is no `key={tx.id}` remount. The form's choices default to values derived from the transaction and reset when the transaction changes, so hand edits are protected by the "Keep my edits / Replace my edits" question instead of being dropped silently. A saved letter's text counts as an edit when it differs from what would be generated.
  - The checklist also has an Email row (warns when delivery is Email PDF and the donor has no valid address).
  - `ChecklistRow` and `ReadOnlyField` are local copies, because `RenewalBuilder.tsx` does not export them and must not be edited.
- **Task 5:** the full `npm run build` was run inside the app container (Node 22) at the end, not before Leon's browser check, because the host build would overwrite the Docker dev server's `.next` folder.
- **Task 6:** the disabled button keeps the page's own "DR / OR no." tooltip wording; only the Finalized tooltip is new.
- **Task 7:** the live tests use transactions 469 (no certificate), 484 (certificate), 476 (Division Head attempt), 1, 498 and 505. Cleanup: `delete from thank_you_letters where transaction_id in (469, 484);`. Transaction 521 holds a letter Leon saved by hand and was kept on purpose.

## Self-review

- **Spec coverage:** decisions 1 to 9 (Tasks 1, 2, 4, 5); table, index, RLS, function (Task 1); template and wording incl. no-COD, no clearance date, attach/enclose, prompts (Task 2); data selects and amount handling (Task 3); screen, reopen, Rebuild, empty and not-found states, role gate, toast and redirect (Tasks 4, 5); Edit page link (Task 6); testing, cleanup SQL, worktree move (Task 7); out of scope items are not planned (DTI0-30, Mark as finalized, lock trigger).
- **Type consistency:** `BuilderTransaction`, `OpenLetter` (Task 2) are the inputs of Task 3's mappers and Task 4's props; `buildThankYouText(tx, template, signatory, date, delivery)` is called the same way in Tasks 2 and 4; `generate_thank_you_letter` argument names are identical in Tasks 1, 4 and 7.
- **Known follow-ups for DTI0-30 (not this plan):** the `Sent` lock trigger (must let `ON DELETE SET NULL` of `created_by` through), the send function, finalizing the transaction, the review screen at `send-receipt?letterId=`.
