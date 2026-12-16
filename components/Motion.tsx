"use client";

import gsap from "gsap";
import { useEffect, useRef, type ReactNode } from "react";

const fmt = (v: number, el: HTMLElement) => {
  const dp = Number(el.dataset.dp ?? 0);
  const sign = el.dataset.sign === "1";
  const body = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return (sign ? (v >= 0 ? "+" : "-") : v < 0 ? "-" : "") + (el.dataset.prefix ?? "") + body + (el.dataset.suffix ?? "");
};

// Feedback, not performance: figures settle to their values, bars and gauges fill once. Skipped when the visitor
// prefers reduced motion; the server-rendered values are already final, so nothing depends on this running.
export function Motion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>("[data-count]").forEach((el) => {
        const to = Number(el.dataset.count);
        const o = { v: 0 };
        el.textContent = fmt(0, el);
        gsap.to(o, { v: to, duration: 0.9, ease: "power2.out", onUpdate: () => { el.textContent = fmt(o.v, el); } });
      });
      gsap.from("[data-fill]", { scaleX: 0, duration: 0.8, ease: "power2.out", stagger: 0.05 });
      gsap.utils.toArray<SVGPathElement>("[data-gauge]").forEach((p) => {
        gsap.fromTo(p, { strokeDashoffset: 100 }, { strokeDashoffset: Number(p.dataset.gauge), duration: 1, ease: "power2.out" });
      });
      gsap.from("[data-rise]", { y: 10, opacity: 0, duration: 0.45, ease: "power2.out", stagger: 0.04, clearProps: "transform,opacity" });
    }, root);
    return () => ctx.revert();
  }, []);
  return <div ref={root}>{children}</div>;
}
