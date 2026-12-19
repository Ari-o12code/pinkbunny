// Flat illustration on the pink hero: a bunny hopping a coin from a phone to a bank.
import { useEffect, useState } from "react";

const PATH = "M118 92 C 160 40, 200 40, 236 84";
const WIDE = "(min-width: 821px) and (prefers-reduced-motion: no-preference)";

/** The bunny hops along the path on wide screens, unless the person asked for less motion. */
function useHop() {
  const [on, setOn] = useState(() => globalThis.matchMedia?.(WIDE).matches ?? false);
  useEffect(() => {
    const m = globalThis.matchMedia?.(WIDE);
    if (!m) return;
    const change = () => setOn(m.matches);
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, []);
  return on;
}

export function Illustration() {
  const hop = useHop();
  return (
    <svg viewBox="0 0 360 220" role="img" aria-label="A bunny carrying a coin from a phone to a bank" className="illo">
      <rect x="0" y="170" width="360" height="12" rx="6" fill="var(--pink-600)" />
      <rect x="28" y="40" width="78" height="136" rx="14" fill="var(--ink)" />
      <rect x="36" y="52" width="62" height="104" rx="6" fill="var(--white)" />
      <circle cx="67" cy="98" r="18" fill="var(--pink-500)" />
      <text x="67" y="104" textAnchor="middle" fontSize="18" fontWeight="700" fill="var(--white)">
        $
      </text>
      <path d={PATH} fill="none" stroke="var(--white)" strokeWidth="3" strokeDasharray="6 8" strokeLinecap="round" />
      <g transform={hop ? undefined : "translate(178 50)"}>
        {hop && (
          <>
            <animateMotion
              path={PATH}
              dur="3.6s"
              repeatCount="indefinite"
              keyPoints="0.15;0.9;0.9"
              keyTimes="0;0.75;1"
              calcMode="linear"
            />
            <animate
              attributeName="opacity"
              values="0;1;1;0"
              keyTimes="0;0.08;0.88;1"
              dur="3.6s"
              repeatCount="indefinite"
            />
          </>
        )}
        <ellipse cx="-9" cy="-22" rx="5" ry="14" transform="rotate(-28 -9 -22)" fill="var(--white)" />
        <ellipse cx="1" cy="-24" rx="5" ry="14" transform="rotate(-14 1 -24)" fill="var(--white)" />
        <ellipse cx="1" cy="-24" rx="2" ry="9" transform="rotate(-14 1 -24)" fill="var(--pink-100)" />
        <ellipse cx="-11" cy="10" rx="15" ry="11" fill="var(--white)" />
        <circle cx="-26" cy="7" r="4.5" fill="var(--white)" />
        <circle cx="2" cy="-4" r="12" fill="var(--white)" />
        <ellipse cx="-2" cy="21" rx="7" ry="3.5" fill="var(--white)" />
        <circle cx="5" cy="-6" r="2" fill="var(--ink)" />
        <ellipse cx="13" cy="-2" rx="2" ry="1.6" fill="var(--pink-500)" />
        <circle cx="13" cy="12" r="8" fill="var(--ink)" />
        <text x="13" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--white)">
          $
        </text>
      </g>
      <polygon points="212,80 268,50 324,80" fill="var(--ink)" strokeLinejoin="round" />
      <rect x="216" y="80" width="104" height="10" fill="var(--ink)" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={224 + i * 25} y="94" width="13" height="58" fill="var(--white)" />
      ))}
      <rect x="210" y="154" width="116" height="16" fill="var(--ink)" />
    </svg>
  );
}
