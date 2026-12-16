"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const I = {
  overview: <path d="M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z" />,
  trades: <path d="M3 5h14M3 10h14M3 15h9" />,
  summary: <path d="M3 15a7 7 0 0 1 14 0M10 15l3.5-5" />,
  families: <path d="M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 17c0-3 2.2-5 5-5s5 2 5 5M14 8a2.4 2.4 0 1 0 0-4.8M14.5 12.2c2 .3 3.5 2 3.5 4.8" />,
};

const NAV: { href: string; label: string; icon: keyof typeof I }[] = [
  { href: "/", label: "Overview", icon: "overview" },
  { href: "/karthik", label: "Every trade", icon: "trades" },
  { href: "/anand", label: "Summary", icon: "summary" },
  { href: "/families", label: "Families", icon: "families" },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/") || (href === "/families" && path.startsWith("/family")));
  return (
    <div className="app">
      <aside className="side">
        <Link href="/" className="brand" aria-label="Anchorline pilot, overview">
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <rect width="28" height="28" rx="7" fill="#3fb27f" />
            <path d="M14 6v13M8.5 12.5h11M8 17c1 3.2 3.4 4.6 6 4.6s5-1.400 6-4.600" fill="none" stroke="#0d0e0f" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <b>Anchorline</b>
        </Link>
        <div className="scope">Pilot · 14 to 18 Dec</div>
        <nav className="menu" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined}>
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[n.icon]}</svg>
              <span>{n.label}</span>
            </Link>
          ))}
        </nav>
        <div className="foot">Practice money only. Not investment advice.</div>
      </aside>
      <main className="canvas">{children}</main>
    </div>
  );
}
