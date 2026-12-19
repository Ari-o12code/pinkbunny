import { useId, useState } from "react";

export function FeeInfo({
  amount,
  detail,
  label = "How this fee is made up",
}: {
  amount: string;
  detail?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!detail) return <span>{amount}</span>;
  return (
    <span className="fee">
      <span className="fee-line">
        {amount}
        <button
          type="button"
          className="info"
          aria-label={label}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <rect x="7.25" y="7" width="1.5" height="5" rx="0.75" fill="currentColor" />
            <circle cx="8" cy="4.75" r="1" fill="currentColor" />
          </svg>
        </button>
      </span>
      <small id={id} className="fee-detail" hidden={!open}>
        {detail}
      </small>
    </span>
  );
}
