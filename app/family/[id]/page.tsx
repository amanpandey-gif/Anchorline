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
        sub={<>Your family owns <b>{f.sharePct.toFixed(1)}%</b> of the pilot portfolio. Everything below is your share. <Link href="/families" style={{ borderBottom: "1px solid var(--accent)" }}>All families</Link></>}
        marketOpen={v.lastTick?.marketOpen}
        checked={v.lastTick?.at}
      />
      <Kpis
        items={[
          { label: "Your value now", lead: true, value: <Count value={now} dp={2} prefix="$" />, sub: `put in $${put.toLocaleString("en-US", { maximumFractionDigits: 0 })}` },
          { label: "Gain or loss", value: <Count value={now - put} dp={2} prefix="$" sign />, cls: tone(now - put), sub: pctText(((now - put) / put) * 100) },
          { label: "From finished trades", value: <Count value={realised} dp={2} prefix="$" sign />, cls: tone(realised), sub: `${closed.length} trade(s) closed` },
          { label: "Stocks held", value: <Count value={v.snapshot.positions.length} /> },
        ]}
      />
      <div className="grid">
        <Card title="Your value over time" cls="span12"><EquityChart history={scaled} start={put} /></Card>
        <Card title="Trades made with your money" meta="share counts are your fraction of each trade" cls="span12"><TradeTable trades={v.trades} share={share} /></Card>
      </div>
      <Disclaimer />
    </>
  );
}
