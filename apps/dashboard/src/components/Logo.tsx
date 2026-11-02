/** The Sentrix mark: four green wings around a slim body, a butterfly in spirit rather
 * than a literal one (it nods to the wings in the product's history). Drawn as a vector so
 * it stays crisp at any size. */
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
      {/* four wings around a slim body: a butterfly in spirit, not a literal one */}
      <path d="M29 28 C13 29 3 19 5 6 C19 4 30 13 29 28 Z" fill="#22c55e" stroke="#22c55e" strokeWidth="2" strokeLinejoin="round" />
      <path d="M35 28 C51 29 61 19 59 6 C45 4 34 13 35 28 Z" fill="#4ade80" stroke="#4ade80" strokeWidth="2" strokeLinejoin="round" />
      <path d="M29 36 C16 36 8 44 11 58 C23 59 30 50 29 36 Z" fill="#15803d" stroke="#15803d" strokeWidth="2" strokeLinejoin="round" />
      <path d="M35 36 C48 36 56 44 53 58 C41 59 34 50 35 36 Z" fill="#16a34a" stroke="#16a34a" strokeWidth="2" strokeLinejoin="round" />
      <path d="M32 21 L32 53" fill="none" stroke="#14532d" strokeWidth="3" strokeLinecap="round" />
      <path d="M32 21 C31 14 28 10.5 24.5 9" fill="none" stroke="#14532d" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M32 21 C33 14 36 10.5 39.5 9" fill="none" stroke="#14532d" strokeWidth="1.8" strokeLinecap="round" />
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
