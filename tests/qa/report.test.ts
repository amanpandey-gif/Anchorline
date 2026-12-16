// The graded behaviour: an evening report to squad_1@ before each US open, every day, including quiet days.
import { afterEach, describe, expect, it, vi } from "vitest";
import { qa, world } from "./harness";

vi.mock("../../lib/mail", () => {
  const q = () => (globalThis as any).__qa;
  return {
    mailConfigured: () => q().mailOn,
    readInbox: async () => { if (q().readInboxThrows) throw new Error("imap down"); return q().inbox; },
    sendMail: async (m: any) => { if (q().failSends > 0) { q().failSends--; throw new Error("smtp down"); } q().sent.push(m); return "id"; },
  };
});
vi.setConfig({ testTimeout: 30000 });
afterEach(() => vi.useRealTimers());

// 18:30 IST = 13:00 UTC in December.
const T = (d: string, hhmmUtc: string) => `2026-12-${d}T${hhmmUtc}:00.000Z`;
const closed = { open: false };

describe("report timing", () => {
  it("R01 nothing is sent before 18:30 IST", async () => {
    const w = await world(T("15", "12:59"), closed);
    const r = await w.engine.tick();
    expect(r.reportSent).toBe(false);
    expect(qa.sent).toHaveLength(0);
  });
  it("R02 sent at 18:30 IST sharp, to squad_1, once", async () => {
    const w = await world(T("15", "13:00"), closed);
    const r = await w.engine.tick();
    expect(r.reportSent).toBe(true);
    expect(qa.sent).toHaveLength(1);
    expect(qa.sent[0].to).toBe("squad_1@pg27.mesaschool.co");
  });
  it("R03 repeated ticks the same evening never send a second copy", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.engine.tick();
    for (const t of ["13:02", "13:30", "14:05", "18:00", "23:59"]) { w.setNow(T("15", t)); await w.engine.tick(); }
    expect(qa.sent).toHaveLength(1);
  });
  it("R04 the next evening sends again, every day of the pilot (14 to 19 Dec)", async () => {
    const w = await world(T("14", "13:05"), closed);
    for (const d of ["14", "15", "16", "17", "18", "19"]) { w.setNow(T(d, "13:05")); await w.engine.tick(); }
    expect(qa.sent).toHaveLength(6);
  });
  it("R05 no report outside the pilot window (13 Dec, 20 Dec)", async () => {
    const w = await world(T("13", "14:00"), closed);
    await w.engine.tick();
    w.setNow(T("20", "14:00")); await w.engine.tick();
    expect(qa.sent).toHaveLength(0);
  });
  it("R06 a tick that only happens late in the evening still sends (catch-up)", async () => {
    const w = await world(T("16", "17:30"), closed); // 23:00 IST
    expect((await w.engine.tick()).reportSent).toBe(true);
  });
  it("R07 two overlapping ticks (loop + tick workflow) still send one report", async () => {
    const w = await world(T("15", "13:10"), closed);
    await Promise.all([w.engine.tick(), w.engine.tick(), w.engine.tick()]);
    expect(qa.sent).toHaveLength(1);
  });
  it("R08 the IST day boundary: 18:29 IST on the 15th does not count as the 16th", async () => {
    const w = await world("2026-12-15T18:29:00.000Z", closed); // 23:59 IST 15th -> 15th's report, if not yet sent
    await w.engine.tick();
    expect(qa.sent).toHaveLength(1);
    w.setNow("2026-12-15T18:31:00.000Z"); // 00:01 IST 16th, before 18:30
    await w.engine.tick();
    expect(qa.sent).toHaveLength(1);
  });
});

describe("quiet-day report content", () => {
  it("R10 a quiet day says nothing was done and why", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.engine.tick();
    const m = qa.sent[0];
    expect(m.subject).toMatch(/no trades/i);
    expect(m.text).toMatch(/Nothing was bought or sold/);
    expect(m.text).toMatch(/Why:/);
    expect(m.text).toMatch(/market was closed for the whole period/i); // no session was seen, so it must not claim it was watching
    expect(m.text).not.toMatch(/kept watching/i);
  });
  it("R10b after a real session with no news, it says it watched the session and found nothing", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.store.hincr("news:2026-12-15", "openTicks", 120);
    await w.engine.tick();
    expect(qa.sent[0].text).toMatch(/kept watching the wires and SEC filings during the US session/i);
    expect(qa.sent[0].text).not.toMatch(/market was closed/i);
  });
  it("R10c every tick while the US market is open is counted, closed ticks are not", async () => {
    const open = await world("2026-12-15T15:30:00.000Z", { open: true });
    await open.engine.tick();
    expect((await open.store.hgetall("news:2026-12-15")).openTicks).toBe(1);
    const shut = await world("2026-12-15T05:30:00.000Z", { open: false });
    await shut.engine.tick();
    expect((await shut.store.hgetall("news:2026-12-15")).openTicks ?? 0).toBe(0);
  });
  it("R11 the reason reflects what really happened (news read, none strong enough)", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.store.hincr("news:2026-12-15", "openTicks", 100);
    await w.store.hincr("news:2026-12-15", "fresh", 14);
    await w.store.hincr("news:2026-12-15", "tradable", 6);
    await w.store.hincr("news:2026-12-15", "analysed", 6);
    await w.engine.tick();
    expect(qa.sent[0].text).toMatch(/read 14 new news item/);
    expect(qa.sent[0].text).toMatch(/none was strong or specific enough/);
  });
  it("R12 rules that turned ideas down are named", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.store.hincr("news:2026-12-15", "fresh", 3);
    await w.store.hincr("news:2026-12-15", "analysed", 3);
    await w.store.hincr("news:2026-12-15", "ideas", 2);
    await w.store.log("skip", "TSLA: confidence 0.40 below 0.55");
    await w.engine.tick();
    expect(qa.sent[0].text).toMatch(/none passed the risk rules/);
    expect(qa.sent[0].text).toMatch(/TSLA: confidence 0.40 below 0.55/);
  });
  it("R13 holds are mentioned when positions are open but nothing traded today", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.store.trades.save([{ id: "a", symbol: "AAPL", qty: 10, entryPrice: 200, entryAt: "2026-12-14T03:00:00.000Z", entrySession: "2026-12-14", orderId: "o", stopPrice: 195, targetPrice: 208, news: { id: "n", headline: "Apple wins", url: "u", source: "benzinga", time: "2026-12-14T14:00:00.000Z" }, rationale: "r", confidence: 0.8, expectedMovePct: 3, sourceWeightAtEntry: 1, instructionCheck: "", status: "open" }]);
    await w.store.setJson("last-report", { day: "2026-12-14", at: "2026-12-14T13:05:00.000Z", costTotal: 0 });
    await w.engine.tick();
    expect(qa.sent[0].text).toMatch(/1 position\(s\) already open are simply being held/);
    expect(qa.sent[0].text).toMatch(/STILL HELD/);
  });
});

describe("active-day report content", () => {
  const seedClosed = async (w: any) => {
    await w.store.setJson("last-report", { day: "2026-12-14", at: "2026-12-14T13:05:00.000Z", costTotal: 0 });
    await w.store.trades.save([
      { id: "a", symbol: "AAPL", qty: 33, entryPrice: 200, entryAt: "2026-12-14T15:00:00.000Z", entrySession: "2026-12-14", orderId: "o", stopPrice: 195, targetPrice: 208, news: { id: "n", headline: "Apple <b>wins</b> & grows", url: "https://x.test/a", source: "benzinga", time: "2026-12-14T14:00:00.000Z" }, rationale: "Big contract", confidence: 0.8, expectedMovePct: 3, sourceWeightAtEntry: 1, instructionCheck: "", status: "closed", exitAt: "2026-12-15T16:00:00.000Z", exitPrice: 208, exitReason: "take-profit target hit", pnl: 264, pnlPct: 4, lesson: "A benzinga headline worked." },
    ]);
  };
  it("R20 a day with trades reports bought/sold counts and the reasons", async () => {
    const w = await world(T("15", "13:00"), closed);
    await seedClosed(w);
    await w.engine.tick();
    const m = qa.sent[0];
    expect(m.subject).toMatch(/1 bought, 1 sold/);
    expect(m.text).toMatch(/SOLD/);
    expect(m.text).toMatch(/take-profit target hit/);
    expect(m.text).not.toMatch(/Nothing was bought or sold/);
  });
  it("R21 HTML in headlines is escaped in the html body", async () => {
    const w = await world(T("15", "13:00"), closed);
    await seedClosed(w);
    await w.store.trades.save([{ ...(await w.store.trades.all())[0], status: "open", news: { id: "n", headline: "<script>alert(1)</script>", url: "u", source: "x", time: "2026-12-14T14:00:00.000Z" } }]);
    await w.engine.tick();
    expect(qa.sent[0].html).not.toContain("<script>");
  });
  it("R22 no NaN / undefined / [object] leaks into the report", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.engine.tick();
    for (const bad of ["NaN", "undefined", "[object", "Infinity", "null"]) expect(qa.sent[0].text).not.toContain(bad);
  });
  it("R23 the dashboard link in the report is the live site (needs APP_URL)", async () => {
    const w = await world(T("15", "13:00"), closed, { APP_URL: "https://anchorline.vercel.app" });
    await w.engine.tick();
    expect(qa.sent[0].text).toContain("Dashboard: https://anchorline.vercel.app");
  });
  it("R24 with APP_URL unset the report must not point at a site that is not ours", async () => {
    const w = await world(T("15", "13:00"), closed);
    await w.engine.tick();
    expect(qa.sent[0].text).not.toContain("https://anchorline-pilot.vercel.app");
  });
});

describe("report resilience", () => {
  it("R30 SMTP failure: retried on the next tick, then sent exactly once", async () => {
    const w = await world(T("15", "13:00"), closed);
    qa.failSends = 1;
    const r1 = await w.engine.tick();
    expect(r1.reportSent).toBe(false);
    expect(r1.errors.join(" ")).toMatch(/report/);
    w.setNow(T("15", "13:02"));
    const r2 = await w.engine.tick();
    expect(r2.reportSent).toBe(true);
    w.setNow(T("15", "13:04")); await w.engine.tick();
    expect(qa.sent).toHaveLength(1);
  });
  it("R31 a day-long mail outage keeps retrying and never marks the day done", async () => {
    const w = await world(T("15", "13:00"), closed);
    qa.failSends = 5;
    for (let i = 0; i < 5; i++) { w.setNow(T("15", `13:0${i}`)); await w.engine.tick(); }
    expect(qa.sent).toHaveLength(0);
    w.setNow(T("15", "13:10")); expect((await w.engine.tick()).reportSent).toBe(true);
  });
  it("R32 REPORT_RECIPIENT overrides the recipient", async () => {
    const w = await world(T("15", "13:00"), closed, { REPORT_RECIPIENT: "other@example.test" });
    await w.engine.tick();
    expect(qa.sent[0].to).toBe("other@example.test");
  });
  it("R33 SIMULATION_MODE never sends a report", async () => {
    const w = await world(T("15", "13:00"), closed, { SIMULATION_MODE: "1" });
    await w.engine.tick();
    expect(qa.sent).toHaveLength(0);
  });
  it("R34 mailbox not configured: tick survives and says why", async () => {
    const w = await world(T("15", "13:00"), closed, {});
    qa.mailOn = false;
    qa.failSends = 99; // sendMail would throw "not configured" in real life
    const r = await w.engine.tick();
    expect(r.reportSent).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });
  it("R35 Gemini down at report time does not stop the report (it needs no AI)", async () => {
    const w = await world(T("15", "13:00"), { ...closed, geminiDown: true });
    expect((await w.engine.tick()).reportSent).toBe(true);
  });
  it("R36 Alpaca down at report time: the report must STILL go out (quiet or not)", async () => {
    const w = await world(T("15", "13:00"), { ...closed, alpacaDown: true });
    const r = await w.engine.tick();
    expect(r.reportSent).toBe(true);
  });
  it("R36b Alpaca down for the whole day: report still sent with the last stored figures, not blank", async () => {
    const w = await world(T("15", "13:00"), { ...closed, alpacaDown: true });
    await w.store.setJson("snapshot", { at: "2026-12-15T09:00:00.000Z", equity: 101234.5, cash: 60000, positions: [] });
    const r = await w.engine.tick();
    expect(r.reportSent).toBe(true);
    expect(qa.sent[0].text).toContain("$101,234.50");
    expect(r.errors.join()).toMatch(/alpaca/);
  });
  it("R36c Alpaca down and nothing ever stored: report uses the starting $100,000 rather than failing", async () => {
    const w = await world(T("14", "13:05"), { ...closed, alpacaDown: true });
    expect((await w.engine.tick()).reportSent).toBe(true);
    expect(qa.sent[0].text).toContain("$100,000.00");
  });
  it("R39 the preview goes only to the system mailbox, is marked as a preview, and does not use up the day's report", async () => {
    const w = await world(T("15", "07:00"), closed); // 12:30 IST, long before the real report
    const { previewReport } = await import("../../lib/engine");
    const r = await previewReport();
    expect(r.subject).toMatch(/^\[PREVIEW\]/);
    expect(qa.sent).toHaveLength(1);
    expect(qa.sent[0].to).toBe("pilot@example.test");
    expect(qa.sent[0].to).not.toBe("squad_1@pg27.mesaschool.co");
    expect(qa.sent[0].text).toMatch(/PREVIEW ONLY/);
    expect(await w.store.getJson("last-report", null)).toBeNull();
    w.setNow(T("15", "13:00"));
    expect((await w.engine.tick()).reportSent).toBe(true); // the real one is still sent, to squad_1
    expect(qa.sent).toHaveLength(2);
    expect(qa.sent[1].to).toBe("squad_1@pg27.mesaschool.co");
  });
  it("R40 the preview endpoint needs the secret and never accepts a recipient", async () => {
    await world(T("15", "07:00"), closed);
    const { POST } = await import("../../app/api/admin/route");
    const req = (h: Record<string, string>) => new Request("http://x/api/admin", { method: "POST", headers: h, body: JSON.stringify({ action: "send-preview", to: "someone@else.test" }) });
    expect((await POST(req({}))).status).toBe(401);
    const ok = await POST(req({ authorization: "Bearer test-cron" }));
    expect(ok.status).toBe(200);
    expect(qa.sent).toHaveLength(1);
    expect(qa.sent[0].to).toBe("pilot@example.test");
  });
  it("R37 operator 'mark-report-sent' stops a duplicate after a manual send", async () => {
    const w = await world(T("15", "13:00"), closed);
    const { POST } = await import("../../app/api/admin/route");
    const res = await POST(new Request("http://x/api/admin", { method: "POST", headers: { authorization: "Bearer test-cron" }, body: JSON.stringify({ action: "mark-report-sent", at: T("15", "13:01") }) }));
    expect(res.status).toBe(200);
    await w.engine.tick();
    expect(qa.sent).toHaveLength(0);
  });
  it("R38 the first report (14 Dec, pilot day 1) is sent even though nothing has happened yet", async () => {
    const w = await world(T("14", "13:05"), closed);
    const r = await w.engine.tick();
    expect(r.reportSent).toBe(true);
    expect(qa.sent[0].text).toMatch(/No trades have closed yet/);
  });
});

