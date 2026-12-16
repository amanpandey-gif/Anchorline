// Everything the dashboards need, loaded in one place.

import { alpaca, num } from "./alpaca";
import { FAMILIES, PILOT } from "./config";
import * as store from "./store";
import { etDate } from "./time";
import type { InstructionRecord, LogEntry, Snapshot, SourceStat, Trade } from "./types";
import { totalCost } from "./engine";

export type View = {
  snapshot: Snapshot;
  live: boolean;
  history: Snapshot[];
  trades: Trade[];
  sources: Record<string, SourceStat>;
  instructions: InstructionRecord[];
  log: LogEntry[];
  costByDay: { day: string; usd: number; calls: number }[];
  costTotal: number;
  lastTick: { at: string; marketOpen?: boolean; errors: string[] } | null;
  storage: string;
};

export async function loadView(): Promise<View> {
  const [trades, sources, instructions, history, log, lastTick] = await Promise.all([
    store.trades.all(),
    store.sources.all(),
    store.instructions.all(),
    store.history.all(),
    store.getJson<LogEntry[]>("log", []),
    store.getJson<{ at: string; marketOpen?: boolean; errors: string[] } | null>("last-tick", null),
  ]);

  let snapshot = await store.getJson<Snapshot>("snapshot", { at: "", equity: PILOT.startingCash, cash: PILOT.startingCash, positions: [] });
  let live = false;
  try {
    const [a, ps] = await Promise.all([alpaca.account(), alpaca.positions()]);
    snapshot = {
      at: new Date().toISOString(),
      equity: num(a.equity),
      cash: num(a.cash),
      positions: ps.map((p) => ({
        symbol: p.symbol,
        qty: num(p.qty),
        marketValue: num(p.market_value),
        avgEntry: num(p.avg_entry_price),
        price: num(p.current_price),
        unrealizedPl: num(p.unrealized_pl),
        unrealizedPlPct: num(p.unrealized_plpc) * 100,
      })),
    };
    live = true;
  } catch {
    /* fall back to the last stored snapshot */
  }

  const costByDay: View["costByDay"] = [];
  const today = etDate();
  for (let d = new Date("2026-12-14T12:00:00Z"); etDate(d) <= today; d = new Date(d.getTime() + 86400000)) {
    const day = etDate(d);
    const h = await store.hgetall(`cost:${day}`).catch(() => ({}) as Record<string, number>);
    costByDay.push({ day, usd: h.usd ?? 0, calls: h.calls ?? 0 });
  }
  const costTotal = await totalCost().catch(() => costByDay.reduce((s, c) => s + c.usd, 0));
  return { snapshot, live, history, trades, sources, instructions, log, costByDay, costTotal, lastTick, storage: store.storageKind() };
}

export const money = (n: number, dp = 2) => (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const signed = (n: number, dp = 2) => (n >= 0 ? "+" : "-") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const pctText = (n: number) => (n >= 0 ? "+" : "") + n.toFixed(2) + "%";

export function family(id: string) {
  return FAMILIES.find((f) => f.id === id);
}

export function stats(v: View) {
  const closed = v.trades.filter((t) => t.status === "closed");
  const wins = closed.filter((t) => (t.pnl ?? 0) > 0).length;
  const realised = closed.reduce((s, t) => s + (t.pnl ?? 0), 0);
  const totalPl = v.snapshot.equity - PILOT.startingCash;
  return {
    closedCount: closed.length,
    openCount: v.trades.filter((t) => t.status === "open").length,
    wins,
    losses: closed.filter((t) => (t.pnl ?? 0) < 0).length,
    winRate: closed.length ? (wins / closed.length) * 100 : 0,
    realised,
    totalPl,
    totalPlPct: (totalPl / PILOT.startingCash) * 100,
    largestPositionPct: v.snapshot.equity ? (Math.max(0, ...v.snapshot.positions.map((p) => p.marketValue)) / v.snapshot.equity) * 100 : 0,
    cashPct: v.snapshot.equity ? (v.snapshot.cash / v.snapshot.equity) * 100 : 100,
  };
}

/** Learned sources, plus the sources behind trades that are still open (they start at the default trust). */
export function withOpenSources(v: View): [string, SourceStat][] {
  const all: Record<string, SourceStat> = { ...v.sources };
  for (const t of v.trades) if (t.status === "open" && !all[t.news.source]) all[t.news.source] = { weight: 1, wins: 0, losses: 0, totalPnlPct: 0, trades: 0 };
  return Object.entries(all).sort((a, b) => b[1].weight - a[1].weight);
}
