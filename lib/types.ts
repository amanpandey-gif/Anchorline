export type NewsItem = {
  id: string;
  time: string; // ISO
  source: string; // trust key, e.g. "benzinga" or "sec-edgar-8k"
  headline: string;
  summary: string;
  url: string;
  symbols: string[];
};

export type Trade = {
  id: string; // our id, also the client_order_id
  symbol: string;
  qty: number;
  entryPrice: number;
  entryAt: string;
  entrySession: string; // ET date of the entry session, YYYY-MM-DD
  orderId: string;
  stopPrice: number;
  targetPrice: number;
  news: { id: string; headline: string; url: string; source: string; time: string };
  rationale: string;
  confidence: number;
  expectedMovePct: number;
  sourceWeightAtEntry: number;
  instructionCheck: string;
  status: "open" | "closed";
  exitAt?: string;
  exitOrderId?: string;
  exitPrice?: number;
  exitReason?: string;
  pnl?: number;
  pnlPct?: number;
  sessionsHeld?: number;
  lesson?: string;
};

export type SourceStat = { weight: number; wins: number; losses: number; totalPnlPct: number; trades: number };

export type Overrides = {
  paused?: boolean;
  maxPositionPct?: number; // 0.10 = 10%
  maxHoldSessions?: number; // 3 = sold within three trading days
  cashReservePct?: number;
  maxOpenPositions?: number;
  maxNewTradesPerDay?: number;
  minConfidence?: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  blockSymbols?: string[];
  onlySymbols?: string[];
  rules?: string[]; // free-text standing rules the decision step must follow
};

export type InstructionRecord = {
  id: string;
  receivedAt: string;
  from: string;
  subject: string;
  body: string;
  intent: "config_change" | "question" | "other";
  summary: string;
  overrides: Overrides;
  applied: boolean;
  replySent: boolean;
};

export type Snapshot = {
  at: string;
  equity: number;
  cash: number;
  positions: { symbol: string; qty: number; marketValue: number; avgEntry: number; price: number; unrealizedPl: number; unrealizedPlPct: number }[];
};

export type LogEntry = { at: string; kind: string; message: string };
