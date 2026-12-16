// The pilot's hard rules, as plain functions. The model proposes; this file decides what is allowed.

import type { Effective } from "./config";

export type PortfolioView = {
  equity: number;
  cash: number;
  openSymbols: string[];
  openCount: number;
  newTradesToday: number;
  marketValueBySymbol: Record<string, number>;
};

export type EntryCheck = { ok: true; qty: number; notional: number } | { ok: false; reason: string };

/** Size a new long position and check it against every rule. */
export function checkEntry(
  e: Effective,
  p: PortfolioView,
  c: { symbol: string; price: number; confidence: number; sourceWeight: number },
): EntryCheck {
  const sym = c.symbol.toUpperCase();
  // Inputs come from an AI and from the broker: refuse anything that is not a real number rather than size it.
  if (!Number.isFinite(c.confidence)) return { ok: false, reason: "confidence missing or not a number" };
  if (!Number.isFinite(c.price) || c.price <= 0) return { ok: false, reason: "price missing or not a number" };
  if (!Number.isFinite(c.sourceWeight)) return { ok: false, reason: "source trust missing or not a number" };
  if (!(p.equity > 0) || !Number.isFinite(p.cash)) return { ok: false, reason: "portfolio value unknown" };
  if (e.paused) return { ok: false, reason: "trading is paused by instruction" };
  if (e.blockSymbols.includes(sym)) return { ok: false, reason: `${sym} is blocked by instruction` };
  if (e.onlySymbols.length && !e.onlySymbols.includes(sym)) return { ok: false, reason: `${sym} is outside the allowed list` };
  if (p.openSymbols.includes(sym)) return { ok: false, reason: `already holding ${sym}` };
  if (p.openCount >= e.maxOpenPositions) return { ok: false, reason: "too many open positions" };
  if (p.newTradesToday >= e.maxNewTradesPerDay) return { ok: false, reason: "daily new-trade limit reached" };
  if (c.confidence < e.minConfidence) return { ok: false, reason: `confidence ${c.confidence.toFixed(2)} below ${e.minConfidence}` };
  if (!(c.price >= e.minPrice)) return { ok: false, reason: `price below $${e.minPrice}` };
  if (c.sourceWeight < 0.3) return { ok: false, reason: "source no longer trusted" };

  // Position size: target % of equity, nudged by confidence and by how much we trust the source, never above the cap.
  const scale = Math.min(1.25, Math.max(0.5, c.confidence * Math.min(1.4, c.sourceWeight) * 1.2));
  const pct = Math.min(e.maxPositionPct * 0.95, e.targetPositionPct * scale);
  let notional = p.equity * pct;

  // Never dip into the cash reserve.
  const spendable = p.cash - p.equity * e.cashReservePct;
  if (spendable <= 0) return { ok: false, reason: "cash reserve would be breached" };
  notional = Math.min(notional, spendable);

  const qty = Math.floor(notional / c.price);
  if (qty < 1) return { ok: false, reason: "not enough room for one share" };
  const cost = qty * c.price;
  // Final guard: the position must stay under the cap even if it opens a little worse than the quote.
  if (cost > p.equity * e.maxPositionPct * 0.98) {
    const q2 = Math.floor((p.equity * e.maxPositionPct * 0.98) / c.price);
    if (q2 < 1) return { ok: false, reason: "one share exceeds the position cap" };
    return { ok: true, qty: q2, notional: q2 * c.price };
  }
  return { ok: true, qty, notional: cost };
}

/** Number of completed trading sessions between the entry session and now (entry day = 0). */
export function sessionsHeld(entrySession: string, sessionDates: string[], today: string): number {
  return sessionDates.filter((d) => d > entrySession && d <= today).length;
}

/**
 * Must this position be sold now to respect "sold within N trading days"?
 * With N=3 the entry session is day 0 and the position has to be gone by the close of day 2. We start the
 * exit inside the last window of day N-1, and sell straight away if we somehow slipped past it.
 */
export function mustExitForTime(
  e: Effective,
  held: number,
  minutesToClose: number,
  marketOpen: boolean,
): { exit: boolean; reason: string } {
  const lastDay = e.maxHoldSessions - 1;
  if (!marketOpen) return { exit: false, reason: "" };
  if (held > lastDay) return { exit: true, reason: "past the hold limit, selling at once" };
  if (held === lastDay && minutesToClose <= e.exitWindowMinutes) return { exit: true, reason: "final allowed session, closing before the bell" };
  return { exit: false, reason: "" };
}

/** Whole-account check used by the report: nothing over the cap, cash above zero. */
export function breaches(e: Effective, equity: number, cash: number, mv: Record<string, number>): string[] {
  const out: string[] = [];
  for (const [s, v] of Object.entries(mv)) if (v > equity * e.maxPositionPct) out.push(`${s} is ${((v / equity) * 100).toFixed(1)}% of the portfolio`);
  if (cash < 0) out.push("cash is negative");
  return out;
}
