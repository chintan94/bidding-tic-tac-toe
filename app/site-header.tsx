import Link from "next/link";
import type { ReactNode } from "react";

export default function SiteHeader({
  onHome,
  atTable = false,
  children,
}: {
  onHome?: () => void;
  atTable?: boolean;
  children?: ReactNode;
}) {
  const brand = (
    <>
      <span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>
      Bid <span className="amp">&amp;</span> Line
    </>
  );
  return (
    <header>
      <div className="topbar">
        {onHome ? (
          <button className="brand" aria-label="Bid and Line home" onClick={onHome}>{brand}</button>
        ) : (
          <Link className="brand" aria-label="Bid and Line home" href="/">{brand}</Link>
        )}
        <nav className="site-tabs" aria-label="Main navigation">
          {onHome ? (
            <span aria-current="page">Play</span>
          ) : (
            <Link href="/">Play</Link>
          )}
          {onHome ? (
            <Link href="/research" target={atTable ? "_blank" : undefined}
              rel={atTable ? "noopener" : undefined}
              aria-label={atTable ? "Research (opens in a new tab)" : undefined}>
              Research{atTable && <small aria-hidden="true"> ↗</small>}
            </Link>
          ) : (
            <span aria-current="page">Research</span>
          )}
        </nav>
        {children}
      </div>
    </header>
  );
}
