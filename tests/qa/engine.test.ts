// The trading lifecycle: find news, decide, size, order, settle, sell on time, close out the pilot.
import { afterEach, describe, expect, it, vi } from "vitest";
import { news, qa, world } from "./harness";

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

const TUE_OPEN = "2026-12-15T15:30:00.000Z"; // 10:30 ET Tuesday, market open, 15:00 IST (before report time)
const idea = (over: any = {}) => ({ newsId: "wire-1", symbol: "AAPL", confidence: 0.8, expectedMovePct: 3, rationale: "Apple won a big contract.", instructionCheck: "no special instructions", ...over });
const appleNews = (now: string) => [news(1, "AAPL", "Apple wins a major contract and raises guidance", 5, new Date(now).getTime())];
const buys = (s: any) => s.placed.filter((p: any) => p.side === "buy");
const sells = (s: any) => s.placed.filter((p: any) => p.side === "sell");
const seedTrade = (over: any = {}) => ({ id: "anl-seed-AAPL", symbol: "AAPL", qty: 33, entryPrice: 200, entryAt: "2026-12-14T15:00:00.000Z", entrySession: "2026-12-14", orderId: "ord-seed", stopPrice: 195, targetPrice: 208, news: { id: "wire-9", headline: "Apple beats", url: "u", source: "benzinga", time: "2026-12-14T14:50:00.000Z" }, rationale: "r", confidence: 0.8, expectedMovePct: 3, sourceWeightAtEntry: 1, instructionCheck: "none", status: "open", ...over });
const seedParent = (legOver: any = {}) => ({ id: "ord-seed", client_order_id: "anl-seed-AAPL", symbol: "AAPL", status: "filled", qty: "33", filled_qty: "33", filled_avg_price: "200", filled_at: "2026-12-14T15:00:00.000Z", side: "buy", legs: [{ id: "tp", status: "new", type: "limit", order_type: "limit", limit_price: "208", filled_avg_price: null, filled_at: null }, { id: "sl", status: "new", type: "stop", order_type: "stop", stop_price: "195", filled_avg_price: null, filled_at: null, ...legOver }] });
const pos = (sym = "AAPL", qty = "33", price = "200") => ({ symbol: sym, qty, avg_entry_price: "200", market_value: String(Number(qty) * Number(price)), current_price: price, unrealized_pl: "0", unrealized_plpc: "0" });

describe("entries", () => {
  it("E01 market closed: no orders, says so", async () => {
    const w = await world(TUE_OPEN, { open: false, news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    const r = await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
    expect(r.notes.join()).toMatch(/market is closed/);
  });
  it("E02 happy path: one bracket buy, sized under the 10% cap, correct stop and target", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    const r = await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
    const b = buys(w.s)[0];
    expect(b).toMatchObject({ symbol: "AAPL", side: "buy", order_class: "bracket", type: "market" });
    expect(b.qty).toBe("33");
    expect(b.stop_loss.stop_price).toBe("195.00");
    expect(b.take_profit.limit_price).toBe("208.00");
    expect(Number(b.qty) * 200).toBeLessThanOrEqual(10000);
    expect(r.opened[0]).toMatch(/AAPL x33/);
    const t = (await w.store.trades.all())[0];
    expect(t).toMatchObject({ symbol: "AAPL", status: "open", entrySession: "2026-12-15" });
    expect(t.news.headline).toMatch(/Apple/);
  });
  it("E03 the same news is never bought twice", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    w.s.positions = [pos()];
    w.setNow("2026-12-15T15:32:00.000Z"); await w.engine.tick();
    w.setNow("2026-12-15T15:34:00.000Z"); await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
  });
  it("E04 low confidence is refused by the risk rules even if the AI proposes it", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea({ confidence: 0.3 })], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
    expect(JSON.stringify(await w.store.getJson("log", []))).toMatch(/confidence 0.30 below/);
  });
  it("E05 already up more than 12% today: not chased", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), snapshots: { AAPL: { latestTrade: { p: 200 }, prevDailyBar: { c: 170 } } }, decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
  });
  it("E06 headline about a different company than the ticker: dropped before the AI sees it", async () => {
    const w = await world(TUE_OPEN, { news: [news(1, "AAPL", "Banana Republic Foods announces buyback", 5, new Date(TUE_OPEN).getTime())], decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
    expect(w.s.calls.filter((c) => c.url.includes("generativelanguage"))).toHaveLength(0);
  });
  it("E07 news older than four hours is ignored", async () => {
    const w = await world(TUE_OPEN, { news: [news(1, "AAPL", "Apple wins a major contract", 300, new Date(TUE_OPEN).getTime())], decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
  });
  it("E08 an untradable / inactive / non-US asset is dropped", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), assets: { AAPL: { symbol: "AAPL", name: "Apple Inc.", tradable: false, status: "active", exchange: "NASDAQ" } }, decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
  });
  it("E09 an AI idea for a ticker that was never in the news batch is ignored", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea({ symbol: "TSLA" }), idea({ newsId: "wire-999" })], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
  });
  it("E10 at most three new trades per tick", async () => {
    const syms = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOG"];
    const assets = Object.fromEntries(syms.map((s) => [s, { symbol: s, name: `${s}corp Inc`, tradable: true, status: "active", exchange: "NASDAQ" }]));
    const snaps = Object.fromEntries(syms.map((s) => [s, { latestTrade: { p: 100 }, prevDailyBar: { c: 99 } }]));
    const items = syms.map((s, i) => news(i + 1, s, `${s}corp wins a big contract`, 5, new Date(TUE_OPEN).getTime()));
    const w = await world(TUE_OPEN, { news: items, assets, snapshots: snaps, decision: { entries: syms.map((s, i) => idea({ newsId: `wire-${i + 1}`, symbol: s })), exits: [], notes: "" } });
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(3);
  });
  it("E11 cash reserve is respected: almost no cash, no buy", async () => {
    const w = await world(TUE_OPEN, { cash: "4000", news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
  });
  it("E12 broker rejects the buy: error recorded, no phantom trade, tick completes", async () => {
    const w = await world(TUE_OPEN, { rejectBuys: true, news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/buy AAPL/);
    expect(await w.store.trades.all()).toHaveLength(0);
    expect(r.at).toBeTruthy();
  });
  it("E13 last 45 minutes of the session: no new entries", async () => {
    const w = await world(TUE_OPEN, { minutesToClose: 40, news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
  });
  it("E14 SIMULATION_MODE: decides but never places an order", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } }, { SIMULATION_MODE: "1" });
    const r = await w.engine.tick();
    expect(w.s.placed).toHaveLength(0);
    expect(r.notes.join()).toMatch(/\[dry run\] would buy 33 AAPL/);
  });
  it("E15 AI outage: tick survives, news is retried next tick and then traded", async () => {
    const w = await world(TUE_OPEN, { geminiDown: true, news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    const r1 = await w.engine.tick();
    expect(r1.errors.join()).toMatch(/entries/);
    expect(w.s.placed).toHaveLength(0);
    w.s.geminiDown = false;
    w.setNow("2026-12-15T15:32:00.000Z"); await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
  });
  it("E16 Alpaca outage: tick returns errors, never throws, no orders", async () => {
    const w = await world(TUE_OPEN, { alpacaDown: true });
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/alpaca/);
    expect(w.s.placed).toHaveLength(0);
    expect((await w.store.getJson<any>("last-tick", null))?.errors?.length).toBeGreaterThan(0);
  });
  it("E17 two ticks at once: the second is skipped, nothing doubles", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    const [a, b] = await Promise.all([w.engine.tick(), w.engine.tick()]);
    expect([a.skipped, b.skipped].filter(Boolean)).toHaveLength(1);
    expect(buys(w.s)).toHaveLength(1);
  });
  it("E18 the news counters feed the quiet-day explanation", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [], exits: [], notes: "nothing strong" } });
    await w.engine.tick();
    const h = await w.store.hgetall("news:2026-12-15");
    expect(h.fresh).toBe(1);
    expect(h.tradable).toBe(1);
    expect(h.analysed).toBe(1);
  });
});

describe("settling and exits", () => {
  it("E20 take-profit leg filled at the broker: trade closed with correct P&L and source trust up", async () => {
    const w = await world(TUE_OPEN, { orders: { "ord-seed": seedParent() }, positions: [] });
    w.s.orders["ord-seed"].legs[0] = { ...w.s.orders["ord-seed"].legs[0], status: "filled", filled_avg_price: "208", filled_at: "2026-12-15T15:00:00.000Z" };
    await w.store.trades.save([seedTrade()]);
    const r = await w.engine.tick();
    const t = (await w.store.trades.all())[0];
    expect(t).toMatchObject({ status: "closed", exitReason: "take-profit target hit", exitPrice: 208, pnl: 264, pnlPct: 4 });
    expect(t.sessionsHeld).toBe(1);
    expect((await w.store.sources.all()).benzinga.weight).toBeGreaterThan(1);
    expect(r.closed[0]).toMatch(/AAPL 4%/);
  });
  it("E21 stop-loss leg filled: loss recorded, source trust down", async () => {
    const w = await world(TUE_OPEN, { orders: { "ord-seed": seedParent() } });
    w.s.orders["ord-seed"].legs[1] = { ...w.s.orders["ord-seed"].legs[1], status: "filled", filled_avg_price: "195", filled_at: "2026-12-15T15:00:00.000Z" };
    await w.store.trades.save([seedTrade()]);
    await w.engine.tick();
    const t = (await w.store.trades.all())[0];
    expect(t).toMatchObject({ status: "closed", exitReason: "stop-loss hit", pnl: -165 });
    expect((await w.store.sources.all()).benzinga.weight).toBeLessThan(1);
  });
  it("E22 hold limit: bought Monday, sold in the closing window on Wednesday", async () => {
    const now = "2026-12-16T19:30:00.000Z";
    const w = await world(now, { minutesToClose: 60, orders: { "ord-seed": seedParent() }, positions: [pos()], fillPrice: { AAPL: 203 }, snapshots: { AAPL: { latestTrade: { p: 203 }, prevDailyBar: { c: 200 } } } });
    await w.store.trades.save([seedTrade()]);
    const r = await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
    expect(sells(w.s)[0]).toMatchObject({ symbol: "AAPL", qty: "33", side: "sell", type: "market" });
    const t = (await w.store.trades.all())[0];
    expect(t.status).toBe("closed");
    expect(t.pnl).toBe(99);
    expect(t.exitReason).toMatch(/final allowed session/);
    expect(r.closed).toHaveLength(1);
  });
  it("E23 not sold early: Tuesday near the close is still inside the hold limit", async () => {
    const now = "2026-12-15T19:45:00.000Z";
    const w = await world(now, { minutesToClose: 15, orders: { "ord-seed": seedParent() }, positions: [pos()] });
    await w.store.trades.save([seedTrade()]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(0);
    expect((await w.store.trades.all())[0].status).toBe("open");
  });
  it("E24 not sold at Wednesday lunchtime either (only in the final window)", async () => {
    const w = await world("2026-12-16T16:00:00.000Z", { minutesToClose: 300, orders: { "ord-seed": seedParent() }, positions: [pos()] });
    await w.store.trades.save([seedTrade()]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(0);
  });
  it("E25 slipped past the limit (Thursday): sold at once, any time of day", async () => {
    const w = await world("2026-12-17T15:00:00.000Z", { minutesToClose: 360, orders: { "ord-seed": seedParent() }, positions: [pos()] });
    await w.store.trades.save([seedTrade()]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
  });
  it("E26 last day of the pilot (Fri 18 Dec): everything is closed before the bell", async () => {
    const w = await world("2026-12-18T19:30:00.000Z", { minutesToClose: 30, orders: { "ord-seed": seedParent() }, positions: [pos()], calendar: ["2026-12-16", "2026-12-17", "2026-12-18"] });
    await w.store.trades.save([seedTrade({ entrySession: "2026-12-17", entryAt: "2026-12-17T15:00:00.000Z" })]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
    expect((await w.store.trades.all())[0].exitReason).toMatch(/end of the pilot|final allowed/);
  });
  it("E27 last day: no new entries in the final two hours", async () => {
    const w = await world("2026-12-18T18:30:00.000Z", { minutesToClose: 90, news: appleNews("2026-12-18T18:30:00.000Z"), decision: { entries: [idea()], exits: [], notes: "" } });
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(0);
  });
  it("E28 after the pilot (Mon 21 Dec): leftovers are closed and nothing new is bought", async () => {
    const now = "2026-12-21T15:00:00.000Z";
    const w = await world(now, { orders: { "ord-seed": seedParent() }, positions: [pos()], news: appleNews(now), decision: { entries: [idea()], exits: [], notes: "" }, calendar: ["2026-12-17", "2026-12-18", "2026-12-21"] });
    await w.store.trades.save([seedTrade({ entrySession: "2026-12-17" })]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
    expect(buys(w.s)).toHaveLength(0);
  });
  it("E29 the AI flags bad news on a held stock: it is sold", async () => {
    const w = await world(TUE_OPEN, { orders: { "ord-seed": seedParent() }, positions: [pos()], news: appleNews(TUE_OPEN), decision: { entries: [], exits: [{ symbol: "AAPL", reason: "guidance cut" }], notes: "" } });
    await w.store.trades.save([seedTrade({ entrySession: "2026-12-15", entryAt: "2026-12-15T14:40:00.000Z" })]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
    expect((await w.store.trades.all())[0].exitReason).toMatch(/bad news: guidance cut/);
  });
  it("E30 a sell that the broker refuses does not crash the tick and is retried later", async () => {
    const w = await world("2026-12-17T15:00:00.000Z", { orders: { "ord-seed": seedParent() }, positions: [pos()] });
    await w.store.trades.save([seedTrade()]);
    const orig = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (i: any, init?: any) => (init?.method === "POST" && String(i).includes("/v2/orders") && JSON.parse(init.body).side === "sell" ? new Response(JSON.stringify({ message: "rejected" }), { status: 422 }) : (orig as any)(i, init))));
    const r = await w.engine.tick();
    expect(r.notes.join()).toMatch(/sell AAPL not placed/);
    expect((await w.store.trades.all())[0].status).toBe("open");
  });
  it("E31 SIMULATION_MODE never sells", async () => {
    const w = await world("2026-12-17T15:00:00.000Z", { orders: { "ord-seed": seedParent() }, positions: [pos()] }, { SIMULATION_MODE: "1" });
    await w.store.trades.save([seedTrade()]);
    const r = await w.engine.tick();
    expect(sells(w.s)).toHaveLength(0);
    expect(r.notes.join()).toMatch(/\[dry run\] would sell AAPL/);
  });
  it("E32 an entry order that never filled is dropped, not left as a ghost position", async () => {
    const w = await world(TUE_OPEN, { orders: { "ord-seed": { ...seedParent(), status: "canceled", filled_qty: "0", legs: [] } } });
    await w.store.trades.save([seedTrade({ entrySession: "2026-12-15", entryAt: "2026-12-15T15:00:00.000Z" })]);
    await w.engine.tick();
    expect(await w.store.trades.all()).toHaveLength(0);
  });
  it("E33 lost records: a position at the broker with our order id is re-adopted so the hold limit still applies", async () => {
    const o = { ...seedParent(), client_order_id: "anl-lost-AAPL" };
    const w = await world("2026-12-16T15:00:00.000Z", { orders: { "ord-seed": o }, positions: [pos()] });
    const r = await w.engine.tick();
    const t = await w.store.trades.all();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ symbol: "AAPL", status: "open", qty: 33 });
    expect(r.notes.join()).toMatch(/rebuilt the record for AAPL/);
  });
  it("E34 a manual position that is not ours is not adopted or sold", async () => {
    const w = await world("2026-12-17T15:00:00.000Z", { positions: [pos("SPY", "10", "500")] });
    await w.engine.tick();
    expect(await w.store.trades.all()).toHaveLength(0);
    expect(sells(w.s)).toHaveLength(0);
  });
});

describe("client instructions by email", () => {
  const mail = (over: any = {}) => ({ uid: 1, messageId: "<m1@mail>", from: "squad_1@pg27.mesaschool.co", subject: "Change of plan", text: "Please do not buy Apple.", date: "2026-12-15T10:00:00.000Z", ...over });
  it("E40 an instruction is parsed, applied, answered, and enforced on the next trade", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" }, instruction: { intent: "config_change", summary: "Block Apple", reply: "Done, AAPL is blocked.", blockSymbols: ["AAPL"], onlySymbols: [], rules: [] } });
    qa.inbox = { accepted: [mail()], ignored: [] };
    const r = await w.engine.tick();
    expect(r.instructions).toBe(1);
    const replies = qa.sent.filter((m) => m.subject.startsWith("Re:"));
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ to: "squad_1@pg27.mesaschool.co", subject: "Re: Change of plan", inReplyTo: "<m1@mail>" });
    expect(buys(w.s)).toHaveLength(0);
    const rec = (await w.store.instructions.all())[0];
    expect(rec).toMatchObject({ applied: true, replySent: true });
  });
  it("E41 the same email is never processed twice", async () => {
    const w = await world(TUE_OPEN, { instruction: { intent: "config_change", summary: "x", reply: "ok", blockSymbols: ["TSLA"], onlySymbols: [], rules: [] } });
    qa.inbox = { accepted: [mail()], ignored: [] };
    await w.engine.tick();
    w.setNow("2026-12-15T15:32:00.000Z"); await w.engine.tick();
    expect(await w.store.instructions.all()).toHaveLength(1);
    expect(qa.sent.filter((m) => m.subject.startsWith("Re:"))).toHaveLength(1);
  });
  it("E42 a question gets an answer but changes nothing", async () => {
    const w = await world(TUE_OPEN, { instruction: { intent: "question", summary: "asks value", reply: "It is $100,000.", blockSymbols: [], onlySymbols: [], rules: [] } });
    qa.inbox = { accepted: [mail({ text: "What is the portfolio worth?" })], ignored: [] };
    await w.engine.tick();
    expect((await w.store.instructions.all())[0].applied).toBe(false);
    expect(qa.sent.find((m) => m.subject.startsWith("Re:")).text).toBe("It is $100,000.");
  });
  it("E43 'pause' stops new entries; 'resume' restarts them", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" }, instruction: { intent: "config_change", summary: "pause", reply: "paused", paused: true, blockSymbols: [], onlySymbols: [], rules: [] } });
    qa.inbox = { accepted: [mail()], ignored: [] };
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(0);
    w.s.instruction = { intent: "config_change", summary: "resume", reply: "resumed", paused: false, blockSymbols: [], onlySymbols: [], rules: [] };
    qa.inbox = { accepted: [mail({ messageId: "<m2@mail>", uid: 2 })], ignored: [] };
    w.s.news = [news(2, "AAPL", "Apple wins another major contract", 3, Date.now())];
    w.s.decision = { entries: [idea({ newsId: "wire-2" })], exits: [], notes: "" };
    w.setNow("2026-12-15T15:34:00.000Z"); await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
  });
  it("E44 AI outage while parsing an email: error recorded, email not lost (retried)", async () => {
    const w = await world(TUE_OPEN, { geminiDown: true });
    qa.inbox = { accepted: [mail()], ignored: [] };
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/inbox/);
    expect(await w.store.instructions.all()).toHaveLength(0);
  });
  it("E45 mailbox/IMAP outage does not stop trading", async () => {
    const w = await world(TUE_OPEN, { news: appleNews(TUE_OPEN), decision: { entries: [idea()], exits: [], notes: "" } });
    qa.readInboxThrows = true;
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/inbox: imap down/);
    expect(buys(w.s)).toHaveLength(1);
  });
  it("E46 emails from strangers are ignored and logged, never applied", async () => {
    const w = await world(TUE_OPEN, {});
    qa.inbox = { accepted: [], ignored: [{ from: "evil@example.test", subject: "Buy GME now" }] };
    const r = await w.engine.tick();
    expect(r.instructions).toBe(0);
    expect(JSON.stringify(await w.store.getJson("log", []))).toMatch(/ignored email from evil@example.test/);
  });
  it("E47 a failed reply is reported but the instruction is still applied", async () => {
    const w = await world(TUE_OPEN, { instruction: { intent: "config_change", summary: "x", reply: "ok", blockSymbols: ["TSLA"], onlySymbols: [], rules: [] } });
    qa.inbox = { accepted: [mail()], ignored: [] };
    qa.failSends = 1;
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/reply: smtp down/);
    expect((await w.store.instructions.all())[0]).toMatchObject({ applied: true, replySent: false });
  });
});

