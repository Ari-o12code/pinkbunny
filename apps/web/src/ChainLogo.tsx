// Small flat marks so each chain is recognisable before its name is read.
import type { ReactNode } from "react";

export function ChainLogo({ id }: { id: string }) {
  const mark: Record<string, ReactNode> = {
    solana: (
      <>
        <path d="M7 6h12l-2 3H5z" />
        <path d="M5 10.5h12l2 3H7z" />
        <path d="M7 15h12l-2 3H5z" />
      </>
    ),
    base: <path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm-1 5h6.5a6 6 0 0 1 0 6H11z" fillRule="evenodd" />,
    ethereum: (
      <>
        <path d="M12 3l6 9.3-6 3.5-6-3.5z" />
        <path d="M6 13.7l6 3.5 6-3.5-6 7.3z" opacity="0.7" />
      </>
    ),
    stellar: (
      <>
        <path d="M18.6 6.4 7.2 12.2a5 5 0 0 1 7.6-5.6l1.6-.8a6.8 6.8 0 0 0-11.1 7.3l-1.5.8v1.6l14.8-7.5z" />
        <path d="M19.6 8.8 4.8 16.3v1.6l1.6-.8a6.8 6.8 0 0 0 11.1-7.3l2.1-1v-1.6zM16 10.5a5 5 0 0 1-7.6 5.6z" />
      </>
    ),
  };
  if (!mark[id]) return null;
  return (
    <svg className="chain-logo" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
      {mark[id]}
    </svg>
  );
}
