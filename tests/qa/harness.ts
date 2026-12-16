// QA harness: runs the real engine against a fake Alpaca, fake Gemini, fake SEC and a fake mailbox.
// No network, no real money, no real email. Time is controlled with setSystemTime.
import { vi } from "vitest";

type Any = any;
export type Scenario = {
  now: Date;
  open: boolean;
  minutesToClose: number;
  alpacaDown: boolean;
  geminiDown: boolean;
  equity: string;
  cash: string;
  positions: Any[];
  calendar: string[];
  news: Any[];
  assets: Record<string, Any>;
  snapshots: Record<string, Any>;
  decision: Any; // what the fake Gemini returns for the trade decision
  instruction: Any; // what the fake Gemini returns for an email instruction
  orders: Record<string, Any>;
  placed: Any[]; // every POST /v2/orders body
  calls: { method: string; url: string }[];
  fillPrice: Record<string, number>;
  rejectBuys: boolean;
  geminiRaw?: string; // raw text the fake AI answers with (to test garbage)
  geminiStatus?: number; // HTTP error from the fake AI (e.g. 429)
  sellStatus: string; // status a new sell order comes back with
  dataStatus?: number; // HTTP error from Alpaca's data API (news/snapshots)
  secAtom?: string; // SEC EDGAR 8-K atom feed
  secTickers?: Any; // SEC company_tickers.json
  secStatus?: number;
};

export type QA = {
  sent: Any[]; // emails the system tried to send
  inbox: { accepted: Any[]; ignored: Any[] };
  mailOn: boolean;
  failSends: number; // the next N sends throw
  readInboxThrows: boolean;
};

export const qa: QA = ((globalThis as Any).__qa ??= { sent: [], inbox: { accepted: [], ignored: [] }, mailOn: true, failSends: 0, readInboxThrows: false });

// A tiny stand-in for Upstash Redis (REST): GET, SET [NX] [EX], the unlock EVAL, HINCRBYFLOAT, HGETALL.
export const redis = { kv: new Map<string, { v: string; exp?: number }>(), hash: new Map<string, Record<string, number>>(), commands: 0, maxValueBytes: 0 };
function redisHandler(a: Any[]): Response {
  redis.commands++;
  const live = (k: string) => { const e = redis.kv.get(k); if (e && e.exp && e.exp < Date.now()) { redis.kv.delete(k); return undefined; } return e; };
  const [cmd, k] = a;
  if (cmd === "GET") return json({ result: live(k)?.v ?? null });
  if (cmd === "SET") {
    const nx = a.includes("NX");
    const ex = a.indexOf("EX") >= 0 ? Number(a[a.indexOf("EX") + 1]) : undefined;
    redis.maxValueBytes = Math.max(redis.maxValueBytes, String(a[2]).length);
    if (nx && live(k)) return json({ result: null });
    redis.kv.set(k, { v: String(a[2]), exp: ex ? Date.now() + ex * 1000 : undefined });
    return json({ result: "OK" });
  }
  if (cmd === "EVAL") { const key = a[3], tok = a[4]; if (live(key)?.v === tok) { redis.kv.delete(key); return json({ result: 1 }); } return json({ result: 0 }); }
  if (cmd === "HINCRBYFLOAT") { const h = redis.hash.get(k) ?? {}; h[a[2]] = (h[a[2]] ?? 0) + Number(a[3]); redis.hash.set(k, h); return json({ result: String(h[a[2]]) }); }
  if (cmd === "HGETALL") { const h = redis.hash.get(k); return json({ result: h ? Object.entries(h).flatMap(([f, v]) => [f, String(v)]) : [] }); }
  return json({ error: `unsupported ${cmd}` }, 400);
}
export const REDIS_ENV = { KV_REST_API_URL: "https://fake-redis.test", KV_REST_API_TOKEN: "tok" };

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

export function baseScenario(now: Date): Scenario {
  return {
    now,
    open: true,
    minutesToClose: 330,
    alpacaDown: false,
    geminiDown: false,
    equity: "100000",
    cash: "100000",
    positions: [],
    calendar: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"],
    news: [],
    assets: { AAPL: { symbol: "AAPL", name: "Apple Inc. Common Stock", tradable: true, status: "active", exchange: "NASDAQ" } },
    snapshots: { AAPL: { latestTrade: { p: 200 }, prevDailyBar: { c: 198 } } },
    decision: { entries: [], exits: [], notes: "nothing" },
    instruction: { intent: "other", summary: "n/a", reply: "ok", blockSymbols: [], onlySymbols: [], rules: [] },
    orders: {},
    placed: [],
    calls: [],
    fillPrice: {},
    rejectBuys: false,
    sellStatus: "filled",
  };
}

export function installFetch(s: Scenario) {
  let n = 0;
  const impl = async (input: Any, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input.url;
    const u = new URL(url);
    const p = u.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    s.calls.push({ method, url });
    const nowIso = s.now.toISOString();

    if (u.host === "paper-api.alpaca.markets") {
      if (s.alpacaDown) return json({ message: "service unavailable" }, 503);
      if (p === "/v2/clock") return json({ timestamp: nowIso, is_open: s.open, next_open: nowIso, next_close: new Date(s.now.getTime() + s.minutesToClose * 60000).toISOString() });
      if (p === "/v2/account") return json({ equity: s.equity, cash: s.cash, buying_power: s.cash, status: "ACTIVE", trading_blocked: false, last_equity: s.equity });
      if (p === "/v2/positions") return json(s.positions);
      if (p === "/v2/calendar") return json(s.calendar.map((d) => ({ date: d, open: "09:30", close: "16:00" })));
      if (p.startsWith("/v2/assets/")) {
        const a = s.assets[decodeURIComponent(p.split("/").pop()!)];
        return a ? json(a) : json({ message: "asset not found" }, 404);
      }
      if (p === "/v2/orders" && method === "POST") {
        const b = JSON.parse(String(init?.body));
        s.placed.push(b);
        if (b.side === "buy" && s.rejectBuys) return json({ message: "insufficient buying power" }, 403);
        const id = `ord-${++n}`;
        const px = s.fillPrice[b.symbol] ?? s.snapshots[b.symbol]?.latestTrade?.p ?? 100;
        const st = b.side === "sell" ? s.sellStatus : "filled";
        const done = st === "filled";
        const o: Any = { id, client_order_id: b.client_order_id, symbol: b.symbol, status: st, qty: b.qty, filled_qty: done ? b.qty : "0", filled_avg_price: done ? String(px) : null, filled_at: done ? nowIso : null, side: b.side, type: b.type };
        if (b.order_class === "bracket") {
          o.legs = [
            { id: `${id}-tp`, status: "new", type: "limit", order_type: "limit", limit_price: b.take_profit.limit_price, side: "sell", filled_avg_price: null, filled_at: null },
            { id: `${id}-sl`, status: "new", type: "stop", order_type: "stop", stop_price: b.stop_loss.stop_price, side: "sell", filled_avg_price: null, filled_at: null },
          ];
        }
        s.orders[id] = o;
        return json(o);
      }
      if (p === "/v2/orders" && method === "GET") return json(Object.values(s.orders));
      if (p.startsWith("/v2/orders/")) {
        const id = p.split("/").pop()!;
        if (method === "DELETE") {
          for (const o of Object.values(s.orders)) for (const l of o.legs ?? []) if (l.id === id) l.status = "canceled";
          return json({});
        }
        const o = s.orders[id];
        return o ? json(o) : json({ message: "order not found" }, 404);
      }
      return json({ message: `unmocked ${p}` }, 404);
    }
    if (u.host === "data.alpaca.markets") {
      if (s.alpacaDown) return json({ message: "service unavailable" }, 503);
      if (s.dataStatus) return json({ message: "rate limited" }, s.dataStatus);
      if (p === "/v1beta1/news") return json({ news: s.news });
      if (p === "/v2/stocks/snapshots") return json(s.snapshots);
      return json({}, 404);
    }
    if (u.host === "fake-redis.test") return redisHandler(JSON.parse(String(init?.body)));
    if (u.host === "www.sec.gov") {
      if (s.secStatus) return new Response("denied", { status: s.secStatus });
      if (p.includes("company_tickers")) return json(s.secTickers ?? {});
      return new Response(s.secAtom ?? "<feed></feed>", { status: 200 });
    }
    if (u.host === "generativelanguage.googleapis.com") {
      if (s.geminiDown) return json({ error: { message: "overloaded" } }, 503);
      if (s.geminiStatus) return json({ error: { message: "quota" } }, s.geminiStatus);
      if (s.geminiRaw !== undefined) return json({ candidates: [{ content: { parts: [{ text: s.geminiRaw }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
      const body = JSON.parse(String(init?.body));
      const sys: string = body.systemInstruction?.parts?.[0]?.text ?? "";
      const out = sys.includes("emails from Karthik") ? s.instruction : s.decision;
      return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } });
    }
    return json({ message: `unmocked host ${u.host}` }, 500);
  };
  vi.stubGlobal("fetch", vi.fn(impl));
}

export function resetQA() {
  redis.kv.clear(); redis.hash.clear(); redis.commands = 0; redis.maxValueBytes = 0;
  qa.sent.length = 0;
  qa.inbox = { accepted: [], ignored: [] };
  qa.mailOn = true;
  qa.failSends = 0;
  qa.readInboxThrows = false;
}

const ENV_KEYS = ["BROKER_KEY_ID", "BROKER_SECRET_KEY", "AI_API_KEY", "SMTP_ADDRESS", "SMTP_APP_PASSWORD", "SCHEDULER_TOKEN", "SIMULATION_MODE", "REPORT_RECIPIENT", "ALLOWED_EMAILS", "APP_URL", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"];

/** Fresh module state (empty memory store), fake world, controlled clock. */
export async function world(at: string, over: Partial<Scenario> = {}, env: Record<string, string> = {}) {
  vi.resetModules();
  resetQA();
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, { BROKER_KEY_ID: "test-key", BROKER_SECRET_KEY: "test-secret", AI_API_KEY: "test-gemini", SMTP_ADDRESS: "pilot@example.test", SMTP_APP_PASSWORD: "x", SCHEDULER_TOKEN: "test-cron" }, env);
  const s = { ...baseScenario(new Date(at)), ...over };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(s.now);
  installFetch(s);
  const engine = await import("../../lib/engine");
  const store = await import("../../lib/store");
  return {
    s,
    engine,
    store,
    setNow(iso: string) {
      s.now = new Date(iso);
      vi.setSystemTime(s.now);
    },
  };
}

export const news = (id: number, symbol: string, headline: string, ageMin = 5, now = Date.now()) => ({ id, headline, summary: "", created_at: new Date(now - ageMin * 60000).toISOString(), url: `https://news.test/${id}`, source: "benzinga", symbols: [symbol] });

/** A second serverless container: fresh module state (own memory), same broker, same Redis. */
export async function secondInstance() {
  vi.resetModules();
  return import("../../lib/engine");
}


