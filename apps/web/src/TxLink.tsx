import type { ReactNode } from "react";

export function TxLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="txlink" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d="M6 3H3v10h10v-3M9 3h4v4M13 3 7 9" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </svg>
      <span className="sr">(opens in a new tab)</span>
    </a>
  );
}
