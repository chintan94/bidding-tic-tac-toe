import { SiteAnalytics } from "./site-analytics";
import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Bid & Line — Bidding Tic-Tac-Toe",
  description:
    "Bid for the board. Play bidding tic-tac-toe against an optimal bot or invite a friend to your table.",
  icons: { icon: "/favicon.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        <SiteAnalytics />
      </body>
    </html>
  );
}
