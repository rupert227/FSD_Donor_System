# DTI0-30 Send Receipt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Leon's rules (override the skill defaults):** execute INLINE in this session, one task at a time. Before each task explain it in plain language (name new concepts the first time) and WAIT for his "ok". After each task show what changed and end with a short "Where this fits" note (what the code does, which of his Jira tickets it serves, which groupmates' files it touches). NO quizzes. Never write to the live database; Leon runs SQL himself in the Supabase SQL editor. No Claude attribution in commits (no `Co-Authored-By`, no "Generated with" line). Pushing, PRs and Jira changes need his explicit OK.

**Goal:** A Donor Care Officer opens `/donor-care/receipts/send-receipt?letterId=N`, reviews the saved thank-you letter and the send details, and dispatches it (email with the PDF, or marked as dispatched for Postal Mail / Hand Delivered). Dispatching marks the letter Sent, records the time, finalizes the transaction (sets `fulfillment_date`), adds a line to the donor's outreach history and shows a success toast on the transactions list. A sent letter is locked.

**Architecture:** A new SQL function `send_thank_you_letter()` (letter update + transaction finalize + history line, all in one database transaction) and a `BEFORE UPDATE` lock trigger on `thank_you_letters`. A server action `sendThankYouLetter` (validate, check role, build the PDF, send the mail, then call the function) mirrors `sendRenewal`. A server page loads the letter and passes it, the draft email and the mail mode to a small client form, `SendThankYouForm`.

**Tech Stack:** Next.js (cacheComponents; read `node_modules/next/dist/docs/` before unusual changes), React client components, Supabase (`@supabase/ssr`), Postgres (plpgsql), nodemailer via `src/lib/mail.ts`, `pdf-lib`, Tailwind, Playwright test runner (`npx playwright test`, no browser for the pure-function tests).

**Spec:** `docs/superpowers/specs/2026-11-30-dti0-30-send-receipt-design.md`

## Global Constraints

- Branch `dti0-30-send-receipt`, cut from `origin/main` (`d70db51`). `AGENTS.md` stays untracked; never commit it.
- Tests (`e2e/*.spec.ts`) are NOT committed on this branch. They stay untracked here and move to branch `dti0-35-e2e-tests` at the end (Task 7) through a temporary `git worktree`; never switch branches for that. `playwright.config.ts` is already tracked here (`testDir: ./e2e`).
- Do not edit `mail.ts`, `proposal-pdf.ts`, `proposals-data.ts`, `thank-you-letter.ts`, `LetterPreview.tsx`, `TransactionForm.tsx`, `ThankYouBuilder.tsx`, `toast.ts` or any renewal/proposal file. Everything this plan changes is listed in "File Structure".
- Never print or read `.env.local`. Test credentials come from shell variables `TEST_PASSWORD`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_KEY` that Leon types himself (publishable key, never the secret key). Never ask him to paste the password into chat and never put it in a command.
- Tests use `MAIL_MODE=dry-run` (the default) or `redirect`. NEVER `MAIL_MODE=send`.
- Roles: read for Donor Care Officer, Division Head and System Administrator (RLS on `thank_you_letters`); write (send) only Donor Care Officer and System Administrator (`canWrite(role, "donor-care")` in `src/lib/access.ts`; a null role must be refused with `isUserRole` first because `canWrite(null)` returns true). Division Head is read-only.
- Delivery is read-only on the Send screen: it comes from the saved letter (`thank_you_letters.delivery_preference`). Options are `Email PDF (Softcopy)`, `Postal Mail`, `Hand Delivered`.
- Sending never changes the donor's `engagement_status`.
- `fulfillment_date` = today in Manila time, `COALESCE`d so an existing date is kept.
- Email address check everywhere: `^[^\s@]+@[^\s@]+\.[^\s@]+$` (SQL) and `isValidEmail()` (app). Subject at most 200 characters.
- Every button and select gets `cursor-pointer`; navigation uses `<Link>`.
- Names: table `thank_you_letters`; function `send_thank_you_letter(p_letter_id, p_email_subject, p_email_body)`; trigger `trigger_block_sent_thank_you_letter_changes`; PDF title `"Receipt"`; file name from `thankYouFileName()` (`Receipt_<Donor>_<year>.pdf`).
- Whole-project `npm run lint` fails on teammates' files. Lint only the files this plan touches (`npx eslint <files>`). Avoid calling `setState` directly inside an effect.
- Existing repo files do not pass `prettier --check`; new files match the surrounding style instead of being reformatted.
- Out of scope: reopening or re-sending a Sent letter; editing `TransactionForm.tsx`; the toast "View letter" link and `toast.ts`; a COD PDF attachment; changing the donor's engagement status; changing the receipts builder.

## File Structure

| File | Responsibility |
|---|---|
| `supabase/changes/2026-11-30-send-thank-you-letter.sql` (new) | Lock trigger + `send_thank_you_letter()`; Leon runs it live |
| `supabase/schema.sql` (modify) | Mirror the trigger and function |
| `docs/01-schema.md` (modify, section 6c) | Document sending and the lock |
| `src/lib/thank-you-email.ts` (new) | Draft email subject and body |
| `src/types/thank-you.ts` (modify) | `SendableLetter` type |
| `src/lib/thank-you-data.ts` (modify) | `SENDABLE_LETTER_SELECT` and `toSendableLetter()` |
| `src/app/donor-care/receipts/send-receipt/actions.ts` (new) | Server action `sendThankYouLetter` |
| `src/app/donor-care/receipts/send-receipt/page.tsx` (rewrite) | Server page: load the letter, build the draft email |
| `src/components/receipts/SendThankYouForm.tsx` (new) | Client form: letter preview, send details, confirm and send |
| `e2e/thank-you-email.spec.ts`, `e2e/send-receipt-data.spec.ts`, `e2e/send-receipt.spec.ts` (new, untracked) | Pure tests and live tests |
| `docs/superpowers/specs/2026-11-30-dti0-30-send-receipt-design.md` (modify) | "What changed while building" note |

---

### Task 1: The `send_thank_you_letter()` function and the lock trigger (SQL), mirrored and documented

**Files:**
- Create: `supabase/changes/2026-11-30-send-thank-you-letter.sql`
- Modify: `supabase/schema.sql` (insert right after the `GRANT EXECUTE ON FUNCTION public.generate_thank_you_letter(...)` line)
- Modify: `docs/01-schema.md` (section `## 6c. thank_you_letters`)

**Interfaces:**
- Consumes: table `thank_you_letters` and `generate_thank_you_letter()` (DTI0-28); `transactions`, `donor_profiles`, `donor_outreach_activities`, `user_accounts`, `officer_profiles`; enums `delivery_preference_enum`, `engagement_status_enum`.
- Produces: `public.send_thank_you_letter(p_letter_id BIGINT, p_email_subject TEXT DEFAULT NULL, p_email_body TEXT DEFAULT NULL) RETURNS thank_you_letters` (called by Task 4 as `supabase.rpc("send_thank_you_letter", { p_letter_id, p_email_subject, p_email_body })`); trigger `trigger_block_sent_thank_you_letter_changes`.

- [ ] **Step 1: Create the SQL change file**

```sql
-- ==============================================================================
-- DTI0-30: send_thank_you_letter() and the lock on sent thank-you letters
-- File: supabase/changes/2026-11-30-send-thank-you-letter.sql
-- Run once in the Supabase SQL editor, AFTER 2026-11-30-thank-you-letters.sql
-- (it needs the thank_you_letters table). Safe to run again.
-- ==============================================================================
-- (Everything below is mirrored in supabase/schema.sql.)

-- ------------------------------------------------------------------
-- 1. Lock: a thank-you letter that is already Sent cannot be changed any more.
--    The letter, the amount and the dispatch details are locked. The only change allowed
--    is Postgres clearing created_by (ON DELETE SET NULL) when the officer's account is deleted,
--    plus the updated_at stamp that goes with it.
--    (Reopening one will need a higher role's approval; that is a separate feature.)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_sent_thank_you_letter_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Sent'
     AND (to_jsonb(NEW) - 'created_by' - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'created_by' - 'updated_at') THEN
    RAISE EXCEPTION 'Thank-you letter % has already been sent and can no longer be changed.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_block_sent_thank_you_letter_changes ON thank_you_letters;
CREATE TRIGGER trigger_block_sent_thank_you_letter_changes
  BEFORE UPDATE ON thank_you_letters
  FOR EACH ROW EXECUTE FUNCTION public.block_sent_thank_you_letter_changes();

-- ------------------------------------------------------------------
-- 2. send_thank_you_letter(): in ONE transaction
--      a) check the letter is still Generated and its transaction is in Dispatch Preparation
--         (or already Transaction Finalized),
--      b) refuse an email send when the donor has no valid email address,
--      c) mark the letter Sent, stamp the time and save the email subject and message,
--      d) finalize the transaction: status Transaction Finalized, fulfillment_date = today (Manila),
--         keeping a fulfillment_date that is already set,
--      e) add a line to the donor's history (donor_outreach_activities).
--    The delivery is NOT a parameter: the letter already holds it (the letter text depends on it).
--    The donor's engagement_status is NOT changed.
--    Called by the Send Receipt screen's server action: supabase.rpc('send_thank_you_letter', {...}).
--    Runs as the caller, so the thank_you_letters policies decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_thank_you_letter(
  p_letter_id BIGINT,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS thank_you_letters
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  letter thank_you_letters;
  sent thank_you_letters;
  tx transactions;
  donor_email TEXT;
  donor_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
  by_email BOOLEAN;
BEGIN
  -- FOR UPDATE locks the row, and a role without the update policy simply finds nothing.
  SELECT * INTO letter FROM thank_you_letters WHERE id = p_letter_id FOR UPDATE;
  IF NOT FOUND OR letter.status <> 'Generated' THEN
    RAISE EXCEPTION 'Thank-you letter % was not found, was already sent, or you are not allowed to send it', p_letter_id;
  END IF;

  SELECT * INTO tx FROM transactions WHERE id = letter.transaction_id FOR UPDATE;
  IF tx.treasury_clearance_status NOT IN ('Dispatch Preparation', 'Transaction Finalized') THEN
    RAISE EXCEPTION 'Transaction % is no longer ready for dispatch, so its thank-you letter cannot be sent', tx.id;
  END IF;

  SELECT dp.email_address, dp.engagement_status
    INTO donor_email, donor_status
    FROM donor_profiles dp
   WHERE dp.id = tx.donor_id;

  -- An emailed PDF needs an address to go to. Checked before anything is changed.
  -- Same pattern as isValidEmail() in the app: name@domain.tld with no spaces.
  by_email := letter.delivery_preference = 'Email PDF (Softcopy)';
  IF by_email AND (donor_email IS NULL OR donor_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') THEN
    RAISE EXCEPTION 'This donor has no valid email address. Add one on the donor record, or go back and regenerate the letter with Postal Mail or Hand Delivered.';
  END IF;

  UPDATE thank_you_letters
     SET status = 'Sent',
         dispatched_at = NOW(),
         email_subject = CASE WHEN by_email THEN p_email_subject END,
         email_body = CASE WHEN by_email THEN p_email_body END
   WHERE id = p_letter_id
   RETURNING * INTO sent;

  -- Sending finalizes the transaction. A fulfillment_date that is already set is kept.
  UPDATE transactions
     SET treasury_clearance_status = 'Transaction Finalized',
         fulfillment_date = COALESCE(fulfillment_date, (NOW() AT TIME ZONE 'Asia/Manila')::date)
   WHERE id = tx.id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  -- The donor's status stays as it is; the history line records what it was at the time.
  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    tx.donor_id,
    donor_status,
    'Thank-you letter (OR No. ' || tx.official_receipt_no || ') sent by ' || letter.delivery_preference::text,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_thank_you_letter(BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_thank_you_letter(BIGINT, TEXT, TEXT) TO authenticated;
```

- [ ] **Step 2: Mirror it in `supabase/schema.sql`**

Insert the same two blocks (everything from the `-- 1. Lock:` comment through the final `GRANT`, without the file header) after this existing line, leaving one blank line before and after:

```sql
GRANT EXECUTE ON FUNCTION public.generate_thank_you_letter(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, delivery_preference_enum) TO authenticated;
```

Use the `Edit` tool with that line as the anchor (it is unique).

- [ ] **Step 3: Update `docs/01-schema.md` section 6c**

Replace the line
`Empty until a letter is sent (DTI0-30, Send Receipt).`
with
`Empty until a letter is sent (Send Receipt). When it is sent, the email fields hold the subject and message that went out (for Postal Mail and Hand Delivered they stay empty).`

Replace the sentence
`Generating does not change the transaction's `treasury_clearance_status` and writes no history line; the transaction is finalized when the letter is sent (DTI0-30).`
with
`Generating does not change the transaction's `treasury_clearance_status` and writes no history line; the transaction is finalized when the letter is sent.`

Add this paragraph after the sentence about who can read and write letters:

```markdown
Sending a letter (`send_thank_you_letter()`) marks it `Sent`, stores `dispatched_at`, `email_subject` and `email_body`, finalizes the transaction (`treasury_clearance_status` becomes `Transaction Finalized`, and `fulfillment_date` is set to today in Manila time unless it already has a date), and adds a line to `donor_outreach_activities` ("Thank-you letter (OR No. ...) sent by ..."), all in the same transaction. It only works on a `Generated` letter whose transaction is in `Dispatch Preparation` or already `Transaction Finalized`, and an `Email PDF (Softcopy)` send needs a valid donor email address. The delivery is the one saved on the letter. It does not change the donor's `engagement_status`. A database trigger (`trigger_block_sent_thank_you_letter_changes`) locks a letter that is already `Sent`: its content and dispatch details cannot change. The only exception is `created_by`, which Postgres clears when the officer's account is deleted. Reopening a sent letter will need a higher role's approval (a separate feature).
```

- [ ] **Step 4: Check the SQL by eye**

Run: `grep -n "send_thank_you_letter\|block_sent_thank_you" supabase/schema.sql supabase/changes/2026-11-30-send-thank-you-letter.sql docs/01-schema.md`
Expected: each name appears in the change file and `schema.sql`; `send_thank_you_letter` and `trigger_block_sent_thank_you_letter_changes` appear in the docs paragraph.

- [ ] **Step 5: Leon runs the SQL live**

Leon pastes the content of `supabase/changes/2026-11-30-send-thank-you-letter.sql` into the Supabase SQL editor and runs it. Claude does not run it. Afterwards Claude verifies with read-only queries only:

```sql
select proname, pronargs from pg_proc where proname = 'send_thank_you_letter';
select tgname from pg_trigger where tgname = 'trigger_block_sent_thank_you_letter_changes';
```
Expected: one function row (3 arguments) and one trigger row.

- [ ] **Step 6: Commit**

```bash
git add supabase/changes/2026-11-30-send-thank-you-letter.sql supabase/schema.sql docs/01-schema.md
git commit -m "feat(donor-care): send_thank_you_letter() and the lock on sent letters (DTI0-30)"
```

---

### Task 2: The draft email text (`thank-you-email.ts`)

**Files:**
- Create: `src/lib/thank-you-email.ts`
- Test (untracked): `e2e/thank-you-email.spec.ts`

**Interfaces:**
- Consumes: `buildSalutation(contactName: string): string` and `formatPeso(amount: number): string` from `@/lib/letter`.
- Produces: `buildEmailSubject(donorName: string): string` and `buildEmailBody(details: { contact: string; donorName: string; campaign: string; amount: number; orNo: string; certificateNo: string | null; senderName: string; senderTitle: string | null }): string` (used by Task 5's page).

- [ ] **Step 1: Write the failing test** (`e2e/thank-you-email.spec.ts`)

```ts
import { test, expect } from "@playwright/test";
import { buildEmailBody, buildEmailSubject } from "../src/lib/thank-you-email";

// Pure-function tests: no browser, no database.

test("the subject names the donor", () => {
  expect(buildEmailSubject("Phinma Foundation")).toBe(
    "Thank you for your gift to Caritas Manila: Phinma Foundation",
  );
});

const details = {
  contact: "Mr. Jose Perfecto",
  donorName: "Phinma Foundation",
  campaign: "Health and Disaster Relief",
  amount: 1200000,
  orNo: "OR-2026-8841",
  certificateNo: "COD-2026-0419",
  senderName: "Jane Reyes",
  senderTitle: "Donor Care Officer",
};

test("the body greets the contact and names the donor, amount, campaign and OR number", () => {
  const body = buildEmailBody(details);
  expect(body.startsWith("Dear Mr. Perfecto,")).toBe(true);
  expect(body).toContain("Greetings of Peace and Compassion from Caritas Manila!");
  expect(body).toContain("thank-you letter for Phinma Foundation");
  expect(body).toContain("1,200,000.00");
  expect(body).toContain("Health and Disaster Relief");
  expect(body).toContain("Official Receipt (OR) No. OR-2026-8841");
});

test("the body mentions the certificate when there is one, and leaves it out when there is none", () => {
  expect(buildEmailBody(details)).toContain("Certificate of Donation No. COD-2026-0419");
  expect(buildEmailBody({ ...details, certificateNo: null })).not.toContain("Certificate of Donation");
});

test("the body signs off with the sender", () => {
  expect(
    buildEmailBody(details).endsWith(
      "In opus interesti,\nJane Reyes\nDonor Care Officer\nCaritas Manila",
    ),
  ).toBe(true);
});

test("the body leaves out the sender's title when there is none", () => {
  const body = buildEmailBody({ ...details, senderTitle: null });
  expect(body.endsWith("In opus interesti,\nJane Reyes\nCaritas Manila")).toBe(true);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx playwright test e2e/thank-you-email.spec.ts`
Expected: FAIL, "Cannot find module '../src/lib/thank-you-email'".

- [ ] **Step 3: Write the implementation** (`src/lib/thank-you-email.ts`)

```ts
import { buildSalutation, formatPeso } from "./letter";

// The starting subject and message for the email that carries the thank-you letter PDF.
// The officer can edit all of it or clear it and write their own.

export function buildEmailSubject(donorName: string): string {
  return `Thank you for your gift to Caritas Manila: ${donorName}`;
}

export function buildEmailBody(details: {
  contact: string;
  donorName: string;
  campaign: string;
  // What was collected (the letter's cleared amount).
  amount: number;
  orNo: string;
  // The certificate of donation, or null when none was requested.
  certificateNo: string | null;
  // The person sending the email (their name and title end the message).
  senderName: string;
  senderTitle: string | null;
}): string {
  const certificate = details.certificateNo
    ? ` The letter also gives Certificate of Donation No. ${details.certificateNo}.`
    : "";
  return [
    buildSalutation(details.contact),
    "Greetings of Peace and Compassion from Caritas Manila!",
    `Attached is our thank-you letter for ${details.donorName}. It is the receipt for your gift of ${formatPeso(details.amount)} to our ${details.campaign} campaign, under Official Receipt (OR) No. ${details.orNo}.${certificate}`,
    "Please let us know if you have any questions about your gift.",
    "Thank you for walking with us in serving the least among us.",
    [
      "In opus interesti,",
      details.senderName,
      details.senderTitle,
      "Caritas Manila",
    ]
      .filter(Boolean)
      .join("\n"),
  ].join("\n\n");
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx playwright test e2e/thank-you-email.spec.ts`
Expected: 5 passed.

- [ ] **Step 5: Lint and commit** (the spec file is NOT committed)

```bash
npx eslint src/lib/thank-you-email.ts
git add src/lib/thank-you-email.ts
git commit -m "feat(donor-care): draft email for the thank-you letter (DTI0-30)"
```

---

### Task 3: The `SendableLetter` type and the loader helper

**Files:**
- Modify: `src/types/thank-you.ts` (append)
- Modify: `src/lib/thank-you-data.ts` (append; reuse its private `firstOf`)
- Test (untracked): `e2e/send-receipt-data.spec.ts`

**Interfaces:**
- Consumes: `DeliveryPreferenceEnum`, `ThankYouLetterStatusEnum`, `TreasuryClearanceStatusEnum` from `@/types`; `firstOf` already defined in `thank-you-data.ts`.
- Produces: type `SendableLetter`; `SENDABLE_LETTER_SELECT: string`; `toSendableLetter(raw: unknown): SendableLetter | null` (used by Tasks 4 and 5).

- [ ] **Step 1: Write the failing test** (`e2e/send-receipt-data.spec.ts`)

```ts
import { test, expect } from "@playwright/test";
import { toSendableLetter } from "../src/lib/thank-you-data";

// Pure-function tests: no browser, no database.

const txRow = {
  id: 521,
  official_receipt_no: "OR-2026-8841",
  campaign_name: "Health and Disaster Relief",
  treasury_clearance_status: "Dispatch Preparation",
  fulfillment_date: null,
  donor_profiles: {
    donor_name: "Phinma Foundation",
    primary_contact_person: "Mr. Jose Perfecto",
    email_address: "p.perfecto@phinma.com.ph",
    delivery_address: "Makati City",
  },
  certificate_of_donation: [{ certificate_no: "COD-2026-0419" }],
};

const letterRow = {
  id: 7,
  status: "Generated",
  letter_text: "Dear Mr. Perfecto,",
  letter_date: "2026-11-30",
  delivery_preference: "Email PDF (Softcopy)",
  dispatched_at: null,
  email_subject: null,
  email_body: null,
  cleared_amount: "450000.00",
  transactions: txRow,
};

test("builds the sendable letter, with the amount as a number and the certificate number", () => {
  const letter = toSendableLetter(letterRow)!;
  expect(letter.id).toBe(7);
  expect(letter.cleared_amount).toBe(450000);
  expect(letter.transaction.official_receipt_no).toBe("OR-2026-8841");
  expect(letter.donor.donor_name).toBe("Phinma Foundation");
  expect(letter.certificate_no).toBe("COD-2026-0419");
});

test("accepts a transaction or a donor that comes back as a one-item list", () => {
  const letter = toSendableLetter({
    ...letterRow,
    transactions: [{ ...txRow, donor_profiles: [txRow.donor_profiles] }],
  })!;
  expect(letter.donor.primary_contact_person).toBe("Mr. Jose Perfecto");
});

test("has no certificate number when there is no certificate", () => {
  const letter = toSendableLetter({
    ...letterRow,
    transactions: { ...txRow, certificate_of_donation: [] },
  })!;
  expect(letter.certificate_no).toBeNull();
});

test("returns null when the letter has no transaction or no donor", () => {
  expect(toSendableLetter({ ...letterRow, transactions: null })).toBeNull();
  expect(
    toSendableLetter({ ...letterRow, transactions: { ...txRow, donor_profiles: null } }),
  ).toBeNull();
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx playwright test e2e/send-receipt-data.spec.ts`
Expected: FAIL, `toSendableLetter` is not exported / is not a function.

- [ ] **Step 3: Add the type** (append to `src/types/thank-you.ts`)

First change the import line at the top of the file from
`import type { DeliveryPreferenceEnum } from "@/types";`
to
`import type {
  DeliveryPreferenceEnum,
  ThankYouLetterStatusEnum,
  TreasuryClearanceStatusEnum,
} from "@/types";`
then append:

```ts
// A saved letter plus the transaction, donor and certificate fields the Send Receipt screen shows.
// Built from the database row by toSendableLetter in src/lib/thank-you-data.ts.
export type SendableLetter = {
  id: number;
  status: ThankYouLetterStatusEnum;
  letter_text: string;
  letter_date: string;
  delivery_preference: DeliveryPreferenceEnum;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  // What the letter thanks the donor for (copied from the transaction when the letter was saved).
  cleared_amount: number | null;
  transaction: {
    id: number;
    official_receipt_no: string;
    campaign_name: string;
    treasury_clearance_status: TreasuryClearanceStatusEnum;
    fulfillment_date: string | null;
  };
  donor: {
    donor_name: string;
    primary_contact_person: string;
    email_address: string | null;
    delivery_address: string | null;
  };
  // The certificate of donation, or null when none was requested.
  certificate_no: string | null;
};
```

- [ ] **Step 4: Add the helper** (append to `src/lib/thank-you-data.ts`; also add `SendableLetter` to the existing `@/types/thank-you` import and `ThankYouLetterStatusEnum`, `TreasuryClearanceStatusEnum` to the `@/types` import)

```ts
// The columns the Send Receipt screen and its server action need: the letter, its transaction,
// the donor and the certificate number.
export const SENDABLE_LETTER_SELECT = `id, status, letter_text, letter_date, delivery_preference,
  dispatched_at, email_subject, email_body, cleared_amount,
  transactions ( id, official_receipt_no, campaign_name, treasury_clearance_status, fulfillment_date,
    donor_profiles ( donor_name, primary_contact_person, email_address, delivery_address ),
    certificate_of_donation ( certificate_no ) )`;

type SendableTransactionRow = {
  id: number;
  official_receipt_no: string;
  campaign_name: string;
  treasury_clearance_status: TreasuryClearanceStatusEnum;
  fulfillment_date: string | null;
  donor_profiles: SendableLetter["donor"] | SendableLetter["donor"][] | null;
  certificate_of_donation: { certificate_no: string } | { certificate_no: string }[] | null;
};

type SendableLetterRow = {
  id: number;
  status: ThankYouLetterStatusEnum;
  letter_text: string;
  letter_date: string;
  delivery_preference: DeliveryPreferenceEnum;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  cleared_amount: number | string | null;
  transactions: SendableTransactionRow | SendableTransactionRow[] | null;
};

// Turns one row from SENDABLE_LETTER_SELECT into a SendableLetter. The amount is a number even if
// the database sent it as text. Returns null when the letter has no transaction or no donor, so
// the caller shows "not found" instead of crashing.
export function toSendableLetter(raw: unknown): SendableLetter | null {
  const row = raw as SendableLetterRow;
  const transaction = firstOf(row.transactions);
  const donor = firstOf(transaction?.donor_profiles);
  if (!transaction || !donor) return null;
  return {
    id: row.id,
    status: row.status,
    letter_text: row.letter_text,
    letter_date: row.letter_date,
    delivery_preference: row.delivery_preference,
    dispatched_at: row.dispatched_at,
    email_subject: row.email_subject,
    email_body: row.email_body,
    cleared_amount: row.cleared_amount === null ? null : Number(row.cleared_amount),
    transaction: {
      id: transaction.id,
      official_receipt_no: transaction.official_receipt_no,
      campaign_name: transaction.campaign_name,
      treasury_clearance_status: transaction.treasury_clearance_status,
      fulfillment_date: transaction.fulfillment_date,
    },
    donor,
    certificate_no: firstOf(transaction.certificate_of_donation)?.certificate_no ?? null,
  };
}
```

- [ ] **Step 5: Run the tests and see them pass**

Run: `npx playwright test e2e/send-receipt-data.spec.ts e2e/thank-you-data.spec.ts`
Expected: all passed (the existing `thank-you-data.spec.ts` is on the e2e branch; if it is not in this working tree, run only the new spec: 4 passed).

- [ ] **Step 6: Type-check, lint and commit** (the spec file is NOT committed)

```bash
npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "thank-you" || echo "no type errors in thank-you files"
npx eslint src/types/thank-you.ts src/lib/thank-you-data.ts
git add src/types/thank-you.ts src/lib/thank-you-data.ts
git commit -m "feat(donor-care): load a saved thank-you letter for sending (DTI0-30)"
```

---

### Task 4: The `sendThankYouLetter` server action

**Files:**
- Create: `src/app/donor-care/receipts/send-receipt/actions.ts`

**Interfaces:**
- Consumes: `SENDABLE_LETTER_SELECT`, `toSendableLetter` (Task 3); `thankYouFileName` from `@/lib/thank-you-letter`; `buildProposalPdf(letterText, title)` from `@/lib/proposal-pdf`; `sendMail`, `MailMode` from `@/lib/mail`; `isValidEmail` from `@/lib/proposals-data`; `canWrite`, `isUserRole` from `@/lib/access`; the SQL function from Task 1.
- Produces: `sendThankYouLetter(input: SendThankYouInput): Promise<SendThankYouResult>` plus the exported types `SendThankYouInput` and `SendThankYouResult` (used by Task 5's form).

- [ ] **Step 1: Write the server action**

```ts
"use server";

import { createClient } from "@/lib/supabase/server";
import { canWrite, isUserRole } from "@/lib/access";
import { isValidEmail } from "@/lib/proposals-data";
import { sendMail, type MailMode } from "@/lib/mail";
import { buildProposalPdf } from "@/lib/proposal-pdf";
import { SENDABLE_LETTER_SELECT, toSendableLetter } from "@/lib/thank-you-data";
import { thankYouFileName } from "@/lib/thank-you-letter";
import type { DeliveryPreferenceEnum } from "@/types";

export type SendThankYouInput = {
  letterId: number;
  // Only used when the letter's delivery is Email PDF (Softcopy).
  subject: string;
  body: string;
};

export type SendThankYouResult =
  | {
      ok: true;
      // The delivery saved on the letter (the screen does not choose it).
      delivery: DeliveryPreferenceEnum;
      // For email: how it was handled (see MAIL_MODE in src/lib/mail.ts) and where it went.
      mailMode: MailMode | null;
      deliveredTo: string | null;
    }
  | {
      ok: false;
      error: string;
      // Set only when the email went out but the letter could not be marked Sent,
      // so the screen can stop the officer from sending it a second time.
      emailAlreadySent?: true;
    };

// Dispatches a saved thank-you letter. For email it attaches the PDF and sends the message, and
// only when that works does it mark the letter Sent, finalize the transaction and add the history
// line through the send_thank_you_letter function. The role is checked here before any mail work
// (reading a letter is open to Division Head, so the database alone would only stop the final update).
export async function sendThankYouLetter(
  input: SendThankYouInput,
): Promise<SendThankYouResult> {
  if (
    !Number.isInteger(input.letterId) ||
    typeof input.subject !== "string" ||
    typeof input.body !== "string"
  ) {
    return { ok: false, error: "That request was not valid." };
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user)
    return { ok: false, error: "You are signed out. Sign in again." };

  // Only roles that may write in Donor Care can send. A missing role or account row is refused
  // here, because canWrite(null) would otherwise say yes.
  const { data: me } = await supabase
    .from("user_accounts")
    .select("user_role, email_address")
    .eq("auth_user_id", auth.user.id)
    .maybeSingle();
  const role = me?.user_role;
  if (!isUserRole(role) || !canWrite(role, "donor-care")) {
    return { ok: false, error: "Your role cannot send thank-you letters." };
  }

  const { data } = await supabase
    .from("thank_you_letters")
    .select(SENDABLE_LETTER_SELECT)
    .eq("id", input.letterId)
    .maybeSingle();
  const letter = data ? toSendableLetter(data) : null;
  if (!letter) return { ok: false, error: "That letter was not found." };
  if (letter.status !== "Generated") {
    return { ok: false, error: "That letter has already been sent." };
  }

  // The delivery is the one saved on the letter, because the letter text depends on it.
  const delivery = letter.delivery_preference;
  const isEmail = delivery === "Email PDF (Softcopy)";
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (isEmail && (!subject || !body)) {
    return { ok: false, error: "Enter a subject and a message for the email." };
  }
  if (isEmail && subject.length > 200) {
    return {
      ok: false,
      error: "The subject is too long (200 characters at most).",
    };
  }

  let mailMode: MailMode | null = null;
  let deliveredTo: string | null = null;

  if (isEmail) {
    const recipient = letter.donor.email_address?.trim() ?? "";
    if (!isValidEmail(recipient)) {
      return {
        ok: false,
        error:
          "This donor has no valid email address. Add one on the donor record, or go back and regenerate the letter with Postal Mail or Hand Delivered.",
      };
    }

    try {
      const pdf = await buildProposalPdf(letter.letter_text, "Receipt");
      const result = await sendMail({
        to: recipient,
        subject,
        text: body,
        // Replies go to the officer who sends, not to the shared sending account.
        replyTo: me?.email_address ?? undefined,
        attachments: [
          {
            filename: thankYouFileName(letter.donor.donor_name, letter.letter_date),
            content: pdf,
            contentType: "application/pdf",
          },
        ],
      });
      mailMode = result.mode;
      deliveredTo = result.deliveredTo;
    } catch (error) {
      console.error("Sending the thank-you email failed:", error);
      return {
        ok: false,
        error:
          "The email could not be sent, so the letter was not marked as sent. Try again.",
      };
    }
  }

  const { error } = await supabase.rpc("send_thank_you_letter", {
    p_letter_id: input.letterId,
    p_email_subject: isEmail ? subject : null,
    p_email_body: isEmail ? body : null,
  });
  if (error) {
    console.error("send_thank_you_letter failed:", error);
    if (isEmail) {
      return {
        ok: false,
        error:
          "The email was sent, but the letter could not be marked as sent. Tell the team before trying again.",
        emailAlreadySent: true,
      };
    }
    return { ok: false, error: "The letter could not be marked as sent." };
  }

  return { ok: true, delivery, mailMode, deliveredTo };
}
```

- [ ] **Step 2: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "send-receipt|thank-you" || echo "no type errors in these files"
npx eslint src/app/donor-care/receipts/send-receipt/actions.ts
```
Expected: no type errors and no lint output. If `user_accounts.email_address` is not in the generated select type, check `src/types/database.ts` for the `UserAccount` field name (it is `email_address`; `sendRenewal` selects it the same way).

- [ ] **Step 3: Commit**

```bash
git add src/app/donor-care/receipts/send-receipt/actions.ts
git commit -m "feat(donor-care): server action to send a thank-you letter (DTI0-30)"
```

---

### Task 5: The Send Receipt page and form

**Files:**
- Rewrite: `src/app/donor-care/receipts/send-receipt/page.tsx`
- Create: `src/components/receipts/SendThankYouForm.tsx`

**Interfaces:**
- Consumes: `SENDABLE_LETTER_SELECT`, `toSendableLetter`, type `SendableLetter` (Task 3); `buildEmailSubject`, `buildEmailBody` (Task 2); `sendThankYouLetter` (Task 4); `LetterPreview` (props `text`, `toolbarLeading`, `toolbarTrailing`); `getMailMode`, `MailMode` from `@/lib/mail`; `useUserRole().canWriteModule`; `setPendingToast`; `thankYouFileName`; `formatPeso`; `isValidEmail`; `../skeleton` (receipts skeleton).
- Produces: the finished screen. `SendThankYouForm` props: `{ letter: SendableLetter; template: { subject: string; body: string }; mailMode: MailMode }`.

- [ ] **Step 1: Rewrite the page** (`src/app/donor-care/receipts/send-receipt/page.tsx`)

```tsx
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SendThankYouForm } from "@/components/receipts/SendThankYouForm";
import { getNavbarPreset, moduleName } from "@/app/donor-care/struct";
import { getMailMode } from "@/lib/mail";
import { SENDABLE_LETTER_SELECT, toSendableLetter } from "@/lib/thank-you-data";
import { buildEmailBody, buildEmailSubject } from "@/lib/thank-you-email";
import { createClient } from "@/lib/supabase/server";
import ReceiptsSkeleton from "../skeleton";

// Same tab title the other Donor Care pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Send Receipt` };

type SearchParams = Promise<{ letterId?: string }>;

function LetterNotFound({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-5 space-y-3 text-sm">
      <p>{message}</p>
      <Link
        href="/donor-care/receipts"
        className="text-brand-primary cursor-pointer underline"
      >
        Back to the receipts builder
      </Link>
    </div>
  );
}

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function SendReceiptLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { letterId } = await searchParams;
  const missing =
    "That letter was not found. Generate one from the receipts builder first.";
  if (!letterId || !/^\d+$/.test(letterId)) {
    return <LetterNotFound message={missing} />;
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const [letterResult, accountResult] = await Promise.all([
    supabase
      .from("thank_you_letters")
      .select(SENDABLE_LETTER_SELECT)
      .eq("id", letterId)
      .maybeSingle(),
    supabase
      .from("user_accounts")
      .select("officer_profiles ( full_name, job_title )")
      .eq("auth_user_id", auth.user?.id ?? "")
      .maybeSingle(),
  ]);

  if (letterResult.error) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load the letter: {letterResult.error.message}
      </p>
    );
  }
  const letter = letterResult.data ? toSendableLetter(letterResult.data) : null;
  if (!letter) return <LetterNotFound message={missing} />;

  // The officer who is signed in ends the email.
  const profile = (
    accountResult.data as {
      officer_profiles: { full_name: string; job_title: string | null } | null;
    } | null
  )?.officer_profiles;
  const template = {
    subject: buildEmailSubject(letter.donor.donor_name),
    body: buildEmailBody({
      contact: letter.donor.primary_contact_person,
      donorName: letter.donor.donor_name,
      campaign: letter.transaction.campaign_name,
      amount: letter.cleared_amount ?? 0,
      orNo: letter.transaction.official_receipt_no,
      certificateNo: letter.certificate_no,
      senderName: profile?.full_name ?? "[your name]",
      senderTitle: profile?.job_title ?? null,
    }),
  };

  return (
    <SendThankYouForm letter={letter} template={template} mailMode={getMailMode()} />
  );
}

export default function SendReceiptPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    // Highlights the "Receipts" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">Send receipt</h1>
        </div>

        <Suspense fallback={<ReceiptsSkeleton />}>
          <SendReceiptLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
```

- [ ] **Step 2: Create the form** (`src/components/receipts/SendThankYouForm.tsx`)

```tsx
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, FileText, Paperclip, Send, TriangleAlert } from "lucide-react";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { formatPeso } from "@/lib/letter";
import type { MailMode } from "@/lib/mail";
import { isValidEmail } from "@/lib/proposals-data";
import { thankYouFileName } from "@/lib/thank-you-letter";
import { setPendingToast } from "@/lib/toast";
import { useUserRole } from "@/lib/use-user-role";
import type { SendableLetter } from "@/types/thank-you";
import { sendThankYouLetter } from "@/app/donor-care/receipts/send-receipt/actions";

const fieldClass =
  "border-dropdown-stroke rounded-dropdown bg-surface-white w-full border px-3 text-sm";
const secondaryButton =
  "border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] border bg-white px-3 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50";

// Always shown in Manila time, so the server render and the browser render print the same text.
function formatSentAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  });
}

type Props = {
  letter: SendableLetter;
  // The starting email, built on the server. The officer can change all of it.
  template: { subject: string; body: string };
  // Nothing is really delivered unless this is "send".
  mailMode: MailMode;
};

export function SendThankYouForm({ letter, template, mailMode }: Props) {
  const router = useRouter();
  const { canWriteModule, isLoading: roleLoading } = useUserRole();
  // Until the role has loaded we cannot tell, so nobody is offered the controls yet.
  const canSend = !roleLoading && canWriteModule("donor-care");

  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the email went out but the letter was not marked Sent: sending again would
  // email the donor twice, so the controls stay locked.
  const [emailSent, setEmailSent] = useState(false);

  const donor = letter.donor;
  const delivery = letter.delivery_preference;
  const alreadySent = letter.status === "Sent";
  const showControls = !alreadySent && canSend;
  const isEmail = delivery === "Email PDF (Softcopy)";
  // Same check the server runs before sending, so the screen never offers a send that will fail.
  const hasEmail = isValidEmail(donor.email_address);
  const fileName = thankYouFileName(donor.donor_name, letter.letter_date);
  const realDelivery = mailMode === "send";
  const sendLabel = isEmail ? "Send to donor" : "Mark as dispatched";

  // The browser suggests the page title as the name when saving a PDF, so use the file name
  // while printing (also for Ctrl+P), then put the original title back. Chrome adds ".pdf" itself.
  useEffect(() => {
    let originalTitle = document.title;
    const useFileName = () => {
      originalTitle = document.title;
      document.title = fileName.replace(/\.pdf$/, "");
    };
    const restoreTitle = () => {
      document.title = originalTitle;
    };
    window.addEventListener("beforeprint", useFileName);
    window.addEventListener("afterprint", restoreTitle);
    return () => {
      window.removeEventListener("beforeprint", useFileName);
      window.removeEventListener("afterprint", restoreTitle);
    };
  }, [fileName]);

  async function handleSend() {
    setSending(true);
    setError(null);
    let result: Awaited<ReturnType<typeof sendThankYouLetter>>;
    try {
      result = await sendThankYouLetter({ letterId: letter.id, subject, body });
    } catch {
      setSending(false);
      setConfirming(false);
      setError(
        "The letter could not be sent. Check your connection and try again.",
      );
      return;
    }
    if (!result.ok) {
      setSending(false);
      setConfirming(false);
      setError(result.error);
      if (result.emailAlreadySent) setEmailSent(true);
      return;
    }
    // Stay in the "sending" state on success so the button cannot be pressed twice
    // while the page changes.
    const name = donor.donor_name;
    const message =
      result.mailMode && result.mailMode !== "send"
        ? `Thank-you letter for ${name} marked as sent (test mode: no email reached the donor). Transaction finalized.`
        : result.delivery === "Email PDF (Softcopy)"
          ? `Thank-you letter sent to ${name}. Transaction finalized.`
          : `Thank-you letter for ${name} recorded as sent by ${result.delivery.toLowerCase()}. Transaction finalized.`;
    setPendingToast({ title: "Receipt Sent", message, type: "success" });
    router.push("/donor-care/transactions");
  }

  const details: [string, string][] = [
    ["Delivery", delivery],
    [
      isEmail ? "To" : "Delivery address",
      isEmail
        ? donor.email_address || "No email on record"
        : donor.delivery_address || "No address on record",
    ],
    ["Attachments", `Thank-you letter (${fileName})`],
    [
      "Transaction",
      `${letter.transaction.official_receipt_no}${
        letter.cleared_amount === null ? "" : ` · ${formatPeso(letter.cleared_amount)}`
      }`,
    ],
  ];

  return (
    <div className="mt-5 space-y-4">
      {/* Top row: back link and the send button (not printed) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/donor-care/transactions/edit-transaction?id=${letter.transaction.id}`}
          className="text-text-secondary hover:text-text-primary inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to transaction
        </Link>
        {showControls && (
          <button
            type="button"
            disabled={sending || emailSent || confirming || (isEmail && !hasEmail)}
            onClick={() => setConfirming(true)}
            className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Send className="size-4" aria-hidden="true" />
            {sendLabel}
          </button>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Left: the saved letter, as it was generated */}
        <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border">
          <LetterPreview
            text={letter.letter_text}
            toolbarLeading={
              <>
                <FileText className="size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate text-[13px] font-medium">
                  {fileName}
                </span>
                <span
                  className={
                    alreadySent
                      ? "border-border-soft bg-surface-soft text-text-secondary hidden h-[22px] shrink-0 items-center rounded-[4px] border px-2 text-xs font-medium xl:inline-flex"
                      : "border-border-warning bg-surface-amber text-text-warning hidden h-[22px] shrink-0 items-center rounded-[4px] border px-2 text-xs font-medium xl:inline-flex"
                  }
                >
                  {alreadySent ? "Sent" : "Dispatch prepared"}
                </span>
              </>
            }
            toolbarTrailing={
              // The browser's print dialog has a "Save as PDF" destination.
              <button
                type="button"
                onClick={() => window.print()}
                className={`${secondaryButton} shrink-0`}
              >
                <Download className="size-4" aria-hidden="true" />
                Download PDF
              </button>
            }
          />
        </div>

        {/* Right: send details, status, email and confirmation (not printed) */}
        <div className="no-print border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
          <div className="space-y-4 px-5 py-4">
            <h2 className="text-base font-semibold">Send details</h2>
            <dl className="grid grid-cols-1 gap-y-3">
              {details.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-text-secondary text-[13px] font-medium">
                    {label}
                  </dt>
                  <dd className="text-sm break-words">{value}</dd>
                </div>
              ))}
            </dl>

            <div
              role="status"
              className="border-border-soft rounded-[6px] border bg-white px-3 py-2.5 text-sm"
            >
              <p className="text-text-secondary text-[13px] font-medium">
                Dispatch status
              </p>
              {alreadySent ? (
                <>
                  <p className="mt-1 font-medium">
                    Sent
                    {letter.dispatched_at
                      ? ` on ${formatSentAt(letter.dispatched_at)}`
                      : ""}{" "}
                    via {delivery}. Transaction finalized.
                  </p>
                  {letter.email_subject && (
                    <p className="mt-2 text-[13px]">
                      <span className="font-medium">Subject:</span>{" "}
                      {letter.email_subject}
                    </p>
                  )}
                  {letter.email_body && (
                    <p className="mt-1 text-[13px] whitespace-pre-line">
                      {letter.email_body}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 font-medium">Not yet sent</p>
              )}
            </div>

            {!alreadySent && !roleLoading && !canSend && (
              <p
                role="note"
                className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
              >
                You can review this letter, but your role cannot send it.
              </p>
            )}

            {showControls && (
              <>
                {isEmail ? (
                  <>
                    {!hasEmail && (
                      <p
                        role="alert"
                        className="border-border-warning bg-surface-amber text-text-warning flex gap-2 rounded-[6px] border px-3 py-2 text-[13px]"
                      >
                        <TriangleAlert
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        This donor has no valid email address. Add one on the
                        donor record, or go back to the receipts builder and
                        regenerate the letter with Postal Mail or Hand
                        Delivered.
                      </p>
                    )}
                    {!realDelivery && (
                      <p
                        role="note"
                        className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
                      >
                        Test mode: the email is built but not delivered to the
                        donor.
                      </p>
                    )}
                    <div className="flex flex-col gap-2">
                      <label htmlFor="subject" className="text-[13px] font-medium">
                        Subject
                      </label>
                      <input
                        id="subject"
                        type="text"
                        value={subject}
                        maxLength={200}
                        onChange={(e) => setSubject(e.target.value)}
                        className={`${fieldClass} h-9`}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <label htmlFor="message" className="text-[13px] font-medium">
                        Message
                      </label>
                      <textarea
                        id="message"
                        rows={12}
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        className={`${fieldClass} resize-y py-2 leading-relaxed`}
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSubject(template.subject);
                            setBody(template.body);
                          }}
                          className={secondaryButton}
                        >
                          Reset to template
                        </button>
                        <button
                          type="button"
                          onClick={() => setBody("")}
                          className={secondaryButton}
                        >
                          Clear message
                        </button>
                      </div>
                    </div>
                    <p className="text-text-secondary flex items-center gap-2 text-[13px]">
                      <Paperclip className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        Attached: <span className="font-medium">{fileName}</span>
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="text-text-secondary text-[13px]">
                    Nothing is emailed. This records the letter as sent by{" "}
                    {delivery.toLowerCase()}.
                  </p>
                )}
              </>
            )}

            <p
              role="note"
              className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
            >
              Sending sets the transaction to Transaction finalized and records
              the fulfillment date. For Postal Mail or Hand Delivered, mark it as
              dispatched instead.
            </p>
          </div>

          {showControls && (error || confirming) && (
            <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
              {error && (
                <p role="alert" className="text-brand-danger text-[13px]">
                  {error}
                </p>
              )}
              {confirming && (
                <>
                  <p role="alert" className="text-[13px]">
                    {isEmail
                      ? `Send this email with the PDF to ${donor.email_address}? This cannot be undone.`
                      : `Mark this letter as sent by ${delivery.toLowerCase()}? This cannot be undone.`}
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      disabled={sending}
                      className={secondaryButton}
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={sending || emailSent || (isEmail && !hasEmail)}
                      onClick={handleSend}
                      className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Send className="size-4" aria-hidden="true" />
                      {sending ? "Sending..." : "Confirm and send"}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Type-check and lint**

Run:
```bash
npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "send-receipt|SendThankYou|thank-you" || echo "no type errors in these files"
npx eslint src/app/donor-care/receipts/send-receipt/page.tsx src/components/receipts/SendThankYouForm.tsx
```
Expected: no type errors and no lint output. If `LetterPreview`'s `toolbarLeading` needs a different wrapper, match how `ProposalBuilder.tsx` fills it (it passes a fragment with the file name and a chip).

- [ ] **Step 4: Look at it in the browser** (Leon opens it; Claude does not touch live data)

With the app running (`docker compose up`), Leon opens `/donor-care/receipts/send-receipt?letterId=<an open letter id>` (letter 1 on transaction 521 is the kept test letter; do NOT send it). Check: the letter and file name show, the status chip says "Dispatch prepared", the Send details card shows delivery, "To", attachments and the transaction, the subject and message are pre-filled, zoom works, "Download PDF" opens the print dialog with only the letter. Click the send button: the confirmation appears; click "Back". Open `?letterId=abc`: "That letter was not found" with a link back.

- [ ] **Step 5: Commit**

```bash
git add src/app/donor-care/receipts/send-receipt/page.tsx src/components/receipts/SendThankYouForm.tsx
git commit -m "feat(donor-care): send receipt screen (DTI0-30)"
```

---

### Task 6: Live tests (untracked) and clean-up check

**Files:**
- Test (untracked): `e2e/send-receipt.spec.ts`

**Interfaces:**
- Consumes: the live SQL from Task 1; `generate_thank_you_letter()` (DTI0-28); the screen from Task 5. Reuses the helper style of `e2e/send-renewal.spec.ts` (on `origin/dti0-35-e2e-tests`): `accessToken`, `asUser`, `signInUi`.

**Before writing:** Leon confirms (read-only check by Claude, or his own) that the DTI0-28 leftover letters on transactions 469 and 484 are gone, and picks the test data himself. The tests need ONE transaction in Dispatch Preparation with a real OR no., whose donor has a valid email, and which has NO open letter (call its id `E2E_TRANSACTION_ID`; the plan does not hard-code one, because 521 holds a kept letter and the others change). Some tests need a second transaction with a donor without a valid email (`E2E_NO_EMAIL_TRANSACTION_ID`); the test sets the donor's email empty and puts it back.

- [ ] **Step 1: Write the live spec** (`e2e/send-receipt.spec.ts`). Same skeleton as `send-renewal.spec.ts`: skip when the three variables are missing, `describe.configure({ mode: "serial" })`, own `request` context in `beforeAll`, sign in as Donor Care Officer (`DONOR_CARE`, a Donor Care account Leon names) and Division Head (`rye.zotomayor@caritas.mnl`). Helpers, then these tests, each creating its own letter with `generate_thank_you_letter` (letter text carrying the marker `E2E TEST`):

```ts
// helpers (same style as send-renewal.spec.ts)
async function createLetter(api: Api, transactionId: number, delivery: string): Promise<number> {
  const res = await api.rpc("generate_thank_you_letter", {
    p_transaction_id: transactionId,
    p_template_id: "standard-thank-you",
    p_letter_date: "2026-11-30",
    p_signatory_name: "Fr. Anton C.T. Pascual",
    p_signatory_title: "Executive Director",
    p_letter_text: "E2E TEST thank-you letter",
    p_delivery: delivery,
  });
  expect(res.ok(), "generate_thank_you_letter").toBeTruthy();
  return (await res.json()).id as number;
}

function sendLetter(api: Api, id: number, subject: string | null = null, body: string | null = null) {
  return api.rpc("send_thank_you_letter", {
    p_letter_id: id,
    p_email_subject: subject,
    p_email_body: body,
  });
}
```

Tests (each asserts with read-back queries through `api.get(...)`):
1. **Postal Mail send:** letter `status = 'Sent'`, `dispatched_at` not null, `email_subject`/`email_body` null; the transaction's `treasury_clearance_status = 'Transaction Finalized'` and `fulfillment_date` equals today's Manila date; exactly one new `donor_outreach_activities` row whose notes start with `Thank-you letter (OR No.`; the donor's `engagement_status` unchanged.
2. **Email send:** the letter's `email_subject` and `email_body` are saved.
3. **A second send is refused** (`res.ok()` false, message contains "already sent").
4. **The lock:** `api.patch("thank_you_letters?id=eq.<id>", { letter_text: "changed" })` on a Sent letter fails (and the text is unchanged on read-back).
5. **Existing `fulfillment_date` is kept:** set the transaction's `fulfillment_date` to `2026-01-15` through the REST API first (the transaction status stays Dispatch Preparation), send, and read back `2026-01-15`. Restore the transaction in `afterAll`.
6. **Email delivery with no valid donor address is refused and nothing changes:** blank the donor's `email_address`, `createLetter(..., "Email PDF (Softcopy)")`, send, expect failure; the letter is still `Generated` and the transaction unchanged. Restore the email in `afterAll`.
7. **Division Head cannot send:** `headApi` calling `send_thank_you_letter` on a Generated letter fails; the letter is still `Generated`.
8. **Screen, bad id:** `signInUi` as Donor Care, open `/donor-care/receipts/send-receipt?letterId=abc` and `?letterId=999999999`; expect the text "That letter was not found".
9. **Screen, Postal Mail through the UI:** sign in, open a fresh Postal Mail letter's page, click "Mark as dispatched", click "Confirm and send", expect `toHaveURL(/\/donor-care\/transactions/)` and the transaction's status `Transaction Finalized` on read-back.
10. **Screen, email in dry-run through the UI:** same with an email letter; expect the redirect and the saved subject on read-back (the app container must be in `MAIL_MODE=dry-run`, as `docker-compose.e2e.yml` forces).

`afterAll`: delete the history rows created since `startedAt` (`donor_outreach_activities?donor_id=eq.<id>&notes=like.Thank-you letter*&created_at=gte.<startedAt>`), restore the donor's email and the transactions' `fulfillment_date` and `treasury_clearance_status` to the values read in `beforeAll`, and log: `Cleanup SQL: delete from thank_you_letters where letter_text like '%E2E TEST%';` (sent letters cannot be deleted from the app; the lock only blocks UPDATEs, the SQL editor can still delete).

- [ ] **Step 2: Leon runs the tests**

In Docker, as in `docker-compose.e2e.yml` (Leon types the three values himself; publishable key only; `MAIL_MODE` forced to `dry-run`):

```bash
TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... E2E_TRANSACTION_ID=... E2E_NO_EMAIL_TRANSACTION_ID=... \
  docker compose -f docker-compose.yml -f docker-compose.e2e.yml run --rm e2e npx playwright test e2e/send-receipt.spec.ts
```
Expected: all tests pass (skipped, not failed, when a variable is missing). If the `.next` mount is busy after a build, run `docker compose restart app` separately (see the DTI0-28 gotchas).

- [ ] **Step 3: Check the result with read-only queries, then give Leon the cleanup SQL**

Claude checks (read-only) that the test letters are `Sent`, the touched transactions were restored (or deliberately finalized), and no stray history rows remain. Leon runs the cleanup SQL himself:

```sql
delete from thank_you_letters where letter_text like '%E2E TEST%';
```
Do not commit the spec.

---

### Task 7: Final checks, spec note, and moving the tests to the e2e branch

**Files:**
- Modify: `docs/superpowers/specs/2026-11-30-dti0-30-send-receipt-design.md` (append "What changed while building")

- [ ] **Step 1: Run every check**

```bash
npx playwright test e2e/thank-you-email.spec.ts e2e/send-receipt-data.spec.ts
npx eslint src/lib/thank-you-email.ts src/lib/thank-you-data.ts src/types/thank-you.ts src/app/donor-care/receipts/send-receipt/actions.ts src/app/donor-care/receipts/send-receipt/page.tsx src/components/receipts/SendThankYouForm.tsx
npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "send-receipt|SendThankYou|thank-you" || echo "no type errors in these files"
git status -sb
```
Expected: pure tests pass, no lint output, no type errors, and `git status` shows only the untracked `AGENTS.md` and the untracked `e2e/` specs.

- [ ] **Step 2: Append the "What changed while building" note to the spec** (what differed from the design, as for DTI0-28; for example any wording of the draft email Leon and Rupert changed, any select or error text, and anything found while live testing). Commit it:

```bash
git add docs/superpowers/specs/2026-11-30-dti0-30-send-receipt-design.md
git commit -m "docs(donor-care): record what changed while building send receipt (DTI0-30)"
```

- [ ] **Step 3: Move the specs to `dti0-35-e2e-tests` through a temporary worktree** (never switch branches)

```bash
git fetch origin
git worktree add ../FSD_Donor_System_e2e origin/dti0-35-e2e-tests --detach
cp e2e/thank-you-email.spec.ts e2e/send-receipt-data.spec.ts e2e/send-receipt.spec.ts ../FSD_Donor_System_e2e/e2e/
```
In the worktree: merge `origin/main` plus this branch's `src/`, `supabase/` and `docs/` files if the specs need them to compile (same as the DTI0-28 move: bring the e2e branch's `src` in line with `main`, then these new files), run `npx playwright test e2e/thank-you-email.spec.ts e2e/send-receipt-data.spec.ts` there, commit as `test(donor-care): send receipt tests (DTI0-30)`, and push only with Leon's explicit OK. Then `git worktree remove ../FSD_Donor_System_e2e`.

- [ ] **Step 4: Hand-off to Leon**
  - Open a PR `dti0-30-send-receipt` into `main` only when Leon asks. Jira DTI0-30 stays To Do until he says so; transitions are To Do 11, In Progress 21, In Review 2, Done 31.
  - Demo 2026-12-01: set the Gmail variables and recreate the app without the e2e compose file: `docker compose up -d --force-recreate app`.
  - Note for Leon and Rupert: the saved letter text says "We also attach Certificate of Donation No. ..." for email delivery, but only the letter PDF is attached (a COD PDF is out of scope). Decide if the wording in `thank-you-letter.ts` should change (that is DTI0-28's file).

---

## Self-Review (done against the spec)

- **Database** (lock trigger, function, order of steps, Manila date, `COALESCE`, stage guard, email check, history line, grants): Task 1.
- **Delivery read-only, saved on the letter:** no delivery parameter in the function (Task 1) or the action (Task 4); read-only "Delivery" row in the form (Task 5).
- **Editable email with draft template, reset, clear, saved text:** Tasks 2 and 5; saved by Task 1 step 4.
- **Server action** (validation, sign-in, role gate before mail, load and status check, PDF `"Receipt"` with `thankYouFileName`, reply-to, call after mail, both error messages, `emailAlreadySent`, mail mode in the result): Task 4.
- **Screen** (top bar, zoom and Download PDF, file name, status chip, Send details card, confirmation, "Mark as dispatched" label, info note, already-Sent read-only view in Manila time, read-only role note, not-found message, no-valid-address warning, toast and redirect to `/donor-care/transactions`, no "View letter"): Task 5.
- **Tests and rollout** (unit, live dry-run list, leftover check, e2e branch worktree, demo setup, out of scope): Tasks 6 and 7 and Global Constraints.
- **Type consistency:** `SendableLetter`, `SENDABLE_LETTER_SELECT`, `toSendableLetter` (Task 3) are used with the same names in Tasks 4 and 5; `buildEmailSubject`/`buildEmailBody` (Task 2) are used with the same fields in Task 5; `sendThankYouLetter({ letterId, subject, body })` (Task 4) matches the form's call; the SQL parameter names match the action's `rpc` call.
- **Known limit kept from the spec:** two officers clicking Send at the same moment can both pass the action's status check and send two emails; only the database call is guarded.
