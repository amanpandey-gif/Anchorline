import { alpaca } from "@/lib/alpaca";
import { mailConfigured } from "@/lib/mail";
import { getJson, storageKind } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const lastTick = await getJson<{ at: string; errors: string[] } | null>("last-tick", null).catch(() => null);
  const clock = await alpaca.clock().catch(() => null);
  return Response.json({
    ok: true,
    storage: storageKind(),
    mailConfigured: mailConfigured(),
    geminiConfigured: !!process.env.AI_API_KEY,
    alpacaConfigured: !!process.env.BROKER_KEY_ID,
    dryRun: process.env.SIMULATION_MODE === "1",
    marketOpen: clock?.is_open ?? null,
    lastTick,
  });
}
