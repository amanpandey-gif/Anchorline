import Link from "next/link";
import { Card, Count, Disclaimer, EquityChart, Gauge, Kpis, PageHead, tone } from "@/components/ui";
import { PILOT } from "@/lib/config";
import { loadView, money, pctText, stats } from "@/lib/view";

export const dynamic = "force-dynamic";

export default async function Analytics() {
  const v = await loadView();
  const s = stats(v);
  const closed = v.trades.filter((t) => t.status === "closed");
  const best = [...closed].sort((a, b) => (b.pnlPct ?? 0) - (a.pnlPct ?? 0))[0];
  const worst = [...closed].sort((a, b) => (a.pnlPct ?? 0) - (b.pnlPct ?? 0))[0];
  const headline =
    s.closedCount === 0
      ? <>{s.openCount > 0 ? <><b>{s.openCount} position{s.openCount === 1 ? "" : "s"} are open</b> and no trade has closed yet.</> : <>The system is running. No positions are open yet.</>}</>
      : <><b>{s.closedCount} trade{s.closedCount === 1 ? "" : "s"} completed</b> — {s.wins} won, {s.losses} lost. Portfolio is {s.totalPl >= 0 ? "up" : "down"} {money(Math.abs(s.totalPl))} ({pctText(s.totalPlPct)}).</>;
  const ok = s.largestPositionPct <= 10 && v.snapshot.cash >= 0;
  return (
    <>
      <PageHead title="Portfolio Analytics" sub={headline} marketOpen={v.lastTick?.marketOpen} checked={v.lastTick?.at} />
      <Kpis
        items={[
          { label: "Portfolio value", lead: true, value: <Count value={v.snapshot.equity} dp={2} prefix="$" />, sub: `started at ${money(PILOT.startingCash, 0)}` },
          { label: "Total return", value: <Count value={s.totalPl} dp={2} prefix="$" sign />, cls: tone(s.totalPl), sub: pctText(s.totalPlPct) },
          { label: "Trades closed", value: <Count value={s.closedCount} />, sub: closed.length ? `${s.winRate.toFixed(0)}% win rate` : "none closed yet" },
          { label: "AI cost", value: <Count value={v.costTotal} dp={2} prefix="$" />, sub: "estimated usage" },
        ]}
      />
      <div className="grid">
        <Card title="Portfolio over time" cls="span8">
          <EquityChart history={v.history} start={PILOT.startingCash} />
        </Card>
        <Card title="Risk rules" meta={ok ? "all clear" : "needs attention"} cls="span4">
          <Gauge pct={(s.largestPositionPct / 10) * 100} big={`${s.largestPositionPct.toFixed(1)}%`} label="largest single stock" left="0%" right="10% cap" over={!ok} />
          <p className="note">Cash held: {s.cashPct.toFixed(1)}% of portfolio. Each position is exited within three trading days.</p>
        </Card>
        <Card title="Current holdings" cls="span7">
          {v.snapshot.positions.length ? (
            <div className="scroll">
              <table>
                <thead><tr><th>Stock</th><th className="num">Value</th><th className="num">Portfolio %</th><th className="num">Gain</th></tr></thead>
                <tbody>
                  {v.snapshot.positions.map((p) => (
                    <tr key={p.symbol}>
                      <td className="sym">{p.symbol}</td>
                      <td className="num">{money(p.marketValue, 0)}</td>
                      <td className="num">{((p.marketValue / v.snapshot.equity) * 100).toFixed(1)}%</td>
                      <td className={`num ${tone(p.unrealizedPl)}`}>{p.unrealizedPl >= 0 ? "+" : "-"}{money(Math.abs(p.unrealizedPl))} ({pctText(p.unrealizedPlPct)})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="empty">Nothing is held at the moment.</div>}
        </Card>
        <Card title="Best and worst trades" cls="span5">
          {closed.length ? (
            <div className="facts" style={{ gridTemplateColumns: "1fr 1fr", borderTop: 0, marginTop: 0 }}>
              <div><b>{best.symbol}</b><span className="pos">{pctText(best.pnlPct ?? 0)}</span></div>
              <div><b>{worst.symbol}</b><span className={tone(worst.pnlPct ?? 0)}>{pctText(worst.pnlPct ?? 0)}</span></div>
            </div>
          ) : <div className="empty">No trade has closed yet.</div>}
          <p className="note">For the full record — every trade and its rationale — see the <Link href="/trades" style={{ borderBottom: "1px solid var(--accent)" }}>Trade Ledger</Link>.</p>
        </Card>
      </div>
      <Disclaimer />
    </>
  );
}
