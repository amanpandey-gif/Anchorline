// The system's own mailbox (Gmail over SMTP and IMAP with an app password).
// Sends the evening report and replies; reads change instructions from the client.

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";

export type Inbound = { uid: number; messageId: string; from: string; subject: string; text: string; date: string };

function creds() {
  const user = process.env.MAIL_ADDRESS;
  const pass = (process.env.MAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  if (!user || !pass) throw new Error("mailbox is not configured");
  return { user, pass };
}

export function mailConfigured(): boolean {
  return !!process.env.MAIL_ADDRESS && !!process.env.MAIL_APP_PASSWORD;
}

export async function sendMail(m: { to: string; subject: string; text: string; html?: string; inReplyTo?: string }): Promise<string> {
  const c = creds();
  const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: c });
  const info = await t.sendMail({
    from: `Anchorline Pilot <${c.user}>`,
    to: m.to,
    subject: m.subject,
    text: m.text,
    html: m.html,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: m.inReplyTo } : {}),
  });
  return info.messageId;
}

/**
 * Is the From address real? Gmail writes an Authentication-Results header when it receives a mail (SPF, DKIM, DMARC).
 * A forged From fails it. Returns null when Gmail left no verdict, so the caller can decide; only the topmost header
 * written by Gmail itself is trusted, never ones that arrived inside the message.
 */
export function senderAuthentic(headerLines: string[], from: string): boolean | null {
  const line = headerLines.find((l) => /^authentication-results:\s*mx\.google\.com/i.test(l));
  if (!line) return null;
  const v = line.replace(/\s+/g, " ").toLowerCase();
  if (/dmarc=fail/.test(v)) return false;
  if (/dmarc=pass/.test(v)) return true;
  const domain = from.split("@")[1] ?? "";
  const m = /dkim=pass[^;]*?header\.[di]=@?([a-z0-9.-]+)/.exec(v);
  return !!m && !!domain && (domain === m[1] || domain.endsWith("." + m[1]));
}

const allowed = () =>
  (process.env.ALLOWED_SENDERS || "squad_1@pg27.mesaschool.co")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

/** Unread mail. Each message is marked read once fetched, so it is only ever seen once. */
export async function readInbox(): Promise<{ accepted: Inbound[]; ignored: { from: string; subject: string; reason?: string }[] }> {
  const c = creds();
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: c, logger: false });
  const accepted: Inbound[] = [];
  const ignored: { from: string; subject: string; reason?: string }[] = [];
  await client.connect();
  try {
    const lockBox = await client.getMailboxLock("INBOX");
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      for (const uid of uids.slice(0, 20)) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const p = await simpleParser(msg.source);
        const from = (p.from?.value?.[0]?.address || "").toLowerCase();
        const item = {
          uid,
          messageId: p.messageId || `uid-${uid}`,
          from,
          subject: p.subject || "(no subject)",
          text: (p.text || "").replace(/\r/g, "").split(/\nOn .+ wrote:\n/)[0].trim().slice(0, 4000),
          date: (p.date || new Date()).toISOString(),
        };
        // Robots (out-of-office, bounces, mailing lists) are never instructions, and answering them could start a reply loop.
        const h = (k: string) => String(p.headers?.get(k) ?? "").toLowerCase();
        const robot = (h("auto-submitted") && h("auto-submitted") !== "no") || /bulk|junk|list|auto_reply/.test(h("precedence")) || !!h("x-autoreply") || !!h("x-autorespond");
        if (robot) {
          ignored.push({ from, subject: item.subject, reason: "automatic reply or bulk mail" });
          await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
          continue;
        }
        const authentic = senderAuthentic((p.headerLines ?? []).map((h) => h.line), from);
        if (!allowed().includes(from)) ignored.push({ from, subject: item.subject });
        else if (authentic === false) ignored.push({ from, subject: item.subject, reason: "sender failed authentication (possible forgery)" });
        else accepted.push(item);
        await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      }
    } finally {
      lockBox.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return { accepted, ignored };
}
