# DTI0-25 Generate Renewal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Leon's rules (override the skill defaults):** execute INLINE in this session, one task at a time. Before each task explain it in plain language and WAIT for his "ok". After each task show what changed and ask 1-2 short quiz questions. Never write to the live database; Leon runs SQL himself. No Claude attribution in commits.

**Goal:** A Retention Officer picks a donor at `/donor-retn/renewals`, sees a renewal letter filled in from the donor's record, edits it, downloads the PDF, and presses Generate, which saves the letter and moves the donor to "Renewal Started".

**Architecture:** New `renewals` table + `generate_renewal()` function (already live; policies get aligned in Task 1). A server component loads donors, officers and signatories; a client `RenewalBuilder` (adapted from `ProposalBuilder`, which stays untouched) builds the letter with a new `renewal-letter.ts` and reuses `LetterPreview`. Pure helpers are tested with Playwright's test runner (no browser); the live flow is tested with Playwright against the running app.

**Tech Stack:** Next.js (cacheComponents, read `node_modules/next/dist/docs/` before unusual changes), React client components, Supabase (`@supabase/ssr`), Tailwind, Playwright (`npm run test:e2e`).

**Spec:** `docs/superpowers/specs/2026-11-25-dti0-25-generate-renewal-design.md`

## Global Constraints

- Branch `dti0-25-generate-renewal` (cut from `origin/main`). `AGENTS.md` stays untracked; never commit it.
- E2E files (`e2e/`, `playwright.config.ts`) are NOT committed on this branch. They are copied in untracked from `dti0-35-e2e-tests` (Task 2) and moved to the e2e branch at the end (Task 9).
- Do not edit `ProposalBuilder.tsx`, `ProspectSearchBar.tsx` or `donor-retn/donors/page.tsx` (other people's files / working proposal flow). Only two small backward-compatible edits to `src/lib/letter.ts` (Task 3).
- Never print or read `.env.local`. Test credentials come from shell variables `TEST_PASSWORD`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_KEY` that Leon exports.
- Roles: read for every signed-in role; write (generate) only Retention Officer, Donor Care Officer, System Administrator (same as `canWrite(role, "donor-retn")` in `src/lib/access.ts`).
- Every button or select gets `cursor-pointer`; navigation uses `<Link>`.
- Letter size US Letter, one page by default; bold is `**text**`; prompts are `[text]`; unfilled `{placeholders}` stay visible.
- Currency is shown with `formatPeso` (e.g. `₱50,000.00`).
- Table/function names: `renewals`, `generate_renewal(p_donor_id, p_template_id, p_letter_date, p_signatory_name, p_signatory_title, p_letter_text, p_renewal_amount)`.

## File Structure

| File | Responsibility |
|---|---|
| `supabase/changes/2026-11-25-renewals-policies.sql` (new) | Align renewals policies with `canWrite` |
| `supabase/schema.sql` (modify) | Mirror the policy change |
| `src/types/renewal.ts` (new) | `Donor`, `BuilderDonor` |
| `src/lib/renewals-data.ts` (new) | Select strings + row mappers (donor, officer match, latest pledge) |
| `src/lib/letter.ts` (modify) | Export `roleTitles`; add `letterFileName` |
| `src/lib/renewal-letter.ts` (new) | Renewal template, `buildRenewalText`, `renewalFileName`, `parseAmount` |
| `src/components/renewals/DonorSearchBar.tsx` (new) | Donor search combobox + `StatusBadge` |
| `src/components/renewals/RenewalBuilder.tsx` (new) | The form, preview, Generate |
| `src/app/donor-retn/renewals/page.tsx` (replace) | Server page + loader |
| `src/app/donor-retn/renewals/skeleton.tsx` (new) | Loading skeleton |
| `e2e/renewal-lib.spec.ts`, `e2e/renewals.spec.ts` (new, untracked here) | Helper tests, live tests |
| `docs/01-schema.md` (modify) | Document `renewals` |

---

### Task 1: Align the renewals policies with the team's write rules

**Why:** The first SQL allowed Retention Officer, Division Head and System Administrator. The team's `access.ts` says every role may read, and only Retention Officer, Donor Care Officer and System Administrator may write in donor-retn. Division Head is read-only.

**Files:**
- Create: `supabase/changes/2026-11-25-renewals-policies.sql`
- Modify: `supabase/schema.sql` (the renewals policy block)

**Interfaces:**
- Produces: policies "Signed-in roles can read renewals", "Retention writers can create renewals", "Retention writers can update renewals".

- [ ] **Step 1: Write the SQL file**

```sql
-- DTI0-25: align renewals policies with src/lib/access.ts (canWrite).
-- Run once in the Supabase SQL editor, AFTER 2026-11-25-renewals.sql. Safe to run again.
-- Read: every signed-in role (cross-unit read access). Write: Retention Officer,
-- Donor Care Officer and System Administrator. Division Head is read-only.

DROP POLICY IF EXISTS "Retention roles can read renewals" ON renewals;
DROP POLICY IF EXISTS "Retention roles can create renewals" ON renewals;
DROP POLICY IF EXISTS "Retention roles can update renewals" ON renewals;
DROP POLICY IF EXISTS "Signed-in roles can read renewals" ON renewals;
DROP POLICY IF EXISTS "Retention writers can create renewals" ON renewals;
DROP POLICY IF EXISTS "Retention writers can update renewals" ON renewals;

CREATE POLICY "Signed-in roles can read renewals"
  ON renewals FOR SELECT TO authenticated
  USING (true);

-- A new renewal always starts as Generated; it becomes Sent only through the send function (DTI0-32).
CREATE POLICY "Retention writers can create renewals"
  ON renewals FOR INSERT TO authenticated
  WITH CHECK (
    public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator')
    AND status = 'Generated'
    AND dispatched_at IS NULL
  );

CREATE POLICY "Retention writers can update renewals"
  ON renewals FOR UPDATE TO authenticated
  USING (public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator'))
  WITH CHECK (public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator'));
-- No DELETE policy on purpose: saved letters are records and cannot be deleted from the app.
```

- [ ] **Step 2: Mirror it in `supabase/schema.sql`**

Replace the three `DROP POLICY ... "Retention roles ..."` lines and the three `CREATE POLICY "Retention roles can ..."` statements in the renewals block with the same statements as in the SQL file above (same names, same bodies). Also change the comment above them from `-- renewals: only the Retention module's roles (same pattern as proposals above).` to `-- renewals: every signed-in role can read; Retention Officer, Donor Care Officer and System Administrator can write (matches canWrite in src/lib/access.ts).`

Verify: `grep -n "Retention roles" supabase/schema.sql` prints nothing; `grep -c "Retention writers" supabase/schema.sql` prints `2` or more.

- [ ] **Step 3: Leon applies the SQL**

Ask Leon to copy `supabase/changes/2026-11-25-renewals-policies.sql` into the Supabase SQL editor and run it. Do NOT run it through `execute_sql`.

- [ ] **Step 4: Verify with a read-only query**

Run via `execute_sql` (project `zegzbrsfftxmnippffvl`):

```sql
select policyname, cmd from pg_policies where tablename = 'renewals' order by policyname;
```

Expected: exactly 3 rows: "Retention writers can create renewals" (INSERT), "Retention writers can update renewals" (UPDATE), "Signed-in roles can read renewals" (SELECT).

- [ ] **Step 5: Commit**

```bash
git add supabase/changes/2026-11-25-renewals-policies.sql supabase/schema.sql
git commit -m "Align the renewals policies with the team's write rules"
```

---

### Task 2: Types and data helpers

**Files:**
- Create: `src/types/renewal.ts`, `src/lib/renewals-data.ts`
- Test (untracked): `e2e/renewal-lib.spec.ts`, plus `playwright.config.ts` and `e2e/` copied from the e2e branch

**Interfaces:**
- Produces:
  - `type Donor`, `type BuilderDonor = Donor & { latest_pledge: number | null; officer: OfficerContact | null }`
  - `DONOR_SELECT: string`, `OFFICER_SELECT: string`
  - `toOfficerContact(raw: unknown): OfficerContact`
  - `toBuilderDonor(raw: unknown, officers: OfficerContact[]): BuilderDonor`

- [ ] **Step 1: Bring the e2e setup into the working tree, untracked**

```bash
git checkout dti0-35-e2e-tests -- playwright.config.ts e2e
git restore --staged playwright.config.ts e2e
git status -s
```

Expected: `?? e2e/` and `?? playwright.config.ts` (plus `?? AGENTS.md`). Never `git add` them on this branch.

- [ ] **Step 2: Write the failing test** `e2e/renewal-lib.spec.ts`

```ts
import { test, expect } from "@playwright/test";
import { toBuilderDonor, toOfficerContact } from "../src/lib/renewals-data";

// Pure-function tests: no browser, no database.

const officerRow = {
  id: 7,
  full_name: "Officer A. Tan",
  job_title: "Retention Associate",
  phone_number: "0917",
  user_accounts: { email_address: "a.tan@example.test", user_role: "Retention Officer" },
};

const donorRow = {
  id: 1,
  donor_name: "Phinma Foundation",
  primary_contact_person: "Mr. Jose Perfecto",
  title_designation: "President",
  email_address: "jose@phinma.test",
  delivery_address: "1 Ayala Ave, Makati",
  target_campaign: "Institute for Stewardship",
  engagement_status: "Uncontacted",
  assigned_officer: "Officer A. Tan",
  transactions: [{ amount_pledge: "50000.00", transaction_date: "2026-05-01", id: 9 }],
};

test("toOfficerContact keeps the email and role from the linked account", () => {
  const o = toOfficerContact(officerRow);
  expect(o.full_name).toBe("Officer A. Tan");
  expect(o.email_address).toBe("a.tan@example.test");
  expect(o.user_role).toBe("Retention Officer");
});

test("toOfficerContact copes with an officer who has no account", () => {
  const o = toOfficerContact({ ...officerRow, user_accounts: null });
  expect(o.email_address).toBeNull();
  expect(o.user_role).toBeNull();
});

test("toBuilderDonor takes the latest pledge as a number and removes transactions", () => {
  const d = toBuilderDonor(donorRow, [toOfficerContact(officerRow)]);
  expect(d.latest_pledge).toBe(50000);
  expect("transactions" in d).toBe(false);
  expect(d.donor_name).toBe("Phinma Foundation");
});

test("toBuilderDonor matches the officer by name", () => {
  const d = toBuilderDonor(donorRow, [toOfficerContact(officerRow)]);
  expect(d.officer?.id).toBe(7);
});

test("toBuilderDonor gives null for no pledge and no matching officer", () => {
  const d = toBuilderDonor({ ...donorRow, transactions: [], assigned_officer: "Nobody" }, [
    toOfficerContact(officerRow),
  ]);
  expect(d.latest_pledge).toBeNull();
  expect(d.officer).toBeNull();
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx playwright test e2e/renewal-lib.spec.ts`
Expected: FAIL, `Cannot find module '../src/lib/renewals-data'`.

- [ ] **Step 4: Write `src/types/renewal.ts`**

```ts
import type { DonorProfile } from "@/types";
import type { OfficerContact } from "@/types/proposal";

// The donor fields a renewal letter needs, taken from the database type so
// this can never drift from the schema.
export type Donor = Pick<
  DonorProfile,
  | "id"
  | "donor_name"
  | "primary_contact_person"
  | "title_designation"
  | "email_address"
  | "delivery_address"
  | "target_campaign"
  | "engagement_status"
  | "assigned_officer"
>;

// A donor plus the amount of their latest pledge and the officer whose
// full_name equals donor_profiles.assigned_officer (null when none matches).
export type BuilderDonor = Donor & {
  latest_pledge: number | null;
  officer: OfficerContact | null;
};
```

- [ ] **Step 5: Write `src/lib/renewals-data.ts`**

```ts
import type { UserAccount } from "@/types";
import type { OfficerContact } from "@/types/proposal";
import type { BuilderDonor, Donor } from "@/types/renewal";

// The donor columns a letter needs, plus that donor's transactions. The caller
// must order the embedded transactions newest first and limit them to 1:
//   .order("transaction_date", { referencedTable: "transactions", ascending: false })
//   .order("id", { referencedTable: "transactions", ascending: false })
//   .limit(1, { referencedTable: "transactions" })
export const DONOR_SELECT = `id, donor_name, primary_contact_person, title_designation,
  email_address, delivery_address, target_campaign, engagement_status, assigned_officer,
  transactions ( id, amount_pledge, transaction_date )`;

// Officers with the email and role of their linked account. donor_profiles has only the
// officer's NAME (free text), so the builder matches it to full_name.
export const OFFICER_SELECT = `id, full_name, job_title, phone_number,
  user_accounts ( email_address, user_role )`;

type OfficerRow = {
  id: number;
  full_name: string;
  job_title: string | null;
  phone_number: string | null;
  user_accounts: { email_address: string; user_role: string } | null;
};

export function toOfficerContact(raw: unknown): OfficerContact {
  const o = raw as OfficerRow;
  return {
    id: o.id,
    full_name: o.full_name,
    job_title: o.job_title,
    phone_number: o.phone_number,
    email_address: o.user_accounts?.email_address ?? null,
    user_role: (o.user_accounts?.user_role as UserAccount["user_role"]) ?? null,
  };
}

// Turns one row from DONOR_SELECT into the builder's donor. If two officers share
// a name the first one is used.
export function toBuilderDonor(raw: unknown, officers: OfficerContact[]): BuilderDonor {
  const { transactions, ...row } = raw as Record<string, unknown> & {
    transactions: { amount_pledge: number | string }[] | null;
  };
  const donor = row as unknown as Donor;
  const pledge = transactions?.[0]?.amount_pledge;
  return {
    ...donor,
    latest_pledge: pledge === undefined || pledge === null ? null : Number(pledge),
    officer: officers.find((o) => o.full_name === donor.assigned_officer) ?? null,
  };
}
```

- [ ] **Step 6: Run the test and watch it pass**

Run: `npx playwright test e2e/renewal-lib.spec.ts`
Expected: 5 passed. If the run fails on `@/types` imports, they are type-only and erased; make sure each `import` of types uses `import type` exactly as above.

- [ ] **Step 7: Typecheck and commit**

Run: `npx tsc --noEmit -p . 2>&1 | grep -v "^.next/" | head`
Expected: no output.

```bash
git add src/types/renewal.ts src/lib/renewals-data.ts
git commit -m "Add the donor types and data helpers for renewal letters"
```

---

### Task 3: The renewal letter engine

**Files:**
- Modify: `src/lib/letter.ts` (export `roleTitles`; add `letterFileName`; make `proposalFileName` call it)
- Create: `src/lib/renewal-letter.ts`
- Test (untracked): `e2e/renewal-lib.spec.ts` (append)

**Interfaces:**
- Consumes: `BuilderDonor` (Task 2), `buildSalutation`, `formatPeso` from `@/lib/letter`.
- Produces:
  - `letterFileName(prefix: string, name: string, isoDate: string): string`
  - `renewalTemplates: ProposalTemplate[]` (first id `"standard-renewal"`)
  - `buildRenewalText(donor: BuilderDonor, template: ProposalTemplate, signatory: Signatory, date: string, amount: number | null): string`
  - `renewalFileName(donorName: string, isoDate: string): string`
  - `parseAmount(text: string): number | null`

- [ ] **Step 1: Append the failing tests** to `e2e/renewal-lib.spec.ts`

```ts
import { proposalFileName, letterFileName } from "../src/lib/letter";
import {
  buildRenewalText,
  parseAmount,
  renewalFileName,
  renewalTemplates,
} from "../src/lib/renewal-letter";
import type { BuilderDonor } from "../src/types/renewal";

const signatory = { id: "a", name: "Fr. Anton C.T. Pascual", title: "Executive Director" };
const officer = toOfficerContact(officerRow);
const donor: BuilderDonor = { ...toBuilderDonor(donorRow, [officer]) };

test("proposal file names are unchanged by the refactor", () => {
  expect(proposalFileName("Ayala Foundation", "2026-11-10")).toBe("Proposal_Ayala_Foundation_2026.pdf");
  expect(proposalFileName("", "2026-11-10")).toBe("Proposal_2026.pdf");
});

test("renewal file name uses the Renewal prefix", () => {
  expect(renewalFileName("Phinma Foundation", "2026-11-25")).toBe("Renewal_Phinma_Foundation_2026.pdf");
  expect(letterFileName("Renewal", "Café del Mar", "2026-01-02")).toBe("Renewal_Cafe_del_Mar_2026.pdf");
});

test("parseAmount accepts pesos, commas and rejects junk", () => {
  expect(parseAmount("₱50,000.50")).toBe(50000.5);
  expect(parseAmount(" 1200 ")).toBe(1200);
  expect(parseAmount("")).toBeNull();
  expect(parseAmount("abc")).toBeNull();
  expect(parseAmount("0")).toBeNull();
  expect(parseAmount("-5")).toBeNull();
});

test("the renewal letter fills in the donor's record", () => {
  const text = buildRenewalText(donor, renewalTemplates[0], signatory, "November 25, 2026", 50000);
  expect(text.startsWith("November 25, 2026")).toBe(true);
  expect(text).toContain("**Mr. Jose Perfecto**\nPresident\nPhinma Foundation\n1 Ayala Ave, Makati");
  expect(text).toContain("Dear Mr. Perfecto,");
  expect(text).toContain("**₱50,000.00**");
  expect(text).toContain("Institute for Stewardship");
  expect(text).toContain("Officer A. Tan");
  expect(text).toContain("**Retention Associate**");
  expect(text).toContain("a.tan@example.test");
  expect(text.endsWith("**Fr. Anton C.T. Pascual**\nExecutive Director")).toBe(true);
  expect(text).not.toMatch(/\{\w+\}/); // no unfilled placeholder
  expect(text).not.toMatch(/\[[^\]]+\]/); // no prompt left
});

test("a missing amount, officer title and email become prompts", () => {
  const bare: BuilderDonor = { ...donor, officer: null, latest_pledge: null };
  const text = buildRenewalText(bare, renewalTemplates[0], signatory, "[date]", null);
  expect(text).toContain("[renewal amount]");
  expect(text).toContain("[officer title]");
  expect(text).toContain("[officer email]");
  expect(text).toContain("Officer A. Tan"); // falls back to assigned_officer text
});

test("the officer title falls back to the role title", () => {
  const noTitle: BuilderDonor = { ...donor, officer: { ...officer, job_title: null } };
  const text = buildRenewalText(noTitle, renewalTemplates[0], signatory, "x", 1000);
  expect(text).toContain("**Donor Retention Officer**");
});

test("a contact with no honorific gets the full name", () => {
  const plain: BuilderDonor = { ...donor, primary_contact_person: "Maria Santos" };
  const text = buildRenewalText(plain, renewalTemplates[0], signatory, "x", 1000);
  expect(text).toContain("Dear Maria Santos,");
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `npx playwright test e2e/renewal-lib.spec.ts`
Expected: FAIL, `Cannot find module '../src/lib/renewal-letter'` (and `letterFileName` is not exported).

- [ ] **Step 3: Edit `src/lib/letter.ts`**

(a) Export the role titles. Change

```ts
const roleTitles: Partial<Record<UserRoleEnum, string>> = {
```
to
```ts
export const roleTitles: Partial<Record<UserRoleEnum, string>> = {
```

(b) Replace the whole `proposalFileName` function (from the comment `// A file name for the proposal, like ...` through its closing `}`) with:

```ts
// A file name like "Proposal_Ayala_Foundation_2026.pdf" (prefix, name, year).
// Accents and symbols are dropped so the name is safe on any system.
export function letterFileName(prefix: string, name: string, isoDate: string): string {
  const safeName = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const year = isoDate.slice(0, 4);
  return (
    [prefix, safeName, /^\d{4}$/.test(year) ? year : ""]
      .filter(Boolean)
      .join("_") + ".pdf"
  );
}

export function proposalFileName(prospectName: string, isoDate: string): string {
  return letterFileName("Proposal", prospectName, isoDate);
}
```

- [ ] **Step 4: Write `src/lib/renewal-letter.ts`**

```ts
import type { ProposalTemplate, Signatory } from "@/types/proposal";
import type { BuilderDonor } from "@/types/renewal";
import { buildSalutation, formatPeso, letterFileName, roleTitles } from "@/lib/letter";

// Same format as the proposal templates: a list of paragraphs. {contact}, {organization},
// {campaign}, {amount}, {officer}, {officer_title} and {officer_email} are filled in from the
// donor record, **text** is bold, [text in brackets] is a prompt for the officer.
export const renewalTemplates: ProposalTemplate[] = [
  {
    id: "standard-renewal",
    name: "Standard renewal reminder",
    paragraphs: [
      "Greetings of Peace and Compassion from Caritas Manila!",
      "On behalf of the communities we serve, thank you for your generous support of **{campaign}**. Because of partners like **{organization}**, families in need continue to receive relief, care and hope.",
      "As we plan the year ahead, we warmly invite you to renew your support. A gift of {amount} would help us sustain **{campaign}** and reach even more families in need.",
      "For questions or to confirm your renewal, please contact {officer}, {officer_title}, at (02) 8562-0020 or +63 917 800 2274, or via email at {officer_email}.",
      "Thank you for walking with us in serving the least among us.",
      "“Whatever you did for one of the least of these brothers and sisters of mine, you did for me.” — Matthew 25:40",
      "In opus interesti,",
    ],
  },
];

// "₱50,000.50" or "50000.5" becomes 50000.5. Empty, zero, negative or non-numeric becomes null.
export function parseAmount(text: string): number | null {
  const n = Number(text.replace(/[₱,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// "Renewal_Phinma_Foundation_2026.pdf"
export function renewalFileName(donorName: string, isoDate: string): string {
  return letterFileName("Renewal", donorName, isoDate);
}

// Builds the whole letter as plain text. Paragraphs are separated by a blank line; lines
// inside one paragraph (like the address) by a single line break.
export function buildRenewalText(
  donor: BuilderDonor,
  template: ProposalTemplate,
  signatory: Signatory,
  date: string,
  amount: number | null,
): string {
  // Skip empty lines (like a missing title) so no blank gaps appear.
  const recipientBlock = [
    `**${donor.primary_contact_person}**`,
    donor.title_designation,
    donor.donor_name,
    donor.delivery_address,
  ]
    .filter(Boolean)
    .join("\n");

  const officer = donor.officer;
  // Try each source for the officer's title and only fall back to a [prompt].
  const officerTitle =
    officer?.job_title || (officer?.user_role ? roleTitles[officer.user_role] : undefined);

  // The amount is bold here (not in the template) so a missing amount stays a plain
  // [prompt] and keeps its amber highlight.
  const values: Record<string, string> = {
    contact: donor.primary_contact_person,
    organization: donor.donor_name,
    campaign: donor.target_campaign,
    amount: amount !== null ? `**${formatPeso(amount)}**` : "[renewal amount]",
    officer: officer?.full_name || donor.assigned_officer,
    officer_title: officerTitle ? `**${officerTitle}**` : "[officer title]",
    officer_email: officer?.email_address || "[officer email]",
  };

  // Unknown placeholders are left as they are, so mistakes stay visible.
  const body = template.paragraphs.map((paragraph) =>
    paragraph.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match),
  );

  return [
    date,
    recipientBlock,
    buildSalutation(donor.primary_contact_person),
    ...body,
    `**${signatory.name}**\n${signatory.title}`,
  ].join("\n\n");
}
```

- [ ] **Step 5: Run and watch it pass**

Run: `npx playwright test e2e/renewal-lib.spec.ts`
Expected: 12 passed.

- [ ] **Step 6: Typecheck and commit**

Run: `npx tsc --noEmit -p . 2>&1 | grep -v "^.next/" | head` → no output.

```bash
git add src/lib/letter.ts src/lib/renewal-letter.ts
git commit -m "Add the renewal letter template and builder"
```

---

### Task 4: The donor search box

**Files:**
- Create: `src/components/renewals/DonorSearchBar.tsx`

**Interfaces:**
- Consumes: `BuilderDonor` (Task 2).
- Produces:
  - `DonorSearchBar` props: `{ donors: BuilderDonor[]; selectedDonorId: number | null; onSelect: (id: number) => void; onClear?: () => void; placeholder?: string; inputClassName?: string }`
  - `StatusBadge({ status }: { status: EngagementStatusEnum })`

- [ ] **Step 1: Write the component**

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "cn";
import type { EngagementStatusEnum } from "@/types";
import type { BuilderDonor } from "@/types/renewal";

// Soft badges, same colours as the Donors table. (Copied: that table keeps them
// inside its own page file.)
const STATUS_BADGE: Record<EngagementStatusEnum, string> = {
  Uncontacted: "bg-slate-100 text-slate-600 border border-slate-200",
  "Followed-up": "bg-stone-100 text-stone-600 border border-stone-200",
  "Renewal Started": "bg-sky-50/70 text-[#2c5270] border border-[#cbdce9]",
  Recommitted: "bg-emerald-50/60 text-[#2d5f42] border border-[#d0e3d6]",
  "Lapsed Donor": "bg-rose-50/70 text-[#842323] border border-[#f0c4c4]",
};

export function StatusBadge({ status }: { status: EngagementStatusEnum }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        STATUS_BADGE[status],
      )}
    >
      {status}
    </span>
  );
}

type DonorSearchBarProps = {
  donors: BuilderDonor[];
  selectedDonorId: number | null;
  onSelect: (donorId: number) => void;
  onClear?: () => void;
  placeholder?: string;
  inputClassName?: string;
};

export function DonorSearchBar({
  donors,
  selectedDonorId,
  onSelect,
  onClear,
  placeholder = "Search donor by name or campaign...",
  inputClassName = "",
}: DonorSearchBarProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = donors.find((d) => d.id === selectedDonorId);

  // Match the typed text against the donor, the contact person and the campaign.
  const q = query.trim().toLowerCase();
  const filtered = donors.filter(
    (d) =>
      !q ||
      d.donor_name.toLowerCase().includes(q) ||
      d.primary_contact_person.toLowerCase().includes(q) ||
      d.target_campaign.toLowerCase().includes(q),
  );

  // Close on outside click or Escape.
  useEffect(() => {
    function onMouseDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setQuery("");
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && isOpen) {
        setIsOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  function handleSelect(id: number) {
    onSelect(id);
    setIsOpen(false);
    setQuery("");
  }

  function handleClear() {
    setQuery("");
    onClear?.();
    setIsOpen(true);
    inputRef.current?.focus();
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 size-4 shrink-0 text-[#757070]"
        />
        <input
          ref={inputRef}
          id="donor"
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="donor-options"
          autoComplete="off"
          value={query !== "" ? query : (selected?.donor_name ?? "")}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          className={cn(
            "h-10 w-full rounded-md border border-[#e3dfdf] bg-white pr-8 pl-9 text-xs font-medium text-[#1c1a1a] shadow-2xs transition placeholder:text-[#9ca3af] focus:border-[#6b0f0f] focus:ring-1 focus:ring-[#6b0f0f]/20 focus:outline-none",
            inputClassName,
          )}
        />
        {(query || selected) && (
          <button
            type="button"
            onClick={handleClear}
            title="Clear search"
            className="absolute right-2.5 cursor-pointer rounded p-1 text-[#757070] transition hover:text-[#1c1a1a]"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id="donor-options"
          role="listbox"
          className="animate-in fade-in-50 zoom-in-95 absolute top-[calc(100%+4px)] left-0 z-50 w-full overflow-hidden rounded-md border border-[#e3dfdf] bg-white shadow-xl duration-100"
        >
          <div className="max-h-[260px] space-y-0.5 overflow-y-auto p-1">
            {filtered.length > 0 ? (
              filtered.map((d) => {
                const isSelected = d.id === selectedDonorId;
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(d.id)}
                    className={cn(
                      "group flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-left transition-colors",
                      isSelected
                        ? "bg-[#fbf1f1] text-[#6b0f0f]"
                        : "text-[#1c1a1a] hover:bg-[#fbf1f1] hover:text-[#6b0f0f]",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{d.donor_name}</div>
                      <div className="mt-0.5 truncate text-[11px] font-normal text-[#757070]">
                        {d.target_campaign}
                      </div>
                    </div>
                    <StatusBadge status={d.engagement_status} />
                    {isSelected && <Check className="size-3.5 shrink-0 text-[#6b0f0f]" />}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-4 text-center text-xs text-[#757070]">
                No donors found matching &quot;{query}&quot;
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck and lint this file**

Run: `npx tsc --noEmit -p . 2>&1 | grep -v "^.next/" | head; npx eslint src/components/renewals/DonorSearchBar.tsx`
Expected: no output from either.

- [ ] **Step 3: Commit**

```bash
git add src/components/renewals/DonorSearchBar.tsx
git commit -m "Add the donor search box for the renewal builder"
```

---

### Task 5: The Renewals page with the filled-in letter (no saving yet)

**Files:**
- Replace: `src/app/donor-retn/renewals/page.tsx`
- Create: `src/app/donor-retn/renewals/skeleton.tsx`, `src/components/renewals/RenewalBuilder.tsx`

**Interfaces:**
- Consumes: `DONOR_SELECT`, `OFFICER_SELECT`, `toBuilderDonor`, `toOfficerContact` (Task 2); `renewalTemplates`, `buildRenewalText`, `renewalFileName`, `parseAmount` (Task 3); `DonorSearchBar`, `StatusBadge` (Task 4); `LetterPreview` (existing).
- Produces: `RenewalBuilder({ donors: BuilderDonor[]; signatories: Signatory[]; initialDonorId?: number })`.

- [ ] **Step 1: Write `src/app/donor-retn/renewals/skeleton.tsx`**

```tsx
// Shown while the page loads the donors. Same two-card layout as the builder.
export default function RenewalsSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
      <div className="border-border-soft bg-surface-white space-y-4 rounded-lg border p-5">
        <div className="h-9 w-full animate-pulse rounded-md bg-gray-100" />
        <div className="grid grid-cols-[minmax(0,1fr)_148px] gap-3">
          <div className="h-9 animate-pulse rounded-md bg-gray-100" />
          <div className="h-9 animate-pulse rounded-md bg-gray-100" />
        </div>
        <div className="h-24 animate-pulse rounded-md bg-gray-100" />
      </div>
      <div className="border-border-soft bg-surface-white h-[640px] animate-pulse rounded-lg border" />
    </div>
  );
}
```

- [ ] **Step 2: Replace `src/app/donor-retn/renewals/page.tsx`**

```tsx
import { Suspense } from "react";
import { connection } from "next/server";
import { FileText } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RenewalBuilder } from "@/components/renewals/RenewalBuilder";
import { getNavbarPreset, moduleName } from "@/app/donor-retn/struct";
import { createClient } from "@/lib/supabase/server";
import {
  DONOR_SELECT,
  OFFICER_SELECT,
  toBuilderDonor,
  toOfficerContact,
} from "@/lib/renewals-data";
import type { Signatory } from "@/types/proposal";
import RenewalsSkeleton from "./skeleton";

// Same tab title the other Donor Retention pages use ("<module> - <page>").
export const metadata = { title: `${moduleName} - Renewals` };

type SearchParams = Promise<{ donorId?: string; id?: string }>;

// Reads the data at request time. It sits inside <Suspense> on the page below, because
// this app uses cacheComponents: anything that reads cookies or the URL must not block
// the static page shell.
async function RenewalBuilderLoader({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { donorId, id } = await searchParams;
  const targetId = donorId ?? id;
  const supabase = await createClient();

  const [donorsResult, officersResult, signatoriesResult] = await Promise.all([
    supabase
      .from("donor_profiles")
      .select(DONOR_SELECT)
      .order("donor_name")
      .order("transaction_date", { referencedTable: "transactions", ascending: false })
      .order("id", { referencedTable: "transactions", ascending: false })
      .limit(1, { referencedTable: "transactions" }),
    supabase.from("officer_profiles").select(OFFICER_SELECT),
    supabase
      .from("officer_profiles")
      .select("id, full_name, job_title")
      .eq("is_signatory", true)
      .order("full_name"),
  ]);

  const loadError = donorsResult.error ?? officersResult.error ?? signatoriesResult.error;
  if (loadError) {
    return (
      <p role="alert" className="text-brand-danger mt-5 text-sm">
        Could not load donors or officers: {loadError.message}
      </p>
    );
  }

  const officers = (officersResult.data ?? []).map(toOfficerContact);
  const donors = (donorsResult.data ?? []).map((row) => toBuilderDonor(row, officers));
  const signatories: Signatory[] = (signatoriesResult.data ?? []).map((s) => ({
    id: String(s.id),
    name: s.full_name,
    title: s.job_title ?? "",
  }));

  // Pre-select from ?donorId= or ?id=.
  const initialDonorId = donors.find((d) => String(d.id) === targetId)?.id;

  return (
    <RenewalBuilder donors={donors} signatories={signatories} initialDonorId={initialDonorId} />
  );
}

export default function RenewalsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    // Highlights the "Renewals" tab (index 1).
    <AppShell navbarPreset={getNavbarPreset(1)}>
      <div className="space-y-4">
        <div className="no-print flex items-center gap-3">
          <div className="bg-surface-soft flex size-10 shrink-0 items-center justify-center rounded-lg">
            <FileText className="size-5" aria-hidden="true" />
          </div>
          <h1 className="text-[1.375rem] leading-7 font-semibold">New renewal letter</h1>
        </div>

        <Suspense fallback={<RenewalsSkeleton />}>
          <RenewalBuilderLoader searchParams={searchParams} />
        </Suspense>
      </div>
    </AppShell>
  );
}
```

- [ ] **Step 3: Write `src/components/renewals/RenewalBuilder.tsx`**

```tsx
"use client";

import {
  type ReactNode,
  useState,
  useSyncExternalStore,
  useEffect,
} from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Download,
  FileText,
  Minus,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { cn } from "cn";
import { findLeftoverPrompts, formatLetterDate, todayIso } from "@/lib/letter";
import {
  buildRenewalText,
  parseAmount,
  renewalFileName,
  renewalTemplates,
} from "@/lib/renewal-letter";
import { isValidEmail } from "@/lib/proposals-data";
import type { Signatory } from "@/types/proposal";
import type { BuilderDonor } from "@/types/renewal";
import { LetterPreview } from "@/components/proposals/LetterPreview";
import { DonorSearchBar, StatusBadge } from "./DonorSearchBar";
import {
  ProspectDatePicker,
  ProspectSelectMenu,
} from "@/app/donor-conv/prospects/_components";

// Nothing to subscribe to: today's date only needs reading once in the browser.
const subscribeToNothing = () => () => {};

type ChecklistStatus = "ok" | "warn" | "unknown";

// One row of the "Before you generate" checklist: a status icon, a label, the value on
// the right, and optional extra content (like the prompts) below.
function ChecklistRow({
  status,
  label,
  value,
  children,
}: {
  status: ChecklistStatus;
  label: string;
  value: string;
  children?: ReactNode;
}) {
  const Icon = status === "ok" ? Check : status === "warn" ? TriangleAlert : Minus;
  return (
    <li className="py-2">
      <div className="flex items-start gap-2 text-[13px]">
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-4 shrink-0",
            status === "warn" ? "text-icon-warning" : "text-text-secondary",
          )}
        />
        <span className="text-text-secondary w-20 shrink-0">{label}</span>
        <span className={cn("min-w-0 flex-1 break-words", status === "warn" && "font-medium")}>
          {value}
        </span>
      </div>
      {children && <div className="pl-6">{children}</div>}
    </li>
  );
}

// Saved data: a label above a value with no box, so it never looks editable.
function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-text-secondary text-[13px] font-medium">{label}</dt>
      <dd className="text-sm break-words">{value || "—"}</dd>
    </div>
  );
}

const toggleClass =
  "border-border-strong hover:bg-surface-soft-hover inline-flex h-8 cursor-pointer items-center rounded-[6px] border px-3 text-[13px] font-medium";

type RenewalBuilderProps = {
  donors: BuilderDonor[];
  // Profiles marked is_signatory.
  signatories: Signatory[];
  // Donor to select first (from ?donorId=), if any.
  initialDonorId?: number;
};

const DEFAULT_SIGNATORY: Signatory = {
  id: "anton-pascual",
  name: "Fr. Anton C.T. Pascual",
  title: "Executive Director",
};

// Without donors there is nothing to build a letter from, so say that instead of an empty form.
export function RenewalBuilder(props: RenewalBuilderProps) {
  if (props.donors.length === 0) {
    return (
      <p className="border-border-soft bg-surface-white mt-5 rounded-lg border px-5 py-4 text-sm">
        There are no donors yet. Add a donor first, then come back to write a renewal letter.
      </p>
    );
  }
  return <RenewalBuilderForm {...props} />;
}

function RenewalBuilderForm({ donors, signatories, initialDonorId }: RenewalBuilderProps) {
  const [donorId, setDonorId] = useState<number | null>(
    initialDonorId && donors.some((d) => d.id === initialDonorId) ? initialDonorId : null,
  );
  const [templateId, setTemplateId] = useState(renewalTemplates[0].id);
  // The date the officer picked. null means "use today's date".
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  // The renewal amount the officer committed. null means "use the donor's latest pledge".
  const [amountText, setAmountText] = useState<string | null>(null);
  // What is being typed in the amount box; committed on blur / Enter. null = not typing.
  const [amountDraft, setAmountDraft] = useState<string | null>(null);

  // Today's date on the user's clock. The server cannot know it, so the server render uses
  // "" and the browser fills it in right after loading.
  const today = useSyncExternalStore(subscribeToNothing, todayIso, () => "");
  const date = pickedDate ?? today;

  // "preview" shows the letter; "edit" shows a text box to change its wording.
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  // What the officer typed. null means "no edits, use the generated text".
  const [editedText, setEditedText] = useState<string | null>(null);
  // Reported by LetterPreview; only known while the preview is on screen.
  const [runsPastOnePage, setRunsPastOnePage] = useState(false);
  // An in-page question shown instead of the browser's confirm dialog.
  const [confirmAsk, setConfirmAsk] = useState<{ apply: () => void } | null>(null);
  const [showAllRecord, setShowAllRecord] = useState(false);
  // A prompt the officer clicked in the checklist; the text box selects it.
  const [promptToSelect, setPromptToSelect] = useState<string | null>(null);

  const donor = donorId ? donors.find((d) => d.id === donorId) : undefined;
  const template = renewalTemplates.find((t) => t.id === templateId) ?? renewalTemplates[0];
  const signatory =
    signatories.find(
      (s) => s.name.toLowerCase().includes("anton") || s.name.toLowerCase().includes("pascual"),
    ) ??
    signatories[0] ??
    DEFAULT_SIGNATORY;

  // The amount in the letter: what the officer committed, else the latest pledge.
  const amount = donor
    ? amountText !== null
      ? parseAmount(amountText)
      : donor.latest_pledge
    : null;
  const amountShown =
    amountDraft ??
    amountText ??
    (donor?.latest_pledge != null ? String(donor.latest_pledge) : "");

  // Derived on every render (not stored in state).
  const generatedText = donor
    ? buildRenewalText(donor, template, signatory, (date && formatLetterDate(date)) || "[date]", amount)
    : "";
  const fileName = donor ? renewalFileName(donor.donor_name, date) : "Renewal.pdf";

  // The browser suggests the page title as the name when saving a PDF, so use the file
  // name while printing (also for Ctrl+P), then put the original title back.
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

  // The officer's edits win; otherwise show the generated text.
  const letterText = editedText ?? generatedText;
  const hasEdits = editedText !== null && editedText !== generatedText;

  const leftoverPrompts = findLeftoverPrompts(letterText);
  const tooLong = mode === "preview" && runsPastOnePage;

  const lengthStatus: ChecklistStatus = mode === "edit" ? "unknown" : tooLong ? "warn" : "ok";
  const lengthValue = mode === "edit" ? "Checked in Preview" : tooLong ? "Over 1 page" : "1 page";
  const promptStatus: ChecklistStatus = leftoverPrompts.length === 0 ? "ok" : "warn";
  const promptValue =
    leftoverPrompts.length === 0 ? "None left" : `${leftoverPrompts.length} left to fill`;

  // A donor without a usable email cannot receive the PDF by email (used by Send Renewal).
  const hasEmail = donor ? isValidEmail(donor.email_address) : false;

  // Applies a change that rebuilds the letter. If the officer edited the letter, ask first.
  function applyChoice(apply: () => void) {
    apply();
    setEditedText(null);
    setConfirmAsk(null);
  }
  function changeChoice(apply: () => void) {
    if (hasEdits) {
      setConfirmAsk({ apply });
      return;
    }
    applyChoice(apply);
  }

  // Commits the typed amount (on blur or Enter).
  function commitAmount() {
    if (amountDraft === null) return;
    const typed = amountDraft;
    setAmountDraft(null);
    if (typed !== amountShown) changeChoice(() => setAmountText(typed));
  }

  return (
    <div className="focus-scope ui-motion mt-5 space-y-4 print:mt-0 print:block">
      <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)] print:mt-0 print:block">
        {/* Left card: inputs and actions (not printed) */}
        <div className="no-print border-border-soft bg-surface-white flex flex-col self-start overflow-hidden rounded-lg border">
          <div className="space-y-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="donor" className="text-[13px] font-medium text-[#1c1a1a]">
                Donor{" "}
                <span aria-hidden="true" className="text-brand-danger">
                  *
                </span>
              </label>
              <DonorSearchBar
                donors={donors}
                selectedDonorId={donorId}
                onSelect={(id) =>
                  changeChoice(() => {
                    setDonorId(id);
                    setAmountText(null);
                  })
                }
                onClear={() =>
                  changeChoice(() => {
                    setDonorId(null);
                    setAmountText(null);
                  })
                }
                inputClassName="h-9"
              />
              <p className="text-text-secondary text-xs">
                Select any donor to build their renewal letter.
              </p>
            </div>

            {/* Template and date share a row. The date starts as today. */}
            <div className="grid grid-cols-[minmax(0,1fr)_148px] gap-3">
              <div className="flex flex-col gap-2">
                <label htmlFor="template" className="text-[13px] font-medium">
                  Template{" "}
                  <span aria-hidden="true" className="text-brand-danger">
                    *
                  </span>
                </label>
                <ProspectSelectMenu
                  value={templateId}
                  onChange={(val) => changeChoice(() => setTemplateId(val))}
                  options={renewalTemplates.map((t) => ({ label: t.name, value: t.id }))}
                  direction="down"
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="renewal-date" className="text-[13px] font-medium">
                  Letter date
                </label>
                <ProspectDatePicker
                  value={date}
                  onChange={(val) => changeChoice(() => setPickedDate(val || null))}
                  placeholder="Select date"
                  direction="down"
                  align="right"
                  triggerClassName="h-9 text-[13px]"
                />
              </div>
            </div>

            {/* The amount starts as the donor's latest pledge and can be changed. */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="renewal-amount" className="text-[13px] font-medium">
                Renewal amount (PHP)
              </label>
              <input
                id="renewal-amount"
                type="text"
                inputMode="decimal"
                disabled={!donor}
                value={amountShown}
                onChange={(e) => setAmountDraft(e.target.value)}
                onBlur={commitAmount}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                placeholder={donor ? "No pledge on file" : "—"}
                className="border-border-strong h-9 w-full rounded-[6px] border bg-white px-3 text-[13px] focus:border-[#6b0f0f] focus:ring-1 focus:ring-[#6b0f0f]/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-50"
              />
              <p className="text-text-secondary text-xs">
                {donor?.latest_pledge != null
                  ? "Starts as this donor's latest pledge."
                  : donor
                    ? "This donor has no pledge on file. Type an amount, or fill the prompt in the letter."
                    : "Choose a donor first."}
              </p>
            </div>

            <div className="flex flex-col gap-3.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">From the donor record</h2>
                {donor && <StatusBadge status={donor.engagement_status} />}
                {donor && (
                  <Link
                    href={`/donor-retn/donors/edit-donor?id=${donor.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-primary -my-1.5 ml-auto inline-flex h-8 items-center text-sm font-medium hover:underline"
                  >
                    Edit on record
                  </Link>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
                <ReadOnlyField label="Recipient" value={donor?.primary_contact_person || "—"} />
                <ReadOnlyField label="Organization" value={donor?.donor_name || "—"} />
                <ReadOnlyField label="Campaign" value={donor?.target_campaign || "—"} />
                <ReadOnlyField
                  label="Prepared by"
                  value={donor?.officer?.full_name || donor?.assigned_officer || "—"}
                />
              </dl>
              {/* Slides open: a grid row animating from 0fr to 1fr animates to "auto" height. */}
              <div
                inert={!showAllRecord}
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
                  showAllRecord ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                )}
              >
                <dl className="grid min-h-0 grid-cols-2 gap-x-5 gap-y-4 overflow-hidden">
                  <ReadOnlyField label="Title" value={donor?.title_designation || "—"} />
                  <ReadOnlyField label="Address" value={donor?.delivery_address || "—"} />
                </dl>
              </div>
              <button
                type="button"
                aria-expanded={showAllRecord}
                onClick={() => setShowAllRecord((open) => !open)}
                className="text-brand-primary -my-1.5 inline-flex h-8 cursor-pointer items-center gap-1 self-start text-sm font-medium hover:underline"
              >
                {showAllRecord ? "Show less" : "Show all"}
                <ChevronDown
                  className={cn(
                    "size-4 transition-transform duration-200",
                    showAllRecord && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* Readiness: what the letter looks like right now. */}
            <div className="border-border-soft rounded-[6px] border bg-white px-3 py-2.5">
              <h2 className="text-text-secondary mb-0.5 text-xs font-semibold">
                Before you generate
              </h2>
              <ul className="divide-border-soft divide-y">
                <ChecklistRow status={lengthStatus} label="Length" value={lengthValue} />
                <ChecklistRow
                  status={donor ? (hasEmail ? "ok" : "warn") : "unknown"}
                  label="Email"
                  value={donor ? (hasEmail ? donor.email_address : "None on file") : "—"}
                >
                  {donor && !hasEmail && (
                    <p className="mt-1 text-xs leading-relaxed">
                      The PDF cannot be emailed to this donor.{" "}
                      <Link
                        href={`/donor-retn/donors/edit-donor?id=${donor.id}`}
                        className="cursor-pointer underline"
                      >
                        Add an email on the record
                      </Link>{" "}
                      or send it by post or by hand.
                    </p>
                  )}
                </ChecklistRow>
                <ChecklistRow status={promptStatus} label="Prompts" value={promptValue}>
                  {leftoverPrompts.length > 0 && (
                    <ul className="mt-2 space-y-2">
                      {leftoverPrompts.map((prompt) => (
                        <li key={prompt}>
                          <button
                            type="button"
                            title="Fill this in the letter"
                            onClick={() => {
                              setMode("edit");
                              setPromptToSelect(prompt);
                            }}
                            className="border-border-warning bg-surface-amber hover:bg-surface-warning-strong block w-full cursor-pointer rounded-[4px] border px-2.5 py-1.5 text-left text-xs leading-relaxed break-words"
                          >
                            {prompt}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </ChecklistRow>
              </ul>
            </div>

            {confirmAsk && (
              <div
                role="alertdialog"
                aria-label="Confirm"
                aria-describedby="confirm-message"
                onKeyDown={(e) => {
                  if (e.key === "Escape") setConfirmAsk(null);
                }}
                className="animate-in fade-in-0 slide-in-from-top-1 border-border-warning bg-surface-amber text-text-warning rounded-[6px] border p-3 text-sm break-words duration-200"
              >
                <p id="confirm-message" className="font-medium">
                  Changing this will replace your edits to the letter.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {/* The safe choice gets focus first, so Enter never discards work. */}
                  <button
                    type="button"
                    autoFocus
                    onClick={() => setConfirmAsk(null)}
                    className={toggleClass}
                  >
                    Keep my edits
                  </button>
                  <button
                    type="button"
                    onClick={() => applyChoice(confirmAsk.apply)}
                    className={toggleClass}
                  >
                    Replace my edits
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Card footer */}
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            <div className="flex justify-end gap-2">
              <Link
                href="/donor-retn/donors"
                className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
              >
                Cancel
              </Link>
            </div>
          </div>
        </div>

        {/* Right card: preview or edit */}
        <div className="border-border-soft bg-surface-white min-w-0 self-start overflow-hidden rounded-lg border print:overflow-visible print:rounded-none print:border-0 print:bg-transparent">
          <div
            role="tablist"
            aria-label="Letter view"
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              const next = mode === "preview" ? "edit" : "preview";
              setMode(next);
              document.getElementById(`letter-tab-${next}`)?.focus();
            }}
            className="no-print border-border-soft flex gap-1 border-b px-4"
          >
            {(
              [
                ["preview", "Preview"],
                ["edit", "Edit letter"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                id={`letter-tab-${value}`}
                type="button"
                role="tab"
                aria-selected={mode === value}
                aria-controls="letter-panel"
                tabIndex={mode === value ? 0 : -1}
                onClick={() => setMode(value)}
                className={cn(
                  "-mb-px h-10 cursor-pointer border-b-2 px-3 text-[13px] font-medium",
                  mode === value
                    ? "border-brand-primary text-brand-primary"
                    : "text-text-secondary hover:text-text-primary border-transparent",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div id="letter-panel" role="tabpanel" aria-labelledby={`letter-tab-${mode}`}>
            <LetterPreview
              toolbarLeading={
                <>
                  <FileText className="text-text-secondary size-4 shrink-0" aria-hidden="true" />
                  <span
                    className="max-w-[16rem] min-w-0 truncate text-[13px] font-medium"
                    title={fileName}
                  >
                    {fileName}
                  </span>
                  <span className="border-border-soft bg-surface-soft text-text-secondary hidden h-[22px] shrink-0 items-center gap-1.5 rounded-[4px] border px-2 text-xs font-medium xl:inline-flex">
                    <span aria-hidden="true" className="bg-text-secondary size-1.5 rounded-full" />
                    {mode === "edit" ? "Editing draft" : "Draft preview"}
                  </span>
                </>
              }
              toolbarTrailing={
                <>
                  {mode === "preview" && (
                    // The browser's print dialog has a "Save as PDF" destination.
                    <button
                      type="button"
                      onClick={() => window.print()}
                      disabled={!donor}
                      className={cn(
                        toggleClass,
                        "shrink-0 gap-2 bg-white disabled:cursor-not-allowed disabled:opacity-50",
                      )}
                    >
                      <Download className="size-4" aria-hidden="true" />
                      Download PDF
                    </button>
                  )}
                  {mode === "edit" && (
                    <button
                      type="button"
                      onClick={() => setEditedText(null)}
                      disabled={!hasEdits}
                      className={cn(
                        toggleClass,
                        "shrink-0 gap-2 bg-white whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white",
                      )}
                    >
                      <RotateCcw className="size-4" aria-hidden="true" />
                      Reset to template
                    </button>
                  )}
                </>
              }
              text={letterText}
              selectText={promptToSelect}
              onTextSelected={() => setPromptToSelect(null)}
              onOverflowChange={setRunsPastOnePage}
              onTextChange={mode === "edit" ? (text) => setEditedText(text) : undefined}
            />
          </div>
          {mode === "edit" && (
            <p className="no-print text-text-secondary border-border-soft border-t px-4 py-2 text-xs">
              A blank line starts a new paragraph. Text between ** ** prints bold.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Typecheck and lint**

Run: `npx tsc --noEmit -p . 2>&1 | grep -v "^.next/" | head; npx eslint src/components/renewals src/app/donor-retn/renewals`
Expected: no output. (If `inert` complains about the React types, the proposal builder uses the identical attribute, so it is already accepted.)

- [ ] **Step 5: Look at it in the browser**

Start the app (`docker compose up -d` or `MAIL_MODE=dry-run npm run dev`), sign in as `retention.officer@example.test`, open `/donor-retn/renewals`. Check by eye: pick a donor; the letter fills in; the amount box shows the pledge; changing the amount and pressing Tab rebuilds the letter; Edit letter then changing the date shows the "replace my edits" question; Download PDF opens the print dialog. Report anything odd to Leon before continuing.

- [ ] **Step 6: Commit**

```bash
git add src/app/donor-retn/renewals src/components/renewals/RenewalBuilder.tsx
git commit -m "Build the renewal letter page with the filled-in preview"
```

---

### Task 6: Generate, warnings, saved-renewal banner and permissions

**Files:**
- Modify: `src/components/renewals/RenewalBuilder.tsx`

**Interfaces:**
- Consumes: `generate_renewal` (live), `Renewal` type, `showToast` from `@/lib/toast`, `useUserRole` from `@/lib/use-user-role`.
- Produces: success text `Renewal saved (no. N).` with a `Send renewal` link to `/donor-retn/renewals/send-renewal?renewalId=N`; banner heading `Renewal Ready` / `Renewal Sent`; button `Generate renewal`.

All edits below use the exact text from Task 5.

- [ ] **Step 1: Imports.** Replace

```tsx
import { cn } from "cn";
import { findLeftoverPrompts, formatLetterDate, todayIso } from "@/lib/letter";
```
with
```tsx
import { cn } from "cn";
import { createClient } from "@/lib/supabase/client";
import { showToast } from "@/lib/toast";
import { useUserRole } from "@/lib/use-user-role";
import { findLeftoverPrompts, formatLetterDate, todayIso } from "@/lib/letter";
```
and replace `  RotateCcw,\n  TriangleAlert,\n} from "lucide-react";` with `  RotateCcw,\n  Send,\n  TriangleAlert,\n} from "lucide-react";`.
Replace `import type { BuilderDonor } from "@/types/renewal";` with
```tsx
import type { Renewal } from "@/types";
import type { BuilderDonor } from "@/types/renewal";
```

- [ ] **Step 2: State and permission.** In `RenewalBuilderForm`, replace the first line of the body

```tsx
function RenewalBuilderForm({ donors, signatories, initialDonorId }: RenewalBuilderProps) {
  const [donorId, setDonorId] = useState<number | null>(
```
with
```tsx
function RenewalBuilderForm({
  donors: initialDonors,
  signatories,
  initialDonorId,
}: RenewalBuilderProps) {
  // The donor list from the server. After Generate, the donor's status is re-read.
  const [donors, setDonors] = useState(initialDonors);
  const { canWriteModule } = useUserRole();
  const canGenerate = canWriteModule("donor-retn");
  // Saving state for Generate: whether a save is running, the last error, the saved id,
  // and whether the "check before generating" warning is open.
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedRenewalId, setSavedRenewalId] = useState<number | null>(null);
  const [showWarning, setShowWarning] = useState(false);
  // The donor's latest saved renewal, if any (shown as a banner).
  const [existingRenewal, setExistingRenewal] = useState<{ id: number; status: string } | null>(
    null,
  );
  const [donorId, setDonorId] = useState<number | null>(
```
(the `initialDonorId && donors.some(...)` expression that follows keeps working because `donors` is now the state variable.)

- [ ] **Step 3: Load the donor's latest renewal.** Insert this effect right after the `const donor = ...` line is NOT possible (hooks must come before use); instead insert it directly after the `useEffect` that sets the print title (the block ending `}, [fileName]);`):

```tsx
  // Load the latest saved renewal for the active donor (for the banner).
  useEffect(() => {
    if (!donorId) {
      setExistingRenewal(null);
      return;
    }
    let cancelled = false;
    createClient()
      .from("renewals")
      .select("id, status")
      .eq("donor_id", donorId)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setExistingRenewal(data ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [donorId, savedRenewalId]);
```

- [ ] **Step 4: Warnings and the generate function.** Replace

```tsx
  const leftoverPrompts = findLeftoverPrompts(letterText);
  const tooLong = mode === "preview" && runsPastOnePage;
```
with
```tsx
  const leftoverPrompts = findLeftoverPrompts(letterText);
  const tooLong = mode === "preview" && runsPastOnePage;
  const hasWarnings = leftoverPrompts.length > 0 || tooLong;
```

and replace the block

```tsx
  // Commits the typed amount (on blur or Enter).
```
with
```tsx
  // Saves the letter AND moves the donor to Renewal Started in one database call
  // (generate_renewal), so the two can never get out of step.
  async function generate() {
    if (!donor || !canGenerate) return;
    setShowWarning(false);
    setSaveError(null);
    setSavedRenewalId(null);
    if (!date) {
      setSaveError("Pick a letter date before generating.");
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("generate_renewal", {
      p_donor_id: donor.id,
      p_template_id: template.id,
      p_letter_date: date,
      p_signatory_name: signatory.name,
      p_signatory_title: signatory.title,
      p_letter_text: letterText,
      p_renewal_amount: amount,
    });
    if (error) {
      setSaving(false);
      setSaveError(`The renewal was not saved: ${error.message}`);
      showToast({
        title: "Save Failed",
        message: error.message || "Could not save the renewal letter.",
        type: "error",
      });
      return;
    }
    const renewal = data as Renewal;
    // Re-read the donor's status so the badge shows what the database now says.
    const { data: fresh } = await supabase
      .from("donor_profiles")
      .select("engagement_status")
      .eq("id", donor.id)
      .maybeSingle();
    if (fresh) {
      setDonors((list) =>
        list.map((d) =>
          d.id === donor.id ? { ...d, engagement_status: fresh.engagement_status } : d,
        ),
      );
    }
    setSaving(false);
    setSavedRenewalId(renewal.id);
    showToast({
      title: "Renewal Generated",
      message: `Renewal letter saved for ${donor.donor_name}.`,
      type: "success",
    });
  }

  // With warnings, show them first and let the officer decide.
  function handleGenerate() {
    if (hasWarnings) {
      setShowWarning(true);
      return;
    }
    generate();
  }

  const activeRenewalId = savedRenewalId ?? existingRenewal?.id ?? null;
  const renewalStatus = savedRenewalId ? "Generated" : (existingRenewal?.status ?? null);

  // Commits the typed amount (on blur or Enter).
```

- [ ] **Step 5: Clear the warning when the letter changes.** In `applyChoice`, replace

```tsx
    apply();
    setEditedText(null);
    setConfirmAsk(null);
```
with
```tsx
    apply();
    setEditedText(null);
    setShowWarning(false);
    setConfirmAsk(null);
```
and replace `onTextChange={mode === "edit" ? (text) => setEditedText(text) : undefined}` with
```tsx
              onTextChange={
                mode === "edit"
                  ? (text) => {
                      setEditedText(text);
                      setShowWarning(false);
                    }
                  : undefined
              }
```

- [ ] **Step 6: The banner.** Replace

```tsx
    <div className="focus-scope ui-motion mt-5 space-y-4 print:mt-0 print:block">
      <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)] print:mt-0 print:block">
```
with
```tsx
    <div className="focus-scope ui-motion mt-5 space-y-4 print:mt-0 print:block">
      {/* Banner when this donor already has a saved renewal or one was just generated */}
      {activeRenewalId && (
        <div className="no-print flex items-center justify-between gap-4 rounded-lg border border-[#e3dfdf] bg-white px-4 py-3 shadow-xs">
          <div>
            <h2 className="text-xs font-semibold text-[#1c1a1a]">
              {renewalStatus === "Sent" ? "Renewal Sent" : "Renewal Ready"}
            </h2>
            <p className="mt-0.5 text-[11px] text-[#5c5757]">
              {renewalStatus === "Sent"
                ? `A renewal letter was already sent to ${donor?.donor_name ?? "this donor"}.`
                : `A renewal letter is saved for ${donor?.donor_name ?? "this donor"}. You can proceed to send it.`}
            </p>
          </div>
          <Link
            href={`/donor-retn/renewals/send-renewal?renewalId=${activeRenewalId}`}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-[#6b0f0f] px-3.5 text-xs font-medium text-white shadow-xs transition hover:bg-[#520b0b]"
          >
            <Send className="size-3.5" aria-hidden="true" />
            <span>Send Renewal</span>
          </Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)] print:mt-0 print:block">
```

- [ ] **Step 7: The warning panel.** In the left card, replace

```tsx
            )}
          </div>

          {/* Card footer */}
```
with
```tsx
            )}

            {showWarning && hasWarnings && (
              <div
                role="alert"
                className="animate-in fade-in-0 slide-in-from-top-1 border-border-warning bg-surface-amber text-text-warning rounded-[6px] border p-3 text-sm break-words duration-200"
              >
                {leftoverPrompts.length > 0 && (
                  <p className="font-medium">
                    {leftoverPrompts.length === 1
                      ? "1 prompt still needs to be filled in."
                      : `${leftoverPrompts.length} prompts still need to be filled in.`}
                  </p>
                )}
                {tooLong && (
                  <p className={leftoverPrompts.length > 0 ? "mt-2" : undefined}>
                    {leftoverPrompts.length > 0
                      ? "It also runs past one page."
                      : "This letter runs past one page."}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowWarning(false);
                      setMode("edit");
                      if (leftoverPrompts.length > 0) setPromptToSelect(leftoverPrompts[0]);
                    }}
                    className={toggleClass}
                  >
                    Go back and edit
                  </button>
                  <button type="button" onClick={generate} className={toggleClass}>
                    Continue anyway
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Card footer */}
```

- [ ] **Step 8: The footer buttons.** Replace

```tsx
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            <div className="flex justify-end gap-2">
              <Link
                href="/donor-retn/donors"
                className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
              >
                Cancel
              </Link>
            </div>
          </div>
```
with
```tsx
          <div className="border-border-soft flex flex-col gap-3 border-t px-5 py-3">
            {/* The rule sits above the buttons, so it is read before pressing Generate. */}
            <p className="text-text-secondary text-xs leading-relaxed">
              Generating saves the final letter and moves the donor to Renewal Started.
              <br />
              A donor who already recommitted keeps that status.
            </p>
            {!canGenerate && (
              <p role="status" className="text-text-secondary text-xs">
                Your role can read renewals but not generate them.
              </p>
            )}
            {saveError && (
              <p role="alert" className="text-brand-danger text-[13px]">
                {saveError}
              </p>
            )}
            {savedRenewalId !== null && (
              <p role="status" className="text-[13px] font-medium">
                Renewal saved (no. {savedRenewalId}).{" "}
                <Link
                  href={`/donor-retn/renewals/send-renewal?renewalId=${savedRenewalId}`}
                  className="text-brand-primary cursor-pointer underline"
                >
                  Send renewal
                </Link>
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Link
                href="/donor-retn/donors"
                className="border-border-strong hover:bg-surface-soft-hover inline-flex h-8 items-center rounded-[6px] border bg-white px-3 text-[13px] font-medium"
              >
                Cancel
              </Link>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={saving || !donor || !canGenerate}
                title={
                  !canGenerate
                    ? "Your role cannot generate renewals"
                    : !donor
                      ? "Select a donor first to generate a renewal"
                      : undefined
                }
                className="bg-brand-primary text-surface-white inline-flex h-8 cursor-pointer items-center gap-2 rounded-[6px] px-3 text-[13px] font-medium hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <FileText className="size-4" aria-hidden="true" />
                {saving ? "Saving..." : "Generate renewal"}
              </button>
            </div>
          </div>
```

- [ ] **Step 9: Typecheck and lint**

Run: `npx tsc --noEmit -p . 2>&1 | grep -v "^.next/" | head; npx eslint src/components/renewals`
Expected: no output.

- [ ] **Step 10: Try it in the browser with a safe donor**

Sign in as `retention.officer@example.test`. Pick an Uncontacted donor, put the text `E2E TEST` at the end of the letter in Edit mode, press Generate. Expect: toast, "Renewal saved (no. N)", the badge turns Renewal Started, the banner shows. Then tell Leon the donor's name so the test row and status can be cleaned up (the cleanup query is in Task 7, Step 3). Do not generate for other donors.

- [ ] **Step 11: Commit**

```bash
git add src/components/renewals/RenewalBuilder.tsx
git commit -m "Save the renewal with generate_renewal and show the saved-renewal banner"
```

---

### Task 7: The live tests (untracked on this branch)

**Files:**
- Create (untracked): `e2e/renewals.spec.ts`

Run needs Leon's variables: `TEST_PASSWORD`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_KEY` exported in his shell, and the app running at `http://localhost:3000` with `MAIL_MODE=dry-run`.

- [ ] **Step 1: Write the tests**

```ts
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

// DTI0-25 renewal tests. They run against the LIVE Supabase project. Saved renewals cannot be
// deleted from the app (no DELETE policy), so every test row carries the marker "E2E TEST" in
// its letter text; Leon removes them afterwards with:
//   delete from renewals where letter_text like '%E2E TEST%';
// The tests put back the donor's engagement status and delete the history lines they create.
const PASSWORD = process.env.TEST_PASSWORD;
const URL = process.env.E2E_SUPABASE_URL;
const KEY = process.env.E2E_SUPABASE_KEY;
const skip = !PASSWORD || !URL || !KEY;

const RETENTION = "retention.officer@example.test";
const CONVERSION = "conversion.officer@example.test";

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
    patch: (path: string, data: unknown) => request.patch(`${URL}/rest/v1/${path}`, { headers, data }),
    del: (path: string) => request.delete(`${URL}/rest/v1/${path}`, { headers }),
    rpc: (fn: string, data: unknown) =>
      request.post(`${URL}/rest/v1/rpc/${fn}`, { headers: { ...headers, Prefer: "return=representation" }, data }),
  };
}

async function signInUi(page: Page, email: string, landing: RegExp) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD!);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await expect(page).toHaveURL(landing, { timeout: 15000 });
}

type Donor = { id: number; donor_name: string; engagement_status: string };

const rpcArgs = (donorId: number) => ({
  p_donor_id: donorId,
  p_template_id: "standard-renewal",
  p_letter_date: "2026-11-25",
  p_signatory_name: "Fr. Anton C.T. Pascual",
  p_signatory_title: "Executive Director",
  p_letter_text: "E2E TEST renewal letter",
  p_renewal_amount: 1000,
});

// Removes the history lines a test created for a donor (donor_outreach_activities is open to
// signed-in users) and puts the donor's status back.
async function restoreDonor(request: APIRequestContext, token: string, donor: Donor, sinceIso: string) {
  const api = asUser(request, token);
  await api.del(
    `donor_outreach_activities?donor_id=eq.${donor.id}&notes=like.Renewal%20letter%20generated*&created_at=gte.${sinceIso}`,
  );
  await api.patch(`donor_profiles?id=eq.${donor.id}`, { engagement_status: donor.engagement_status });
}

test.describe.configure({ mode: "serial" });

test.describe("DTI0-25 generate renewal", () => {
  test.skip(skip, "TEST_PASSWORD, E2E_SUPABASE_URL or E2E_SUPABASE_KEY not set");

  const startedAt = new Date().toISOString();
  let token: string;
  let uncontacted: Donor;
  let recommitted: Donor;

  test.beforeAll(async ({ request }) => {
    token = await accessToken(request, RETENTION);
    const api = asUser(request, token);
    const pick = async (status: string) => {
      const rows: Donor[] = await (
        await api.get(
          `donor_profiles?select=id,donor_name,engagement_status&engagement_status=eq.${status}&order=id.asc&limit=1`,
        )
      ).json();
      expect(rows.length, `a ${status} donor exists`).toBe(1);
      return rows[0];
    };
    uncontacted = await pick("Uncontacted");
    recommitted = await pick("Recommitted");
  });

  test("data: donors have pledges and officers that match a profile", async ({ request }) => {
    const api = asUser(request, token);
    const tx = await (await api.get("transactions?select=donor_id&amount_pledge=gt.0&limit=1")).json();
    expect(tx.length).toBe(1);
    const officers: { full_name: string }[] = await (await api.get("officer_profiles?select=full_name")).json();
    const donors: { assigned_officer: string }[] = await (
      await api.get("donor_profiles?select=assigned_officer&limit=50")
    ).json();
    const names = new Set(officers.map((o) => o.full_name));
    expect(donors.every((d) => names.has(d.assigned_officer))).toBe(true);
  });

  test("UI: the letter fills in from the donor and Generate saves it", async ({ page, request }) => {
    await signInUi(page, RETENTION, /\/donor-retn\//);
    await page.goto("/donor-retn/renewals");

    await page.getByPlaceholder("Search donor by name or campaign...").fill(uncontacted.donor_name);
    await page.getByRole("option", { name: new RegExp(uncontacted.donor_name) }).first().click();

    // The letter, file name and amount come from the record.
    await expect(page.getByText(/^Renewal_.*_\d{4}\.pdf$/).first()).toBeVisible();
    await expect(page.getByLabel("Renewal amount (PHP)")).not.toHaveValue("");
    await expect(page.getByText("Dear ").first()).toBeVisible();

    // Mark the letter so the row can be found and deleted later.
    await page.getByRole("tab", { name: "Edit letter" }).click();
    const box = page.locator("#letter-panel textarea");
    await box.press("Control+End");
    await box.pressSequentially("\n\nE2E TEST");

    await page.getByRole("button", { name: "Generate renewal" }).click();
    await expect(page.getByText(/Renewal saved \(no\. \d+\)/)).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("heading", { name: "Renewal Ready" })).toBeVisible();

    // The donor moved to Renewal Started and one history line was added.
    const api = asUser(request, token);
    const [d] = await (await api.get(`donor_profiles?select=engagement_status&id=eq.${uncontacted.id}`)).json();
    expect(d.engagement_status).toBe("Renewal Started");
    const history = await (
      await api.get(
        `donor_outreach_activities?select=status,notes&donor_id=eq.${uncontacted.id}&created_at=gte.${startedAt}`,
      )
    ).json();
    expect(history.length).toBe(1);
    expect(history[0].status).toBe("Renewal Started");
    expect(history[0].notes).toContain("Renewal letter generated");

    // Re-opening the donor shows the saved-renewal banner with a Send link.
    await page.goto(`/donor-retn/renewals?donorId=${uncontacted.id}`);
    await expect(page.getByRole("heading", { name: "Renewal Ready" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Send Renewal" })).toHaveAttribute(
      "href",
      /send-renewal\?renewalId=\d+/,
    );
  });

  test("a Recommitted donor keeps their status but the letter is saved", async ({ request }) => {
    const api = asUser(request, token);
    const res = await api.rpc("generate_renewal", rpcArgs(recommitted.id));
    expect(res.ok(), await res.text()).toBeTruthy();
    const [d] = await (await api.get(`donor_profiles?select=engagement_status&id=eq.${recommitted.id}`)).json();
    expect(d.engagement_status).toBe("Recommitted");
    const history = await (
      await api.get(
        `donor_outreach_activities?select=status&donor_id=eq.${recommitted.id}&created_at=gte.${startedAt}`,
      )
    ).json();
    expect(history.map((h: { status: string }) => h.status)).toEqual(["Recommitted"]);
  });

  test("a Conversion Officer can read renewals but not generate them", async ({ page, request }) => {
    const convToken = await accessToken(request, CONVERSION);
    const api = asUser(request, convToken);
    // Database: reading works, generating is refused.
    expect((await api.get("renewals?select=id&limit=1")).ok()).toBeTruthy();
    const res = await api.rpc("generate_renewal", rpcArgs(uncontacted.id));
    expect(res.ok()).toBeFalsy();
    expect(await res.text()).toMatch(/row-level security|permission|policy/i);

    // Screen: the page opens, the button is disabled.
    await signInUi(page, CONVERSION, /\/donor-conv\//);
    await page.goto("/donor-retn/renewals");
    await page.getByPlaceholder("Search donor by name or campaign...").fill(uncontacted.donor_name);
    await page.getByRole("option", { name: new RegExp(uncontacted.donor_name) }).first().click();
    await expect(page.getByRole("button", { name: "Generate renewal" })).toBeDisabled();
    await expect(page.getByText("Your role can read renewals but not generate them.")).toBeVisible();
  });

  test.afterAll(async ({ request }) => {
    if (skip) return;
    await restoreDonor(request, token, uncontacted, startedAt);
    await restoreDonor(request, token, recommitted, startedAt);
  });
});
```

- [ ] **Step 2: Run the helper tests and the live tests**

Run (Leon exports the three variables first):
`npx playwright test e2e/renewal-lib.spec.ts e2e/renewals.spec.ts`
Expected: all pass (12 helper tests + 5 live tests). If a selector fails, fix the SELECTOR or the component text so they agree, then re-run; do not weaken an assertion.

- [ ] **Step 3: Give Leon the cleanup query** (he runs it himself in the SQL editor)

```sql
delete from renewals where letter_text like '%E2E TEST%';
```

- [ ] **Step 4: Nothing to commit on this branch.** Confirm: `git status -s` shows only `?? e2e/`, `?? playwright.config.ts`, `?? AGENTS.md`.

---

### Task 8: Check the whole thing, update the docs, and move the tests

**Files:**
- Modify: `docs/01-schema.md`
- No code changes expected.

- [ ] **Step 1: Lint and production build**

Run: `npx eslint src/components/renewals src/app/donor-retn/renewals src/lib/renewal-letter.ts src/lib/renewals-data.ts src/lib/letter.ts src/types/renewal.ts`
Expected: no output.
Run: `npm run build 2>&1 | tail -25`
Expected: the build completes and lists `/donor-retn/renewals`. Report any failure to Leon; do not hide it. (The pre-existing merge-conflict markers noted for `reports/preview-report` were reported earlier; if the build fails only there, say so and show the error.)

- [ ] **Step 2: Document the table.** In `docs/01-schema.md` add a `renewals` section directly after the `proposals` section, in the same format that section uses: columns as in `supabase/schema.sql`, the three policies, and `generate_renewal` with this sentence: "Saves the letter, moves the donor forward to Renewal Started (never backwards), and adds a donor_outreach_activities line, all in one transaction." Verify with `grep -n "renewals" docs/01-schema.md`.

- [ ] **Step 3: Commit the docs**

```bash
git add docs/01-schema.md
git commit -m "Document the renewals table and generate_renewal"
```

- [ ] **Step 4: Put the tests on the e2e branch** (ask Leon first; this switches branches)

```bash
git switch dti0-35-e2e-tests
git merge dti0-25-generate-renewal --no-edit
git add e2e/renewal-lib.spec.ts e2e/renewals.spec.ts
git commit -m "Add the DTI0-25 renewal tests"
git switch dti0-25-generate-renewal
```
Expected: the e2e branch now holds the feature plus its tests; the feature branch stays tests-free.

- [ ] **Step 5: Hand-off.** Tell Leon: (a) what is done, (b) the cleanup query, (c) that pushing the branch, opening the PR for Rupert, and moving Jira DTI0-25 are his calls; offer to draft the PR text and a Jira comment, and do NOT post either without his OK, (d) DTI0-32 (Send Renewal) is next and reads `?renewalId=N`. Update the memory file `dti0-25-generate-renewal` with decisions, branch names and leftovers.

---

## Self-Review

**Spec coverage.** Data model: live + Task 1 (policy alignment) + schema/types commits. Amount from latest pledge, editable: Tasks 2, 3, 5. Forward-only status + history row: DB function (live), tested Task 7. Donor picker with all donors and badges: Task 4/5. Officer details by name: Task 2/3. Salutation, template wording, file name: Task 3. Double click guard: `saving` disables the button (Task 6). Permissions: Task 1 + Task 6 (`canGenerate`). Banner and Send link: Task 6. Warnings: Task 6. Tests and cleanup: Task 7. Docs: Task 8. Out-of-scope items (Send, email, PDF checks) not planned.

**Placeholder scan.** No TBD/TODO; every code step has full code; edits quote exact anchor text from earlier tasks.

**Type consistency.** `BuilderDonor`, `buildRenewalText(donor, template, signatory, date, amount)`, `renewalFileName`, `parseAmount`, `DonorSearchBar` props, `StatusBadge`, `RenewalBuilder` props, `generate_renewal` argument names, `Renewal` type from `@/types` are used identically across tasks.
