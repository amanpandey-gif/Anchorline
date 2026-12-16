import { describe, expect, it } from "vitest";
import { effective } from "../lib/config";
import { toParsed } from "../lib/instructions";

describe("turning an email into overrides", () => {
  it("keeps only what the email asks for", () => {
    const p = toParsed({ intent: "config_change", summary: "x", reply: "ok", maxPositionPct: 5, maxHoldSessions: 2, blockSymbols: ["tsla", "$AAPL"], onlySymbols: [], rules: ["Avoid energy."], paused: null });
    expect(p.overrides).toEqual({ maxPositionPct: 0.05, maxHoldSessions: 2, blockSymbols: ["TSLA", "AAPL"], rules: ["Avoid energy."] });
  });
  it("a question changes nothing", () => {
    const p = toParsed({ intent: "question", summary: "asks value", reply: "It is $100,000.", blockSymbols: [], onlySymbols: [], rules: [] });
    expect(p.overrides).toEqual({});
  });
  it("later instructions override earlier ones and block lists add up", () => {
    const e = effective([{ maxPositionPct: 0.05, blockSymbols: ["TSLA"] }, { maxPositionPct: 0.08, blockSymbols: ["NVDA"], paused: true }, { paused: false }]);
    expect(e.maxPositionPct).toBe(0.08);
    expect(e.blockSymbols).toEqual(["TSLA", "NVDA"]);
    expect(e.paused).toBe(false);
  });
  it("a tighter cap shrinks the sizing target below it", () => {
    expect(effective([{ maxPositionPct: 0.03 }]).targetPositionPct).toBeLessThan(0.03);
  });
});
