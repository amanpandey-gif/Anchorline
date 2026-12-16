import Link from "next/link";
import { Card, Count, Disclaimer, Kpis, PageHead, tone } from "@/components/ui";
import { FAMILIES, PILOT } from "@/lib/config";
import { loadView, money, pctText, signed } from "@/lib/view";

export const dynamic = "force-dynamic";

const hue = (i: number) => (i * 47) % 360;

export default async function Clients() {
  const v = await loadView();
  const total = v.snapshot.equity - PILOT.startingCash;
  return (
    <>
      <PageHead
        title="Client Portfolios"
        sub="Each client owns a proportional share of the portfolio. Select a client to see their individual value, return, and the trades made on their behalf."
        marketOpen={v.lastTick?.marketOpen}
        checked={v.lastTick?.at}
      />
      <Kpis
        items={[
          { label: "Total portfolio", lead: true, value: <Count value={v.snapshot.equity} dp={2} prefix="$" /> },
          { label: "Total return", value: <Count value={total} dp={2} prefix="$" sign />, cls: tone(total), sub: pctText((total / PILOT.startingCash) * 100) },
          { label: "Clients", value: <Count value={FAMILIES.length} /> },
        ]}
      />
      <div className="grid">
        <Card title="Client shares" meta="illustrative allocations" cls="span12">
          <div className="scroll">
            <table>
              <thead><tr><th>Client</th><th className="num">Share</th><th className="num">Initial</th><th className="num">Value now</th><th className="num">Return</th></tr></thead>
              <tbody>
                {FAMILIES.map((f, i) => {
                  const put = (PILOT.startingCash * f.sharePct) / 100;
                  const now = (v.snapshot.equity * f.sharePct) / 100;
                  return (
                    <tr key={f.id}>
                      <td>
                        <span className="fam" style={{ background: `hsl(${hue(i)} 25% 18%)`, color: `hsl(${hue(i)} 55% 72%)` }}>{f.name[0]}</span>
                        <Link href={`/family/${f.id}`}>{f.name}</Link>
                      </td>
                      <td className="num">{f.sharePct.toFixed(1)}%</td>
                      <td className="num">{money(put, 0)}</td>
                      <td className="num">{money(now, 0)}</td>
                      <td className={`num ${tone(now - put)}`}>{signed(now - put)} ({pctText(((now - put) / put) * 100)})</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <Disclaimer />
    </>
  );
}
