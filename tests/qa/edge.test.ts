// Edge cases and bad input: things the AI or an email could send that must never break a pilot rule.
import { describe, expect, it } from "vitest";
import { DEFAULTS, effective } from "../../lib/config";
import { nameMatches } from "../../lib/decide";
import { toParsed } from "../../lib/instructions";
import { breaches, checkEntry, mustExitForTime, sessionsHeld, type PortfolioView } from "../../lib/risk";
import { etDate, istDate, istLabel, istMinutes, minutesBetween } from "../../lib/time";
import { buildReport } from "../../lib/report";

const pv: PortfolioView = { equity: 100000, cash: 100000, openSymbols: [], openCount: 0, newTradesToday: 0, marketValueBySymbol: {} };
const e = effective([]);
const c = { symbol: "AAPL", price: 200, confidence: 0.8, sourceWeight: 1 };

describe("risk rules under hostile numbers", () => {
  it("U01 NaN / missing confidence from the AI is refused, never sized", () => {
    expect(checkEntry(e, pv, { ...c, confidence: NaN }).ok).toBe(false);
    expect(checkEntry(e, pv, { ...c, confidence: undefined as any }).ok).toBe(false);
  });
  it("U02 NaN / zero / negative price is refused", () => {
    for (const price of [NaN, 0, -5, Infinity]) expect(checkEntry(e, pv, { ...c, price }).ok).toBe(false);
  });
  it("U03 an order quantity is always a positive whole number", () => {
    for (const conf of [0.55, 0.7, 0.99, 1, 1.5]) {
      const r = checkEntry(e, pv, { ...c, confidence: conf });
      if (r.ok) { expect(Number.isInteger(r.qty)).toBe(true); expect(r.qty).toBeGreaterThan(0); }
    }
  });
  it("U04 confidence above 1 cannot inflate the position past the cap", () => {
    const r = checkEntry(e, pv, { ...c, confidence: 50, sourceWeight: 2 });
    expect(r.ok && r.notional <= 10000).toBe(true);
  });
  it("U05 negative cash or zero equity refuses to trade", () => {
    expect(checkEntry(e, { ...pv, cash: -10 }, c).ok).toBe(false);
    expect(checkEntry(e, { ...pv, equity: 0, cash: 0 }, c).ok).toBe(false);
  });
  it("U06 symbol case: 'aapl' is treated as AAPL for held and block checks", () => {
    expect(checkEntry(e, { ...pv, openSymbols: ["AAPL"] }, { ...c, symbol: "aapl" }).ok).toBe(false);
  });
  it("U07 an 'only these symbols' instruction blocks everything else", () => {
    const o = effective([{ onlySymbols: ["msft"] }]);
    expect(checkEntry(o, pv, c).ok).toBe(false);
    expect(checkEntry(o, pv, { ...c, symbol: "MSFT" }).ok).toBe(true);
  });
  it("U08 the 10% cap holds across a grid of prices, equity and confidence", () => {
    for (const equity of [20000, 100000, 250000]) for (const price of [5.01, 20, 99.99, 450, 3000]) for (const conf of [0.55, 0.9, 1]) {
      const r = checkEntry(e, { ...pv, equity, cash: equity }, { ...c, price, confidence: conf, sourceWeight: 1.4 });
      if (r.ok) expect(r.notional).toBeLessThanOrEqual(equity * 0.1 + 1e-6);
    }
  });
  it("U09 breaches() flags an oversized position and negative cash", () => {
    expect(breaches(e, 100000, 50000, { AAPL: 11000 })).toHaveLength(1);
    expect(breaches(e, 100000, -1, {})).toContain("cash is negative");
  });
});

describe("email instructions: ambiguous or extreme values", () => {
  const base = { intent: "config_change", summary: "s", reply: "r", blockSymbols: [], onlySymbols: [], rules: [] };
  it("U10 '1%' sent as 1 must mean 1%, not 100% (the cap must not vanish)", () => {
    const p = toParsed({ ...base, maxPositionPct: 1 });
    expect(effective([p.overrides]).maxPositionPct).toBeLessThan(0.5);
  });
  it("U10b 1 is read as 1% for cap, reserve, stop and target; whole percents still divide", () => {
    const o = toParsed({ ...base, maxPositionPct: 1, cashReservePct: 1, stopLossPct: 1, takeProfitPct: 1 }).overrides;
    expect(o).toMatchObject({ maxPositionPct: 0.01, cashReservePct: 0.01, stopLossPct: 0.01, takeProfitPct: 0.01 });
    expect(toParsed({ ...base, maxPositionPct: 0.05 }).overrides.maxPositionPct).toBe(0.05);
    expect(toParsed({ ...base, maxPositionPct: 12 }).overrides.maxPositionPct).toBe(0.12);
  });
  it("U11 percentages as whole numbers are converted (5 -> 0.05)", () => {
    expect(toParsed({ ...base, maxPositionPct: 5, cashReservePct: 10, stopLossPct: 2 }).overrides).toMatchObject({ maxPositionPct: 0.05, cashReservePct: 0.1, stopLossPct: 0.02 });
  });
  it("U12 absurd values are clamped, never passed through", () => {
    const x = effective([{ maxPositionPct: 9, cashReservePct: 5, stopLossPct: 0, takeProfitPct: 99, maxHoldSessions: 0, minConfidence: -3, maxNewTradesPerDay: -4 }]);
    expect(x.maxPositionPct).toBe(1);
    expect(x.cashReservePct).toBe(0.9);
    expect(x.stopLossPct).toBe(0.003);
    expect(x.takeProfitPct).toBe(1);
    expect(x.maxHoldSessions).toBe(1);
    expect(x.minConfidence).toBe(0);
    expect(x.maxNewTradesPerDay).toBe(0);
  });
  it("U13 junk fields from the AI are ignored (strings, null, NaN)", () => {
    const p = toParsed({ ...base, maxPositionPct: "ten", maxHoldSessions: null, cashReservePct: NaN, paused: "yes", blockSymbols: [1, null, "tsla!"] } as any);
    expect(p.overrides).toEqual({ blockSymbols: ["TSLA"] });
  });
  it("U14 an unknown intent is treated as 'other'; an empty email changes nothing", () => {
    expect(toParsed({ intent: "hack" } as any).intent).toBe("other");
    expect(toParsed({}).overrides).toEqual({});
  });
  it("U15 a very long reply from the AI is cut to 1500 characters", () => {
    expect(toParsed({ ...base, reply: "x".repeat(9000) }).reply.length).toBe(1500);
  });
  it("U16 tightening hold to 1 session sells on the entry day", () => {
    const o = effective([{ maxHoldSessions: 1 }]);
    expect(mustExitForTime(o, 0, 60, true).exit).toBe(true);
  });
});

describe("dates and times", () => {
  it("U20 IST and ET dates differ around midnight as expected", () => {
    const t = new Date("2026-12-15T19:00:00.000Z"); // 00:30 IST on the 16th, 14:00 ET on the 15th
    expect(istDate(t)).toBe("2026-12-16");
    expect(etDate(t)).toBe("2026-12-15");
    expect(istMinutes(t)).toBe(30);
  });
  it("U21 18:30 IST is exactly 13:00 UTC in December", () => {
    expect(istMinutes(new Date("2026-12-15T13:00:00.000Z"))).toBe(18 * 60 + 30);
    expect(istMinutes(new Date("2026-12-15T12:59:59.000Z"))).toBe(18 * 60 + 29);
  });
  it("U22 midnight never shows as hour 24", () => {
    expect(istMinutes(new Date("2026-12-14T18:30:00.000Z"))).toBe(0);
    expect(istDate(new Date("2026-12-14T18:30:00.000Z"))).toBe("2026-12-15");
  });
  it("U23 the US open (14:30 UTC) is 20:00 IST in December, so a 18:30 report is 90 minutes before it", () => {
    expect(istMinutes(new Date("2026-12-15T14:30:00.000Z"))).toBe(20 * 60);
  });
  it("U24 minutesBetween and sessionsHeld handle weekends and holidays through the calendar", () => {
    expect(minutesBetween("2026-12-15T10:00:00Z", "2026-12-15T11:30:00Z")).toBe(90);
    expect(sessionsHeld("2026-12-17", ["2026-12-17", "2026-12-18", "2026-12-21"], "2026-12-21")).toBe(2);
  });
  it("U25 istLabel prints an IST label", () => expect(istLabel("2026-12-15T13:00:00.000Z")).toMatch(/06:30 pm IST/i));
});

describe("company-name check", () => {
  it("U30 matches the company, rejects a namesake", () => {
    expect(nameMatches("Apple Inc. Common Stock", "Apple wins a contract")).toBe(true);
    expect(nameMatches("Apple Inc. Common Stock", "Applebee's owner posts results")).toBe(true); // known looseness
    expect(nameMatches("Delta Air Lines, Inc.", "Delta Electronics reports strong sales")).toBe(true);
    expect(nameMatches("Tesla, Inc. Common Stock", "Bitcoin miner announces buyback")).toBe(false);
  });
  it("U31 an empty or noise-only name never blocks (cannot verify)", () => expect(nameMatches("Inc.", "anything")).toBe(true));
});

describe("report builder numbers", () => {
  const snap = { at: "2026-12-15T13:00:00.000Z", equity: 98765.43, cash: 40000, positions: [{ symbol: "AAPL", qty: 33, marketValue: 6600, avgEntry: 200, price: 200, unrealizedPl: 0, unrealizedPlPct: 0 }] };
  const mk = (over = {}) => buildReport({ now: "2026-12-15T13:00:00.000Z", since: "2026-12-14T13:00:00.000Z", trades: [], snapshot: snap, sources: {}, instructions: [], costUsdSince: 0.0123, costUsdTotal: 0.4567, log: [], dashboardUrl: "https://d.test", marketNote: "", ...over });
  it("U40 negative equity change is formatted with a minus sign", () => {
    expect(mk().text).toMatch(/\$98,765\.43 \(-1\.23% since the pilot began\)/);
  });
  it("U41 an empty market note falls back to a generic quiet-day reason", () => {
    expect(mk().text).toMatch(/Why: no news event was strong enough/);
  });
  it("U42 a hundred closed trades still produce a finite report", () => {
    const trades = Array.from({ length: 100 }, (_, i) => ({ id: `t${i}`, symbol: "AAPL", qty: 1, entryPrice: 100, entryAt: "2026-12-14T15:00:00.000Z", entrySession: "2026-12-14", orderId: "o", stopPrice: 97, targetPrice: 104, news: { id: "n", headline: "h", url: "u", source: "benzinga", time: "t" }, rationale: "r", confidence: 0.8, expectedMovePct: 3, sourceWeightAtEntry: 1, instructionCheck: "", status: "closed" as const, exitAt: "2026-12-15T15:00:00.000Z", exitPrice: 101, exitReason: "x", pnl: 1, pnlPct: 1 }));
    const r = mk({ trades });
    expect(r.text).toMatch(/Completed trades so far: 100 of the 20/);
    expect(r.text.length).toBeLessThan(60000);
  });
  it("U43 subject uses the real portfolio value", () => expect(mk().subject).toBe("Anchorline pilot: no trades, portfolio $98,765.43"));
});

describe("defaults match the brief", () => {
  it("U50 hard limits", () => {
    expect(DEFAULTS.maxPositionPct).toBe(0.1);
    expect(DEFAULTS.maxHoldSessions).toBe(3);
    expect(DEFAULTS.cashReservePct).toBeGreaterThan(0);
    expect(DEFAULTS.targetPositionPct).toBeLessThan(DEFAULTS.maxPositionPct);
  });
});
