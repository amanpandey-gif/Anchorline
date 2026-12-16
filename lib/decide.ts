// The decision step: Gemini reads the fresh news and proposes trades. It only proposes. lib/risk.ts and the
// engine decide what is actually allowed, so a bad answer from the model can never break a pilot rule.

import { alpaca } from "./alpaca";
import type { Effective } from "./config";
import { askJson } from "./gemini";
import type { NewsItem, SourceStat, Trade } from "./types";

export type Candidate = NewsItem & { symbol: string; company: string; price: number; dayChangePct: number; sourceWeight: number };

export type Decision = {
  entries: { newsId: string; symbol: string; confidence: number; expectedMovePct: number; rationale: string; instructionCheck: string }[];
  exits: { symbol: string; reason: string }[];
  notes: string;
};

const SCHEMA = {
  type: "object",
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        properties: {
          newsId: { type: "string" },
          symbol: { type: "string" },
          confidence: { type: "number" },
          expectedMovePct: { type: "number" },
          rationale: { type: "string" },
          instructionCheck: { type: "string" },
        },
        required: ["newsId", "symbol", "confidence", "expectedMovePct", "rationale", "instructionCheck"],
      },
    },
    exits: {
      type: "array",
      items: { type: "object", properties: { symbol: { type: "string" }, reason: { type: "string" } }, required: ["symbol", "reason"] },
    },
    notes: { type: "string" },
  },
  required: ["entries", "exits", "notes"],
};

const SYSTEM = `You are the news analyst inside an autonomous paper-trading system for Anchorline Capital, a family office that manages the savings of 14 families. Nobody reviews your picks before they trade, so be disciplined.

How the pilot works:
- Long-only, US stocks, a $100,000 practice account. Every position must be opened because of ONE specific, fresh news event or filing, and is sold within about three trading days.
- A separate risk engine sizes positions, enforces the caps and places the orders. You only choose which events deserve a trade and say why.
- The pilot needs at least 20 completed trades in five sessions, so act on clear catalysts rather than waiting for perfection. But skip noise.

What deserves a buy: earnings or guidance clearly above expectations, a meaningful analyst upgrade, a big contract or partnership, regulatory approval, a buyback or takeover interest, a material product or customer win, a positive 8-K (agreements, strong results, executive wins) that is plainly good news.
Skip: price-target nudges without a rating change, "maintains rating", lists of stocks to watch, rumours, stale items, events that are plainly priced in (a stock already up more than 8% today), bad news (we do not short), and any item where the company named in the headline is not the company shown for that symbol (the same ticker can belong to a different company abroad).

Confidence is your honest probability (0 to 1) that the stock moves up over the next one to three sessions because of this event. Use 0.55 to 0.9; do not inflate it. The rationale must name the specific event in two or three plain sentences that a client could read.
Exits: only for stocks we already hold, when fresh news in the batch is clearly bad for them.
Follow every standing instruction from the client exactly. In instructionCheck say in one short sentence how the trade fits those instructions (or "no special instructions").
It is fine to return no entries at all. notes is one sentence on what you saw.`;

export async function resolveAssets(symbols: string[], cache: Record<string, { name: string; ok: boolean }>): Promise<void> {
  const fresh = [...new Set(symbols)].filter((s) => !(s in cache));
  await Promise.all(
    fresh.map(async (s) => {
      try {
        const a = (await alpaca.asset(s)) as { tradable: boolean; status: string; exchange: string; name?: string };
        const okExchange = ["NYSE", "NASDAQ", "ARCA", "AMEX", "BATS"].includes(a.exchange);
        cache[s] = { name: a.name ?? s, ok: a.tradable && a.status === "active" && okExchange };
      } catch {
        cache[s] = { name: s, ok: false };
      }
    }),
  );
}

const NOISE = /\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|class [a-c]|common stock|ordinary shares|ads|american depositary|the|new|trust|etf|fund)\b/g;

/** Rough check that the headline is about the company that owns this US ticker. */
export function nameMatches(companyName: string, text: string): boolean {
  const words = companyName
    .toLowerCase()
    .replace(/[.,'&()-]/g, " ")
    .replace(NOISE, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (!words.length) return true;
  const hay = text.toLowerCase();
  return hay.includes(words[0]) || (words[1] ? hay.includes(words[1]) : false);
}

export async function decide(a: {
  now: string;
  eff: Effective;
  candidates: Candidate[];
  held: Trade[];
  weights: Record<string, SourceStat>;
  lessons: string[];
  equity: number;
}): Promise<Decision> {
  const held = a.held.map((t) => `${t.symbol}: bought on "${t.news.headline.slice(0, 90)}" (now ${t.pnlPct ?? 0}% )`).join("\n") || "none";
  const trust = Object.entries(a.weights)
    .map(([k, v]) => `${k}: trust ${v.weight.toFixed(2)} (${v.wins} wins, ${v.losses} losses)`)
    .join("\n") || "no track record yet, all sources start at trust 1.00";
  const items = a.candidates
    .map(
      (c) =>
        `id=${c.id} | ${c.time.slice(11, 16)}Z | source=${c.source} (trust ${c.sourceWeight.toFixed(2)}) | symbol=${c.symbol} (${c.company}) | price $${c.price.toFixed(2)}, ${c.dayChangePct >= 0 ? "+" : ""}${c.dayChangePct.toFixed(1)}% today\n  ${c.headline}${c.summary ? "\n  " + c.summary.slice(0, 300) : ""}`,
    )
    .join("\n\n");
  const rules = a.eff.rules.length ? a.eff.rules.map((r, i) => `${i + 1}. ${r}`).join("\n") : "none";
  const prompt = `Now: ${a.now}
Portfolio equity: $${a.equity.toFixed(0)}. Stop-loss ${(a.eff.stopLossPct * 100).toFixed(1)}%, take-profit ${(a.eff.takeProfitPct * 100).toFixed(1)}%, max position ${(a.eff.maxPositionPct * 100).toFixed(0)}% of the portfolio.
Standing instructions from the client (follow exactly):
${rules}
${a.eff.blockSymbols.length ? "Blocked symbols: " + a.eff.blockSymbols.join(", ") : ""}

Open positions:
${held}

Source track record (learned from closed trades):
${trust}

Recent lessons:
${a.lessons.slice(-6).join("\n") || "none yet"}

Fresh news and filings to judge (newest first):
${items || "(nothing new)"}`;
  const d = await askJson<Decision>({ system: SYSTEM, prompt, schema: SCHEMA, purpose: "decide", maxOutputTokens: 6000 });
  return { entries: d.entries ?? [], exits: d.exits ?? [], notes: d.notes ?? "" };
}
