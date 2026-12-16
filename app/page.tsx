import { BarList, Card, Count, Disclaimer, EquityChart, Gauge, Kpis, PageHead, SessionStrip, TradeTable, tone } from "@/components/ui";
import { PILOT } from "@/lib/config";
import { etDate } from "@/lib/time";
import { loadView, money, pctText, stats, withOpenSources } from "@/lib/view";

export const dynamic = "force-dynamic";

export default async function Overview() {
  const v = await loadView();
  const s = stats(v);
  const today = etDate();
  const left = Math.max(0, Math.round((new Date(PILOT.lastSessionET).getTime() - new Date(today).getTime()) / 86400000) + 1);
  const need = Math.max(0, PILOT.minCompletedTrades - s.closedCount);
  const finding =
    need === 0 ? (
      <>The pilot has its {PILOT.minCompletedTrades} completed trades. Everything now is bonus.</>
    ) : left === 0 ? (
      <>The pilot is over with {s.closedCount} of {PILOT.minCompletedTrades} trades completed.</>
    ) : (
      <><b>{need} more trades</b> have to close in the {left} session{left === 1 ? "" : "s"} left, about {(need / left).toFixed(1)} a day. {s.openCount} are open now.</>
    );
  const sources = withOpenSources(v);
  const positions = [...v.snapshot.positions].sort((a, b) => b.marketValue - a.marketValue);
  return (
    <>
      <PageHead title="Overview" sub={finding} marketOpen={v.lastTick?.marketOpen} checked={v.lastTick?.at} />
      <Kpis
        items={[
          { label: "Portfolio value", lead: true, value: <Count value={v.snapshot.equity} dp={2} prefix="$" />, sub: `started at ${money(PILOT.startingCash, 0)}` },
          { label: "Since the start", value: <Count value={s.totalPl} dp={2} prefix="$" sign />, cls: tone(s.totalPl), sub: pctText(s.totalPlPct) },
          { label: "Cash", value: <Count value={v.snapshot.cash} dp={0} prefix="$" />, sub: `${s.cashPct.toFixed(1)}% of the portfolio` },
          { label: "Completed trades", value: <><Count value={s.closedCount} /><small>of {PILOT.minCompletedTrades}</small></>, sub: closedSub(s) },
          { label: "Cost to run", value: <Count value={v.costTotal} dp={4} prefix="$" />, sub: "AI usage, estimated" },
        ]}
      />
      <div className="grid">
        <Card title="Portfolio value" meta={v.live ? "live from Alpaca" : "last saved reading"} cls="span8"><EquityChart history={v.history} start={PILOT.startingCash} /></Card>
        <Card title="Rules check" cls="span4">
          <Gauge pct={(s.largestPositionPct / 10) * 100} big={`${s.largestPositionPct.toFixed(1)}%`} label="largest single stock" left="0%" right="10% cap" over={s.largestPositionPct > 10} />
          <div className="facts">
            <div><b>{s.openCount}</b><span>open</span></div>
            <div><b>{s.cashPct.toFixed(0)}%</b><span>in cash</span></div>
            <div><b>3 days</b><span>max hold</span></div>
          </div>
        </Card>
        <Card title="Open positions" more={{ href: "/karthik", label: "Every trade" }} cls="span7">
          {positions.length ? (
            <div className="scroll"><table><thead><tr><th>Stock</th><th className="num">Shares</th><th className="num">Value</th><th className="num">Share of portfolio</th><th className="num">Gain</th></tr></thead>
              <tbody>{positions.slice(0, 6).map((p) => (
                <tr key={p.symbol}><td className="sym">{p.symbol}</td><td className="num">{p.qty}</td><td className="num">{money(p.marketValue, 0)}</td>
                  <td className="num">{((p.marketValue / v.snapshot.equity) * 100).toFixed(1)}%<span className="mini"><i style={{ width: `${Math.min(100, (p.marketValue / v.snapshot.equity) * 1000)}%` }} /></span></td>
                  <td className={`num ${tone(p.unrealizedPl)}`}>{p.unrealizedPl >= 0 ? "+" : "-"}{money(Math.abs(p.unrealizedPl))} ({pctText(p.unrealizedPlPct)})</td></tr>
              ))}</tbody></table></div>
          ) : <div className="empty">Nothing is held at the moment.</div>}
        </Card>
        <Card title="News sources, by trust" meta="starts at 1.00" cls="span5">
          {sources.length ? (
            <BarList rows={sources.map(([k, x]) => ({ name: k, pct: (x.weight / 2) * 100, value: <><b>{x.weight.toFixed(2)}</b> · {x.trades ? `${x.wins}W ${x.losses}L` : "no closed trade yet"}</> }))} />
          ) : <div className="empty">No trade has closed yet. When one does, its news source is scored here and trusted more or less from then on.</div>}
          <p className="note">After each closed trade the source behind it is scored. A source it trusts more gets bigger positions; one it stops trusting is dropped. The bar shows trust out of 2.00.</p>
        </Card>
        <Card title="The five sessions" meta="trades bought and sold per US session" cls="span12"><SessionStrip trades={v.trades} today={today} /></Card>
        <Card title="Latest trades" more={{ href: "/karthik", label: "View all" }} cls="span12"><TradeTable trades={v.trades} limit={4} /></Card>
      </div>
      <Disclaimer />
    </>
  );
}

function closedSub(s: ReturnType<typeof stats>) {
  return s.closedCount ? `${s.wins} won, ${s.losses} lost` : `${s.openCount} open, none closed yet`;
}
