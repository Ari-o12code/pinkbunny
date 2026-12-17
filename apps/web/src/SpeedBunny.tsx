import { formatDuration, type Timing } from "./services/timing";

// Fast: a bunny mid-leap with speed lines. Otherwise a bunny sitting with the coin.
function Bunny({ fast }: { fast: boolean }) {
  return (
    <svg
      viewBox="0 0 320 120"
      role="img"
      className="speed-illo"
      aria-label={fast ? "A bunny racing with a coin" : "A bunny resting with a coin"}
    >
      <rect width="320" height="120" rx="16" fill="var(--pink-500)" />
      <rect x="16" y="98" width="288" height="6" rx="3" fill="var(--pink-600)" />
      {fast ? (
        <>
          {[
            [96, 46, 70],
            [80, 62, 96],
            [108, 78, 74],
          ].map(([x, y, w]) => (
            <rect
              key={y}
              className="speed-line"
              x={x}
              y={y}
              width={w}
              height="6"
              rx="3"
              fill="var(--white)"
              opacity="0.7"
            />
          ))}
          <g className="bunny-hop">
            <g transform="translate(230 62) rotate(-12)">
              <ellipse cx="-4" cy="-22" rx="5" ry="16" transform="rotate(-60 -4 -22)" fill="var(--white)" />
              <ellipse cx="3" cy="-25" rx="5" ry="16" transform="rotate(-45 3 -25)" fill="var(--white)" />
              <ellipse cx="3" cy="-25" rx="2" ry="10" transform="rotate(-45 3 -25)" fill="var(--pink-100)" />
              <ellipse cx="-10" cy="6" rx="26" ry="13" fill="var(--white)" />
              <circle cx="-38" cy="2" r="5" fill="var(--white)" />
              <circle cx="14" cy="-6" r="13" fill="var(--white)" />
              <ellipse cx="-30" cy="18" rx="10" ry="3.5" transform="rotate(20 -30 18)" fill="var(--white)" />
              <ellipse cx="8" cy="18" rx="8" ry="3.5" transform="rotate(-20 8 18)" fill="var(--white)" />
              <circle cx="18" cy="-9" r="2" fill="var(--ink)" />
              <ellipse cx="26" cy="-4" rx="2" ry="1.6" fill="var(--pink-500)" />
              <circle cx="30" cy="10" r="9" fill="var(--ink)" />
              <text x="30" y="14" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--white)">
                $
              </text>
            </g>
          </g>
        </>
      ) : (
        <g transform="translate(160 70)">
          <ellipse cx="-6" cy="-40" rx="5" ry="16" transform="rotate(-10 -6 -40)" fill="var(--white)" />
          <g className="bunny-ear">
            <ellipse cx="8" cy="-40" rx="5" ry="16" transform="rotate(10 8 -40)" fill="var(--white)" />
            <ellipse cx="8" cy="-40" rx="2" ry="10" transform="rotate(10 8 -40)" fill="var(--pink-100)" />
          </g>
          <ellipse cx="0" cy="10" rx="20" ry="20" fill="var(--white)" />
          <circle cx="1" cy="-16" r="13" fill="var(--white)" />
          <ellipse cx="-10" cy="29" rx="9" ry="4" fill="var(--white)" />
          <ellipse cx="10" cy="29" rx="9" ry="4" fill="var(--white)" />
          <circle cx="-4" cy="-18" r="2" fill="var(--ink)" />
          <circle cx="6" cy="-18" r="2" fill="var(--ink)" />
          <ellipse cx="1" cy="-12" rx="2" ry="1.6" fill="var(--pink-500)" />
          <g className="coin-bob">
            <circle cx="34" cy="22" r="11" fill="var(--ink)" />
            <text x="34" y="27" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--white)">
              $
            </text>
          </g>
        </g>
      )}
    </svg>
  );
}

export function SpeedResult({
  timing,
  fast,
  held = false,
  arrived,
}: {
  timing: Timing;
  fast: boolean;
  held?: boolean;
  arrived: string;
}) {
  return (
    <div className="speed">
      <Bunny fast={fast || held} />
      <p className="speed-time">
        {arrived} in <strong>{formatDuration(timing.total)}</strong>
      </p>
      {held ? (
        <p className="speed-sub">Used the USDC already on your PinkBunny account, so nothing had to cross chains.</p>
      ) : (
        timing.toStellar !== undefined && (
          <p className="speed-sub">
            {fast ? "Fast transfer: " : ""}reached Stellar {formatDuration(timing.toStellar)} after your USDC left the
            source chain.
          </p>
        )
      )}
    </div>
  );
}
