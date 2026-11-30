import { Dashboard } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";

export const mockReport: Dashboard.RevenueReceipts = {
  timestamp: undefined,
  page: undefined,
  year: undefined,
  month: undefined,
  nameOrder: undefined,
  priceOrder: undefined,
  dateOrder: undefined,
  status: undefined,
  totalEntries: undefined,
  receipts: [],
};

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    const page = searchParams.get("page") ?? undefined;
    const year = searchParams.get("year") ?? undefined;
    const month = searchParams.get("month") ?? undefined;
    const nameOrder = searchParams.get("nameOrder") ?? undefined;
    const priceOrder = searchParams.get("priceOrder") ?? undefined;
    const dateOrder = searchParams.get("dateOrder") ?? undefined;
    const status = searchParams.get("status") ?? undefined;

    /*
    console.log(
      `[GET] Revenue receipts filters: ${page}, ${year}, ${month}, ${nameOrder}, ${priceOrder}, ${dateOrder}, ${status}`,
    );
    */

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user)
      return Response.json({ error: "Unauthorized" }, { status: 401 });

    const { data, error } = await supabase.rpc("revenue_receipts", {
      p_page: page ?? null,
      p_year: year ?? null,
      p_month: month ?? null,
      p_name_order: nameOrder ?? null,
      p_price_order: priceOrder ?? null,
      p_date_order: dateOrder ?? null,
      p_status: status ?? null,
    });

    if (error) throw error;

    const report = data as Dashboard.RevenueReceipts;

    return Response.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";

    return Response.json({ error: message }, { status: 500 });
  }
}
