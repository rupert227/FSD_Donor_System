# DTI0-25 Generate Renewal: design

Jira: DTI0-25 "M2 · Retn_Generate Renewal · Auto-fill renewal template" (Leon, Module 2).
Branch: `dti0-25-generate-renewal`, cut from `origin/main` on 2026-11-25.
Next ticket in the same flow: DTI0-32 (Send Renewal), which mirrors DTI0-35.

## Goal

A Retention Officer picks a donor, sees a renewal letter filled in from the donor's record, edits it if needed,
downloads the PDF, and presses Generate. Generating saves the letter and moves the donor to
"Renewal Started" (panel revision 6).

## Decisions (all approved by Leon)

| # | Decision | Choice |
|---|---|---|
| 1 | Where letters are saved | New `renewals` table pointing at `donor_profiles` (not a change to `proposals`) |
| 2 | Renewal amount | The donor's latest `transactions.amount_pledge`, editable; `[renewal amount]` prompt when the donor has none |
| 3 | Status change | On Generate, in the same transaction as the save. Forward-only: Uncontacted, Followed-up and Lapsed Donor move to Renewal Started; Renewal Started and Recommitted stay |
| 4 | History | `generate_renewal` also inserts a line into `donor_outreach_activities` |
| 5 | Donor picker | All donors (337 today), with the engagement status shown as a badge |
| 6 | Live database | Leon runs SQL himself in the Supabase SQL editor (done for `2026-11-25-renewals.sql`) |

## Data model (already applied live, mirrored in schema.sql and types)

- Table `renewals`: `donor_id` (FK, RESTRICT), `template_id`, `letter_date`, `signatory_name/title`, `letter_text`,
  `renewal_amount`, `status` (`renewal_status_enum`), and the dispatch columns for DTI0-32
  (`delivery_preference`, `dispatched_at`, `email_subject`, `email_body`), `created_by`, `file_path`.
- RLS: Retention Officer, Division Head and System Administrator can read, insert (status must be Generated)
  and update. No delete policy.
- `generate_renewal(p_donor_id, p_template_id, p_letter_date, p_signatory_name, p_signatory_title, p_letter_text,
  p_renewal_amount)`: runs as the caller; inserts the renewal, moves the donor forward, logs the history line.
- Files: `supabase/changes/2026-11-25-renewals.sql`, `supabase/schema.sql`, `src/types/database.ts`.

## Screen: `/donor-retn/renewals`

- `page.tsx` stays a server component: `connection()`, then loads donors (with the latest pledge through an
  embedded `transactions` select ordered by date, limit 1) and the signatories, all inside `<Suspense>`
  because the app uses `cacheComponents`. A skeleton file sits next to it, like the proposals page.
- `src/components/renewals/RenewalBuilder.tsx` (client): details card on the left, letter preview on the right.
- `src/components/renewals/DonorSearchBar.tsx`: a donor version of `ProspectSearchBar` (the original is
  left alone so the proposal flow and its tests are untouched).
- `src/lib/renewal-letter.ts`: the renewal template(s), `buildRenewalText`, and `renewalFileName`
  (`Renewal_<Donor>_<year>.pdf`).
- Reused unchanged: `LetterPreview`, `buildSalutation`, `formatPeso`, `formatLetterDate`, `todayIso`,
  `findLeftoverPrompts`, the print-to-PDF flow.
- Fields filled from the record: contact, title, organization, address, campaign, renewal amount,
  prepared by (`donor_profiles.assigned_officer`), letter date, signatory. Salutation and file name come
  from the record ("Dear Mr. Perfecto,", `Renewal_Phinma_Foundation_2026.pdf`).
- Warnings before Generate: leftover `[prompts]`, letter over one page, with "Continue anyway".
- Generate calls `supabase.rpc('generate_renewal', ...)`. On success: a "Send renewal" link to
  `/donor-retn/renewals/send-renewal?renewalId=N` (DTI0-32 reads it) and the donor's badge shows Renewal Started.
- Re-opening a donor that already has a saved renewal shows a banner with the latest one and a Send link.
- Page access and writing rules: see "Permissions (corrected)" below; the database policies protect the data itself.

## Details added after checking the spec against the code and live data (2026-11-25)

- **Officer details.** `donor_profiles.assigned_officer` is free text. Live check (re-run 2026-11-29 after merging
  the real-staff-accounts changes): all 337 donors have the same officer, Clarisse Cariaga, and that name equals an
  `officer_profiles.full_name` (7 profiles, 2 signatories: Fr. Anton C.T. Pascual and Rye Zotomayor). The builder loads `officer_profiles`
  (with the linked `user_accounts` email and role, the same select the proposal builder uses) and matches by
  name to fill "prepared by", `{officer_title}` and `{officer_email}`. No match falls back to the bold
  `[officer title]` / `[officer email]` prompts. If two profiles share a name the first one is used.
- **Salutation.** `buildSalutation` is reused unchanged. No donor's contact name has an honorific today
  (live check), so letters will read "Dear Maria Santos," (full name, never guessing Mr./Ms.). The ticket's
  "Dear Mr. Perfecto" example appears only once a contact name carries an honorific. Raise with Rupert.
- **Template wording.** One template, "Standard renewal reminder", written by us from the ticket and the
  proposal tone: thanks for past support, invitation to renew `{amount}` for `{campaign}`, officer contact
  line, closing. Figma node 1387-4533 could not be read during planning, so the wording is a draft for Leon
  and Rupert to confirm; changing it only edits one file (`renewal-letter.ts`).
- **Status badges.** The badge styles live inside `donor-retn/donors/page.tsx` (a teammate's file, not
  exported). The picker defines its own small style map instead of editing that file.
- **Permissions (corrected).** The team's `src/lib/access.ts` now lets every role open every module and decides
  writing with `canWrite(role, module)`: System Administrator and Donor Care Officer write everywhere, a
  Retention Officer writes in donor-retn, Division Head and Conversion Officer are read-only there.
  So: (1) the page is readable by every signed-in role; (2) the Generate button uses
  `useUserRole().canWriteModule("donor-retn")` and is disabled with an explanation when false; (3) the
  `renewals` policies are aligned with that matrix by a follow-up SQL file
  (`2026-11-25-renewals-policies.sql`): read for any signed-in role, insert/update only for Retention Officer,
  Donor Care Officer and System Administrator. The first SQL (read/write for Retention, Division Head and
  System Administrator) was written before this was noticed. The "Conversion Officer is blocked" test becomes
  "Conversion Officer can open the page but cannot generate (button disabled and the database refuses)".
- **Renewal amount field.** The form has an editable "Renewal amount" box starting at the latest pledge, so the
  letter text and the saved `renewal_amount` can never disagree. Cleared or invalid input shows the
  `[renewal amount]` prompt and saves NULL.
- **Double click.** The Generate button is disabled while saving, so one click saves one letter.
- **Signatory.** Same as the proposal builder: no dropdown. The signatory is Fr. Anton C.T. Pascual if an
  `is_signatory` profile has that name, otherwise the first signatory, otherwise a built-in default.

## Testing

New `e2e/renewals.spec.ts` on the e2e branch (tests stay out of main, as for DTI0-4 and DTI0-35):
fill-in and file name; no-pledge prompt; Generate saves the row, moves the status and adds one history
row; Recommitted stays Recommitted; a Conversion Officer can read but cannot generate (button and database);
the saved-renewal banner.
Tests write to the live database, so they use one dedicated donor. Leon gets a cleanup query that deletes the
test `renewals` rows, deletes the test history lines in `donor_outreach_activities`, and puts the donor's
`engagement_status` back to its original value (the test records it first).

## Out of scope

Sending and email (DTI0-32), PDF content checks, making `ProspectSearchBar` generic, and row-level security on
the other tables.

## Risks

- Live donor data was re-seeded on 2026-11-23, so e2e expectations must not hard-code old rows.
- `donor_type` is title case now; comparisons in the template must be case-safe.
- The e2e tests change live donor statuses; the pool of "renewable" donors shrinks until cleanup.
