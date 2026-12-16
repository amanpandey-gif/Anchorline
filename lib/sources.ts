// Learning which sources to trust. After every closed trade the news source that triggered it is scored:
// a win raises its weight, a loss lowers it, bigger moves count for more. The weight then drives both
// position size (lib/risk.ts) and what the decision model is told about each source.

import type { SourceStat, Trade } from "./types";

export const START_WEIGHT = 1;
const MIN_W = 0.2;
const MAX_W = 2;
const LEARN = 0.3;

export function blank(): SourceStat {
  return { weight: START_WEIGHT, wins: 0, losses: 0, totalPnlPct: 0, trades: 0 };
}

export function updateSource(prev: SourceStat | undefined, pnlPct: number): SourceStat {
  const s = { ...(prev ?? blank()) };
  s.trades += 1;
  s.totalPnlPct += pnlPct;
  if (pnlPct > 0) s.wins += 1;
  else if (pnlPct < 0) s.losses += 1;
  // pnlPct is in percent. A 3% move counts as a full step; flat trades barely move the weight.
  const step = Math.max(-1, Math.min(1, pnlPct / 3));
  s.weight = Math.min(MAX_W, Math.max(MIN_W, +(s.weight + LEARN * step).toFixed(3)));
  return s;
}

export function lessonFor(t: Trade, before: number, after: number): string {
  const dir = (t.pnlPct ?? 0) > 0 ? "worked" : (t.pnlPct ?? 0) < 0 ? "did not work" : "went nowhere";
  const move = after > before ? "raised" : after < before ? "lowered" : "kept";
  return `A ${t.news.source} headline ${dir} (${(t.pnlPct ?? 0).toFixed(2)}%). Trust in ${t.news.source} ${move} from ${before.toFixed(2)} to ${after.toFixed(2)}.`;
}

export function weightOf(all: Record<string, SourceStat>, source: string): number {
  return all[source]?.weight ?? START_WEIGHT;
}
