// Where the system reads from: Alpaca's news feed (wire stories tagged with tickers) and SEC EDGAR 8-K filings.
// Each item carries a "source" key. Trust in each source is learned from how its trades turn out (lib/sources.ts).

import { alpaca } from "./alpaca";
import { getJson, setJson } from "./store";
import type { NewsItem } from "./types";

const EDGAR_UA = process.env.EDGAR_USER_AGENT || `Anchorline pilot research ${process.env.SMTP_ADDRESS || "contact-unset"}`;

const strip = (s: string) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

export async function wireNews(sinceIso: string): Promise<NewsItem[]> {
  const raw = await alpaca.news(sinceIso, 50);
  return raw
    .filter((n) => n.symbols && n.symbols.length > 0 && n.symbols.length <= 3)
    .map((n) => ({
      id: `wire-${n.id}`,
      time: n.created_at,
      source: (n.source || "wire").toLowerCase(),
      headline: strip(n.headline),
      summary: strip(n.summary || "").slice(0, 500),
      url: n.url,
      symbols: n.symbols.filter((s) => /^[A-Z.]{1,5}$/.test(s)),
    }))
    .filter((n) => n.symbols.length > 0);
}

// ---- SEC EDGAR 8-K ----
let cikMemo: Record<string, string> | null = null;

async function cikMap(): Promise<Record<string, string>> {
  if (cikMemo) return cikMemo;
  const cached = await getJson<Record<string, string> | null>("cik-map", null);
  if (cached && Object.keys(cached).length > 1000) return (cikMemo = cached);
  const res = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": EDGAR_UA }, signal: AbortSignal.timeout(15000) });
  const j = (await res.json()) as Record<string, { cik_str: number; ticker: string }>;
  const map: Record<string, string> = {};
  for (const v of Object.values(j)) if (!map[String(v.cik_str)]) map[String(v.cik_str)] = v.ticker;
  try {
    await setJson("cik-map", map, 3 * 86400);
  } catch {
    /* too big for this store: keep it in memory only */
  }
  return (cikMemo = map);
}

// 8-K items that can move a stock. Housekeeping items (5.07 votes, 9.01 exhibits only) are skipped.
const MOVERS = ["1.01", "1.02", "2.01", "2.02", "2.05", "2.06", "3.01", "4.02", "5.02", "7.01", "8.01"];

export async function edgarNews(sinceIso: string): Promise<NewsItem[]> {
  const res = await fetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&count=40&output=atom", {
    headers: { "User-Agent": EDGAR_UA },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`edgar ${res.status}`);
  const xml = await res.text();
  const map = await cikMap();
  const out: NewsItem[] = [];
  for (const entry of xml.split("<entry>").slice(1)) {
    const title = /<title>([^<]*)<\/title>/.exec(entry)?.[1] ?? "";
    const link = /<link[^>]*href="([^"]+)"/.exec(entry)?.[1] ?? "";
    const updated = /<updated>([^<]*)<\/updated>/.exec(entry)?.[1] ?? "";
    const acc = /accession-number=([0-9-]+)/.exec(entry)?.[1] ?? "";
    const m = /^8-K\s*-\s*(.+?)\s*\((\d{10})\)/.exec(strip(title));
    if (!m || !acc || !link) continue;
    const time = new Date(updated).toISOString();
    if (time < sinceIso) continue;
    const ticker = map[String(Number(m[2]))];
    if (!ticker) continue;
    const items = [...strip(entry).matchAll(/Item (\d\.\d\d): ([^I]*?)(?=Item \d\.\d\d:|$)/g)].map((x) => ({ code: x[1], text: x[2].trim() }));
    const hits = items.filter((i) => MOVERS.includes(i.code));
    if (!hits.length) continue;
    out.push({
      id: `edgar-${acc}`,
      time,
      source: "sec-edgar-8k",
      headline: `${m[1]} filed an 8-K: ${hits.map((h) => `Item ${h.code} ${h.text}`).join("; ")}`.slice(0, 300),
      summary: "",
      url: link,
      symbols: [ticker],
    });
  }
  return out;
}

export async function collectNews(sinceIso: string): Promise<{ items: NewsItem[]; errors: string[] }> {
  const errors: string[] = [];
  const [wire, edgar] = await Promise.all([
    wireNews(sinceIso).catch((e) => (errors.push(`wire: ${e.message}`), [] as NewsItem[])),
    edgarNews(sinceIso).catch((e) => (errors.push(`edgar: ${e.message}`), [] as NewsItem[])),
  ]);
  const items = [...wire, ...edgar].sort((a, b) => (a.time < b.time ? 1 : -1));
  return { items, errors };
}
