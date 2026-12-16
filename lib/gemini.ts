// Gemini calls with JSON output, plus cost tracking so the dashboard can show what the system costs per day.

import { hincr } from "./store";
import { etDate } from "./time";

// Rough list prices in USD per million tokens. Edit if the pricing changes; the dashboard labels cost as an estimate.
export const PRICE = { inputPerM: 0.3, outputPerM: 2.5 };

export type GeminiSchema = Record<string, unknown>;

export async function askJson<T>(opts: { system: string; prompt: string; schema: GeminiSchema; purpose: string; maxOutputTokens?: number }): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const model = process.env.GEMINI_MODEL || "gemini-3.6-flash";
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS || "").split(",").map((s) => s.trim()).filter(Boolean);
  let lastErr: unknown;
  for (const m of [model, ...fallbacks]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: opts.system }] },
            contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
            generationConfig: {
              temperature: 0.3,
              responseMimeType: "application/json",
              responseSchema: opts.schema,
              maxOutputTokens: opts.maxOutputTokens ?? 4000,
            },
          }),
          signal: AbortSignal.timeout(40000),
        });
        const j = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
          error?: { message?: string };
        };
        if (!res.ok) throw new Error(`gemini ${m} ${res.status}: ${j.error?.message ?? ""}`.slice(0, 300));
        const u = j.usageMetadata ?? {};
        await track(u.promptTokenCount ?? 0, (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), opts.purpose);
        const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
        return JSON.parse(text) as T;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("gemini failed");
}

async function track(inTok: number, outTok: number, purpose: string) {
  const usd = (inTok * PRICE.inputPerM + outTok * PRICE.outputPerM) / 1e6;
  const day = etDate();
  try {
    await hincr(`cost:${day}`, "usd", usd);
    await hincr(`cost:${day}`, "calls", 1);
    await hincr(`cost:${day}`, "inTokens", inTok);
    await hincr(`cost:${day}`, "outTokens", outTok);
    await hincr(`cost:${day}`, `calls:${purpose}`, 1);
  } catch {
    /* cost tracking must never break a trade */
  }
}
