// Alpaca client (plain fetch). PAPER trading only: the trading base URL is fixed to the paper host.

const TRADING = "https://paper-api.alpaca.markets";
const DATA = "https://data.alpaca.markets";

function headers(): Record<string, string> {
  const id = process.env.BROKER_KEY_ID;
  const secret = process.env.BROKER_SECRET_KEY;
  if (!id || !secret) throw new Error("Alpaca keys are not set");
  return { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret, "Content-Type": "application/json" };
}

async function call<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(base + path, { ...init, headers: { ...headers(), ...(init?.headers ?? {}) }, cache: "no-store", signal: AbortSignal.timeout(12000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`alpaca ${init?.method ?? "GET"} ${path} ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export type Clock = { timestamp: string; is_open: boolean; next_open: string; next_close: string };
export type Account = { equity: string; cash: string; buying_power: string; status: string; trading_blocked: boolean; last_equity: string };
export type Position = { symbol: string; qty: string; avg_entry_price: string; market_value: string; current_price: string; unrealized_pl: string; unrealized_plpc: string };
export type Order = {
  id: string;
  client_order_id: string;
  symbol: string;
  status: string;
  qty: string;
  filled_qty: string;
  filled_avg_price: string | null;
  filled_at: string | null;
  order_type?: string;
  type?: string;
  side: string;
  legs?: Order[] | null;
  stop_price?: string | null;
  limit_price?: string | null;
};
export type Asset = { symbol: string; tradable: boolean; status: string; exchange: string; fractionable: boolean };
export type Snapshot = { latestTrade?: { p: number }; latestQuote?: { ap: number; bp: number }; dailyBar?: { v: number } };

export const alpaca = {
  clock: () => call<Clock>(TRADING, "/v2/clock"),
  calendar: (start: string, end: string) => call<{ date: string; open: string; close: string }[]>(TRADING, `/v2/calendar?start=${start}&end=${end}`),
  account: () => call<Account>(TRADING, "/v2/account"),
  positions: () => call<Position[]>(TRADING, "/v2/positions"),
  asset: (symbol: string) => call<Asset>(TRADING, `/v2/assets/${encodeURIComponent(symbol)}`),
  order: (id: string) => call<Order>(TRADING, `/v2/orders/${id}?nested=true`),
  orders: (query = "status=all&limit=100&nested=true") => call<Order[]>(TRADING, `/v2/orders?${query}`),
  cancel: (id: string) => call<unknown>(TRADING, `/v2/orders/${id}`, { method: "DELETE" }),

  async snapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
    if (!symbols.length) return {};
    return call<Record<string, Snapshot>>(DATA, `/v2/stocks/snapshots?symbols=${symbols.map(encodeURIComponent).join(",")}&feed=iex`);
  },

  buyBracket(a: { symbol: string; qty: number; clientId: string; stopPrice: number; targetPrice: number }) {
    return call<Order>(TRADING, "/v2/orders", {
      method: "POST",
      body: JSON.stringify({
        symbol: a.symbol,
        qty: String(a.qty),
        side: "buy",
        type: "market",
        time_in_force: "gtc",
        order_class: "bracket",
        client_order_id: a.clientId,
        take_profit: { limit_price: a.targetPrice.toFixed(2) },
        stop_loss: { stop_price: a.stopPrice.toFixed(2) },
      }),
    });
  },

  sellMarket(a: { symbol: string; qty: number; clientId: string }) {
    return call<Order>(TRADING, "/v2/orders", {
      method: "POST",
      body: JSON.stringify({ symbol: a.symbol, qty: String(a.qty), side: "sell", type: "market", time_in_force: "day", client_order_id: a.clientId }),
    });
  },

  async news(startIso: string, limit = 50, symbols?: string, endIso?: string): Promise<AlpacaNews[]> {
    const extra = (symbols ? `&symbols=${encodeURIComponent(symbols)}` : "") + (endIso ? `&end=${encodeURIComponent(endIso)}` : "");
    const r = await call<{ news: AlpacaNews[] }>(DATA, `/v1beta1/news?start=${encodeURIComponent(startIso)}&limit=${limit}&sort=desc&include_content=false${extra}`);
    return r.news ?? [];
  },
};

export type AlpacaNews = { id: number; headline: string; summary: string; created_at: string; url: string; source: string; symbols: string[]; author?: string };

export const num = (s: string | null | undefined) => (s == null ? NaN : Number(s));
