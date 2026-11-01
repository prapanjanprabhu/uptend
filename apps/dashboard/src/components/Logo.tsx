/** The Gwings mark: a single green lowercase "g" (ring bowl, straight stem and a
 * descender hook), drawn with strokes so it stays crisp at any size. The same
 * shapes render the favicon and the PNG logos in /public. */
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
        <linearGradient id="gw-green" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4ade80" />
          <stop offset="0.5" stopColor="#16a34a" />
          <stop offset="1" stopColor="#166534" />
        </linearGradient>
      </defs>
      {/* the bowl */}
      <circle cx="29" cy="28" r="15" fill="none" stroke="url(#gw-green)" strokeWidth="8" />
      {/* the stem and descender hook */}
      <path
        d="M44 13 V43 C44 52 38 57 29 57 C23 57 18.5 55 15 51"
        fill="none"
        stroke="url(#gw-green)"
        strokeWidth="8"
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
      <LogoMark size={Math.round((iconSize * 3) / 4)} title={iconOnly ? "Gwings" : undefined} />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}>Gwings</span>}
    </span>
  );
}
