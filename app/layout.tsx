import type { Metadata } from "next";
import { Motion } from "@/components/Motion";
import { Shell } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Anchorline Capital: news-driven pilot",
  description: "A live, self-running paper-trading pilot that reads public news and filings. Practice money only.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Shell>
          <Motion>{children}</Motion>
        </Shell>
      </body>
    </html>
  );
}
