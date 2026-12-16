import { BarList, Card, Count, Disclaimer, EquityChart, Gauge, Kpis, PageHead, TradeTable, tone } from "@/components/ui";
import { PILOT } from "@/lib/config";
import { loadView, money, pctText, stats, withOpenSources } from "@/lib/view";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const v = await loadView();
  const s = stats(v);
  const sub =
    s.closedCount === 0
      ? <>{s.openCount} position{s.openCount === 1 ? " is" : "s are"} open. No trades have closed yet.</>
      : <><b>{s.closedCount} trade{s.closedCount === 1 ? "s" : "s"} completed</b> — {s.wins} won, {s.losses} lost. {s.openCount} open now.</>;
  const sources = withOpenSources(v);
  const positions = [...v.snapshot.positions].sort((a, b) => b.marketValue - a.marketValue);
  return (
    <>
      <PageHead title="Dashboard" sub={sub} marketOpen={v.lastTick?.marketOpen} checked={v.lastTick?.at} />
      <Kpis
        items={[
          { label: "Portfolio value", lead: true, value: <Count value={v.snapshot.equity} dp={2} prefix="$" />, sub: `started at ${money(PILOT.startingCash, 0)}` },
          { label: "Total return", value: <Count value={s.totalPl} dp={2} prefix="$" sign />, cls: tone(s.totalPl), sub: pctText(s.totalPlPct) },
          { label: "Cash", value: <Count value={v.snapshot.cash} dp={0} prefix="$" />, sub: `${s.cashPct.toFixed(1)}% of portfolio` },
          { label: "Trades completed", value: <Count value={s.closedCount} />, sub: s.closedCount ? `${s.wins} won, ${s.losses} lost` : "none closed yet" },
          { label: "AI cost", value: <Count value={v.costTotal} dp={4} prefix="$" />, sub: "estimated usage" },
        ]}
      />
      <div className="grid">
        <Card title="Portfolio value" meta={v.live ? "live from broker" : "last saved reading"} cls="span8">
          <EquityChart history={v.history} start={PILOT.startingCash} />
        </Card>
        <Card title="Risk check" cls="span4">
          <Gauge pct={(s.largestPositionPct / 10) * 100} big={`${s.largestPositionPct.toFixed(1)}%`} label="largest single stock" left="0%" right="10% cap" over={s.largestPositionPct > 10} />
          <div className="facts">
            <div><b>{s.openCount}</b><span>open</span></div>
            <div><b>{s.cashPct.toFixed(0)}%</b><span>in cash</span></div>
            <div><b>3 days</b><span>max hold</span></div>
          </div>
        </Card>
        <Card title="Open positions" more={{ href: "/trades", label: "All trades" }} cls="span7">
          {positions.length ? (
            <div className="scroll">
              <table>
                <thead><tr><th>Stock</th><th className="num">Shares</th><th className="num">Value</th><th className="num">Portfolio %</th><th className="num">Gain</th></tr></thead>
                <tbody>
                  {positions.slice(0, 6).map((p) => (
                    <tr key={p.symbol}>
                      <td className="sym">{p.symbol}</td>
                      <td className="num">{p.qty}</td>
                      <td className="num">{money(p.marketValue, 0)}</td>
                      <td className="num">
                        {((p.marketValue / v.snapshot.equity) * 100).toFixed(1)}%
                        <span className="mini"><i style={{ width: `${Math.min(100, (p.marketValue / v.snapshot.equity) * 1000)}%` }} /></span>
                      </td>
                      <td className={`num ${tone(p.unrealizedPl)}`}>{p.unrealizedPl >= 0 ? "+" : "-"}{money(Math.abs(p.unrealizedPl))} ({pctText(p.unrealizedPlPct)})</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="empty">Nothing is held at the moment.</div>}
        </Card>
        <Card title="News sources by trust" meta="starts at 1.00" cls="span5">
          {sources.length ? (
            <BarList rows={sources.map(([k, x]) => ({ name: k, pct: (x.weight / 2) * 100, value: <><b>{x.weight.toFixed(2)}</b> · {x.trades ? `${x.wins}W ${x.losses}L` : "no closed trade yet"}</> }))} />
          ) : <div className="empty">No trade has closed yet. Source trust scores appear here after the first close.</div>}
          <p className="note">Sources behind winning trades gain trust and get larger positions. Underperforming sources are gradually dropped.</p>
        </Card>
        <Card title="Recent trades" more={{ href: "/trades", label: "View all" }} cls="span12">
          <TradeTable trades={v.trades} limit={4} />
        </Card>
      </div>
      <Disclaimer />
    </>
  );
}
