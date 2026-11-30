import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

// DTI0-25 renewal tests. They run against the LIVE Supabase project. Saved renewals cannot be
// deleted from the app (no DELETE policy), so every test row carries the marker "E2E TEST" in
// its letter text; remove them afterwards in the Supabase SQL editor with:
//   delete from renewals where letter_text like '%E2E TEST%';
// The tests put back the donors' engagement status and delete the history lines they create.
//
// Run: TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... npm run test:e2e -- e2e/renewals.spec.ts
const PASSWORD = process.env.TEST_PASSWORD;
const URL = process.env.E2E_SUPABASE_URL;
const KEY = process.env.E2E_SUPABASE_KEY;
const skip = !PASSWORD || !URL || !KEY;

const RETENTION = "clarisse.cariaga@caritas.mnl";
const CONVERSION = "vanessa.canale@caritas.mnl";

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
      request.post(`${URL}/rest/v1/rpc/${fn}`, {
        headers: { ...headers, Prefer: "return=representation" },
        data,
      }),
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
    // Open the donor by id. Searching by name is not safe here: the duplicates data can hold two
    // donors with the same name, and the first match may be one with no pledge.
    await page.goto(`/donor-retn/renewals?donorId=${uncontacted.id}`);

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
