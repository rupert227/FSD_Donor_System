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
- Page access is already enforced by the proxy (`src/lib/access.ts`); RLS protects the data itself.

## Testing

New `e2e/renewals.spec.ts` on the e2e branch (tests stay out of main, as for DTI0-4 and DTI0-35):
fill-in and file name; no-pledge prompt; Generate saves the row, moves the status and adds one history
row; Recommitted stays Recommitted; a Conversion Officer is blocked (page and data); the saved-renewal banner.
Tests write to the live database, so they use one dedicated donor and Leon gets a cleanup query to run.

## Out of scope

Sending and email (DTI0-32), PDF content checks, making `ProspectSearchBar` generic, and row-level security on
the other tables.

## Risks

- Live donor data was re-seeded on 2026-11-23, so e2e expectations must not hard-code old rows.
- `donor_type` is title case now; comparisons in the template must be case-safe.
- The e2e tests change live donor statuses; the pool of "renewable" donors shrinks until cleanup.
