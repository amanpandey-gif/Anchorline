// One tick of the pilot. A scheduler calls /api/tick every few minutes; each call does everything that is due:
// read the client's emails, settle finished trades, sell what has to go, look for new trades, send the evening report.
// A lock stops two ticks overlapping, and every step is wrapped so one failure never stops the rest.

import { alpaca, num, type Order } from "./alpaca";
import { effective, PILOT, type Effective } from "./config";
import { decide, nameMatches, resolveAssets, type Candidate } from "./decide";
import { parseInstruction } from "./instructions";
import { mailConfigured, readInbox, sendMail } from "./mail";
import { buildReport } from "./report";
import { checkEntry, mustExitForTime, sessionsHeld, type PortfolioView } from "./risk";
import { collectNews } from "./news";
import { lessonFor, updateSource, weightOf } from "./sources";
import * as store from "./store";
import { etDate, istDate, istMinutes, minutesBetween } from "./time";
import type { InstructionRecord, Snapshot, Trade } from "./types";

const dry = () => process.env.DRY_RUN === "1";
const dashboardUrl = () =>
  process.env.PUBLIC_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://anchorline-pilot-v2.vercel.app");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type TickResult = {
  at: string;
  skipped?: string;
  marketOpen?: boolean;
  equity?: number;
  opened: string[];
  closed: string[];
  instructions: number;
  reportSent: boolean;
  notes: string[];
  errors: string[];
};

export async function tick(): Promise<TickResult> {
  const res: TickResult = { at: new Date().toISOString(), opened: [], closed: [], instructions: 0, reportSent: false, notes: [], errors: [] };
  const token = await store.lock("tick", 200);
  if (!token) return { ...res, skipped: "another tick is running" };
  try {
    try {
      await run(res);
    } catch (e) {
      res.errors.push(msg(e));
      await store.log("error", `tick failed: ${msg(e)}`).catch(() => undefined);
    }
    // The evening report must go out even when the broker or the AI is down, so it never depends on run() succeeding.
    await step(res, "report", async () => {
      const now = new Date();
      res.reportSent = await maybeReport(now, now.toISOString());
    });
  } finally {
    await store.unlock("tick", token).catch(() => undefined);
  }
  await store.setJson("last-tick", res).catch(() => undefined);
  return res;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

async function step<T>(res: TickResult, name: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    res.errors.push(`${name}: ${msg(e)}`);
    await store.log("error", `${name}: ${msg(e)}`).catch(() => undefined);
    return undefined;
  }
}

async function run(res: TickResult) {
  const now = new Date();
  const nowIso = now.toISOString();
  const todayET = etDate(now);
  const [clock, account, positions] = await Promise.all([alpaca.clock(), alpaca.account(), alpaca.positions()]);
  const marketOpen = clock.is_open;
  const minutesToClose = marketOpen ? minutesBetween(clock.timestamp, clock.next_close) : Infinity;
  res.marketOpen = marketOpen;
  // Remember that the system really watched an open session, so a quiet-day report can say why nothing happened truthfully.
  if (marketOpen) await store.hincr(`news:${istDate(now)}`, "openTicks", 1).catch(() => undefined);
  const equity = num(account.equity);
  const cash = num(account.cash);
  res.equity = equity;
  if (account.trading_blocked) res.errors.push("Alpaca says trading is blocked on this account");

  // 1. The client's emails.
  const instrCount = await step(res, "inbox", () => processInbox(res, equity, cash, positions.length));
  res.instructions = instrCount ?? 0;
  const records = await store.instructions.all();
  let eff = effective(records.filter((r) => r.applied).map((r) => r.overrides));

  // 2. Settle trades that closed on their own (stop-loss or take-profit) and sync prices.
  const first = (await store.trades.all()).filter((t) => t.status === "open").map((t) => t.entrySession).sort()[0] ?? todayET;
  const cal = await step(res, "calendar", () => alpaca.calendar(first < todayET ? first : todayET, todayET));
  const sessionDates = (cal ?? []).map((c) => c.date);
  let trs = await store.trades.all();
  trs = (await step(res, "reconcile", () => reconcile(trs, sessionDates, res))) ?? trs;
  trs = (await step(res, "adopt", () => adoptOrphans(trs, positions, res))) ?? trs;
  for (const t of trs) {
    const p = positions.find((x) => x.symbol === t.symbol);
    if (t.status === "open" && p) t.pnlPct = +(num(p.unrealized_plpc) * 100).toFixed(2);
  }

  // 3. Sell what the rules say must go.
  const pilotOver = todayET > PILOT.lastSessionET;
  const lastDay = todayET === PILOT.lastSessionET;
  if (marketOpen) {
    for (const t of trs.filter((x) => x.status === "open")) {
      const held = sessionsHeld(t.entrySession, sessionDates, todayET);
      let why = mustExitForTime(eff, held, minutesToClose, marketOpen);
      if (!why.exit && (pilotOver || (lastDay && minutesToClose <= eff.exitWindowMinutes))) why = { exit: true, reason: "end of the pilot, closing everything" };
      if (why.exit) await step(res, `exit ${t.symbol}`, () => exitTrade(t, why.reason, sessionDates, todayET, res));
    }
  }

  // 4. Look for new trades.
  const canEnter = marketOpen && !pilotOver && !(lastDay && minutesToClose <= 120) && minutesToClose > eff.lastEntryMinutesBeforeClose;
  if (canEnter) await step(res, "entries", () => findEntries(res, eff, trs, positions, equity, cash, todayET, sessionDates, nowIso));
  else if (marketOpen) res.notes.push("entries closed for now (end of session or end of pilot)");
  else res.notes.push("market is closed");

  await store.trades.save(trs);

  // 5. Snapshot for the dashboard.
  await step(res, "snapshot", async () => {
    const snap = await takeSnapshot(nowIso);
    const h = await store.history.all();
    if (!h.length || minutesBetween(h[h.length - 1].at, nowIso) >= 9) {
      // The charts only need the value over time. Keeping every position in every point would pass the 1 MB request
      // limit of the free Redis plan once a busy book has been running for a few days.
      h.push({ ...snap, positions: [] });
      await store.history.save(h.slice(-700));
    }
    await store.setJson("snapshot", snap);
  });
}

async function takeSnapshot(at: string): Promise<Snapshot> {
  const [a, ps] = await Promise.all([alpaca.account(), alpaca.positions()]);
  return {
    at,
    equity: num(a.equity),
    cash: num(a.cash),
    positions: ps.map((p) => ({
      symbol: p.symbol,
      qty: num(p.qty),
      marketValue: num(p.market_value),
      avgEntry: num(p.avg_entry_price),
      price: num(p.current_price),
      unrealizedPl: num(p.unrealized_pl),
      unrealizedPlPct: num(p.unrealized_plpc) * 100,
    })),
  };
}

// ---------------------------------------------------------------- settling trades

/**
 * Safety net: if Alpaca holds a stock that one of our orders opened but our own records lack it (for example after a
 * storage fault), rebuild the record from the order so the hold limit and the dashboard still cover it.
 */
async function adoptOrphans(trs: Trade[], positions: Awaited<ReturnType<typeof alpaca.positions>>, res: TickResult): Promise<Trade[]> {
  const known = new Set(trs.filter((t) => t.status === "open").map((t) => t.symbol));
  const orphans = positions.filter((p) => !known.has(p.symbol));
  if (!orphans.length) return trs;
  const orders = await alpaca.orders("status=all&limit=100&nested=true");
  const out = [...trs];
  for (const p of orphans) {
    const o = orders.find((x) => x.symbol === p.symbol && x.side === "buy" && x.client_order_id.startsWith("anl-") && x.status === "filled");
    if (!o || !o.filled_at) continue;
    const at = o.filled_at;
    const items = await alpaca.news(new Date(new Date(at).getTime() - 6 * 3600_000).toISOString(), 5, p.symbol, at).catch(() => []);
    const n = items[0];
    const stop = (o.legs ?? []).find((l) => l.stop_price);
    const tp = (o.legs ?? []).find((l) => l.limit_price);
    out.push({
      id: o.client_order_id,
      symbol: p.symbol,
      qty: num(o.filled_qty),
      entryPrice: num(o.filled_avg_price),
      entryAt: at,
      entrySession: etDate(new Date(at)),
      orderId: o.id,
      stopPrice: num(stop?.stop_price),
      targetPrice: num(tp?.limit_price),
      news: n
        ? { id: `wire-${n.id}`, headline: n.headline, url: n.url, source: (n.source || "wire").toLowerCase(), time: n.created_at }
        : { id: "unknown", headline: "News item not recovered", url: "", source: "unknown", time: at },
      rationale: `Bought on the latest news for ${p.symbol} at the time of the order${n ? `: ${n.headline}` : ""}. The original written reason was lost to a storage fault and this record was rebuilt from the order.`,
      confidence: 0.6,
      expectedMovePct: 0,
      sourceWeightAtEntry: 1,
      instructionCheck: "no special instructions",
      status: "open",
    });
    await store.log("note", `rebuilt the record for ${p.symbol} from its order`);
    res.notes.push(`rebuilt the record for ${p.symbol}`);
  }
  return out;
}

async function closeTrade(t: Trade, price: number, at: string, reason: string, sessionDates: string[]) {
  t.status = "closed";
  t.exitPrice = +price.toFixed(4);
  t.exitAt = at;
  t.exitReason = reason;
  t.pnl = +((price - t.entryPrice) * t.qty).toFixed(2);
  t.pnlPct = +(((price - t.entryPrice) / t.entryPrice) * 100).toFixed(2);
  t.sessionsHeld = sessionsHeld(t.entrySession, sessionDates, etDate(new Date(at)));
  const all = await store.sources.all();
  const before = weightOf(all, t.news.source);
  all[t.news.source] = updateSource(all[t.news.source], t.pnlPct);
  t.lesson = lessonFor(t, before, all[t.news.source].weight);
  await store.sources.save(all);
  await store.log("trade", `closed ${t.symbol} ${t.pnlPct}% (${reason}). ${t.lesson}`);
}

async function reconcile(trs: Trade[], sessionDates: string[], res: TickResult): Promise<Trade[]> {
  const keep: Trade[] = [];
  for (const t of trs) {
    if (t.status !== "open") {
      keep.push(t);
      continue;
    }
    try {
      if (t.exitOrderId) {
        const o = await alpaca.order(t.exitOrderId);
        if (o.status === "filled") {
          await closeTrade(t, num(o.filled_avg_price), o.filled_at ?? new Date().toISOString(), t.exitReason ?? "sold", sessionDates);
          res.closed.push(`${t.symbol} ${t.pnlPct}%`);
        } else if (["canceled", "rejected", "expired"].includes(o.status)) t.exitOrderId = undefined;
        keep.push(t);
        continue;
      }
      const parent = await alpaca.order(t.orderId);
      if (["canceled", "rejected", "expired"].includes(parent.status) && num(parent.filled_qty) === 0) {
        await store.log("note", `entry order for ${t.symbol} never filled (${parent.status}); trade dropped`);
        continue;
      }
      const leg = (parent.legs ?? []).find((l) => l.status === "filled");
      if (leg) {
        const reason = (leg.order_type ?? leg.type) === "limit" ? "take-profit target hit" : "stop-loss hit";
        await closeTrade(t, num(leg.filled_avg_price), leg.filled_at ?? new Date().toISOString(), reason, sessionDates);
        res.closed.push(`${t.symbol} ${t.pnlPct}%`);
      }
    } catch (e) {
      res.errors.push(`reconcile ${t.symbol}: ${msg(e)}`);
    }
    keep.push(t);
  }
  return keep;
}

async function exitTrade(t: Trade, reason: string, sessionDates: string[], todayET: string, res: TickResult) {
  if (t.exitOrderId) return; // a sell is already on its way
  if (dry()) {
    res.notes.push(`[dry run] would sell ${t.symbol}: ${reason}`);
    return;
  }
  const parent = await alpaca.order(t.orderId);
  for (const leg of parent.legs ?? []) {
    if (["new", "held", "accepted", "pending_new", "partially_filled"].includes(leg.status)) await alpaca.cancel(leg.id).catch(() => undefined);
  }
  await sleep(800);
  let sell: Order;
  try {
    sell = await alpaca.sellMarket({ symbol: t.symbol, qty: t.qty, clientId: `anl-x-${Date.now()}-${t.symbol}` });
  } catch (e) {
    // most likely the stop or target filled a moment ago: the next reconcile settles it
    res.notes.push(`sell ${t.symbol} not placed (${msg(e)})`);
    return;
  }
  t.exitOrderId = sell.id;
  t.exitReason = reason;
  for (let i = 0; i < 5; i++) {
    await sleep(1200);
    const o = await alpaca.order(sell.id);
    if (o.status === "filled") {
      await closeTrade(t, num(o.filled_avg_price), o.filled_at ?? new Date().toISOString(), reason, sessionDates);
      res.closed.push(`${t.symbol} ${t.pnlPct}%`);
      return;
    }
  }
  res.notes.push(`sell ${t.symbol} submitted, waiting for the fill`);
}

// ---------------------------------------------------------------- new trades

async function findEntries(
  res: TickResult,
  eff: Effective,
  trs: Trade[],
  positions: Awaited<ReturnType<typeof alpaca.positions>>,
  equity: number,
  cash: number,
  todayET: string,
  sessionDates: string[],
  nowIso: string,
) {
  const cursor = await store.getJson<string>("news-cursor", new Date(Date.now() - 90 * 60000).toISOString());
  const since = new Date(new Date(cursor).getTime() - 3 * 60000).toISOString();
  const { items, errors } = await collectNews(since);
  res.errors.push(...errors);
  const seen = new Set(await store.seenNews.all());
  const fresh = items.filter((i) => !seen.has(i.id) && Date.now() - new Date(i.time).getTime() < 4 * 3600_000);
  if (!fresh.length) {
    await store.setJson("news-cursor", nowIso);
    res.notes.push("no new news");
    return;
  }

  const assetCache = await store.getJson<Record<string, { name: string; ok: boolean }>>("asset-cache", {});
  await resolveAssets(fresh.flatMap((i) => i.symbols), assetCache);
  await store.setJson("asset-cache", assetCache);

  const valid: { item: (typeof fresh)[number]; symbol: string; company: string }[] = [];
  const dropped: string[] = [];
  for (const item of fresh) {
    const hit = item.symbols.find((s) => assetCache[s]?.ok && (item.source === "sec-edgar-8k" || nameMatches(assetCache[s].name, `${item.headline} ${item.summary}`)));
    if (hit) valid.push({ item, symbol: hit, company: assetCache[hit].name });
    else dropped.push(item.id);
  }

  const day = istDate(new Date(nowIso));
  await store.hincr(`news:${day}`, "fresh", fresh.length).catch(() => undefined);
  await store.hincr(`news:${day}`, "tradable", valid.length).catch(() => undefined);
  const batch = valid.slice(0, 25);
  const leftover = valid.slice(25);
  const snaps = await alpaca.snapshots([...new Set(batch.map((b) => b.symbol))]).catch(() => ({}) as Awaited<ReturnType<typeof alpaca.snapshots>>);
  const sources = await store.sources.all();
  const cands: Candidate[] = [];
  for (const b of batch) {
    const s = snaps[b.symbol] as { latestTrade?: { p: number }; prevDailyBar?: { c: number } } | undefined;
    const price = s?.latestTrade?.p;
    if (!price) {
      dropped.push(b.item.id);
      continue;
    }
    const prev = s?.prevDailyBar?.c;
    cands.push({ ...b.item, symbol: b.symbol, company: b.company, price, dayChangePct: prev ? ((price - prev) / prev) * 100 : 0, sourceWeight: weightOf(sources, b.item.source) });
  }

  const processed = [...dropped, ...cands.map((c) => c.id)];
  if (!cands.length) {
    await store.seenNews.save([...seen, ...processed]);
    await store.setJson("news-cursor", leftover.length ? leftover[leftover.length - 1].item.time : nowIso);
    res.notes.push(`news checked: ${fresh.length} item(s), none tradable`);
    return;
  }

  const open = trs.filter((t) => t.status === "open");
  const lessons = trs.filter((t) => t.lesson).map((t) => t.lesson as string);
  await store.hincr(`news:${day}`, "analysed", cands.length).catch(() => undefined);
  const decision = await decide({ now: nowIso, eff, candidates: cands, held: open, weights: sources, lessons, equity });
  await store.seenNews.save([...seen, ...processed]);
  await store.setJson("news-cursor", leftover.length ? leftover[leftover.length - 1].item.time : nowIso);
  await store.hincr(`news:${day}`, "ideas", decision.entries.length).catch(() => undefined);
  if (decision.notes) await store.log("note", decision.notes);
  res.notes.push(`analysed ${cands.length} item(s): ${decision.entries.length} idea(s), ${decision.exits.length} exit(s)`);

  // exits the model asks for (bad news on something we hold)
  for (const x of decision.exits) {
    const t = open.find((o) => o.symbol === x.symbol.toUpperCase());
    if (t) await step(res, `news exit ${t.symbol}`, () => exitTrade(t, `bad news: ${x.reason}`.slice(0, 200), sessionDates, todayET, res));
  }

  // entries
  const pv: PortfolioView = {
    equity,
    cash,
    openSymbols: [...new Set([...open.map((o) => o.symbol), ...positions.map((p) => p.symbol)])],
    openCount: open.length,
    newTradesToday: trs.filter((t) => t.entrySession === todayET).length,
    marketValueBySymbol: Object.fromEntries(positions.map((p) => [p.symbol, num(p.market_value)])),
  };
  const ranked = decision.entries
    .map((e) => ({ e, c: cands.find((c) => c.id === e.newsId && c.symbol === e.symbol.toUpperCase()) }))
    .filter((x): x is { e: (typeof decision.entries)[number]; c: Candidate } => !!x.c)
    .sort((a, b) => b.e.confidence * b.c.sourceWeight - a.e.confidence * a.c.sourceWeight);

  let placed = 0;
  for (const { e, c } of ranked) {
    if (placed >= eff.maxNewPerTick) break;
    if (c.dayChangePct > 12) {
      await store.log("skip", `${c.symbol}: already up ${c.dayChangePct.toFixed(1)}% today, not chasing`);
      continue;
    }
    const chk = checkEntry(eff, pv, { symbol: c.symbol, price: c.price, confidence: e.confidence, sourceWeight: c.sourceWeight });
    if (!chk.ok) {
      await store.log("skip", `${c.symbol}: ${chk.reason}`);
      continue;
    }
    const stopPrice = +(c.price * (1 - eff.stopLossPct)).toFixed(2);
    const targetPrice = +(c.price * (1 + eff.takeProfitPct)).toFixed(2);
    if (dry()) {
      res.notes.push(`[dry run] would buy ${chk.qty} ${c.symbol} at ~${c.price} (conf ${e.confidence}): ${e.rationale}`);
      placed++;
      continue;
    }
    const clientId = `anl-${Date.now().toString(36)}-${c.symbol}`;
    let order: Order;
    try {
      order = await alpaca.buyBracket({ symbol: c.symbol, qty: chk.qty, clientId, stopPrice, targetPrice });
    } catch (err) {
      await store.log("error", `buy ${c.symbol} failed: ${msg(err)}`);
      res.errors.push(`buy ${c.symbol}: ${msg(err)}`);
      continue;
    }
    let fillPrice = c.price;
    let filled = false;
    for (let i = 0; i < 4; i++) {
      await sleep(1000);
      const o = await alpaca.order(order.id).catch(() => order);
      if (o.status === "filled") {
        fillPrice = num(o.filled_avg_price);
        filled = true;
        break;
      }
      if (["canceled", "rejected", "expired"].includes(o.status)) break;
    }
    trs.push({
      id: clientId,
      symbol: c.symbol,
      qty: chk.qty,
      entryPrice: +fillPrice.toFixed(4),
      entryAt: new Date().toISOString(),
      entrySession: todayET,
      orderId: order.id,
      stopPrice,
      targetPrice,
      news: { id: c.id, headline: c.headline, url: c.url, source: c.source, time: c.time },
      rationale: e.rationale,
      confidence: e.confidence,
      expectedMovePct: e.expectedMovePct,
      sourceWeightAtEntry: c.sourceWeight,
      instructionCheck: e.instructionCheck,
      status: "open",
    });
    pv.cash -= chk.notional;
    pv.openCount += 1;
    pv.newTradesToday += 1;
    pv.openSymbols.push(c.symbol);
    placed++;
    res.opened.push(`${c.symbol} x${chk.qty}${filled ? "" : " (pending fill)"}`);
    await store.log("trade", `bought ${chk.qty} ${c.symbol} at ${fillPrice}: ${e.rationale}`);
  }
}

// ---------------------------------------------------------------- inbox

async function processInbox(res: TickResult, equity: number, cash: number, openCount: number): Promise<number> {
  if (!mailConfigured()) return 0;
  const { accepted, ignored } = await readInbox();
  for (const ig of ignored) await store.log("note", `ignored email from ${ig.from || "unknown"}: ${ig.subject}${ig.reason ? ` (${ig.reason})` : ""}`);
  if (!accepted.length) return 0;
  const records = await store.instructions.all();
  let n = 0;
  for (const m of accepted) {
    if (records.some((r) => r.id === m.messageId)) continue;
    const eff = effective(records.filter((r) => r.applied).map((r) => r.overrides));
    const facts = `Equity $${equity.toFixed(0)}, cash $${cash.toFixed(0)}, ${openCount} open position(s). Current limits: max position ${(eff.maxPositionPct * 100).toFixed(1)}%, hold up to ${eff.maxHoldSessions} sessions, cash reserve ${(eff.cashReservePct * 100).toFixed(0)}%, ${eff.paused ? "PAUSED" : "trading"}.`;
    const parsed = await parseInstruction({ subject: m.subject, body: m.text, facts });
    const hasChange = Object.keys(parsed.overrides).length > 0;
    const rec: InstructionRecord = {
      id: m.messageId,
      receivedAt: m.date,
      from: m.from,
      subject: m.subject,
      body: m.text,
      intent: parsed.intent,
      summary: parsed.summary,
      overrides: parsed.overrides,
      applied: hasChange,
      replySent: false,
    };
    if (!dry()) {
      await sendMail({ to: m.from, subject: m.subject.startsWith("Re:") ? m.subject : `Re: ${m.subject}`, text: parsed.reply || "Received. No change to the pilot's conditions was needed.", inReplyTo: m.messageId })
        .then(() => (rec.replySent = true))
        .catch((e) => res.errors.push(`reply: ${msg(e)}`));
    }
    records.push(rec);
    await store.instructions.save(records);
    await store.log("note", `instruction from ${m.from}: ${parsed.summary}`);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- evening report

const REPORT_FROM_IST_MINUTES = 18 * 60 + 30; // 6:30 pm IST, ahead of the 8:00 pm IST US open

/** One plain sentence on why nothing was traded, from the day counters (used only on quiet days). */
export async function quietReason(sinceIso: string, now: Date, trs: Trade[]): Promise<string> {
  const from = istDate(new Date(sinceIso));
  const to = istDate(now);
  const sum = { fresh: 0, tradable: 0, analysed: 0, ideas: 0, openTicks: 0 };
  for (const d of new Set([from, to])) {
    const h = await store.hgetall(`news:${d}`).catch(() => ({}) as Record<string, number>);
    sum.fresh += h.fresh ?? 0;
    sum.tradable += h.tradable ?? 0;
    sum.analysed += h.analysed ?? 0;
    sum.ideas += h.ideas ?? 0;
    sum.openTicks += h.openTicks ?? 0;
  }
  const open = trs.filter((t) => t.status === "open").length;
  const parts: string[] = [];
  if (!sum.fresh && !sum.openTicks) parts.push("the US market was closed for the whole period, or the system had only just been switched on, so it saw no trading session and had no news to act on; the next US open is at 8:00 pm IST");
  else if (!sum.fresh) parts.push("the system kept watching the wires and SEC filings during the US session but no new item came in since the last report, so there was nothing to act on");
  else {
    parts.push(`it read ${sum.fresh} new news item(s); ${sum.tradable} were about a US-listed stock it could trade, and ${sum.analysed} were sent to the AI for judgement`);
    if (sum.ideas) parts.push(`${sum.ideas} idea(s) came back but none passed the risk rules (position size, cash reserve, daily limit or confidence)`);
    else parts.push("none was strong or specific enough to justify a trade under the pilot's rules");
  }
  if (open) parts.push(`${open} position(s) already open are simply being held until their sell date or their stop or target`);
  return parts.join("; ") + ".";
}

async function maybeReport(now: Date, nowIso: string): Promise<boolean> {
  const day = istDate(now);
  if (day < "2026-12-14" || day > "2026-12-19") return false;
  if (istMinutes(now) < REPORT_FROM_IST_MINUTES) return false;
  const last = await store.getJson<{ day: string; at: string; costTotal: number }>("last-report", { day: "", at: new Date(now.getTime() - 24 * 3600_000).toISOString(), costTotal: 0 });
  if (last.day === day) return false;
  const { rep, costTotal } = await composeReport(now, nowIso, last);
  if (dry()) {
    await store.log("note", `[dry run] report not sent: ${rep.subject}`);
    return false;
  }
  await sendMail({ to: process.env.REPORT_TO || "squad_1@pg27.mesaschool.co", subject: rep.subject, text: rep.text, html: rep.html });
  await store.setJson("last-report", { day, at: nowIso, costTotal });
  await store.log("note", `evening report sent: ${rep.subject}`);
  return true;
}

/** Build the report from what is stored now. Shared by the real evening send and the preview. */
async function composeReport(now: Date, nowIso: string, last: { at: string; costTotal: number }) {
  // Last stored reading; if there is none, ask the broker; if the broker is down too, fall back to the starting figures.
  const stored = await store.getJson<Snapshot | null>("snapshot", null).catch(() => null);
  const snap: Snapshot =
    stored ?? (await takeSnapshot(nowIso).catch(() => ({ at: nowIso, equity: PILOT.startingCash, cash: PILOT.startingCash, positions: [] }) as Snapshot));
  const [trs, sources, records, log] = await Promise.all([
    store.trades.all(),
    store.sources.all(),
    store.instructions.all(),
    store.getJson<{ at: string; kind: string; message: string }[]>("log", []),
  ]);
  const costTotal = await totalCost(now);
  const rep = buildReport({
    now: nowIso,
    since: last.at,
    trades: trs,
    snapshot: snap,
    sources,
    instructions: records,
    costUsdSince: Math.max(0, costTotal - last.costTotal),
    costUsdTotal: costTotal,
    log,
    dashboardUrl: dashboardUrl(),
    marketNote: await quietReason(last.at, now, trs).catch(() => ""),
  });
  return { rep, costTotal };
}

/**
 * Send a copy of the report to the system's own mailbox only (MAIL_ADDRESS), so the operator can see what the evening
 * email looks like. It never goes to the report recipient, and it does not count as the day's report.
 */
export async function previewReport(): Promise<{ subject: string }> {
  const to = process.env.MAIL_ADDRESS;
  if (!to) throw new Error("MAIL_ADDRESS is not set");
  const now = new Date();
  const nowIso = now.toISOString();
  const last = await store.getJson<{ day: string; at: string; costTotal: number }>("last-report", { day: "", at: new Date(now.getTime() - 24 * 3600_000).toISOString(), costTotal: 0 });
  const { rep } = await composeReport(now, nowIso, last);
  const note = "PREVIEW ONLY: sent to this mailbox, not to the report recipient. The official report still goes out automatically after 6:30 pm IST.";
  const subject = `[PREVIEW] ${rep.subject}`;
  await sendMail({ to, subject, text: `${note}\n\n${rep.text}`, html: `<p><b>${note}</b></p>${rep.html}` });
  await store.log("note", `report preview sent to the system mailbox: ${rep.subject}`);
  return { subject };
}

export async function totalCost(now = new Date()): Promise<number> {
  let sum = 0;
  const end = etDate(now);
  for (let d = new Date("2026-12-14T12:00:00Z"); etDate(d) <= end && d.getTime() < Date.now() + 86400000; d = new Date(d.getTime() + 86400000)) {
    const h = await store.hgetall(`cost:${etDate(d)}`);
    sum += h.usd ?? 0;
  }
  return sum;
}
