import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, Count, Disclaimer, EquityChart, Kpis, PageHead, TradeTable, tone } from "@/components/ui";
import { PILOT } from "@/lib/config";
import { family, loadView, pctText } from "@/lib/view";

export const dynamic = "force-dynamic";

export default async function FamilyPage(props: PageProps<"/family/[id]">) {
  const { id } = await props.params;
  const f = family(id);
  if (!f) notFound();
  const v = await loadView();
  const share = f.sharePct / 100;
  const put = PILOT.startingCash * share;
  const now = v.snapshot.equity * share;
  const scaled = v.history.map((h) => ({ ...h, equity: h.equity * share }));
  const closed = v.trades.filter((t) => t.status === "closed");
  const realised = closed.reduce((s, t) => s + (t.pnl ?? 0), 0) * share;
  return (
    <>
      <PageHead
        title={f.name}
        sub={<>This client owns <b>{f.sharePct.toFixed(1)}%</b> of the portfolio. All figures below reflect their proportional share. <Link href="/clients" style={{ borderBottom: "1px solid var(--accent)" }}>All clients</Link></>}
        marketOpen={v.lastTick?.marketOpen}
        checked={v.lastTick?.at}
      />
      <Kpis
        items={[
          { label: "Value now", lead: true, value: <Count value={now} dp={2} prefix="$" />, sub: `initial ${put.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}` },
          { label: "Total return", value: <Count value={now - put} dp={2} prefix="$" sign />, cls: tone(now - put), sub: pctText(((now - put) / put) * 100) },
          { label: "Realised P&L", value: <Count value={realised} dp={2} prefix="$" sign />, cls: tone(realised), sub: `${closed.length} trade${closed.length === 1 ? "" : "s"} closed` },
          { label: "Stocks held", value: <Count value={v.snapshot.positions.length} /> },
        ]}
      />
      <div className="grid">
        <Card title="Value over time" cls="span12">
          <EquityChart history={scaled} start={put} />
        </Card>
        <Card title="Trades (proportional share)" meta="share counts reflect this client's fraction" cls="span12">
          <TradeTable trades={v.trades} share={share} />
        </Card>
      </div>
      <Disclaimer />
    </>
  );
}
