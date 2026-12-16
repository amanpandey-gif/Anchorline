import { loadView, stats } from "@/lib/view";

export const dynamic = "force-dynamic";

// Public read-only JSON of the whole pilot: handy for anyone who wants to check the numbers.
export async function GET() {
  const v = await loadView();
  return Response.json({
    stats: stats(v),
    snapshot: v.snapshot,
    trades: v.trades,
    sources: v.sources,
    costByDay: v.costByDay,
    costTotal: v.costTotal,
    instructions: v.instructions.map((i) => ({ receivedAt: i.receivedAt, summary: i.summary, intent: i.intent, applied: i.applied })),
  });
}
