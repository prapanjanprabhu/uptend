/** The Uptend mark: a green "U" whose right arm rises into an upward arrow (releases go up,
 * Uptend tends them). Drawn as a vector so it stays crisp at any size; the PNG and ICO copies
 * in public/, src/app/icon.png and the installer are rendered from the same geometry. */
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
      className="uptend-logo-mark"
    >
      <defs>
        <linearGradient
          id="ut-green"
          x1="10"
          y1="6"
          x2="54"
          y2="58"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#22c55e" />
          <stop offset="1" stopColor="#15803d" />
        </linearGradient>
      </defs>
      {/* the U; its right arm runs up under the arrowhead */}
      <path
        d="M15 22V40a13 13 0 0 0 26 0V26"
        fill="none"
        stroke="url(#ut-green)"
        strokeWidth={10}
        strokeLinecap="round"
      />
      <path
        d="M41 7 53 26H29z"
        fill="url(#ut-green)"
        stroke="url(#ut-green)"
        strokeWidth={2}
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
  /** Overall size hint in px; the square mark is drawn slightly larger than it. */
  iconSize?: number;
  textClassName?: string;
}) {
  return (
    <span className="uptend-logo">
      <LogoMark size={Math.round(iconSize * 1.1)} title={iconOnly ? "Uptend" : undefined} />
      {!iconOnly && <span className={`uptend-logo-text ${textClassName}`}>Uptend</span>}
    </span>
  );
}
