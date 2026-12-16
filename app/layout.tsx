import type { Metadata } from "next";
import { Motion } from "@/components/Motion";
import { Shell } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Anchorline · News-Driven Portfolio",
  description: "An autonomous paper-trading system that reads public news and filings to manage a live portfolio.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Shell>
          <Motion>{children}</Motion>
        </Shell>
      </body>
    </html>
  );
}
