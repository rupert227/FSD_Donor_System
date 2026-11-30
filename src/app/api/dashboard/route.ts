import { Dashboard } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";

export const mockReport: Dashboard.Report = {
  timestamp: undefined,
  year: undefined,
  targetCampaign: undefined,
  engagementStatus: undefined,
  yearOptions: [],
  targetCampaignOptions: [],
  engagementStatusOptions: [],
  report: {
    totalCollectedRevenue: 0,
    totalActiveDonors: 0,
    totalActiveProspects: 0,
    totalOutstandingPledges: 0,

    revenueCollectedVSTargeted: [
      { key: "jan", label: "January", values: [0, 0] },
      { key: "feb", label: "February", values: [0, 0] },
      { key: "mar", label: "March", values: [0, 0] },
      { key: "apr", label: "April", values: [0, 0] },
      { key: "may", label: "May", values: [0, 0] },
      { key: "jun", label: "June", values: [0, 0] },
      { key: "jul", label: "July", values: [0, 0] },
      { key: "aug", label: "August", values: [0, 0] },
      { key: "sep", label: "September", values: [0, 0] },
      { key: "oct", label: "October", values: [0, 0] },
      { key: "nov", label: "November", values: [0, 0] },
      { key: "dec", label: "December", values: [0, 0] },
    ],
    donorConversion: {
      newProposalsDrafted: [0, 0, 0],
      leadsConverted: [0, 0, 0],
    },
    donorRetention: {
      renewalsContacted: [0, 0, 0],
      dormantDonorsReactivated: [0, 0, 0],
    },
    donorCare: {
      bankDepositsVerified: [0, 0, 0],
      receiptsDispatched: [0, 0, 0],
    },
  },
};

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    const year = searchParams.get("year") ?? undefined;
    const targetCampaign = searchParams.get("targetCampaign") ?? undefined;
    const engagementStatus = searchParams.get("engagementStatus") ?? undefined;

    /*
    console.log(
      `[GET] Dashboard report filters: ${year}, ${targetCampaign}, ${engagementStatus}`,
    );
    */

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user)
      return Response.json({ error: "Unauthorized" }, { status: 401 });

    const { data, error } = await supabase.rpc("dashboard_report", {
      p_year: year ?? null,
    });

    if (error) throw error;

    const report = data as Dashboard.Report;

    return Response.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";

    return Response.json({ error: message }, { status: 500 });
  }
}
