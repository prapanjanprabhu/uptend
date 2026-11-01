/** The Opsyra mark: a violet app tile holding a white "O" ring with an upward
 * chevron inside it (operations, always up). Drawn as a vector so it stays crisp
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
        <linearGradient id="om-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="0.55" stopColor="#6633cc" />
          <stop offset="1" stopColor="#451f8c" />
        </linearGradient>
        <linearGradient id="om-sheen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#om-tile)" />
      <rect x="2" y="2" width="60" height="30" rx="16" fill="url(#om-sheen)" />
      {/* the "O" */}
      <circle cx="32" cy="32" r="16" fill="none" stroke="#ffffff" strokeWidth="6" />
      {/* the "up" */}
      <path
        d="M25.5 35.5 L32 28.5 L38.5 35.5"
        fill="none"
        stroke="#ffffff"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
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
