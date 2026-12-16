"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const I = {
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  trades: <><path d="M3 6h18M3 12h14M3 18h9" /></>,
  analytics: <><path d="M3 17l5-5 4 3 5-7" /><circle cx="17" cy="8" r="1.5" fill="currentColor" /></>,
  clients: <><circle cx="8" cy="8" r="3" /><path d="M2 18c0-3.3 2.7-6 6-6s6 2.7 6 6" /><path d="M16 7a2.5 2.5 0 1 0 0-5" /><path d="M16.5 12.5c2.2.4 3.5 2.2 3.5 5.5" /></>,
};

const NAV: { href: string; label: string; icon: keyof typeof I }[] = [
  { href: "/", label: "Dashboard", icon: "dashboard" },
  { href: "/trades", label: "Trades", icon: "trades" },
  { href: "/analytics", label: "Analytics", icon: "analytics" },
  { href: "/clients", label: "Clients", icon: "clients" },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const active = (href: string) =>
    href === "/"
      ? path === "/"
      : path === href || path.startsWith(href + "/") || (href === "/clients" && path.startsWith("/family"));
  return (
    <div className="app">
      <aside className="side">
        <Link href="/" className="brand" aria-label="Anchorline, dashboard">
          <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true" fill="none">
            <rect width="30" height="30" rx="8" fill="#6366f1" />
            <circle cx="15" cy="10" r="2.5" stroke="#fff" strokeWidth="1.8" />
            <path d="M15 12.5v9M10 17.5c1.2 2.8 2.8 4 5 4s3.8-1.2 5-4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M11 14.5h8" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <b>Anchorline</b>
        </Link>
        <div className="scope">Live Portfolio</div>
        <nav className="menu" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined}>
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {I[n.icon]}
              </svg>
              <span>{n.label}</span>
              <span className="dot-accent" aria-hidden="true" />
            </Link>
          ))}
        </nav>
        <div className="foot">
          Paper trading account. Not financial advice.
        </div>
      </aside>
      <main className="canvas">{children}</main>
    </div>
  );
}
