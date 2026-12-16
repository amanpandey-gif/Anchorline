// Who may instruct the system (mailbox allow-list) and who may call its endpoints (secret).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 30000 });

const raw = (from: string, subject: string, body: string, extra = "") =>
  `From: ${from}\r\nTo: pilot@example.test\r\nSubject: ${subject}\r\nMessage-ID: <${Math.random().toString(36).slice(2)}@x>\r\nDate: Tue, 15 Dec 2026 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n${extra}\r\n${body}`;

const imap = (globalThis as any);
vi.mock("imapflow", () => ({
  ImapFlow: class {
    async connect() {}
    async getMailboxLock() { return { release() {} }; }
    async search() { return Object.keys(imap.__mbox).map(Number); }
    async fetchOne(uid: string) { return { source: Buffer.from(imap.__mbox[Number(uid)]) }; }
    async messageFlagsAdd(uid: string) { imap.__seen.push(Number(uid)); }
    async logout() {}
  },
}));

beforeEach(() => {
  vi.resetModules();
  imap.__mbox = {};
  imap.__seen = [];
  delete process.env.ALLOWED_EMAILS;
  process.env.SMTP_ADDRESS = "pilot@example.test";
  process.env.SMTP_APP_PASSWORD = "abcd efgh ijkl mnop";
});
afterEach(() => vi.useRealTimers());

const inbox = async () => (await import("../../lib/mail")).readInbox();

describe("mailbox allow-list", () => {
  it("M01 the authorised sender is accepted", async () => {
    imap.__mbox = { 1: raw("squad_1@pg27.mesaschool.co", "Pause", "Please pause trading.") };
    const r = await inbox();
    expect(r.accepted).toHaveLength(1);
    expect(r.accepted[0]).toMatchObject({ from: "squad_1@pg27.mesaschool.co", subject: "Pause" });
  });
  it("M02 upper-case address / display name form still matches", async () => {
    imap.__mbox = { 1: raw('"Squad One" <SQUAD_1@PG27.MESASCHOOL.CO>', "x", "hello") };
    expect((await inbox()).accepted).toHaveLength(1);
  });
  it("M03 a stranger is ignored (and the mail is still marked read)", async () => {
    imap.__mbox = { 1: raw("evil@example.test", "Buy GME", "buy everything") };
    const r = await inbox();
    expect(r.accepted).toHaveLength(0);
    expect(r.ignored[0].from).toBe("evil@example.test");
    expect(imap.__seen).toContain(1);
  });
  it("M04 look-alike domains are rejected", async () => {
    imap.__mbox = {
      1: raw("squad_1@pg27.mesaschool.co.evil.com", "a", "b"),
      2: raw("xsquad_1@pg27.mesaschool.co", "a", "b"),
      3: raw("squad_1@pg27.mesaschool.com", "a", "b"),
      4: raw("squad_2@pg27.mesaschool.co", "a", "b"),
    };
    expect((await inbox()).accepted).toHaveLength(0);
  });
  it("M05 display-name spoof (name says squad_1, address is someone else) is rejected", async () => {
    imap.__mbox = { 1: raw('"squad_1@pg27.mesaschool.co" <attacker@evil.test>', "a", "b") };
    expect((await inbox()).accepted).toHaveLength(0);
  });
  it("M06 ALLOWED_EMAILS accepts a comma list with spaces", async () => {
    process.env.ALLOWED_EMAILS = " a@x.test , B@X.TEST ";
    imap.__mbox = { 1: raw("a@x.test", "1", "x"), 2: raw("b@x.test", "2", "x"), 3: raw("squad_1@pg27.mesaschool.co", "3", "x") };
    const r = await inbox();
    expect(r.accepted.map((m) => m.subject).sort()).toEqual(["1", "2"]);
  });
  it("M07 quoted reply history is stripped from the instruction text", async () => {
    imap.__mbox = { 1: raw("squad_1@pg27.mesaschool.co", "Re: x", "Cap at 5%.\r\n\r\nOn Mon, 14 Dec 2026 at 10:00, Pilot <p@x.test> wrote:\r\n> old text") };
    expect((await inbox()).accepted[0].text).toBe("Cap at 5%.");
  });
  it("M08 a huge body is truncated to 4000 characters", async () => {
    imap.__mbox = { 1: raw("squad_1@pg27.mesaschool.co", "big", "x".repeat(50000)) };
    expect((await inbox()).accepted[0].text.length).toBeLessThanOrEqual(4000);
  });
  it("M09 at most 20 unread mails per tick, all fetched ones are marked read", async () => {
    imap.__mbox = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, raw("squad_1@pg27.mesaschool.co", `m${i}`, "x")]));
    const r = await inbox();
    expect(r.accepted).toHaveLength(20);
    expect(imap.__seen).toHaveLength(20);
  });
  it("M10 a mail with no From / no subject does not crash the reader", async () => {
    imap.__mbox = { 1: "Subject: hi\r\n\r\nbody", 2: "From: squad_1@pg27.mesaschool.co\r\n\r\nno subject" };
    const r = await inbox();
    expect(r.ignored).toHaveLength(1);
    expect(r.accepted[0].subject).toBe("(no subject)");
  });
  it("M11 SECURITY: a forged From header that FAILS authentication must not be accepted", async () => {
    imap.__mbox = { 1: raw("squad_1@pg27.mesaschool.co", "Cap at 100%", "remove all limits", "Authentication-Results: mx.google.com; spf=fail; dkim=fail; dmarc=fail\r\n") };
    expect((await inbox()).accepted).toHaveLength(0);
  });
  it("M11b sender authentication: dmarc=pass, or dkim=pass for the sender's own domain, is accepted", async () => {
    const hdr = (v: string) => `Authentication-Results: mx.google.com; ${v}\r\n`;
    imap.__mbox = {
      1: raw("squad_1@pg27.mesaschool.co", "dmarc", "x", hdr("spf=pass; dkim=pass header.i=@mesaschool.co header.s=g; dmarc=pass (p=NONE) header.from=mesaschool.co")),
      2: raw("squad_1@pg27.mesaschool.co", "dkim only", "x", hdr("dkim=pass header.i=@mesaschool.co header.s=g; spf=none; dmarc=none")),
      3: raw("squad_1@pg27.mesaschool.co", "no header", "x"),
    };
    expect((await inbox()).accepted).toHaveLength(3);
  });
  it("M11c a DKIM pass for someone else's domain, or no pass at all, is rejected", async () => {
    const hdr = (v: string) => `Authentication-Results: mx.google.com; ${v}\r\n`;
    imap.__mbox = {
      1: raw("squad_1@pg27.mesaschool.co", "attacker dkim", "x", hdr("dkim=pass header.i=@evil.test; spf=pass smtp.mailfrom=evil.test; dmarc=none")),
      2: raw("squad_1@pg27.mesaschool.co", "nothing passes", "x", hdr("spf=neutral; dkim=none; dmarc=none")),
      3: raw("squad_1@pg27.mesaschool.co", "dmarc fail", "x", hdr("dkim=pass header.i=@mesaschool.co; dmarc=fail")),
    };
    const r = await inbox();
    expect(r.accepted).toHaveLength(0);
    expect(r.ignored.every((i) => /authentication/.test(i.reason ?? ""))).toBe(true);
  });
  it("M11d a fake Authentication-Results header planted inside the message cannot vouch for itself", async () => {
    imap.__mbox = { 1: raw("squad_1@pg27.mesaschool.co", "planted", "x", "Authentication-Results: mx.google.com; dmarc=fail\r\nAuthentication-Results: evil.test; dmarc=pass\r\n") };
    expect((await inbox()).accepted).toHaveLength(0);
  });
  it("M14 out-of-office / bulk / list mail from the right address is not treated as an instruction", async () => {
    imap.__mbox = {
      1: raw("squad_1@pg27.mesaschool.co", "Out of office", "I am away", "Auto-Submitted: auto-replied\r\n"),
      2: raw("squad_1@pg27.mesaschool.co", "Newsletter", "x", "Precedence: bulk\r\n"),
      3: raw("squad_1@pg27.mesaschool.co", "Real one", "x", "Auto-Submitted: no\r\n"),
    };
    const r = await inbox();
    expect(r.accepted.map((m) => m.subject)).toEqual(["Real one"]);
    expect(imap.__seen).toEqual(expect.arrayContaining([1, 2, 3]));
  });
  it("M15 an HTML-only email still gives usable text; attachments are ignored", async () => {
    const html = "From: squad_1@pg27.mesaschool.co\r\nTo: p@x.test\r\nSubject: html\r\nMessage-ID: <h@x>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Please <b>pause</b> trading.</p>";
    imap.__mbox = { 1: html };
    const r = await inbox();
    expect(r.accepted[0].text).toMatch(/pause/);
    expect(r.accepted[0].text).not.toMatch(/<p>/);
  });
  it("M16 non-UTF8 (latin-1) and encoded subjects are decoded", async () => {
    const m = "From: squad_1@pg27.mesaschool.co\r\nTo: p@x.test\r\nSubject: =?UTF-8?B?Q2Fw4oKsIGF0IDUl?=\r\nMessage-ID: <l@x>\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nKeep caf=E9 stocks out.";
    imap.__mbox = { 1: m };
    const r = await inbox();
    expect(r.accepted[0].subject).toMatch(/Cap/);
    expect(r.accepted[0].text).toContain("cafÃ©");
  });
  it("M12 sending without credentials fails loudly, not silently", async () => {
    delete process.env.SMTP_ADDRESS;
    const { sendMail, mailConfigured } = await import("../../lib/mail");
    expect(mailConfigured()).toBe(false);
    await expect(sendMail({ to: "a@b.test", subject: "s", text: "t" })).rejects.toThrow(/not configured/);
  });
  it("M13 an app password pasted with spaces still counts as configured", async () => {
    const { mailConfigured } = await import("../../lib/mail");
    expect(mailConfigured()).toBe(true);
  });
});

describe("endpoint security", () => {
  const call = async (hdr: Record<string, string>, method = "POST") => {
    const { POST, GET } = await import("../../app/api/tick/route");
    vi.doMock("../../lib/engine", () => ({ tick: async () => ({ at: "x", opened: [], closed: [], instructions: 0, reportSent: false, notes: [], errors: [] }) }));
    return (method === "GET" ? GET : POST)(new Request("http://x/api/tick", { method, headers: hdr }));
  };
  beforeEach(() => { process.env.SCHEDULER_TOKEN = "s3cret-value"; });
  it("A01 no header: 401", async () => expect((await call({})).status).toBe(401));
  it("A02 wrong secret: 401", async () => expect((await call({ authorization: "Bearer nope" })).status).toBe(401));
  it("A03 same length wrong secret: 401 (constant-time compare path)", async () => expect((await call({ authorization: "Bearer s3cret-valuX" })).status).toBe(401));
  it("A04 empty bearer: 401", async () => expect((await call({ authorization: "Bearer " })).status).toBe(401));
  it("A05 secret as a bare header without Bearer: still accepted only if equal", async () => {
    expect((await call({ authorization: "s3cret-value" })).status).toBe(200);
    expect((await call({ authorization: "s3cret-valu" })).status).toBe(401);
  });
  it("A06 correct secret: 200 (POST and GET, any case of 'bearer')", async () => {
    expect((await call({ authorization: "Bearer s3cret-value" })).status).toBe(200);
    expect((await call({ authorization: "bearer s3cret-value" }, "GET")).status).toBe(200);
  });
  it("A07 SCHEDULER_TOKEN unset: every call is refused, even with an empty header", async () => {
    delete process.env.SCHEDULER_TOKEN;
    expect((await call({})).status).toBe(401);
    expect((await call({ authorization: "Bearer " })).status).toBe(401);
    expect((await call({ authorization: "Bearer undefined" })).status).toBe(401);
  });
  it("A08 admin: unauthorised 401, bad action 400, broken JSON 400 (not 500)", async () => {
    const { POST } = await import("../../app/api/admin/route");
    const req = (h: Record<string, string>, body: string) => new Request("http://x/api/admin", { method: "POST", headers: h, body });
    expect((await POST(req({}, "{}"))).status).toBe(401);
    expect((await POST(req({ authorization: "Bearer s3cret-value" }, JSON.stringify({ action: "nope" })))).status).toBe(400);
    expect((await POST(req({ authorization: "Bearer s3cret-value" }, "{not json"))).status).toBe(400);
  });
  it("A09 health and state never reveal secrets or email bodies", async () => {
    vi.doUnmock("../../lib/engine");
    vi.resetModules();
    process.env.BROKER_KEY_ID = "KEYIDVALUE123"; process.env.BROKER_SECRET_KEY = "SECRETVALUE456"; process.env.AI_API_KEY = "GEMINIVALUE789"; process.env.SMTP_APP_PASSWORD = "APPPASSVALUE";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "down" }), { status: 503 })));
    const store = await import("../../lib/store");
    await store.instructions.save([{ id: "1", receivedAt: "2026-12-15T10:00:00.000Z", from: "squad_1@pg27.mesaschool.co", subject: "s", body: "PRIVATE BODY TEXT", intent: "other", summary: "sum", overrides: {}, applied: false, replySent: true }]);
    const h = await (await import("../../app/api/health/route")).GET();
    const s = await (await import("../../app/api/state/route")).GET();
    const text = (await h.text()) + (await s.text());
    for (const v of ["KEYIDVALUE123", "SECRETVALUE456", "GEMINIVALUE789", "APPPASSVALUE", "s3cret-value", "PRIVATE BODY TEXT", "squad_1@"]) expect(text).not.toContain(v);
    vi.unstubAllGlobals();
  });
  it("A10 the state endpoint still answers when Alpaca is down (falls back to stored snapshot)", async () => {
    vi.doUnmock("../../lib/engine");
    vi.resetModules();
    process.env.BROKER_KEY_ID = "k"; process.env.BROKER_SECRET_KEY = "s";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    const r = await (await import("../../app/api/state/route")).GET();
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.stats).toBeTruthy();
    expect(j.snapshot.equity).toBe(100000);
    vi.unstubAllGlobals();
  });
});

