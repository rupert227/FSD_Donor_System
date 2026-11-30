# DTI0-32 Send Renewal: design

Jira: DTI0-32 "M2 · Retn_Send Renewal · Dispatch renewal file" (Leon, Module 2).
Branch: `dti0-32-send-renewal`, cut from `dti0-25-generate-renewal` on 2026-11-30, then rebased onto `origin/main` once PR #5 was squash-merged (`ee3413f`).
Pattern mirrored: DTI0-35 Send Proposal (on `main`).

## Goal

A Retention Officer opens a generated renewal, reviews the letter, the donor's details and the dispatch status,
picks a delivery method, reviews the email subject and message, and dispatches it. Dispatching marks the renewal
Sent, records the time, adds a line to the donor's outreach history, and shows a success toast.

## Decisions (all approved by Leon)

| # | Decision | Choice |
|---|---|---|
| 1 | Donor `engagement_status` on Send | No change (Generate already moved the donor to Renewal Started) |
| 2 | Who may send | Same writers as Generate: Retention Officer, Donor Care Officer, System Administrator |
| 3 | Delivery options | `Email PDF (Softcopy)`, `Postal Mail`, `Hand Delivered` (existing `delivery_preference_enum`) |
| 4 | Sent renewals | Locked in the database and the UI. The approval flow for editing or re-sending is OUT OF SCOPE (its own ticket) |
| 5 | Opening an already sent renewal | Read-only review panel: status "Sent on <date> via <method>", disabled fields, sent subject and body shown, no Send button |
| 6 | Email wording | A draft in `renewal-email.ts`; Leon and Rupert are still confirming it. The officer can edit it on screen |
| 7 | Page style | Server loader inside `<Suspense>` with `await connection()` plus a small client form (not the all-client style of Send Proposal) |
| 8 | Live database | Leon runs the SQL himself in the Supabase SQL editor |

## Database: `supabase/changes/2026-11-30-send-renewal.sql`

`send_renewal(p_renewal_id BIGINT, p_delivery delivery_preference_enum, p_email_subject TEXT DEFAULT NULL,
p_email_body TEXT DEFAULT NULL) RETURNS renewals`, `LANGUAGE plpgsql`, `SET search_path = public`, runs as the caller
so row-level security decides who may use it. In order:

1. If the delivery is `Email PDF (Softcopy)`, refuse unless the donor's `email_address` matches
   `^[^\s@]+@[^\s@]+\.[^\s@]+$` (same pattern as `send_proposal` and `isValidEmail`). Checked first, so nothing changes.
2. `UPDATE renewals SET status='Sent', delivery_preference, dispatched_at=NOW(), email_subject, email_body
   WHERE id = p_renewal_id AND status = 'Generated'`. If no row changes, raise "not found, already sent, or you are
   not allowed to send it" (covers a wrong id, a second send and read-only roles).
3. Insert one `donor_outreach_activities` row (`donor_id, status, notes, author_officer, recorded_by`): `status` is the
   donor's current engagement status (unchanged), `notes` like "Renewal letter sent by Email PDF (Softcopy)", author
   and `recorded_by` from the signed-in officer, same as `generate_renewal`.
4. Return the renewal row. `REVOKE EXECUTE ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated`.

**Lock trigger.** A `BEFORE UPDATE` trigger on `renewals` raises an error when `OLD.status = 'Sent'` and any column
other than `created_by` and `updated_at` changes, so a sent letter cannot be rewritten through a direct update either.
`created_by` is left free because Postgres clears it (`ON DELETE SET NULL`) when the user account that generated the
renewal is deleted, and that must not be blocked. `send_renewal` is unaffected because the row is `Generated` when it
updates. The later approval ticket will add a controlled way to reopen a renewal.

**Server-side role gate.** `sendRenewal` checks the signed-in user's role (`user_accounts.user_role`, a real non-null
role that passes `canWrite(role, "donor-retn")`) before any mail work, because every signed-in role can read renewals and
the database would otherwise refuse only after the email had gone out.

Also mirrored in `supabase/schema.sql`, `docs/01-schema.md`, and `src/types/database.ts` if the types need it.

## Code

- `src/lib/renewal-email.ts`: `buildEmailSubject(donorName)` and `buildEmailBody({contact, donorName, campaign,
  senderName, senderTitle})`. Draft subject: `Renewal of your support for Caritas Manila: <Donor name>`. Body: salutation
  (`buildSalutation`), the Caritas greeting, a line that the attached renewal letter (PDF) invites continued support
  of the `<campaign>` campaign, an invitation to ask questions, a thank-you, then the sender's name and title.
  `proposal-email.ts` is not edited.
- `src/lib/proposal-pdf.ts`: `buildProposalPdf(letterText, title = "Proposal")`. Backward-compatible; renewals pass
  `"Renewal"`. Shown to Leon before the edit because the file is shared with the proposal code.
- `src/app/donor-retn/renewals/send-renewal/actions.ts` (server action `sendRenewal`). The page reads the mail mode
  on the server (`getMailMode()`) and passes it to the form as a prop, so there is no second server action for it.
  Validates input (integer id, one of the three delivery options, email needs a subject and message, subject at most
  200 characters), checks sign-in, loads the renewal and donor, stops if the status is not `Generated`. For email:
  checks the donor address, builds the PDF from the saved `letter_text` named with `renewalFileName`, sends it with
  `sendMail` (reply-to is the sending officer). Only when the mail succeeds does it call `send_renewal`. Error messages
  follow Send Proposal, including "The email was sent, but the renewal could not be marked as sent. Tell the team before
  trying again."
- `src/app/donor-retn/renewals/send-renewal/page.tsx` (server): `connection()`, reads `renewalId`, loads the renewal with
  its donor and the signed-in officer's name and title, all inside `<Suspense>`. It reuses `../skeleton.tsx` (the same
  two-card loading layout as the builder), so there is no new skeleton file. The email template (subject and body) is
  built on the server and passed to the form as a prop.
- `src/components/renewals/SendRenewalForm.tsx` (client), next to `RenewalBuilder.tsx`.

## Screen: `/donor-retn/renewals/send-renewal?renewalId=N`

Two cards, as in Send Proposal.

- **Left, review panel:** donor name, contact person, email, delivery address, campaign, assigned officer, renewal
  amount; a dispatch status line ("Not yet sent", or "Sent on <date and time> via <method>"); the delivery select; for
  email the subject, message, "Reset to template", "Clear message" and the attachment name.
- **Right:** the saved letter in `LetterPreview`, as generated.
- **Sending:** the first click on "Send renewal" asks for confirmation ("Send this email with the PDF to <address>? This
  cannot be undone."); "Confirm and send" sends. Postal Mail and Hand Delivered show "Nothing is emailed. This records
  the renewal as sent by ...". Success: `setPendingToast` from `@/lib/toast` (the repo's convention for a toast that
  must survive a redirect) with "Renewal sent", or "marked as sent (test mode: no email reached the donor)" when
  `MAIL_MODE` is not `send`, then `router.push("/donor-retn/renewals")`.
- **Already sent:** read-only, as in decision 5. The saved delivery method, subject and message are shown as plain
  text (not as disabled inputs), and the Send button is hidden. Dates are shown in Asia/Manila time so the server and
  browser render the same text.
- **Role gate:** `useUserRole().canWriteModule("donor-retn")`. Read-only roles see the panel and a note, not the Send
  controls (the database refuses them anyway).
- **Errors:** missing or non-numeric `renewalId`, or no such renewal: "That renewal was not found" with a link back to
  `/donor-retn/renewals`. An email delivery with no valid donor address shows the amber warning and disables Send.
- Every button and select has `cursor-pointer`; navigation uses `Link`. The "Renewal Ready" banner already links here
  with `?renewalId=N`, so the builder does not change.

## Testing

Tests stay untracked on the feature branch and move to `dti0-35-e2e-tests` at the end, through a temporary
`git worktree`.

- Unit: `renewal-email.ts` and the PDF title argument.
- Live e2e with `MAIL_MODE=dry-run` only (never `send`), one named donor: send by Postal Mail (status Sent, timestamp,
  one history row); the email path in dry-run; a second send is refused; a direct update of a sent renewal is refused
  by the lock trigger; Division Head can view but not send; invalid `renewalId` shows the not-found message.
- Leon runs the SQL and the tests himself (own environment variables, never pasted into chat). Results are checked with
  read-only queries, and Leon gets cleanup SQL afterwards. The renewals id sequence is at 3, so the next id is 4.

## Out of scope

- The approval flow for editing or re-sending a sent renewal (separate ticket).
- Changing the donor's engagement status on Send.
- Figma frame 1387-4533 (could not be read; code wins over Figma).
