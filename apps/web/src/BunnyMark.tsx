// Flat pink bunny mark.
export function BunnyMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="mark">
      <ellipse cx="22" cy="18" rx="7" ry="17" fill="var(--pink-500)" />
      <ellipse cx="42" cy="18" rx="7" ry="17" fill="var(--pink-500)" />
      <ellipse cx="22" cy="19" rx="3" ry="11" fill="var(--pink-100)" />
      <ellipse cx="42" cy="19" rx="3" ry="11" fill="var(--pink-100)" />
      <circle cx="32" cy="42" r="19" fill="var(--pink-500)" />
      <circle cx="25" cy="39" r="2.6" fill="var(--ink)" />
      <circle cx="39" cy="39" r="2.6" fill="var(--ink)" />
      <ellipse cx="32" cy="46" rx="3" ry="2.2" fill="var(--ink)" />
    </svg>
  );
}
