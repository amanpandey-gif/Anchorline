import { BarList, Card, Count, Disclaimer, EquityChart, Kpis, PageHead, TradeTable, tone } from "@/components/ui";
import { PILOT } from "@/lib/config";
import { etDate, istLabel } from "@/lib/time";
import { loadView, money, pctText, stats, withOpenSources } from "@/lib/view";

export const dynamic = "force-dynamic";

export default async function Trades() {
  const v = await loadView();
  const s = stats(v);
  const sources = withOpenSources(v);
  return (
    <>
      <PageHead
        title="Trade Ledger"
        sub={<>Every trade the system has made — the news that triggered it, the rationale, and how it resolved. <b>{s.closedCount} completed</b>, {s.openCount} open now.</>}
        marketOpen={v.lastTick?.marketOpen}
        checked={v.lastTick?.at}
      />
      <Kpis
        items={[
          { label: "Portfolio value", lead: true, value: <Count value={v.snapshot.equity} dp={2} prefix="$" />, sub: `cash ${money(v.snapshot.cash, 0)} (${s.cashPct.toFixed(1)}%)` },
          { label: "Total return", value: <Count value={s.totalPl} dp={2} prefix="$" sign />, cls: tone(s.totalPl), sub: pctText(s.totalPlPct) },
          { label: "Completed trades", value: <Count value={s.closedCount} />, sub: s.closedCount ? `${s.wins} won · ${s.winRate.toFixed(0)}% win rate` : "none closed yet" },
          { label: "Largest position", value: <Count value={s.largestPositionPct} dp={1} suffix="%" />, cls: s.largestPositionPct > 10 ? "neg" : "", sub: "cap is 10%" },
        ]}
      />
      <div className="grid">
        <Card title="Portfolio over time" cls="span12">
          <EquityChart history={v.history} start={PILOT.startingCash} />
        </Card>
        <Card title="Current positions" cls="span12">
          {v.snapshot.positions.length ? (
            <div className="scroll">
              <table>
                <thead><tr><th>Stock</th><th className="num">Shares</th><th className="num">Avg entry</th><th className="num">Price now</th><th className="num">Value</th><th className="num">Portfolio %</th><th className="num">Gain</th></tr></thead>
                <tbody>
                  {v.snapshot.positions.map((p) => (
                    <tr key={p.symbol}>
                      <td className="sym">{p.symbol}</td>
                      <td className="num">{p.qty}</td>
                      <td className="num">{money(p.avgEntry)}</td>
                      <td className="num">{money(p.price)}</td>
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
        <Card title="All trades" meta={`${v.trades.length} total`} cls="span12">
          <TradeTable trades={v.trades} />
        </Card>
        <Card title="Source trust scores" meta="trust starts at 1.00" cls="span6">
          {sources.length ? (
            <BarList rows={sources.map(([k, x]) => ({ name: k, pct: (x.weight / 2) * 100, value: <><b>{x.weight.toFixed(2)}</b> · {x.trades ? `${x.wins}W ${x.losses}L` : "no closed trade yet"}</> }))} />
          ) : <div className="empty">No trade has closed yet. Source scores appear here after the first close.</div>}
          <p className="note">A source behind winning trades gains trust and gets larger positions. Underperforming sources are gradually dropped.</p>
        </Card>
        <Card title="Instructions received" cls="span6">
          {v.instructions.length ? (
            <div className="scroll">
              <table>
                <thead><tr><th>When</th><th>Instruction</th><th>Status</th></tr></thead>
                <tbody>
                  {[...v.instructions].reverse().map((i) => (
                    <tr key={i.id}>
                      <td>{istLabel(i.receivedAt)}</td>
                      <td>{i.summary}<span className="sub">{i.subject}</span></td>
                      <td>{i.applied ? <span className="chip live">applied</span> : <span className="chip">noted</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div className="empty">No instructions received yet. Send an email to the system mailbox to adjust behaviour.</div>}
        </Card>
        <Card title="AI usage cost" meta="estimated from usage logs" cls="span6">
          <div className="scroll">
            <table>
              <thead><tr><th>Trading day</th><th className="num">AI calls</th><th className="num">Cost</th></tr></thead>
              <tbody>
                {v.costByDay.map((c) => (<tr key={c.day}><td>{c.day}</td><td className="num">{c.calls}</td><td className="num">{money(c.usd, 4)}</td></tr>))}
                <tr><td className="sym">Total</td><td className="num">{v.costByDay.reduce((a, c) => a + c.calls, 0)}</td><td className="num sym">{money(v.costTotal, 4)}</td></tr>
              </tbody>
            </table>
          </div>
          <p className="note">Hosting and the scheduler run on free plans and add nothing to the cost.</p>
        </Card>
        <Card title="System log" meta="latest first" cls="span6">
          <div className="scroll">
            <table>
              <thead><tr><th>When</th><th>Kind</th><th>Detail</th></tr></thead>
              <tbody>
                {[...v.log].reverse().slice(0, 6).map((l, i) => (
                  <tr key={i}><td>{istLabel(l.at)}</td><td>{l.kind}</td><td>{l.message}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <Disclaimer />
    </>
  );
}
