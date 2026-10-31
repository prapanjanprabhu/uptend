/** The Opsyra mark: an open orbit ring (operations in continuous motion) around a
 * glowing core, in the brand violet-to-blue. Drawn as a vector so it stays crisp
 * at any size. The same shapes render the favicon and the PNG logos in /public. */
export function LogoMark({
  size = 26,
  title,
}: {
  /** Rendered width and height in px (the mark is square). */
  size?: number;
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      className="healer-logo-mark"
    >
      <defs>
        <linearGradient id="om-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#b9a4ee" />
          <stop offset="0.45" stopColor="#6633cc" />
          <stop offset="1" stopColor="#3b1a82" />
        </linearGradient>
        <linearGradient id="om-core" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#3b82f6" />
        </linearGradient>
        <filter id="om-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      {/* open ring: a full circle with a gap, so it reads as motion, not a seal */}
      <circle
        cx="32"
        cy="32"
        r="22"
        fill="none"
        stroke="url(#om-ring)"
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray="108 30"
        transform="rotate(-52 32 32)"
      />
      {/* the orbiting node sitting in the gap */}
      <circle cx="53.4" cy="21" r="4" fill="url(#om-core)" />
      {/* core */}
      <circle cx="32" cy="32" r="9" fill="url(#om-core)" opacity="0.6" filter="url(#om-glow)" />
      <circle cx="32" cy="32" r="7" fill="url(#om-core)" />
      <circle cx="29.6" cy="29.4" r="2.2" fill="#ffffff" opacity="0.65" />
    </svg>
  );
}

export function Logo({
  iconOnly = false,
  iconSize = 26,
  textClassName = "",
}: {
  iconOnly?: boolean;
  /** Overall size hint in px; the square mark is drawn at three quarters of it. */
  iconSize?: number;
  textClassName?: string;
}) {
  return (
    <span className="healer-logo">
      <LogoMark size={Math.round((iconSize * 3) / 4)} title={iconOnly ? "Opsyra" : undefined} />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}>Opsyra</span>}
    </span>
  );
}
