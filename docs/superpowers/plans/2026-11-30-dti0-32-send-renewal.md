# DTI0-32 Send Renewal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Leon's rules (override the skill defaults):** execute INLINE in this session, one task at a time. Before each task explain it in plain language (name new concepts the first time) and WAIT for his "ok". After each task show what changed and end with a short "Where this fits" note (what the code does, which of his Jira tickets it serves, which groupmates' files it touches). NO quizzes. Never write to the live database; Leon runs SQL himself in the Supabase SQL editor. No Claude attribution in commits (no `Co-Authored-By`, no "Generated with" line). Pushing, PRs and Jira changes need his explicit OK.

**Goal:** A Retention Officer opens `/donor-retn/renewals/send-renewal?renewalId=N`, reviews the saved renewal letter, the donor's details and the dispatch status, picks a delivery method, reviews the email subject and message, and dispatches it. Dispatching marks the renewal Sent, records the time, adds a line to the donor's outreach history and shows a success toast. A sent renewal is locked.

**Architecture:** A new SQL function `send_renewal()` (renewal update + history line in one transaction) and a `BEFORE UPDATE` lock trigger on `renewals`. A server action `sendRenewal` (validate, build the PDF, send the mail, then call `send_renewal`) mirrors Send Proposal. A server page loads the renewal and passes it, the draft email and the mail mode to a small client form, `SendRenewalForm`.

**Tech Stack:** Next.js (cacheComponents; read `node_modules/next/dist/docs/` before unusual changes), React client components, Supabase (`@supabase/ssr`), Postgres (plpgsql), nodemailer via `src/lib/mail.ts`, `pdf-lib`, Tailwind, Playwright test runner (`npx playwright test`, no browser for the pure-function tests).

**Spec:** `docs/superpowers/specs/2026-11-30-dti0-32-send-renewal-design.md`

## Global Constraints

- Branch `dti0-32-send-renewal` (cut from `dti0-25-generate-renewal` because PR #5 was still open on 2026-11-30). `AGENTS.md` stays untracked; never commit it. If PR #5 merges first, rebase onto `origin/main` only with Leon's OK.
- Tests (`e2e/*.spec.ts`) are NOT committed on this branch. They stay untracked here and move to branch `dti0-35-e2e-tests` at the end (Task 8) through a temporary `git worktree`; never switch branches for that. `playwright.config.ts` is already tracked here.
- Do not edit `proposal-email.ts`, `ProposalBuilder.tsx`, `RenewalBuilder.tsx` or the Send Proposal files. The only shared-file edit is the backward-compatible title argument in `src/lib/proposal-pdf.ts` (Task 4), shown to Leon first.
- Never print or read `.env.local`. Test credentials come from shell variables `TEST_PASSWORD`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_KEY` that Leon types himself (publishable key, never the secret key). Never ask him to paste the password into chat and never put it in a command.
- Tests use `MAIL_MODE=dry-run` (the default) or `redirect`. NEVER `MAIL_MODE=send`.
- Roles: read for every signed-in role; write (send) only Retention Officer, Donor Care Officer, System Administrator (`canWrite(role, "donor-retn")` in `src/lib/access.ts`). Division Head and Conversion Officer are read-only here.
- Delivery options: `Email PDF (Softcopy)`, `Postal Mail`, `Hand Delivered` (existing `delivery_preference_enum`).
- Sending never changes the donor's `engagement_status`.
- Email address check everywhere: `^[^\s@]+@[^\s@]+\.[^\s@]+$` (SQL) and `isValidEmail()` (app). Subject at most 200 characters.
- Every button and select gets `cursor-pointer`; navigation uses `<Link>`.
- Table and function names: `renewals`, `send_renewal(p_renewal_id, p_delivery, p_email_subject, p_email_body)`, trigger `trigger_block_sent_renewal_changes`.
- Whole-project `npm run lint` fails on teammates' files. Lint only the files this plan touches. Avoid calling `setState` directly inside an effect.
- Out of scope: the approval flow for editing or re-sending a sent renewal (separate ticket).

## File Structure

| File | Responsibility |
|---|---|
| `supabase/changes/2026-11-30-send-renewal.sql` (new) | Lock trigger + `send_renewal()`; Leon runs it live |
| `supabase/schema.sql` (modify) | Mirror the trigger and function |
| `docs/01-schema.md` (modify) | Document sending and the lock |
| `src/lib/renewal-email.ts` (new) | Draft email subject and body |
| `src/lib/proposal-pdf.ts` (modify) | Optional `title` argument |
| `src/types/renewal.ts` (modify) | `SendableRenewal` type |
| `src/app/donor-retn/renewals/send-renewal/actions.ts` (new) | Server action `sendRenewal` |
| `src/components/renewals/SendRenewalForm.tsx` (new) | Client review panel + send form |
| `src/app/donor-retn/renewals/send-renewal/page.tsx` (replace) | Server page + loader |
| `e2e/renewal-email.spec.ts`, `e2e/renewal-pdf-title.spec.ts`, `e2e/send-renewal.spec.ts` (new, untracked here) | Helper tests and live tests |

---

### Task 1: The `send_renewal()` function and the lock trigger (SQL)

**Why (plain language):** "Send" must do three things together or not at all: mark the renewal Sent, stamp the time, and add a line to the donor's history. A database function runs all three inside one transaction (one all-or-nothing unit). A trigger (a rule the database runs automatically before a change) locks a renewal once it is Sent.

**Files:**
- Create: `supabase/changes/2026-11-30-send-renewal.sql`

**Interfaces:**
- Produces: `public.send_renewal(p_renewal_id BIGINT, p_delivery delivery_preference_enum, p_email_subject TEXT DEFAULT NULL, p_email_body TEXT DEFAULT NULL) RETURNS renewals`; trigger `trigger_block_sent_renewal_changes` on `renewals`.

- [ ] **Step 1: Write the SQL file**

```sql
-- ==============================================================================
-- DTI0-32: send_renewal() and the lock on sent renewals
-- File: supabase/changes/2026-11-30-send-renewal.sql
-- Run once in the Supabase SQL editor, AFTER 2026-11-25-renewals.sql and the renewals
-- policies in supabase/schema.sql. Safe to run again.
-- ==============================================================================
-- (Everything below is mirrored in supabase/schema.sql.)

-- ------------------------------------------------------------------
-- 1. Lock: a renewal that is already Sent cannot be changed any more.
--    (Reopening one will need a higher role's approval; that is a separate feature.)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_sent_renewal_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Sent' THEN
    RAISE EXCEPTION 'Renewal % has already been sent and can no longer be changed.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_block_sent_renewal_changes ON renewals;
CREATE TRIGGER trigger_block_sent_renewal_changes
  BEFORE UPDATE ON renewals
  FOR EACH ROW EXECUTE FUNCTION public.block_sent_renewal_changes();

-- ------------------------------------------------------------------
-- 2. send_renewal(): in ONE transaction
--      a) refuse an email send when the donor has no valid email address,
--      b) mark the renewal Sent (only if it is still Generated) and stamp the time,
--      c) add a line to the donor's history (donor_outreach_activities).
--    The donor's engagement_status is NOT changed.
--    Called by the Send Renewal screen's server action: supabase.rpc('send_renewal', {...}).
--    Runs as the caller, so the renewals policies decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_renewal(
  p_renewal_id BIGINT,
  p_delivery delivery_preference_enum,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS renewals
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  sent renewals;
  donor_email TEXT;
  donor_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
BEGIN
  -- An emailed PDF needs an address to go to. Checked first, so nothing is changed.
  -- Same pattern as isValidEmail() in the app: name@domain.tld with no spaces.
  IF p_delivery = 'Email PDF (Softcopy)' THEN
    SELECT dp.email_address INTO donor_email
    FROM renewals r
    JOIN donor_profiles dp ON dp.id = r.donor_id
    WHERE r.id = p_renewal_id;

    IF donor_email IS NULL OR donor_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
      RAISE EXCEPTION 'This donor has no valid email address. Add one on the donor record, or choose Postal Mail or Hand Delivered.';
    END IF;
  END IF;

  UPDATE renewals
  SET status = 'Sent',
      delivery_preference = p_delivery,
      dispatched_at = NOW(),
      email_subject = p_email_subject,
      email_body = p_email_body
  WHERE id = p_renewal_id AND status = 'Generated'
  RETURNING * INTO sent;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Renewal % was not found, was already sent, or you are not allowed to send it', p_renewal_id;
  END IF;

  -- The donor's status stays as it is; the history line records what it was at the time.
  SELECT engagement_status INTO donor_status FROM donor_profiles WHERE id = sent.donor_id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    sent.donor_id,
    donor_status,
    'Renewal letter sent by ' || p_delivery::text,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_renewal(BIGINT, delivery_preference_enum, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_renewal(BIGINT, delivery_preference_enum, TEXT, TEXT) TO authenticated;
```

- [ ] **Step 2: Commit the file** (before Leon runs it, so the repo has what he runs)

```bash
git add supabase/changes/2026-11-30-send-renewal.sql
git commit -m "Add send_renewal and the lock on sent renewals (SQL)"
```

- [ ] **Step 3: Leon runs the whole file once in the Supabase SQL editor.** Expected: "Success. No rows returned". Safe to run again.

- [ ] **Step 4: Verify with read-only queries** (Claude may run them with `execute_sql` only if Leon agrees, otherwise Leon pastes the result)

```sql
select proname, pg_get_function_identity_arguments(oid) as args
from pg_proc where proname in ('send_renewal', 'block_sent_renewal_changes');
-- Expected: 2 rows; send_renewal args = p_renewal_id bigint, p_delivery delivery_preference_enum, p_email_subject text, p_email_body text

select tgname from pg_trigger
where tgrelid = 'renewals'::regclass and tgname = 'trigger_block_sent_renewal_changes';
-- Expected: 1 row

select count(*) as renewals_rows from renewals;
-- Expected: 0 (DTI0-25 left the table empty)
```

---

### Task 2: Mirror the SQL in `schema.sql` and document it

**Why:** `supabase/schema.sql` is the full picture of the database (someone setting up a fresh project runs it), and `docs/01-schema.md` is the written description. Both must show the new function and lock.

**Files:**
- Modify: `supabase/schema.sql` (after the `generate_renewal` GRANT, about line 701)
- Modify: `docs/01-schema.md` (the `renewals` section, about line 284)

**Interfaces:**
- Consumes: the body of `supabase/changes/2026-11-30-send-renewal.sql` (everything after its marker line).

- [ ] **Step 1: Copy the SQL body into `schema.sql` with a script** (so the two files cannot drift apart by typing)

```bash
python3 - <<'EOF'
from pathlib import Path
marker = "-- (Everything below is mirrored in supabase/schema.sql.)\n"
changes = Path("supabase/changes/2026-11-30-send-renewal.sql").read_text()
assert marker in changes
body = changes.split(marker, 1)[1]
schema = Path("supabase/schema.sql")
text = schema.read_text()
anchor = "GRANT EXECUTE ON FUNCTION public.generate_renewal(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, NUMERIC) TO authenticated;\n"
assert text.count(anchor) == 1, "anchor not found exactly once"
schema.write_text(text.replace(anchor, anchor + "\n" + body))
EOF
git diff --stat supabase/schema.sql
```

Expected: one file changed, about 100 lines added, none removed. Read `git diff supabase/schema.sql` once to confirm the block starts with the `-- 1. Lock` comment section and ends with the `GRANT EXECUTE ON FUNCTION public.send_renewal` line, and that the "Everything below is mirrored" marker line is not in `schema.sql`.

- [ ] **Step 2: Document it in `docs/01-schema.md`.** Replace this paragraph:

```markdown
Everyone signed in can read renewals. Only the Retention Officer, Donor Care Officer and System Administrator can create or update them. Renewals cannot be deleted from the app.
```

with:

```markdown
Everyone signed in can read renewals. Only the Retention Officer, Donor Care Officer and System Administrator can create or update them. Renewals cannot be deleted from the app.

Sending a renewal (`send_renewal()`) marks it `Sent`, stores `delivery_preference`, `dispatched_at`, `email_subject` and `email_body`, and adds a line to `donor_outreach_activities` ("Renewal letter sent by ..."), all in the same transaction. It only works on a `Generated` renewal, and an `Email PDF (Softcopy)` send needs a valid donor email address. It does not change the donor's `engagement_status`. A database trigger (`trigger_block_sent_renewal_changes`) rejects any update to a renewal that is already `Sent`, so a sent letter is locked. Reopening a sent renewal will need a higher role's approval (a separate feature).
```

- [ ] **Step 3: Check that `src/types/database.ts` needs no change.**

Run: `grep -n "generate_renewal\|send_proposal" src/types/database.ts`
Expected: no output (the file has no function types), so nothing to add.

- [ ] **Step 4: Commit**

```bash
git add supabase/schema.sql docs/01-schema.md
git commit -m "Document send_renewal and the sent-renewal lock in the schema"
```

---

### Task 3: The draft email text (`renewal-email.ts`)

**Why:** The email's starting subject and message live in one small file, like `proposal-email.ts`, so the wording can be changed in one place when you and Rupert confirm it.

**Files:**
- Create: `src/lib/renewal-email.ts`
- Test (untracked): `e2e/renewal-email.spec.ts`

**Interfaces:**
- Produces: `buildEmailSubject(donorName: string): string`; `buildEmailBody(details: { contact: string; donorName: string; campaign: string; senderName: string; senderTitle: string | null }): string`.
- Consumes: `buildSalutation(contactName: string): string` from `./letter`.

- [ ] **Step 1: Write the failing test** (`e2e/renewal-email.spec.ts`, untracked)

```ts
import { test, expect } from "@playwright/test";
import { buildEmailBody, buildEmailSubject } from "../src/lib/renewal-email";

// Pure-function tests: no browser, no database.

test("the subject names the donor", () => {
  expect(buildEmailSubject("Phinma Foundation")).toBe(
    "Renewal of your support for Caritas Manila: Phinma Foundation",
  );
});

const details = {
  contact: "Mr. Jose Perfecto",
  donorName: "Phinma Foundation",
  campaign: "Institute for Stewardship",
  senderName: "Clarisse Cariaga",
  senderTitle: "Senior Officer for Donor Retention",
};

test("the body greets the contact, names the donor and campaign, and signs off with the sender", () => {
  const body = buildEmailBody(details);
  expect(body.startsWith("Dear Mr. Perfecto,")).toBe(true);
  expect(body).toContain("Greetings of Peace and Compassion from Caritas Manila!");
  expect(body).toContain("renewal letter for Phinma Foundation");
  expect(body).toContain("Institute for Stewardship");
  expect(
    body.endsWith(
      "In opus interesti,\nClarisse Cariaga\nSenior Officer for Donor Retention\nCaritas Manila",
    ),
  ).toBe(true);
});

test("the body leaves out the sender's title when there is none", () => {
  const body = buildEmailBody({ ...details, senderTitle: null });
  expect(body.endsWith("In opus interesti,\nClarisse Cariaga\nCaritas Manila")).toBe(true);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx playwright test e2e/renewal-email.spec.ts`
Expected: FAIL, "Cannot find module '../src/lib/renewal-email'".

- [ ] **Step 3: Write the implementation** (`src/lib/renewal-email.ts`)

```ts
import { buildSalutation } from "./letter";

// The starting subject and message for the email that carries the renewal letter PDF.
// The officer can edit all of it or clear it and write their own. The wording is a draft
// that Leon and Rupert are still confirming.

export function buildEmailSubject(donorName: string): string {
  return `Renewal of your support for Caritas Manila: ${donorName}`;
}

export function buildEmailBody(details: {
  contact: string;
  donorName: string;
  campaign: string;
  // The person sending the email (their name and title end the message).
  senderName: string;
  senderTitle: string | null;
}): string {
  return [
    buildSalutation(details.contact),
    "Greetings of Peace and Compassion from Caritas Manila!",
    `Attached is our renewal letter for ${details.donorName}. The letter (PDF) invites you to continue your support for our ${details.campaign} campaign and shows how your gift helps the communities we serve.`,
    "Please let us know if you have any questions or would like to talk about it. We would be glad to arrange a meeting or a call.",
    "Thank you for your warm solidarity and dedication to transformative social stewardship.",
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

(The import is relative, `./letter`, not `@/lib/letter`, so the file also runs outside Next.js in the tests.)

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx playwright test e2e/renewal-email.spec.ts`
Expected: 3 passed.

- [ ] **Step 5: Lint only this file, then commit**

```bash
npx eslint src/lib/renewal-email.ts
git add src/lib/renewal-email.ts
git commit -m "Add the draft renewal email subject and message"
```

---

### Task 4: PDF title argument (shared file, show Leon the edit first)

**Why:** `buildProposalPdf` builds the letter PDF from plain text, which is exactly what a renewal needs, but it stamps the PDF's internal title "Proposal". A second optional argument fixes that without changing any existing call.

**Files:**
- Modify: `src/lib/proposal-pdf.ts:227-238`
- Test (untracked): `e2e/renewal-pdf-title.spec.ts`

**Interfaces:**
- Produces: `buildProposalPdf(letterText: string, title?: string): Promise<Uint8Array>` (`title` defaults to `"Proposal"`).

- [ ] **Step 1: Write the test** (`e2e/renewal-pdf-title.spec.ts`, untracked)

```ts
import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { buildProposalPdf } from "../src/lib/proposal-pdf";

// Needs no browser or database. Run from the project root: the PDF code reads the fonts
// and the logo from there.

test("a proposal PDF keeps the title Proposal by default", async () => {
  const doc = await PDFDocument.load(await buildProposalPdf("Dear Mr. Perfecto,\n\nHello."));
  expect(doc.getTitle()).toBe("Proposal");
});

test("a renewal PDF carries the title Renewal", async () => {
  const doc = await PDFDocument.load(
    await buildProposalPdf("Dear Mr. Perfecto,\n\nHello.", "Renewal"),
  );
  expect(doc.getTitle()).toBe("Renewal");
});
```

- [ ] **Step 2: Run it to see the second test fail**

Run: `npx playwright test e2e/renewal-pdf-title.spec.ts`
Expected: 1 passed, 1 failed (`Expected: "Renewal"`, `Received: "Proposal"`).

- [ ] **Step 3: Make the edit.** Change

```ts
export async function buildProposalPdf(
  letterText: string,
): Promise<Uint8Array> {
```

to

```ts
export async function buildProposalPdf(
  letterText: string,
  // The title stored inside the PDF file. Renewals pass "Renewal".
  title = "Proposal",
): Promise<Uint8Array> {
```

and change `doc.setTitle("Proposal");` to `doc.setTitle(title);`.

- [ ] **Step 4: Run the tests, and the existing proposal PDF tests if they are present locally**

Run: `npx playwright test e2e/renewal-pdf-title.spec.ts`
Expected: 2 passed. (`e2e/proposal-pdf.spec.ts` lives on the e2e branch; if Leon has a copy in `e2e/`, run it too: it must still pass.)

- [ ] **Step 5: Commit**

```bash
git add src/lib/proposal-pdf.ts
git commit -m "Let buildProposalPdf take an optional title so renewals can reuse it"
```

---

### Task 5: The `SendableRenewal` type and the `sendRenewal` server action

**Why (plain language):** A server action is a function that runs only on the server but that the page can call like a normal function. Sending an email needs the Gmail password, which must never reach the browser, so this part has to run on the server. The order matters: the mail is sent first, and the renewal is marked Sent only if the mail worked.

**Files:**
- Modify: `src/types/renewal.ts`
- Create: `src/app/donor-retn/renewals/send-renewal/actions.ts`

**Interfaces:**
- Produces (type): `SendableRenewal` in `src/types/renewal.ts`.
- Produces (action): `sendRenewal(input: SendRenewalInput): Promise<SendRenewalResult>` with `SendRenewalInput = { renewalId: number; delivery: DeliveryPreferenceEnum; subject: string; body: string }` and `SendRenewalResult = { ok: true; delivery: DeliveryPreferenceEnum; mailMode: MailMode | null; deliveredTo: string | null } | { ok: false; error: string }`.
- Consumes: `isValidEmail` (`@/lib/proposals-data`), `getMailMode`/`sendMail`/`MailMode` (`@/lib/mail`), `buildProposalPdf(text, title)` (Task 4), `renewalFileName(donorName, isoDate)` (`@/lib/renewal-letter`), RPC `send_renewal` (Task 1).

- [ ] **Step 1: Add the type.** In `src/types/renewal.ts` change the first import line to

```ts
import type { DeliveryPreferenceEnum, DonorProfile, RenewalStatusEnum } from "@/types";
```

and append at the end of the file:

```ts
// A saved renewal plus the donor fields the Send Renewal screen shows.
export type SendableRenewal = {
  id: number;
  status: RenewalStatusEnum;
  letter_text: string;
  letter_date: string;
  renewal_amount: number | null;
  delivery_preference: DeliveryPreferenceEnum | null;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  donor: Pick<
    DonorProfile,
    | "donor_name"
    | "primary_contact_person"
    | "email_address"
    | "delivery_address"
    | "target_campaign"
    | "assigned_officer"
  >;
};
```

- [ ] **Step 2: Write the action** (`src/app/donor-retn/renewals/send-renewal/actions.ts`)

```ts
"use server";

import { createClient } from "@/lib/supabase/server";
import { isValidEmail } from "@/lib/proposals-data";
import { sendMail, type MailMode } from "@/lib/mail";
import { buildProposalPdf } from "@/lib/proposal-pdf";
import { renewalFileName } from "@/lib/renewal-letter";
import type { DeliveryPreferenceEnum } from "@/types";

const DELIVERY_OPTIONS: DeliveryPreferenceEnum[] = [
  "Email PDF (Softcopy)",
  "Postal Mail",
  "Hand Delivered",
];

export type SendRenewalInput = {
  renewalId: number;
  delivery: DeliveryPreferenceEnum;
  // Only used for Email PDF (Softcopy).
  subject: string;
  body: string;
};

export type SendRenewalResult =
  | {
      ok: true;
      delivery: DeliveryPreferenceEnum;
      // For email: how it was handled (see MAIL_MODE in src/lib/mail.ts) and where it went.
      mailMode: MailMode | null;
      deliveredTo: string | null;
    }
  | { ok: false; error: string };

type RenewalRow = {
  id: number;
  status: "Generated" | "Sent";
  letter_text: string;
  letter_date: string;
  donor_profiles: { donor_name: string; email_address: string | null };
};

// Dispatches a saved renewal. For email it attaches the PDF and sends the message, and only
// when that works does it mark the renewal Sent (and add the history line) through the
// send_renewal function. Row level security decides who may do any of this.
export async function sendRenewal(
  input: SendRenewalInput,
): Promise<SendRenewalResult> {
  if (
    !Number.isInteger(input.renewalId) ||
    !DELIVERY_OPTIONS.includes(input.delivery)
  ) {
    return { ok: false, error: "That request was not valid." };
  }
  const isEmail = input.delivery === "Email PDF (Softcopy)";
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

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user)
    return { ok: false, error: "You are signed out. Sign in again." };

  const { data } = await supabase
    .from("renewals")
    .select(
      "id, status, letter_text, letter_date, donor_profiles ( donor_name, email_address )",
    )
    .eq("id", input.renewalId)
    .maybeSingle();
  const renewal = data as unknown as RenewalRow | null;
  if (!renewal) return { ok: false, error: "That renewal was not found." };
  if (renewal.status !== "Generated") {
    return { ok: false, error: "That renewal has already been sent." };
  }

  let mailMode: MailMode | null = null;
  let deliveredTo: string | null = null;

  if (isEmail) {
    const recipient = renewal.donor_profiles.email_address?.trim() ?? "";
    if (!isValidEmail(recipient)) {
      return {
        ok: false,
        error:
          "This donor has no valid email address. Add one on the donor record, or choose another delivery option.",
      };
    }

    // Replies go to the officer who sends, not to the shared sending account.
    const { data: account } = await supabase
      .from("user_accounts")
      .select("email_address")
      .eq("auth_user_id", auth.user.id)
      .maybeSingle();

    try {
      const pdf = await buildProposalPdf(renewal.letter_text, "Renewal");
      const result = await sendMail({
        to: recipient,
        subject,
        text: body,
        replyTo: account?.email_address ?? undefined,
        attachments: [
          {
            filename: renewalFileName(
              renewal.donor_profiles.donor_name,
              renewal.letter_date,
            ),
            content: pdf,
            contentType: "application/pdf",
          },
        ],
      });
      mailMode = result.mode;
      deliveredTo = result.deliveredTo;
    } catch (error) {
      console.error("Sending the renewal email failed:", error);
      return {
        ok: false,
        error:
          "The email could not be sent, so the renewal was not marked as sent. Try again.",
      };
    }
  }

  const { error } = await supabase.rpc("send_renewal", {
    p_renewal_id: input.renewalId,
    p_delivery: input.delivery,
    p_email_subject: isEmail ? subject : null,
    p_email_body: isEmail ? body : null,
  });
  if (error) {
    console.error("send_renewal failed:", error);
    return {
      ok: false,
      error: isEmail
        ? "The email was sent, but the renewal could not be marked as sent. Tell the team before trying again."
        : "The renewal could not be marked as sent.",
    };
  }

  return { ok: true, delivery: input.delivery, mailMode, deliveredTo };
}
```

- [ ] **Step 3: Type-check only the new files** (the whole project may have unrelated errors)

Run: `npx tsc --noEmit 2>&1 | grep -E "send-renewal|renewal-email|types/renewal" || echo "no type errors in my files"`
Expected: `no type errors in my files`.

- [ ] **Step 4: Lint only the new files, then commit**

```bash
npx eslint src/app/donor-retn/renewals/send-renewal/actions.ts src/types/renewal.ts
git add src/types/renewal.ts src/app/donor-retn/renewals/send-renewal/actions.ts
git commit -m "Add the sendRenewal server action"
```

(The action itself is exercised end to end in Task 7; it needs a signed-in session, so it has no pure-function test.)

---

### Task 6: The Send Renewal page and form

**Why (plain language):** The server page fetches the renewal (fast, and the data arrives with the page). The small client component handles what needs the browser: the delivery select, the editable subject and message, the confirm step and the Send button.

**Before writing code:** skim `node_modules/next/dist/docs/01-app/` for "use client" and `searchParams` (AGENTS.md requires it) and copy the pattern from `src/app/donor-retn/renewals/page.tsx` (a `searchParams` Promise, `await connection()`, content inside `<Suspense>`).

**Files:**
- Create: `src/components/renewals/SendRenewalForm.tsx`
- Replace: `src/app/donor-retn/renewals/send-renewal/page.tsx` (the WIP placeholder)

**Interfaces:**
- Consumes: `SendableRenewal` (Task 5), `sendRenewal` (Task 5), `buildEmailSubject`/`buildEmailBody` (Task 3), `getMailMode()`/`MailMode` (`@/lib/mail`), `renewalFileName`, `formatPeso`, `isValidEmail`, `LetterPreview`, `setPendingToast`, `useUserRole`, `../skeleton` (the builder's skeleton).
- Produces: `SendRenewalForm({ renewal, template, mailMode })` with `renewal: SendableRenewal`, `template: { subject: string; body: string }`, `mailMode: MailMode`.

- [ ] **Step 1: Write the form** (`src/components/renewals/SendRenewalForm.tsx`)

```tsx
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Paperclip, Send, TriangleAlert } from "lucide-react";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { formatPeso } from "@/lib/letter";
import type { MailMode } from "@/lib/mail";
import { isValidEmail } from "@/lib/proposals-data";
import { renewalFileName } from "@/lib/renewal-letter";
import { setPendingToast } from "@/lib/toast";
import { useUserRole } from "@/lib/use-user-role";
import type { DeliveryPreferenceEnum } from "@/types";
import type { SendableRenewal } from "@/types/renewal";
import { sendRenewal } from "@/app/donor-retn/renewals/send-renewal/actions";

const DELIVERY_OPTIONS: DeliveryPreferenceEnum[] = [
  "Email PDF (Softcopy)",
  "Postal Mail",
  "Hand Delivered",
];

const fieldClass =
  "border-dropdown-stroke rounded-dropdown bg-surface-white w-full border px-3 text-sm";
const secondaryButton =
  "border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50";

// Always shown in Manila time, so the server render and the browser render print the same text.
function formatSentAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  });
}

type Props = {
  renewal: SendableRenewal;
  // The starting email, built on the server. The officer can change all of it.
  template: { subject: string; body: string };
  // Nothing is really delivered unless this is "send".
  mailMode: MailMode;
};

export function SendRenewalForm({ renewal, template, mailMode }: Props) {
  const router = useRouter();
  const { canWriteModule } = useUserRole();
  const canSend = canWriteModule("donor-retn");

  const [delivery, setDelivery] = useState<DeliveryPreferenceEnum>(
    "Email PDF (Softcopy)",
  );
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const donor = renewal.donor;
  const alreadySent = renewal.status === "Sent";
  const showControls = !alreadySent && canSend;
  const isEmail = delivery === "Email PDF (Softcopy)";
  // Same check the server runs before sending, so the screen never offers a send that will fail.
  const hasEmail = isValidEmail(donor.email_address);
  const fileName = renewalFileName(donor.donor_name, renewal.letter_date);
  const realDelivery = mailMode === "send";

  const details: [string, string][] = [
    ["Donor", donor.donor_name],
    ["Contact", donor.primary_contact_person],
    ["Email", donor.email_address || "No email on record"],
    ["Address", donor.delivery_address],
    ["Campaign", donor.target_campaign],
    ["Assigned officer", donor.assigned_officer],
    [
      "Renewal amount",
      renewal.renewal_amount === null
        ? "Not set"
        : formatPeso(renewal.renewal_amount),
    ],
  ];

  async function handleSend() {
    setSending(true);
    setError(null);
    const result = await sendRenewal({
      renewalId: renewal.id,
      delivery,
      subject,
      body,
    });
    if (!result.ok) {
      setSending(false);
      setConfirming(false);
      setError(result.error);
      return;
    }
    // Stay in the "sending" state on success so the button cannot be pressed twice
    // while the page changes.
    const name = donor.donor_name;
    const message =
      result.mailMode && result.mailMode !== "send"
        ? `Renewal for ${name} marked as sent (test mode: no email reached the donor).`
        : result.delivery === "Email PDF (Softcopy)"
          ? `Renewal emailed to ${name}.`
          : `Renewal for ${name} recorded as sent by ${result.delivery.toLowerCase()}.`;
    setPendingToast({ title: "Renewal Sent", message, type: "success" });
    router.push("/donor-retn/renewals");
  }

  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
      {/* Left card: donor, dispatch status, delivery and email */}
      <div className="border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
        <div className="space-y-4 px-5 py-4">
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
                  {renewal.dispatched_at
                    ? ` on ${formatSentAt(renewal.dispatched_at)}`
                    : ""}
                  {renewal.delivery_preference
                    ? ` via ${renewal.delivery_preference}`
                    : ""}
                </p>
                {renewal.email_subject && (
                  <p className="mt-2 text-[13px]">
                    <span className="font-medium">Subject:</span>{" "}
                    {renewal.email_subject}
                  </p>
                )}
                {renewal.email_body && (
                  <p className="mt-1 text-[13px] whitespace-pre-line">
                    {renewal.email_body}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 font-medium">Not yet sent</p>
            )}
          </div>

          {!alreadySent && !canSend && (
            <p
              role="note"
              className="border-border-soft bg-surface-soft rounded-[6px] border px-3 py-2 text-[13px]"
            >
              You can review this renewal, but your role cannot send it.
            </p>
          )}

          {showControls && (
            <>
              <div className="flex flex-col gap-2">
                <label htmlFor="delivery" className="text-[13px] font-medium">
                  Delivery
                </label>
                <select
                  id="delivery"
                  value={delivery}
                  onChange={(e) => {
                    setDelivery(e.target.value as DeliveryPreferenceEnum);
                    setConfirming(false);
                  }}
                  className={`${fieldClass} h-9 cursor-pointer`}
                >
                  {DELIVERY_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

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
                      donor record, or choose another delivery option.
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
                    <label
                      htmlFor="subject"
                      className="text-[13px] font-medium"
                    >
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
                    <label
                      htmlFor="message"
                      className="text-[13px] font-medium"
                    >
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
                  Nothing is emailed. This records the renewal as sent by{" "}
                  {delivery.toLowerCase()}.
                </p>
              )}
            </>
          )}
        </div>

        {showControls && (
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            {error && (
              <p role="alert" className="text-brand-danger text-[13px]">
                {error}
              </p>
            )}
            {confirming && (
              <p role="alert" className="text-[13px]">
                {isEmail
                  ? `Send this email with the PDF to ${donor.email_address}? This cannot be undone.`
                  : `Mark this renewal as sent by ${delivery.toLowerCase()}? This cannot be undone.`}
              </p>
            )}
            <div className="flex justify-end gap-2">
              {confirming ? (
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={sending}
                  className={secondaryButton}
                >
                  Back
                </button>
              ) : (
                <Link
                  href="/donor-retn/renewals"
                  className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
                >
                  Cancel
                </Link>
              )}
              <button
                type="button"
                disabled={sending || (isEmail && !hasEmail)}
                onClick={() =>
                  confirming ? handleSend() : setConfirming(true)
                }
                className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send className="size-4" aria-hidden="true" />
                {sending
                  ? "Sending..."
                  : confirming
                    ? "Confirm and send"
                    : "Send renewal"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right card: the saved letter, as it was generated */}
      <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border">
        <LetterPreview text={renewal.letter_text} />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Replace the page** (`src/app/donor-retn/renewals/send-renewal/page.tsx`)

```tsx
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SendRenewalForm } from "@/components/renewals/SendRenewalForm";
import { getNavbarPreset, moduleName } from "@/app/donor-retn/struct";
import { getMailMode } from "@/lib/mail";
import { buildEmailBody, buildEmailSubject } from "@/lib/renewal-email";
import { createClient } from "@/lib/supabase/server";
import type { DeliveryPreferenceEnum, RenewalStatusEnum } from "@/types";
import type { SendableRenewal } from "@/types/renewal";
import RenewalsSkeleton from "../skeleton";

// Same tab title the other Donor Retention pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Send Renewal` };

type SearchParams = Promise<{ renewalId?: string }>;

const RENEWAL_SELECT = `id, status, letter_text, letter_date, renewal_amount, delivery_preference,
  dispatched_at, email_subject, email_body,
  donor_profiles ( donor_name, primary_contact_person, email_address, delivery_address, target_campaign, assigned_officer )`;

type RenewalRow = {
  id: number;
  status: RenewalStatusEnum;
  letter_text: string;
  letter_date: string;
  renewal_amount: number | string | null;
  delivery_preference: DeliveryPreferenceEnum | null;
  dispatched_at: string | null;
  email_subject: string | null;
  email_body: string | null;
  donor_profiles: SendableRenewal["donor"];
};

function RenewalNotFound({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-5 space-y-3 text-sm">
      <p>{message}</p>
      <Link
        href="/donor-retn/renewals"
        className="text-brand-primary cursor-pointer underline"
      >
        Back to the renewal builder
      </Link>
    </div>
  );
}

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function SendRenewalLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { renewalId } = await searchParams;
  const missing =
    "That renewal was not found. Generate one from the renewal builder first.";
  if (!renewalId || !/^\d+$/.test(renewalId)) {
    return <RenewalNotFound message={missing} />;
  }

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const [renewalResult, accountResult] = await Promise.all([
    supabase
      .from("renewals")
      .select(RENEWAL_SELECT)
      .eq("id", renewalId)
      .maybeSingle(),
    supabase
      .from("user_accounts")
      .select("officer_profiles ( full_name, job_title )")
      .eq("auth_user_id", auth.user?.id ?? "")
      .maybeSingle(),
  ]);

  if (renewalResult.error) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load the renewal: {renewalResult.error.message}
      </p>
    );
  }
  if (!renewalResult.data) return <RenewalNotFound message={missing} />;

  const { donor_profiles, renewal_amount, ...rest } =
    renewalResult.data as unknown as RenewalRow;
  const renewal: SendableRenewal = {
    ...rest,
    renewal_amount: renewal_amount === null ? null : Number(renewal_amount),
    donor: donor_profiles,
  };

  // The officer who is signed in ends the email.
  const profile = (
    accountResult.data as {
      officer_profiles: { full_name: string; job_title: string | null } | null;
    } | null
  )?.officer_profiles;
  const template = {
    subject: buildEmailSubject(renewal.donor.donor_name),
    body: buildEmailBody({
      contact: renewal.donor.primary_contact_person,
      donorName: renewal.donor.donor_name,
      campaign: renewal.donor.target_campaign,
      senderName: profile?.full_name ?? "[your name]",
      senderTitle: profile?.job_title ?? null,
    }),
  };

  return (
    <SendRenewalForm
      renewal={renewal}
      template={template}
      mailMode={getMailMode()}
    />
  );
}

export default function SendRenewalPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    // Highlights the "Renewals" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">Send renewal</h1>
        </div>

        <Suspense fallback={<RenewalsSkeleton />}>
          <SendRenewalLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
```

- [ ] **Step 3: Type-check and lint only these files**

```bash
npx tsc --noEmit 2>&1 | grep -E "SendRenewalForm|send-renewal|renewal-email|types/renewal" || echo "no type errors in my files"
npx eslint src/components/renewals/SendRenewalForm.tsx src/app/donor-retn/renewals/send-renewal/page.tsx
```

Expected: `no type errors in my files`, and no ESLint output.

- [ ] **Step 4: Look at it** (Leon runs `npm run dev`; he signs in as `clarisse.cariaga@caritas.mnl`). With no renewal yet, `?renewalId=1` must show "That renewal was not found" and the back link. The full screen is checked in Task 7 once a test renewal exists.

- [ ] **Step 5: Commit**

```bash
git add src/components/renewals/SendRenewalForm.tsx src/app/donor-retn/renewals/send-renewal/page.tsx
git commit -m "Build the Send Renewal screen with the review panel and send form"
```

---

### Task 7: Live tests

**Why:** These tests run against the live Supabase project and the running app. They check what the unit tests cannot: that the database function, the lock and the screen all work together.

**Files:**
- Create (untracked): `e2e/send-renewal.spec.ts`

**Needs:** the app running with `MAIL_MODE=dry-run` (the default; the email test refuses to send if the screen does not show the "Test mode" note), and Leon's three variables.

- [ ] **Step 1: Write the test file**

```ts
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

// DTI0-32 send renewal tests. They run against the LIVE Supabase project and the running app
// (start it with MAIL_MODE=dry-run, the default; never MAIL_MODE=send). Saved renewals cannot be
// deleted from the app (no DELETE policy), so every test row carries the marker "E2E TEST" in its
// letter text; remove them afterwards in the Supabase SQL editor with:
//   delete from renewals where letter_text like '%E2E TEST%';
// The tests put back the donor's engagement status and email, and delete the history lines they create.
//
// Run: TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... npx playwright test e2e/send-renewal.spec.ts
const PASSWORD = process.env.TEST_PASSWORD;
const URL = process.env.E2E_SUPABASE_URL;
const KEY = process.env.E2E_SUPABASE_KEY;
const skip = !PASSWORD || !URL || !KEY;

const RETENTION = "clarisse.cariaga@caritas.mnl";
const DIVISION_HEAD = "rye.zotomayor@caritas.mnl";

async function accessToken(request: APIRequestContext, email: string) {
  const res = await request.post(`${URL}/auth/v1/token?grant_type=password`, {
    headers: { apikey: KEY! },
    data: { email, password: PASSWORD },
  });
  expect(res.ok(), `sign-in as ${email}`).toBeTruthy();
  return (await res.json()).access_token as string;
}

// A tiny REST helper that acts as one signed-in user (so row level security applies).
function asUser(request: APIRequestContext, token: string) {
  const headers = { apikey: KEY!, Authorization: `Bearer ${token}` };
  return {
    get: (path: string) => request.get(`${URL}/rest/v1/${path}`, { headers }),
    patch: (path: string, data: unknown) =>
      request.patch(`${URL}/rest/v1/${path}`, { headers, data }),
    del: (path: string) => request.delete(`${URL}/rest/v1/${path}`, { headers }),
    rpc: (fn: string, data: unknown) =>
      request.post(`${URL}/rest/v1/rpc/${fn}`, {
        headers: { ...headers, Prefer: "return=representation" },
        data,
      }),
  };
}
type Api = ReturnType<typeof asUser>;

async function signInUi(page: Page, email: string) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD!);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await expect(page).toHaveURL(/^(?!.*\/login).*$/, { timeout: 15000 });
}

type Donor = { id: number; donor_name: string; email_address: string; engagement_status: string };

async function createRenewal(api: Api, donorId: number): Promise<number> {
  const res = await api.rpc("generate_renewal", {
    p_donor_id: donorId,
    p_template_id: "standard-renewal",
    p_letter_date: "2026-11-30",
    p_signatory_name: "Fr. Anton C.T. Pascual",
    p_signatory_title: "Executive Director",
    p_letter_text: "E2E TEST renewal letter",
    p_renewal_amount: 1000,
  });
  expect(res.ok(), "generate_renewal").toBeTruthy();
  return (await res.json()).id as number;
}

function sendBy(api: Api, id: number, delivery: string, subject: string | null = null, body: string | null = null) {
  return api.rpc("send_renewal", {
    p_renewal_id: id,
    p_delivery: delivery,
    p_email_subject: subject,
    p_email_body: body,
  });
}

async function renewalRow(api: Api, id: number) {
  const res = await api.get(
    `renewals?id=eq.${id}&select=status,delivery_preference,dispatched_at,email_subject,email_body,letter_text`,
  );
  return (await res.json())[0];
}

async function donorStatus(api: Api, donorId: number): Promise<string> {
  const res = await api.get(`donor_profiles?id=eq.${donorId}&select=engagement_status`);
  return (await res.json())[0].engagement_status;
}

const enc = encodeURIComponent;
const sendPath = "/donor-retn/renewals/send-renewal";

test.describe.configure({ mode: "serial" });

test.describe("DTI0-32 send renewal", () => {
  test.skip(skip, "TEST_PASSWORD, E2E_SUPABASE_URL or E2E_SUPABASE_KEY not set");

  const startedAt = new Date().toISOString();
  let api: Api;
  let headApi: Api;
  let donor: Donor;
  let originalStatus: string;
  let sentId: number;
  let generatedId: number;

  test.beforeAll(async ({ request }) => {
    api = asUser(request, await accessToken(request, RETENTION));
    headApi = asUser(request, await accessToken(request, DIVISION_HEAD));
    const res = await api.get(
      "donor_profiles?select=id,donor_name,email_address,engagement_status" +
        "&engagement_status=eq.Uncontacted&email_address=like.*@*.*&limit=1",
    );
    donor = (await res.json())[0];
    expect(donor, "an Uncontacted donor with an email address").toBeTruthy();
    originalStatus = donor.engagement_status;
  });

  test.afterAll(async () => {
    if (!api) return;
    await api.del(
      `donor_outreach_activities?donor_id=eq.${donor.id}&notes=like.${enc("Renewal letter*")}&created_at=gte.${enc(startedAt)}`,
    );
    await api.patch(`donor_profiles?id=eq.${donor.id}`, {
      engagement_status: originalStatus,
      email_address: donor.email_address,
    });
    console.log("Cleanup SQL: delete from renewals where letter_text like '%E2E TEST%';");
  });

  test("send_renewal by Postal Mail marks it Sent, stamps the time and adds one history line", async () => {
    const id = await createRenewal(api, donor.id);
    const statusBefore = await donorStatus(api, donor.id);

    const res = await sendBy(api, id, "Postal Mail");
    expect(res.ok(), await res.text()).toBeTruthy();

    const row = await renewalRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.delivery_preference).toBe("Postal Mail");
    expect(row.dispatched_at).not.toBeNull();

    const history = await (
      await api.get(
        `donor_outreach_activities?donor_id=eq.${donor.id}&notes=eq.${enc("Renewal letter sent by Postal Mail")}&created_at=gte.${enc(startedAt)}&select=id`,
      )
    ).json();
    expect(history).toHaveLength(1);
    // Sending does not change the donor's engagement status.
    expect(await donorStatus(api, donor.id)).toBe(statusBefore);
    sentId = id;
  });

  test("a second send is refused", async () => {
    const res = await sendBy(api, sentId, "Postal Mail");
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toContain("already sent");
  });

  test("a sent renewal cannot be changed directly", async () => {
    const res = await api.patch(`renewals?id=eq.${sentId}`, { letter_text: "E2E TEST changed" });
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toContain("already been sent");
    expect((await renewalRow(api, sentId)).letter_text).toBe("E2E TEST renewal letter");
  });

  test("a Division Head can read a renewal but cannot send it", async () => {
    generatedId = await createRenewal(api, donor.id);
    const seen = await (await headApi.get(`renewals?id=eq.${generatedId}&select=id`)).json();
    expect(seen).toHaveLength(1);

    const res = await sendBy(headApi, generatedId, "Postal Mail");
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toContain("not allowed");
    expect((await renewalRow(api, generatedId)).status).toBe("Generated");
  });

  test("an email send is refused for a donor with no valid email address", async () => {
    try {
      await api.patch(`donor_profiles?id=eq.${donor.id}`, { email_address: "not-an-email" });
      const id = await createRenewal(api, donor.id);
      const res = await sendBy(api, id, "Email PDF (Softcopy)", "Subject", "Body");
      expect(res.ok()).toBeFalsy();
      expect(await res.text()).toContain("no valid email");
      expect((await renewalRow(api, id)).status).toBe("Generated");
    } finally {
      await api.patch(`donor_profiles?id=eq.${donor.id}`, { email_address: donor.email_address });
    }
  });

  test("screen: a renewal can be sent by Postal Mail", async ({ page }) => {
    const id = await createRenewal(api, donor.id);
    await signInUi(page, RETENTION);
    await page.goto(`${sendPath}?renewalId=${id}`);
    await expect(page.getByText("Not yet sent")).toBeVisible();

    await page.locator("#delivery").selectOption("Postal Mail");
    await page.getByRole("button", { name: /^Send renewal$/ }).click();
    await page.getByRole("button", { name: /^Confirm and send$/ }).click();

    await expect(page).toHaveURL(/\/donor-retn\/renewals$/, { timeout: 15000 });
    const row = await renewalRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.delivery_preference).toBe("Postal Mail");
  });

  test("screen: a renewal can be sent by email in test mode", async ({ page }) => {
    const id = await createRenewal(api, donor.id);
    await signInUi(page, RETENTION);
    await page.goto(`${sendPath}?renewalId=${id}`);
    // Guard: this note only shows when the server is NOT in send mode.
    await expect(page.getByText(/Test mode/)).toBeVisible();
    await expect(page.getByText(/Attached:/)).toContainText("Renewal_");
    await expect(page.locator("#subject")).toHaveValue(
      /^Renewal of your support for Caritas Manila: /,
    );

    await page.getByRole("button", { name: /^Send renewal$/ }).click();
    await page.getByRole("button", { name: /^Confirm and send$/ }).click();

    await expect(page).toHaveURL(/\/donor-retn\/renewals$/, { timeout: 30000 });
    const row = await renewalRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.delivery_preference).toBe("Email PDF (Softcopy)");
    expect(row.email_subject).toMatch(/^Renewal of your support for Caritas Manila: /);
    expect(row.email_body).toContain("renewal letter for");
  });

  test("screen: a sent renewal is shown read-only", async ({ page }) => {
    await signInUi(page, RETENTION);
    await page.goto(`${sendPath}?renewalId=${sentId}`);
    await expect(page.getByText(/Sent on .* via Postal Mail/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Send renewal/ })).toHaveCount(0);
    await expect(page.locator("#delivery")).toHaveCount(0);
  });

  test("screen: a missing or invalid renewal id shows the not-found message", async ({ page }) => {
    await signInUi(page, RETENTION);
    for (const id of ["abc", "99999999"]) {
      await page.goto(`${sendPath}?renewalId=${id}`);
      await expect(page.getByText(/That renewal was not found/)).toBeVisible();
    }
  });

  test("screen: a Division Head can review but not send", async ({ page }) => {
    await signInUi(page, DIVISION_HEAD);
    await page.goto(`${sendPath}?renewalId=${generatedId}`);
    await expect(page.getByText("Not yet sent")).toBeVisible();
    await expect(page.getByText(/your role cannot send it/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Send renewal/ })).toHaveCount(0);
  });
});
```

- [ ] **Step 2: Confirm the file compiles and is skipped without credentials**

Run: `npx playwright test e2e/send-renewal.spec.ts --list`
Expected: lists 10 tests, no TypeScript errors. Running it without the variables shows "skipped", not "failed".

- [ ] **Step 3: Leon runs the live tests.** In one terminal: `MAIL_MODE=dry-run npm run dev`. In another, Leon types (his own terminal only; the password is never pasted into chat):

```bash
TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... npx playwright test e2e/send-renewal.spec.ts
```

Expected: 10 passed. If one fails, read the message and fix the code (not the test) unless the test itself is wrong; then rerun.

- [ ] **Step 4: Verify the rows with read-only queries and give Leon the cleanup SQL**

```sql
select id, status, delivery_preference, dispatched_at is not null as stamped, letter_text
from renewals where letter_text like '%E2E TEST%' order by id;
-- Expected: only E2E TEST rows; the sent ones have status Sent.

select count(*) from donor_outreach_activities
where notes like 'Renewal letter%' and created_at > now() - interval '1 day';
-- Expected: 0 (the tests delete their history lines).

select engagement_status, count(*) from donor_profiles group by 1 order by 1;
-- Expected: 38 Uncontacted, 42 Followed-up, 77 Renewal Started, 163 Recommitted, 17 Lapsed.
```

Then Leon runs the cleanup (the lock trigger only blocks updates, so deleting works):

```sql
delete from renewals where letter_text like '%E2E TEST%';
```

---

### Task 8: Final checks and moving the tests to the e2e branch

**Files:** none changed on this branch.

- [ ] **Step 1: Check the whole feature once more**

```bash
npx tsc --noEmit 2>&1 | grep -E "send-renewal|SendRenewalForm|renewal-email|types/renewal|proposal-pdf" || echo "no type errors in my files"
npx eslint src/lib/renewal-email.ts src/lib/proposal-pdf.ts src/types/renewal.ts src/components/renewals/SendRenewalForm.tsx src/app/donor-retn/renewals/send-renewal
npm run build
```

Expected: no errors in my files; no ESLint output; the build succeeds. If the build fails on `.next/dev/types/validator.ts`, delete that generated file and rebuild (it broke the build once in DTI0-25).

- [ ] **Step 2: Look at the screen once by eye** (Leon, `npm run dev`, signed in as the Retention Officer): generate a renewal for one donor in the builder, press "Send Renewal" in the banner, check the left card, the letter on the right, the confirm step and the toast. Then run the cleanup SQL from Task 7.

- [ ] **Step 3: Move the tests to the e2e branch with a temporary worktree** (never switch branches)

```bash
git worktree add ../FSD_Donor_System_e2e dti0-35-e2e-tests
cp e2e/renewal-email.spec.ts e2e/renewal-pdf-title.spec.ts e2e/send-renewal.spec.ts ../FSD_Donor_System_e2e/e2e/
git -C ../FSD_Donor_System_e2e add e2e/renewal-email.spec.ts e2e/renewal-pdf-title.spec.ts e2e/send-renewal.spec.ts
git -C ../FSD_Donor_System_e2e commit -m "Add the DTI0-32 send renewal tests"
git worktree remove ../FSD_Donor_System_e2e
rm e2e/renewal-email.spec.ts e2e/renewal-pdf-title.spec.ts e2e/send-renewal.spec.ts
rmdir e2e 2>/dev/null; git status -sb
```

Expected: the status shows only `?? AGENTS.md`. The tests compile on the e2e branch only after it merges `main` once PR #5 and this branch land. Nothing is pushed.

- [ ] **Step 4: Ask Leon about the next outward-facing steps** (each needs his explicit OK): push `dti0-32-send-renewal`, open the PR (reviewer `rupert227`, no Claude attribution in the description), move Jira DTI0-32 to "In Review". Update the project memory with the DTI0-32 status.

---

## Self-Review (done against the spec)

- Decisions 1-8: no status change (Task 1 SQL, test "engagement status unchanged"); same writer roles (RLS in Task 1, `canWriteModule` in Task 6); three delivery options (Tasks 5, 6); lock and out-of-scope approval flow (Task 1 trigger, Task 2 docs, Global Constraints); read-only sent view (Task 6, Task 7 test); email wording as a draft (Task 3); server loader + small client form (Task 6); Leon runs live SQL (Task 1).
- Database: email check, `WHERE status='Generated'`, history line, REVOKE/GRANT, lock trigger, schema mirror and docs (Tasks 1-2). `database.ts` has no function types, so nothing to add (Task 2 step 3).
- Code: `renewal-email.ts` (3), PDF title (4), action (5), page and form (6). Deviations from the first spec draft are recorded in the spec: mail mode passed as a prop, builder skeleton reused, `setPendingToast`.
- Screen behaviors: review panel, status line, confirm step, test-mode note, role gate, not-found, amber email warning, `cursor-pointer` (Task 6).
- Testing: unit tests (3, 4); live tests for Postal send, email in dry-run, second send, trigger, Division Head, bad id (7); tests moved, not committed here (8).
- Types used across tasks: `SendableRenewal` (5, 6), `SendRenewalInput`/`SendRenewalResult` (5, 6), `buildEmailSubject`/`buildEmailBody` signatures (3, 6), `buildProposalPdf(text, title)` (4, 5), `send_renewal` args (1, 5, 7) all match.
