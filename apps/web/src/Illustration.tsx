// Flat illustration: a coin travelling from a phone to a bank. Solid fills only.
export function Illustration() {
  return (
    <svg viewBox="0 0 360 220" role="img" aria-label="A coin moving from a phone to a bank" className="illo">
      <rect x="0" y="170" width="360" height="12" rx="6" fill="var(--pink-100)" />
      <rect x="28" y="40" width="78" height="136" rx="14" fill="var(--ink)" />
      <rect x="36" y="52" width="62" height="104" rx="6" fill="var(--white)" />
      <circle cx="67" cy="98" r="18" fill="var(--pink-500)" />
      <text x="67" y="104" textAnchor="middle" fontSize="18" fontWeight="700" fill="var(--white)">
        $
      </text>
      <path
        d="M118 92 C 160 40, 200 40, 236 84"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="3"
        strokeDasharray="6 8"
        strokeLinecap="round"
      />
      <circle cx="178" cy="54" r="16" fill="var(--pink-500)" />
      <circle cx="178" cy="54" r="8" fill="var(--white)" />
      <polygon points="248,76 316,48 384,76" transform="translate(-40 0)" fill="var(--ink)" />
      <rect x="216" y="80" width="104" height="10" fill="var(--ink)" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={224 + i * 25} y="94" width="13" height="58" fill="var(--pink-500)" />
      ))}
      <rect x="210" y="154" width="116" height="16" fill="var(--ink)" />
    </svg>
  );
}
