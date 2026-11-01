/** The Gwings mark: a lowercase "g" built from four green petals (three quarters of
 * the bowl and a fourth that runs down into the tail). Drawn as a vector so it stays
 * crisp at any size. */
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
      {/* a "g" built from four petals: three bowl quarters, and a fourth that runs down into the tail */}
      <path d="M5.12 23.8 A21 21 0 0 1 23.8 5.12 L23.8 17.79 A8.5 8.5 0 0 0 17.79 23.8 Z" fill="#22c55e" stroke="#22c55e" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M28.2 5.12 A21 21 0 0 1 46.88 23.8 L34.21 23.8 A8.5 8.5 0 0 0 28.2 17.79 Z" fill="#4ade80" stroke="#4ade80" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M23.8 46.88 A21 21 0 0 1 5.12 28.2 L17.79 28.2 A8.5 8.5 0 0 0 23.8 34.21 Z" fill="#15803d" stroke="#15803d" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M46.88 28.2 A21 21 0 0 1 28.2 46.88 L28.2 34.21 A8.5 8.5 0 0 0 34.21 28.2 Z" fill="#16a34a" stroke="#16a34a" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M34.5 28.2 H47 V46 C47 56 41 61 31 61 C25 61 19.5 59 15 54.5 L19.5 49.5 C23 52.5 26.5 53 30 53 C33.5 53 34.5 51 34.5 46 Z" fill="#16a34a" stroke="#16a34a" strokeWidth="2.4" strokeLinejoin="round" />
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
      <LogoMark size={Math.round(iconSize * 1.1)} title={iconOnly ? "Gwings" : undefined} />
      {!iconOnly && <span className={`healer-logo-text ${textClassName}`}><b>g</b>wings</span>}
    </span>
  );
}
