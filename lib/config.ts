import type { Overrides } from "./types";

// The pilot's conditions, straight from the brief. Karthik's emails can change them (see Overrides).
export const PILOT = {
  name: "Anchorline Capital news-driven pilot",
  startingCash: 100000,
  firstSessionET: "2026-12-14",
  lastSessionET: "2026-12-18",
  minCompletedTrades: 20,
};

export const DEFAULTS = {
  maxPositionPct: 0.1, // hard cap from the brief
  targetPositionPct: 0.07, // we size below the cap so a winner cannot drift over it
  maxHoldSessions: 3, // "sold within three trading days"
  cashReservePct: 0.05, // never run out of cash
  maxOpenPositions: 15,
  maxNewTradesPerDay: 10,
  minConfidence: 0.55,
  stopLossPct: 0.025,
  takeProfitPct: 0.04,
  minPrice: 5,
  maxNewPerTick: 3,
  // exits: leave the exit window at the end of the final allowed session
  exitWindowMinutes: 75,
  lastEntryMinutesBeforeClose: 45,
};

export type Effective = typeof DEFAULTS & {
  paused: boolean;
  blockSymbols: string[];
  onlySymbols: string[];
  rules: string[];
};

export function effective(overrides: Overrides[]): Effective {
  const e: Effective = { ...DEFAULTS, paused: false, blockSymbols: [], onlySymbols: [], rules: [] };
  for (const o of overrides) {
    if (o.paused !== undefined) e.paused = o.paused;
    if (o.maxPositionPct !== undefined) e.maxPositionPct = clamp(o.maxPositionPct, 0.005, 1);
    if (o.maxHoldSessions !== undefined) e.maxHoldSessions = Math.max(1, Math.round(o.maxHoldSessions));
    if (o.cashReservePct !== undefined) e.cashReservePct = clamp(o.cashReservePct, 0, 0.9);
    if (o.maxOpenPositions !== undefined) e.maxOpenPositions = Math.max(1, Math.round(o.maxOpenPositions));
    if (o.maxNewTradesPerDay !== undefined) e.maxNewTradesPerDay = Math.max(0, Math.round(o.maxNewTradesPerDay));
    if (o.minConfidence !== undefined) e.minConfidence = clamp(o.minConfidence, 0, 1);
    if (o.stopLossPct !== undefined) e.stopLossPct = clamp(o.stopLossPct, 0.003, 0.5);
    if (o.takeProfitPct !== undefined) e.takeProfitPct = clamp(o.takeProfitPct, 0.003, 1);
    if (o.blockSymbols) e.blockSymbols = [...new Set([...e.blockSymbols, ...o.blockSymbols.map((s) => s.toUpperCase())])];
    if (o.onlySymbols && o.onlySymbols.length) e.onlySymbols = o.onlySymbols.map((s) => s.toUpperCase());
    if (o.rules) e.rules = [...e.rules, ...o.rules.filter(Boolean)];
  }
  // Keep the sizing target under whatever the cap is now.
  e.targetPositionPct = Math.min(DEFAULTS.targetPositionPct, e.maxPositionPct * 0.7);
  return e;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

// ---- Illustrative client families (the brief gives no figures, so these are representative) ----
// Shares add up to 100%, so each family owns that share of the $100,000 pilot pot.
export const FAMILIES: { id: string; name: string; sharePct: number }[] = [
  { id: "f01", name: "Raman family", sharePct: 12.0 },
  { id: "f02", name: "Subramanian family", sharePct: 10.5 },
  { id: "f03", name: "Krishnan family", sharePct: 9.5 },
  { id: "f04", name: "Venkatesh family", sharePct: 8.5 },
  { id: "f05", name: "Narayanan family", sharePct: 8.0 },
  { id: "f06", name: "Palanisamy family", sharePct: 7.5 },
  { id: "f07", name: "Gounder family", sharePct: 7.0 },
  { id: "f08", name: "Mohan family", sharePct: 6.5 },
  { id: "f09", name: "Sundaram family", sharePct: 6.0 },
  { id: "f10", name: "Chandran family", sharePct: 5.5 },
  { id: "f11", name: "Ramaswamy family", sharePct: 5.0 },
  { id: "f12", name: "Thangavel family", sharePct: 4.5 },
  { id: "f13", name: "Balasubramanian family", sharePct: 5.0 },
  { id: "f14", name: "Anand family", sharePct: 4.5 },
];
