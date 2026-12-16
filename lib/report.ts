// The evening email to Karthik: what was bought and sold, how earlier trades ended, what the system learned,
// what it cost to run. On a quiet day it still says so, and why.

import { PILOT } from "./config";
import { istLabel } from "./time";
import type { InstructionRecord, LogEntry, Snapshot, SourceStat, Trade } from "./types";

export type ReportInput = {
  now: string;
  since: string;
  trades: Trade[];
  snapshot: Snapshot;
  sources: Record<string, SourceStat>;
  instructions: InstructionRecord[];
  costUsdSince: number;
  costUsdTotal: number;
  log: LogEntry[];
  dashboardUrl: string;
  marketNote: string;
};

const usd = (n: number) => (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => (n >= 0 ? "+" : "") + n.toFixed(2) + "%";

export function buildReport(r: ReportInput): { subject: string; text: string; html: string } {
  const opened = r.trades.filter((t) => t.entryAt >= r.since);
  const closed = r.trades.filter((t) => t.status === "closed" && (t.exitAt ?? "") >= r.since);
  const open = r.trades.filter((t) => t.status === "open");
  const allClosed = r.trades.filter((t) => t.status === "closed");
  const equity = r.snapshot.equity;
  const total = equity - PILOT.startingCash;
  const largest = r.snapshot.positions.reduce((m, p) => Math.max(m, p.marketValue), 0);

  const lines: string[] = [];
  lines.push(`Anchorline pilot: report as of ${istLabel(r.now)}`);
  lines.push("");
  lines.push(`Portfolio: ${usd(equity)} (${pct((total / PILOT.startingCash) * 100)} since the pilot began), cash ${usd(r.snapshot.cash)}.`);
  lines.push(`Completed trades so far: ${allClosed.length} of the ${PILOT.minCompletedTrades} the committee asked for. Open positions: ${open.length}.`);
  lines.push(`Safety check: largest position is ${((largest / equity) * 100).toFixed(1)}% of the portfolio (cap 10%), cash is ${((r.snapshot.cash / equity) * 100).toFixed(1)}% of it.`);
  lines.push("");

  const quiet = opened.length === 0 && closed.length === 0;
  if (quiet) {
    lines.push("Nothing was bought or sold since the last report.");
    const why = [...new Set(r.log.filter((l) => l.at >= r.since && l.kind === "skip").map((l) => l.message))].slice(-3);
    lines.push(r.marketNote ? `Why: ${r.marketNote[0].toUpperCase()}${r.marketNote.slice(1)}` : "Why: no news event was strong enough to justify a trade under the pilot's rules.");
    if (why.length) lines.push(`Ideas the rules turned down: ${why.join("; ")}.`);
    lines.push("");
  }
  if (opened.length) {
    lines.push("BOUGHT");
    for (const t of opened) {
      lines.push(`- ${t.symbol}: ${t.qty} shares at ${usd(t.entryPrice)} (${istLabel(t.entryAt)}). Reason: ${t.rationale}`);
      lines.push(`  News: ${t.news.headline} [${t.news.source}] ${t.news.url}`);
    }
    lines.push("");
  }
  if (closed.length) {
    lines.push("SOLD");
    for (const t of closed) {
      lines.push(`- ${t.symbol}: sold at ${usd(t.exitPrice ?? 0)}, ${usd(t.pnl ?? 0)} (${pct(t.pnlPct ?? 0)}). Exit: ${t.exitReason}. ${t.lesson ?? ""}`);
    }
    lines.push("");
  }
  if (open.length) {
    lines.push("STILL HELD");
    for (const t of open) {
      const p = r.snapshot.positions.find((x) => x.symbol === t.symbol);
      lines.push(`- ${t.symbol}: ${t.qty} shares from ${usd(t.entryPrice)}${p ? `, now ${usd(p.price)} (${pct(p.unrealizedPlPct)})` : ""}. ${t.news.headline}`);
    }
    lines.push("");
  }

  const srcLines = Object.entries(r.sources).map(([k, v]) => `- ${k}: trust ${v.weight.toFixed(2)} after ${v.trades} closed trade(s), ${v.wins} won, ${v.losses} lost`);
  lines.push("WHAT THE SYSTEM HAS LEARNED");
  lines.push(...(srcLines.length ? srcLines : ["- No trades have closed yet, so every source is still at its starting trust of 1.00."]));
  lines.push("");

  const newInstr = r.instructions.filter((i) => i.receivedAt >= r.since && i.applied);
  if (newInstr.length) {
    lines.push("CHANGES YOU SENT");
    for (const i of newInstr) lines.push(`- ${istLabel(i.receivedAt)}: ${i.summary}`);
    lines.push("");
  }
  lines.push(`Running cost: ${usd(r.costUsdSince)} of AI usage since the last report, ${usd(r.costUsdTotal)} in total (estimate).`);
  lines.push(`Dashboard: ${r.dashboardUrl}`);
  lines.push("");
  lines.push("This is a practice account with pretend money. Nothing here is investment advice.");

  const text = lines.join("\n");
  const subject = quiet
    ? `Anchorline pilot: no trades, portfolio ${usd(equity)}`
    : `Anchorline pilot: ${opened.length} bought, ${closed.length} sold, portfolio ${usd(equity)}`;
  const html = `<div style="font:14px/1.5 Arial,sans-serif;color:#111;max-width:680px"><pre style="font:14px/1.5 Arial,sans-serif;white-space:pre-wrap">${esc(text)}</pre></div>`;
  return { subject, text, html };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
