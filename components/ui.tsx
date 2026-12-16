import type { ReactNode } from "react";
import { etDate, istLabel } from "@/lib/time";
import { money, pctText, signed } from "@/lib/view";
import type { Snapshot, Trade } from "@/lib/types";

export const tone = (n: number) => (n > 0 ? "pos" : n < 0 ? "neg" : "");

// A figure that settles to its value (GSAP, in components/Motion.tsx). The server renders the final text.
export function Count({ value, dp = 0, prefix = "", suffix = "", sign = false }: { value: number; dp?: number; prefix?: string; suffix?: string; sign?: boolean }) {
  const body = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const text = (sign ? (value >= 0 ? "+" : "-") : value < 0 ? "-" : "") + prefix + body + suffix;
  return (
    <span data-count={value} data-dp={dp} data-prefix={prefix} data-suffix={suffix} data-sign={sign ? "1" : "0"}>
      {text}
    </span>
  );
}

export function PageHead({ title, sub, marketOpen, checked }: { title: string; sub?: ReactNode; marketOpen?: boolean; checked?: string }) {
  return (
    <div className="titlerow">
      <div>
        <h1>{title}</h1>
        {sub ? <p className="sub">{sub}</p> : null}
      </div>
      <div className="status">
        {marketOpen !== undefined ? (
          <span>
            <span className={`dot ${marketOpen ? "on" : ""}`} />
            US market {marketOpen ? "open" : "closed"}
          </span>
        ) : null}
        {checked ? <span>Checked {istLabel(checked)}</span> : null}
      </div>
    </div>
  );
}

export type Kpi = { label: string; value: ReactNode; sub?: ReactNode; cls?: string; lead?: boolean };
export function Kpis({ items }: { items: Kpi[] }) {
  return (
    <div className="kpis" style={{ ["--n" as string]: items.length }} data-rise>
      {items.map((k) => (
        <div key={k.label} className={`kpi ${k.lead ? "lead" : ""}`}>
          <div className="label">{k.label}</div>
          <div className={`value ${k.cls ?? ""}`}>{k.value}</div>
          {k.sub ? <div className="sub">{k.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function Card({ title, meta, more, children, cls = "" }: { title: string; meta?: ReactNode; more?: { href: string; label: string }; children: ReactNode; cls?: string }) {
  return (
    <section className={`card ${cls}`} data-rise>
      <header>
        <h2>{title}</h2>
        {more ? <a className="more" href={more.href}>{more.label}</a> : meta ? <span className="meta">{meta}</span> : null}
      </header>
      {children}
    </section>
  );
}

/** A thin half-ring. `pct` is the fill, 0 to 100; `over` turns it red when a limit is broken. */
export function Gauge({ pct, big, label, left, right, over }: { pct: number; big: string; label: string; left: string; right: string; over?: boolean }) {
  const p = Math.max(0, Math.min(100, pct));
  return (
    <div className="gauge">
      <svg viewBox="0 0 200 110" role="img" aria-label={`${label}: ${big}`}>
        <path d="M 15 100 A 85 85 0 0 1 185 100" pathLength={100} fill="none" stroke="#2a2d30" strokeWidth="9" strokeLinecap="round" />
        <path d="M 15 100 A 85 85 0 0 1 185 100" pathLength={100} fill="none" stroke={over ? "#e5566f" : "#3fb27f"} strokeWidth="9" strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 - p} data-gauge={100 - p} />
      </svg>
      <div className="read"><b>{big}</b><span>{label}</span></div>
      <div className="ends"><span>{left}</span><span>{right}</span></div>
    </div>
  );
}

export function BarList({ rows }: { rows: { name: string; pct: number; value: ReactNode; grey?: boolean }[] }) {
  if (!rows.length) return <div className="empty">Nothing to show yet.</div>;
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.name}>
          <span className="name" title={r.name}>{r.name}</span>
          <span className="track"><span className={`fill ${r.grey ? "grey" : ""}`} data-fill style={{ width: `${Math.max(2, Math.min(100, r.pct))}%` }} /></span>
          <span className="num">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function EquityChart({ history, start }: { history: Snapshot[]; start: number }) {
  const pts = history.filter((h) => h.equity > 0);
  if (pts.length < 2) return <div className="empty">The line appears once the system has taken a few readings.</div>;
  const W = 820, H = 230, L = 62, R = 14, T = 10, B = 26;
  const ys = pts.map((p) => p.equity);
  let lo = Math.min(start, ...ys), hi = Math.max(start, ...ys);
  const span = Math.max(hi - lo, start * 0.002);
  lo -= span * 0.25; hi += span * 0.25;
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.equity).toFixed(1)}`).join(" ");
  const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
  const last = pts[pts.length - 1].equity;
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Portfolio value over time">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#202225" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end">{money(t, 0)}</text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={y(start)} y2={y(start)} stroke="#4a4e54" strokeDasharray="3 4" />
        <path d={path} fill="none" stroke={last >= start ? "#3fb27f" : "#e5566f"} strokeWidth="2" strokeLinejoin="round" />
        <text x={L} y={H - 6}>{istLabel(pts[0].at)}</text>
        <text x={W - R} y={H - 6} textAnchor="end">{istLabel(pts[pts.length - 1].at)}</text>
      </svg>
    </div>
  );
}

export function TradeTable({ trades, share = 1, detail = true, limit }: { trades: Trade[]; share?: number; detail?: boolean; limit?: number }) {
  if (!trades.length) return <div className="empty">No trades yet. The system trades only when a specific news event passes its rules.</div>;
  const rows = [...trades].sort((a, b) => (a.entryAt < b.entryAt ? 1 : -1)).slice(0, limit ?? 9999);
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Stock</th>
            <th>Bought</th>
            {detail ? <th>Why we bought it</th> : null}
            <th className="num">{share === 1 ? "Shares" : "Your shares"}</th>
            <th className="num">In / out</th>
            <th className="num">Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="sym">
                {t.symbol}
                <span className="sub"><span className={`chip ${t.status === "open" ? "live" : ""}`}>{t.status === "open" ? "held" : "sold"}</span></span>
              </td>
              <td>{istLabel(t.entryAt)}</td>
              {detail ? (
                <td className="why">
                  {t.rationale}
                  <span className="sub">
                    <a href={t.news.url} target="_blank" rel="noreferrer">{t.news.headline.slice(0, 110)}</a> · {t.news.source}
                  </span>
                  {t.status === "closed" && t.exitReason ? <span className="sub">Sold: {t.exitReason}. {t.lesson}</span> : null}
                </td>
              ) : null}
              <td className="num">{(t.qty * share).toFixed(share === 1 ? 0 : 2)}</td>
              <td className="num">
                {money(t.entryPrice)}
                {t.exitPrice ? <span className="muted"> → {money(t.exitPrice)}</span> : null}
              </td>
              <td className={`num ${tone(t.pnl ?? 0)}`}>
                {t.status === "closed" ? (
                  <>
                    {signed((t.pnl ?? 0) * share)}
                    <span className="sub">{pctText(t.pnlPct ?? 0)}</span>
                  </>
                ) : (
                  <span className="muted">open{t.pnlPct !== undefined ? ` ${pctText(t.pnlPct)}` : ""}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The pilot's five sessions: what was opened and closed in each, with today marked. */
export function SessionStrip({ trades, today }: { trades: Trade[]; today: string }) {
  const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
  const names = ["Mon 14 Dec", "Tue 15 Dec", "Wed 16 Dec", "Thu 17 Dec", "Fri 18 Dec"];
  return (
    <div className="sessions">
      {days.map((d, i) => {
        const opened = trades.filter((t) => t.entrySession === d).length;
        const closed = trades.filter((t) => t.status === "closed" && t.exitAt && etDate(new Date(t.exitAt)) === d).length;
        return (
          <div key={d} className={`sess ${d === today ? "now" : ""}`}>
            <div className="d">{names[i]}{d === today ? " · today" : ""}</div>
            <div className="n">{d > today ? "–" : opened}</div>
            <div className="l">{d > today ? "not yet" : `bought · ${closed} sold`}</div>
          </div>
        );
      })}
    </div>
  );
}

export function Disclaimer() {
  return <footer className="fine">Practice account with pretend money, run as a learning exercise. Nothing here is investment advice. The 14 families and their shares are illustrative.</footer>;
}
