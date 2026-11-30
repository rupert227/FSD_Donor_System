import {
  test,
  expect,
  request as pwRequest,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

// DTI0-32 send renewal tests. They run against the LIVE Supabase project and the running app
// (the app must NOT be in MAIL_MODE=send; docker-compose.e2e.yml forces dry-run). Saved renewals
// cannot be deleted from the app (no DELETE policy), so every test row carries the marker
// "E2E TEST" in its letter text; remove them afterwards in the Supabase SQL editor with:
//   delete from renewals where letter_text like '%E2E TEST%';
// The tests put back the donor's engagement status and email, and delete the history lines they create.
//
// Run: TEST_PASSWORD=... E2E_SUPABASE_URL=... E2E_SUPABASE_KEY=... npx playwright test e2e/send-renewal.spec.ts
// (or in Docker: see docker-compose.e2e.yml)
const PASSWORD = process.env.TEST_PASSWORD;
const URL = process.env.E2E_SUPABASE_URL;
const KEY = process.env.E2E_SUPABASE_KEY;
const skip = !PASSWORD || !URL || !KEY;

// The donor all tests use, picked by id (donors can share a name). 14 was an Uncontacted donor
// with a valid email address and no renewals on 2026-11-30.
const DONOR_ID = Number(process.env.E2E_DONOR_ID ?? 14);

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
  await expect(page).toHaveURL(/^(?!.*\/login).*$/, { timeout: 30000 });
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
  // Our own request context: the { request } fixture of beforeAll cannot be reused inside tests.
  let ctx: APIRequestContext;
  let api: Api;
  let headApi: Api;
  let donor: Donor;
  let sentId: number;
  let generatedId: number;

  test.beforeAll(async () => {
    ctx = await pwRequest.newContext();
    api = asUser(ctx, await accessToken(ctx, RETENTION));
    headApi = asUser(ctx, await accessToken(ctx, DIVISION_HEAD));
    const res = await api.get(
      `donor_profiles?id=eq.${DONOR_ID}&select=id,donor_name,email_address,engagement_status`,
    );
    donor = (await res.json())[0];
    expect(donor, `donor ${DONOR_ID} exists`).toBeTruthy();
    expect(donor.email_address, "the test donor needs a valid email address").toMatch(
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    );
  });

  test.afterAll(async () => {
    if (api && donor) {
      await api.del(
        `donor_outreach_activities?donor_id=eq.${donor.id}&notes=like.${enc("Renewal letter*")}&created_at=gte.${enc(startedAt)}`,
      );
      await api.patch(`donor_profiles?id=eq.${donor.id}`, {
        engagement_status: donor.engagement_status,
        email_address: donor.email_address,
      });
      console.log("Cleanup SQL: delete from renewals where letter_text like '%E2E TEST%';");
    }
    await ctx?.dispose();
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
    await expect(page.getByText("Not yet sent")).toBeVisible({ timeout: 60000 });

    // In dev mode the page can still be hydrating (React attaching to the HTML), and hydration
    // resets the select to its default. Pick again until the page shows the Postal Mail text,
    // which proves React registered the choice.
    await expect(async () => {
      await page.locator("#delivery").selectOption("Postal Mail");
      await expect(page.getByText(/Nothing is emailed/)).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 30000 });
    await page.getByRole("button", { name: /^Send renewal$/ }).click();
    await page.getByRole("button", { name: /^Confirm and send$/ }).click();

    await expect(page).toHaveURL(/\/donor-retn\/renewals$/, { timeout: 30000 });
    const row = await renewalRow(api, id);
    expect(row.status).toBe("Sent");
    expect(row.delivery_preference).toBe("Postal Mail");
  });

  test("screen: a renewal can be sent by email in test mode", async ({ page }) => {
    const id = await createRenewal(api, donor.id);
    await signInUi(page, RETENTION);
    await page.goto(`${sendPath}?renewalId=${id}`);
    // Guard: this note only shows when the server is NOT in send mode.
    await expect(page.getByText(/Test mode/)).toBeVisible({ timeout: 60000 });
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
    await expect(page.getByText(/Sent on .* via Postal Mail/)).toBeVisible({ timeout: 60000 });
    await expect(page.getByRole("button", { name: /Send renewal/ })).toHaveCount(0);
    await expect(page.locator("#delivery")).toHaveCount(0);
  });

  test("screen: a missing or invalid renewal id shows the not-found message", async ({ page }) => {
    await signInUi(page, RETENTION);
    for (const id of ["abc", "99999999"]) {
      await page.goto(`${sendPath}?renewalId=${id}`);
      await expect(page.getByText(/That renewal was not found/)).toBeVisible({ timeout: 60000 });
    }
  });

  test("screen: a Division Head can review but not send", async ({ page }) => {
    await signInUi(page, DIVISION_HEAD);
    await page.goto(`${sendPath}?renewalId=${generatedId}`);
    await expect(page.getByText("Not yet sent")).toBeVisible({ timeout: 60000 });
    await expect(page.getByText(/your role cannot send it/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Send renewal/ })).toHaveCount(0);
  });
});
