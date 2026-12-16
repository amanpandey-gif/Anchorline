# Anchorline pilot

A self-running paper-trading system for the AI end-term build. It reads public news and SEC 8-K filings,
buys a US stock only for one specific news event, sells within three trading days, learns which news
sources to trust, follows emailed changes from the client, and emails an evening report. Practice money only.

## How it runs
- `/api/tick` does one pass: read emails, settle closed trades, sell what is due, find new trades, send the report.
- A GitHub Action calls it every 5 minutes (`.github/workflows/tick.yml`). A lock makes overlapping calls harmless.
- Decisions: Gemini proposes trades. `lib/risk.ts` decides what is allowed (10% cap, cash reserve, 3-session hold,
  stop-loss and take-profit placed with every order). A bad model answer cannot break a rule.
- Learning: after each close the trigger source is scored (`lib/sources.ts`); trust changes position size.
- Email: Gmail SMTP/IMAP. Only mail from `ALLOWED_EMAILS` is acted on.
- Dashboards: `/karthik` (everything), `/anand` (summary), `/families` and `/family/[id]` (14 illustrative families).

## Setup
Copy `.env.example`, fill in the keys (Alpaca PAPER keys only), then `npm install`, `npm test`, `npm run build`.
`SIMULATION_MODE=1` logs decisions without placing orders or sending email.

## Layout
`lib/engine.ts` the tick, `lib/risk.ts` the rules, `lib/decide.ts` the model step, `lib/news.ts` sources,
`lib/mail.ts` + `lib/instructions.ts` email in and out, `lib/report.ts` the evening email, `lib/view.ts` + `app/` dashboards.

This is a learning exercise. Nothing here is investment advice.

