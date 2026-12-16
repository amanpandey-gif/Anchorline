import { describe, expect, it } from "vitest";
import { effective } from "../lib/config";
import { checkEntry, mustExitForTime, sessionsHeld, type PortfolioView } from "../lib/risk";
import { START_WEIGHT, updateSource } from "../lib/sources";

const base: PortfolioView = { equity: 100000, cash: 100000, openSymbols: [], openCount: 0, newTradesToday: 0, marketValueBySymbol: {} };
const e = effective([]);
const cand = { symbol: "AAPL", price: 200, confidence: 0.8, sourceWeight: 1 };

describe("entry rules", () => {
  it("sizes a normal trade below the 10% cap", () => {
    const r = checkEntry(e, base, cand);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notional).toBeLessThanOrEqual(10000);
  });
  it("never goes over the cap even with max confidence and trust", () => {
    const r = checkEntry(e, base, { ...cand, confidence: 1, sourceWeight: 2, price: 7 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notional).toBeLessThanOrEqual(10000);
  });
  it("keeps the cash reserve", () => {
    const r = checkEntry(e, { ...base, cash: 5000 }, cand);
    expect(r.ok).toBe(false);
  });
  it("spends only what is above the reserve", () => {
    const r = checkEntry(e, { ...base, cash: 9000 }, cand);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notional).toBeLessThanOrEqual(4000);
  });
  it("refuses a second position in the same stock", () => {
    expect(checkEntry(e, { ...base, openSymbols: ["AAPL"], openCount: 1 }, cand).ok).toBe(false);
  });
  it("refuses low confidence, penny stocks and distrusted sources", () => {
    expect(checkEntry(e, base, { ...cand, confidence: 0.3 }).ok).toBe(false);
    expect(checkEntry(e, base, { ...cand, price: 2 }).ok).toBe(false);
    expect(checkEntry(e, base, { ...cand, sourceWeight: 0.2 }).ok).toBe(false);
  });
  it("respects the daily trade limit and open-position limit", () => {
    expect(checkEntry(e, { ...base, newTradesToday: e.maxNewTradesPerDay }, cand).ok).toBe(false);
    expect(checkEntry(e, { ...base, openCount: e.maxOpenPositions }, cand).ok).toBe(false);
  });
  it("follows instructions: pause, block list, tighter cap", () => {
    expect(checkEntry(effective([{ paused: true }]), base, cand).ok).toBe(false);
    expect(checkEntry(effective([{ blockSymbols: ["aapl"] }]), base, cand).ok).toBe(false);
    const tight = effective([{ maxPositionPct: 0.03 }]);
    const r = checkEntry(tight, base, cand);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notional).toBeLessThanOrEqual(3000);
  });
  it("one expensive share over the cap is refused", () => {
    expect(checkEntry(e, base, { ...cand, price: 15000 }).ok).toBe(false);
  });
});

describe("hold limit", () => {
  const sessions = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];
  it("counts sessions after the entry session", () => {
    expect(sessionsHeld("2026-12-14", sessions, "2026-12-14")).toBe(0);
    expect(sessionsHeld("2026-12-14", sessions, "2026-12-16")).toBe(2);
  });
  it("exits in the closing window of day 2, and at once after that", () => {
    expect(mustExitForTime(e, 1, 30, true).exit).toBe(false);
    expect(mustExitForTime(e, 2, 200, true).exit).toBe(false);
    expect(mustExitForTime(e, 2, 60, true).exit).toBe(true);
    expect(mustExitForTime(e, 3, 300, true).exit).toBe(true);
    expect(mustExitForTime(e, 3, 300, false).exit).toBe(false);
  });
  it("a shorter hold instruction tightens the exit day", () => {
    const short = effective([{ maxHoldSessions: 1 }]);
    expect(mustExitForTime(short, 0, 60, true).exit).toBe(true);
  });
});

describe("source trust", () => {
  it("rises on wins and falls on losses, within bounds", () => {
    let s = updateSource(undefined, 3);
    expect(s.weight).toBeGreaterThan(START_WEIGHT);
    for (let i = 0; i < 30; i++) s = updateSource(s, -4);
    expect(s.weight).toBeGreaterThanOrEqual(0.2);
    expect(s.weight).toBeLessThan(0.3);
    expect(s.losses).toBe(30);
  });
});

import { DEFAULTS as D2, effective as eff2 } from "../lib/config";
import { mustExitForTime as exitT, sessionsHeld as held2 } from "../lib/risk";

describe("pilot hold schedule", () => {
  const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
  const e = eff2([]);
  it("a Monday entry is sold in the closing window of Wednesday, not before", () => {
    expect(held2("2026-12-14", days, "2026-12-15")).toBe(1);
    expect(exitT(e, 1, 10, true).exit).toBe(false);
    expect(exitT(e, held2("2026-12-14", days, "2026-12-16"), 200, true).exit).toBe(false);
    expect(exitT(e, held2("2026-12-14", days, "2026-12-16"), D2.exitWindowMinutes - 5, true).exit).toBe(true);
  });
  it("anything that slipped past the limit goes at once", () => {
    expect(exitT(e, 3, 300, true).exit).toBe(true);
  });
  it("nothing is sold while the market is closed", () => {
    expect(exitT(e, 3, 0, false).exit).toBe(false);
  });
});
