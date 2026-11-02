/** The Sentrix mark: a capital "S" built from four green petals (two stacked rings,
 * each split in two). Drawn as a vector so it stays crisp at any size. */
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
      {/* an S built from four petals: two stacked rings, each split in two */}
      <path d="M15.06 17.52 A17 17 0 0 1 45.93 9.25 L38.55 14.41 A8 8 0 0 0 24.03 18.3 Z" fill="#22c55e" stroke="#22c55e" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M32 36 A17 17 0 0 1 15.06 20.48 L24.03 19.7 A8 8 0 0 0 32 27 Z" fill="#4ade80" stroke="#4ade80" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M32 28 A17 17 0 0 1 48.94 43.52 L39.97 44.3 A8 8 0 0 0 32 37 Z" fill="#15803d" stroke="#15803d" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M48.94 46.48 A17 17 0 0 1 18.07 54.75 L25.45 49.59 A8 8 0 0 0 39.97 45.7 Z" fill="#16a34a" stroke="#16a34a" strokeWidth="2.4" strokeLinejoin="round" />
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
    <span className="healer-logo">
      <LogoMark size={Math.round(iconSize * 1.1)} title={iconOnly ? "Sentrix" : undefined} />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}>Sentrix</span>}
    </span>
  );
}
