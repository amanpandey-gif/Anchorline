// Storage on Upstash Redis (REST, plain fetch). Falls back to memory when no Redis is configured (local dry runs).
// Every key is prefixed, so this can share a Redis database with other projects.

const PREFIX = "anchorline:";
const mem = new Map<string, string>();

function cfg(): { url: string; token: string } | null {
  const e = process.env;
  // Values pasted into dashboards sometimes carry quotes, spaces or a literal \n: clean them.
  const clean = (v?: string) => (v ?? "").replace(/\\n/g, "").replace(/^["'\s]+|["'\s]+$/g, "");
  const url = clean(e.UPSTASH_REDIS_REST_URL || e.KV_REST_API_URL);
  const token = clean(e.UPSTASH_REDIS_REST_TOKEN || e.KV_REST_API_TOKEN);
  return /^https?:\/\//.test(url) && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

export function storageKind(): "redis" | "memory" {
  return cfg() ? "redis" : "memory";
}

async function cmd(args: (string | number)[]): Promise<unknown> {
  const c = cfg();
  if (!c) throw new Error("no redis");
  const res = await fetch(c.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
  const j = (await res.json()) as { result?: unknown; error?: string };
  if (!res.ok || j.error) throw new Error(`redis: ${j.error ?? res.status}`);
  return j.result;
}

export async function getJson<T>(key: string, fallback: T): Promise<T> {
  const k = PREFIX + key;
  let raw: string | null;
  if (cfg()) raw = (await cmd(["GET", k])) as string | null;
  else raw = mem.get(k) ?? null;
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function setJson(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
  const k = PREFIX + key;
  const raw = JSON.stringify(value);
  if (cfg()) await cmd(ttlSeconds ? ["SET", k, raw, "EX", ttlSeconds] : ["SET", k, raw]);
  else mem.set(k, raw);
}

/** Take a lock. Returns a token when acquired, else null. */
export async function lock(key: string, ttlSeconds: number): Promise<string | null> {
  const token = Math.random().toString(36).slice(2);
  const k = PREFIX + "lock:" + key;
  if (cfg()) {
    const r = await cmd(["SET", k, token, "NX", "EX", ttlSeconds]);
    return r === "OK" ? token : null;
  }
  if (mem.has(k)) return null;
  mem.set(k, token);
  return token;
}

export async function unlock(key: string, token: string): Promise<void> {
  const k = PREFIX + "lock:" + key;
  if (cfg()) {
    await cmd(["EVAL", "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end", 1, k, token]);
  } else if (mem.get(k) === token) mem.delete(k);
}

/** Atomically add to a numeric field of a hash (used for daily cost counters). */
export async function hincr(key: string, field: string, by: number): Promise<void> {
  const k = PREFIX + key;
  if (cfg()) {
    await cmd(["HINCRBYFLOAT", k, field, by]);
    return;
  }
  const cur = JSON.parse(mem.get(k) ?? "{}") as Record<string, number>;
  cur[field] = (cur[field] ?? 0) + by;
  mem.set(k, JSON.stringify(cur));
}

export async function hgetall(key: string): Promise<Record<string, number>> {
  const k = PREFIX + key;
  if (cfg()) {
    const r = (await cmd(["HGETALL", k])) as string[] | null;
    const out: Record<string, number> = {};
    for (let i = 0; r && i < r.length; i += 2) out[r[i]] = Number(r[i + 1]);
    return out;
  }
  return JSON.parse(mem.get(k) ?? "{}") as Record<string, number>;
}

// ---- typed helpers for the pilot's records ----
import type { InstructionRecord, LogEntry, Snapshot, SourceStat, Trade } from "./types";

export const trades = {
  all: () => getJson<Trade[]>("trades", []),
  save: (t: Trade[]) => setJson("trades", t),
};
export const sources = {
  all: () => getJson<Record<string, SourceStat>>("sources", {}),
  save: (s: Record<string, SourceStat>) => setJson("sources", s),
};
export const instructions = {
  all: () => getJson<InstructionRecord[]>("instructions", []),
  save: (i: InstructionRecord[]) => setJson("instructions", i),
};
export const history = {
  all: () => getJson<Snapshot[]>("history", []),
  save: (h: Snapshot[]) => setJson("history", h),
};
export const seenNews = {
  all: () => getJson<string[]>("seen-news", []),
  save: (s: string[]) => setJson("seen-news", s.slice(-1500)),
};

export async function log(kind: string, message: string): Promise<void> {
  const entries = await getJson<LogEntry[]>("log", []);
  entries.push({ at: new Date().toISOString(), kind, message: message.slice(0, 400) });
  await setJson("log", entries.slice(-300));
}
