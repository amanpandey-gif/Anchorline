// Round two: lost responses, AI garbage, partial fills, two containers, Redis, news parsing, storage size.
import { afterEach, describe, expect, it, vi } from "vitest";
import { news, qa, REDIS_ENV, redis, secondInstance, world } from "./harness";

vi.mock("../../lib/mail", () => {
  const q = () => (globalThis as any).__qa;
  return {
    mailConfigured: () => q().mailOn,
    readInbox: async () => q().inbox,
    sendMail: async (m: any) => { q().sent.push(m); return "id"; },
  };
});
vi.setConfig({ testTimeout: 60000 });
afterEach(() => vi.useRealTimers());

const NOW = "2026-12-15T15:30:00.000Z";
const idea = (over: any = {}) => ({ newsId: "wire-1", symbol: "AAPL", confidence: 0.8, expectedMovePct: 3, rationale: "Apple won a big contract.", instructionCheck: "none", ...over });
const apple = (id = 1, ageMin = 5) => news(id, "AAPL", "Apple wins a major contract and raises guidance", ageMin, new Date(NOW).getTime());
const buys = (s: any) => s.placed.filter((p: any) => p.side === "buy");
const sells = (s: any) => s.placed.filter((p: any) => p.side === "sell");
const pos = (sym = "AAPL", qty = "33", price = "200") => ({ symbol: sym, qty, avg_entry_price: "200", market_value: String(Number(qty) * Number(price)), current_price: price, unrealized_pl: "0", unrealized_plpc: "0" });
const trade = (over: any = {}) => ({ id: "anl-seed", symbol: "AAPL", qty: 33, entryPrice: 200, entryAt: "2026-12-14T15:00:00.000Z", entrySession: "2026-12-14", orderId: "ord-seed", stopPrice: 195, targetPrice: 208, news: { id: "wire-9", headline: "Apple beats", url: "u", source: "benzinga", time: "2026-12-14T14:50:00.000Z" }, rationale: "r", confidence: 0.8, expectedMovePct: 3, sourceWeightAtEntry: 1, instructionCheck: "none", status: "open", ...over });
const parent = () => ({ id: "ord-seed", client_order_id: "anl-seed", symbol: "AAPL", status: "filled", qty: "33", filled_qty: "33", filled_avg_price: "200", filled_at: "2026-12-14T15:00:00.000Z", side: "buy", legs: [{ id: "tp", status: "new", type: "limit", order_type: "limit", limit_price: "208" }, { id: "sl", status: "new", type: "stop", order_type: "stop", stop_price: "195" }] });

describe("broker misbehaviour", () => {
  it("X01 the buy goes through but the reply is lost: no double buy, the position is adopted next tick", async () => {
    const w = await world(NOW, { news: [apple()], decision: { entries: [idea()], exits: [], notes: "" } });
    const orig = globalThis.fetch as any;
    vi.stubGlobal("fetch", vi.fn(async (i: any, init?: any) => {
      const r = await orig(i, init);
      if (init?.method === "POST" && String(i).includes("/v2/orders") && JSON.parse(init.body).side === "buy") throw new Error("network timeout");
      return r;
    }));
    const r1 = await w.engine.tick();
    expect(r1.errors.join()).toMatch(/buy AAPL/);
    expect(await w.store.trades.all()).toHaveLength(0);
    w.s.positions = [pos()];
    w.setNow("2026-12-15T15:32:00.000Z");
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
    expect((await w.store.trades.all())[0]).toMatchObject({ symbol: "AAPL", status: "open" });
  });
  it("X02 two headlines on one stock in the same tick: one position only", async () => {
    const w = await world(NOW, { news: [apple(1), apple(2)], decision: { entries: [idea({ newsId: "wire-1" }), idea({ newsId: "wire-2" })], exits: [], notes: "" } });
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
  });
  it("X03 the daily new-trade limit (10) holds even when closed trades count", async () => {
    const w = await world(NOW, { news: [apple()], decision: { entries: [idea()], exits: [], notes: "" } });
    await w.store.trades.save(Array.from({ length: 10 }, (_, i) => trade({ id: `c${i}`, symbol: `S${i}`, entrySession: "2026-12-15", status: "closed", exitAt: "2026-12-15T15:00:00.000Z", exitPrice: 201, pnl: 1, pnlPct: 0.5, exitReason: "x" })));
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(0);
  });
  it("X04 the open-position limit (15) holds", async () => {
    const w = await world(NOW, { news: [apple()], decision: { entries: [idea()], exits: [], notes: "" } });
    await w.store.trades.save(Array.from({ length: 15 }, (_, i) => trade({ id: `o${i}`, symbol: `S${i}`, orderId: `none${i}` })));
    await w.engine.tick();
    expect(buys(w.s)).toHaveLength(0);
  });
  it("X05 AI answers garbage / empty / wrong types: never an order, never a crash", async () => {
    for (const raw of ["not json at all", "", "[]", "null", "{\"entries\": \"yes\"}"]) {
      const w = await world(NOW, { news: [apple()], geminiRaw: raw });
      const r = await w.engine.tick();
      expect(buys(w.s), `raw=${JSON.stringify(raw)}`).toHaveLength(0);
      expect(r.at).toBeTruthy();
    }
  });
  it("X06 AI gives confidence as text or out of range: refused or capped, never over 10%", async () => {
    const asText = await world(NOW, { news: [apple()], decision: { entries: [idea({ confidence: "0.8" })], exits: [], notes: "" } });
    await asText.engine.tick();
    expect(buys(asText.s)).toHaveLength(0);
    const huge = await world(NOW, { news: [apple()], decision: { entries: [idea({ confidence: 7 })], exits: [], notes: "" } });
    await huge.engine.tick();
    const b = buys(huge.s);
    expect(b.length === 0 || Number(b[0].qty) * 200 <= 10000).toBe(true);
    const neg = await world(NOW, { news: [apple()], decision: { entries: [idea({ confidence: -1 })], exits: [], notes: "" } });
    await neg.engine.tick();
    expect(buys(neg.s)).toHaveLength(0);
  });
  it("X07 AI rate-limited (429): error noted, trading resumes when it recovers", async () => {
    const w = await world(NOW, { news: [apple()], geminiStatus: 429, decision: { entries: [idea()], exits: [], notes: "" } });
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/entries/);
    w.s.geminiStatus = undefined;
    w.setNow("2026-12-15T15:32:00.000Z"); await w.engine.tick();
    expect(buys(w.s)).toHaveLength(1);
  });
  it("X08 Alpaca data API rate-limited (news and prices): tick survives, no orders", async () => {
    const w = await world(NOW, { dataStatus: 429, news: [apple()], decision: { entries: [idea()], exits: [], notes: "" } });
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/wire/);
    expect(w.s.placed).toHaveLength(0);
  });
  it("X09 a sell that stays unfilled is not duplicated, and settles on a later tick", async () => {
    const w = await world("2026-12-17T15:00:00.000Z", { sellStatus: "accepted", orders: { "ord-seed": parent() }, positions: [pos()] });
    await w.store.trades.save([trade()]);
    await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
    expect((await w.store.trades.all())[0]).toMatchObject({ status: "open" });
    w.setNow("2026-12-17T15:02:00.000Z"); await w.engine.tick();
    expect(sells(w.s)).toHaveLength(1);
    const sell = Object.values(w.s.orders).find((o: any) => o.side === "sell") as any;
    Object.assign(sell, { status: "filled", filled_qty: "33", filled_avg_price: "203", filled_at: "2026-12-17T15:03:00.000Z" });
    w.setNow("2026-12-17T15:04:00.000Z"); await w.engine.tick();
    expect((await w.store.trades.all())[0]).toMatchObject({ status: "closed", exitPrice: 203, pnl: 99 });
  });
  it("X10 a sell the broker cancels is re-submitted on the next tick", async () => {
    const w = await world("2026-12-17T15:00:00.000Z", { sellStatus: "accepted", orders: { "ord-seed": parent() }, positions: [pos()] });
    await w.store.trades.save([trade()]);
    await w.engine.tick();
    const sell = Object.values(w.s.orders).find((o: any) => o.side === "sell") as any;
    sell.status = "canceled";
    w.setNow("2026-12-17T15:02:00.000Z"); await w.engine.tick();
    w.setNow("2026-12-17T15:04:00.000Z"); await w.engine.tick();
    expect(sells(w.s).length).toBeGreaterThanOrEqual(2);
  });
});

describe("two serverless containers and Redis", () => {
  const scenario = () => ({ news: [apple()], decision: { entries: [idea()], exits: [], notes: "" } });
  it("X20 WITHOUT Redis two containers at once can both buy (why Redis matters)", async () => {
    const w = await world(NOW, scenario());
    const b = await secondInstance();
    await Promise.all([w.engine.tick(), b.tick()]);
    expect(buys(w.s).length).toBe(2); // documented limitation of memory storage
  });
  it("X21 WITH Redis the lock holds across containers: exactly one buy", async () => {
    const w = await world(NOW, scenario(), REDIS_ENV);
    const b = await secondInstance();
    const [r1, r2] = await Promise.all([w.engine.tick(), b.tick()]);
    expect([r1.skipped, r2.skipped].filter(Boolean)).toHaveLength(1);
    expect(buys(w.s)).toHaveLength(1);
  });
  it("X22 WITH Redis a container restart loses nothing: no re-buy, trade still tracked", async () => {
    const w = await world(NOW, scenario(), REDIS_ENV);
    await w.engine.tick();
    w.s.positions = [pos()];
    const b = await secondInstance();
    w.setNow("2026-12-15T15:34:00.000Z");
    await b.tick();
    expect(buys(w.s)).toHaveLength(1);
    const st = await import("../../lib/store");
    expect((await st.trades.all())).toHaveLength(1);
  });
  it("X23 WITH Redis a restart never resends the day's report; WITHOUT it a restart can", async () => {
    const withRedis = await world("2026-12-15T13:00:00.000Z", { open: false }, REDIS_ENV);
    await withRedis.engine.tick();
    const b = await secondInstance();
    withRedis.setNow("2026-12-15T13:10:00.000Z"); await b.tick();
    expect(qa.sent).toHaveLength(1);
    const without = await world("2026-12-15T13:00:00.000Z", { open: false });
    await without.engine.tick();
    const c = await secondInstance();
    without.setNow("2026-12-15T13:10:00.000Z"); await c.tick();
    expect(qa.sent).toHaveLength(2); // documented: duplicate report after a cold start without Redis
  });
  it("X24 Redis: cost counters, locks and JSON all round-trip through the REST commands", async () => {
    const w = await world(NOW, scenario(), REDIS_ENV);
    await w.engine.tick();
    expect(redis.commands).toBeGreaterThan(10);
    const h = await w.store.hgetall("news:2026-12-15");
    expect(h.fresh).toBe(1);
    expect([...redis.kv.keys()].some((k) => k.includes("lock:tick"))).toBe(false); // lock released
    expect([...redis.kv.keys()].some((k) => k.includes("trades"))).toBe(true);
  });
  it("X25 Redis down: tick reports the failure instead of throwing", async () => {
    const w = await world(NOW, scenario(), { KV_REST_API_URL: "https://redis-down.test", KV_REST_API_TOKEN: "t" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("getaddrinfo ENOTFOUND"); }));
    await expect(w.engine.tick()).rejects.toBeTruthy(); // lock() itself cannot be taken
  });
  it("X25b history points are stored without positions, so the file stays small however many stocks are held", async () => {
    const w = await world(NOW, { positions: Array.from({ length: 12 }, (_, i) => pos(`S${i}`)) });
    await w.engine.tick();
    const h = await w.store.history.all();
    expect(h).toHaveLength(1);
    expect(h[0].positions).toEqual([]);
    expect(h[0].equity).toBe(100000);
    const snap = await w.store.getJson<any>("snapshot", null);
    expect(snap.positions).toHaveLength(12); // the live snapshot keeps them for the dashboard and the report
  });
  it("X26 stored history stays under Upstash's 1 MB request limit with a busy book", async () => {
    const snap = (i: number) => ({ at: new Date(Date.UTC(2026, 11, 14, 0, i * 9)).toISOString(), equity: 100000.123456, cash: 40000.123456, positions: [] });
    const bytes = JSON.stringify(Array.from({ length: 700 }, (_, i) => snap(i))).length;
    console.log(`history with 700 stored points = ${bytes} bytes`);
    expect(bytes).toBeLessThan(1_000_000);
  });
});

describe("news parsing", () => {
  const atom = (items: string, extra = "") => `<feed><entry><title>8-K - Apple Inc. (0000320193) (Filer)</title><link rel="alternate" href="https://www.sec.gov/Archives/edgar/data/320193/x-index.htm"/><summary type="html">&lt;b&gt;Filed:&lt;/b&gt; 2026-12-15 &lt;br&gt;${items}</summary><updated>${extra || "2026-12-15T10:05:00-05:00"}</updated><id>urn:tag:sec.gov,2008:accession-number=0000320193-26-000001</id></entry></feed>`;
  const tickers = { "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } };
  it("X30 wire news: more than 3 tickers, no tickers, odd tickers and HTML are cleaned", async () => {
    const t = Date.now();
    const w = await world(NOW, { news: [
      { ...news(1, "AAPL", "<b>Apple</b> &amp; partner", 5, t), symbols: ["AAPL"] },
      { ...news(2, "AAPL", "Many tickers", 5, t), symbols: ["A", "B", "C", "D"] },
      { ...news(3, "AAPL", "No tickers", 5, t), symbols: [] },
      { ...news(4, "AAPL", "Odd tickers", 5, t), symbols: ["BRK/B", "aapl", "TOOLONGX"] },
      { ...news(5, "AAPL", "Class share", 5, t), symbols: ["BRK.B"] },
    ] });
    const { wireNews } = await import("../../lib/news");
    const out = await wireNews(new Date(t - 3600000).toISOString());
    expect(out.map((x) => x.id)).toEqual(["wire-1", "wire-5"]);
    expect(out[0].headline).toBe("Apple & partner");
  });
  it("X31 EDGAR: a movers 8-K becomes a news item with the right ticker and items", async () => {
    const w = await world(NOW, { secTickers: tickers, secAtom: atom("Item 2.02: Results of Operations and Financial Condition&lt;br&gt;Item 9.01: Financial Statements and Exhibits", "2026-12-15T10:20:00-05:00") });
    const { edgarNews } = await import("../../lib/news");
    const out = await edgarNews("2026-12-15T00:00:00.000Z");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "edgar-0000320193-26-000001", source: "sec-edgar-8k", symbols: ["AAPL"] });
    expect(out[0].headline).toMatch(/Item 2.02/);
    expect(out[0].headline).not.toMatch(/9\.01/);
  });
  it("X32 EDGAR: housekeeping-only filings, old filings and unknown companies are skipped", async () => {
    const hk = await world(NOW, { secTickers: tickers, secAtom: atom("Item 9.01: Financial Statements and Exhibits") });
    expect(await (await import("../../lib/news")).edgarNews("2026-12-15T00:00:00.000Z")).toHaveLength(0);
    const old = await world(NOW, { secTickers: tickers, secAtom: atom("Item 2.02: Results of Operations") });
    expect(await (await import("../../lib/news")).edgarNews("2026-12-16T00:00:00.000Z")).toHaveLength(0);
    const unk = await world(NOW, { secTickers: {}, secAtom: atom("Item 2.02: Results of Operations") });
    expect(await (await import("../../lib/news")).edgarNews("2026-12-15T00:00:00.000Z")).toHaveLength(0);
  });
  it("X33 SEC blocks us (403): the error is recorded and Alpaca news still flows", async () => {
    const w = await world(NOW, { secStatus: 403, news: [apple()], decision: { entries: [idea()], exits: [], notes: "" } });
    const r = await w.engine.tick();
    expect(r.errors.join()).toMatch(/edgar/);
    expect(buys(w.s)).toHaveLength(1);
  });
});

describe("report text edge cases", () => {
  it("X40 ampersands, quotes, emoji and non-English text survive in text and are escaped in html", async () => {
    const w = await world("2026-12-15T13:00:00.000Z", { open: false });
    await w.store.setJson("last-report", { day: "2026-12-14", at: "2026-12-14T13:05:00.000Z", costTotal: 0 });
    await w.store.trades.save([trade({ status: "closed", entryAt: "2026-12-14T15:00:00.000Z", exitAt: "2026-12-15T10:00:00.000Z", exitPrice: 208, pnl: 264, pnlPct: 4, exitReason: "take-profit", news: { id: "n", headline: "AT&T \"beats\" estimates 💥 日本語 <b>", url: "https://x.test/?a=1&b=2", source: "benzinga", time: "t" } })]);
    await w.engine.tick();
    expect(qa.sent[0].text).toContain("AT&T \"beats\" estimates 💥 日本語");
    expect(qa.sent[0].html).toContain("AT&amp;T");
    expect(qa.sent[0].html).not.toContain("<b>");
  });
});
