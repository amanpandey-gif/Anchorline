// Date helpers. The pilot is judged in India time but the market runs on New York time.

function parts(d: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return o;
}

export function istDate(d = new Date()): string {
  const p = parts(d, "Asia/Kolkata");
  return `${p.year}-${p.month}-${p.day}`;
}

export function istMinutes(d = new Date()): number {
  const p = parts(d, "Asia/Kolkata");
  return Number(p.hour) * 60 + Number(p.minute);
}

export function etDate(d = new Date()): string {
  const p = parts(d, "America/New_York");
  return `${p.year}-${p.month}-${p.day}`;
}

export function istLabel(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST";
}

export function minutesBetween(aIso: string, bIso: string): number {
  return (new Date(bIso).getTime() - new Date(aIso).getTime()) / 60000;
}
