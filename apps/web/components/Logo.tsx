// NexCove lockup: the N emblem from its official path and NEXCOVE in Inter 500,
// letter-spacing 5px at 24px (scaled). If official lockup files are supplied in
// /public/brand, pass `src` to use them unchanged instead.
export const EMBLEM_PATH = 'M0 0 H30 L72 61 V14 L100 0 V100 H70 L28 39 V100 H0 Z';

// Emblem: the N mark alone.
export function Emblem({
  size = 24,
  color = 'currentColor',
  title,
}: {
  size?: number;
  color?: string;
  title?: string;
}) {
  return (
    // Drawn from its outline.
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path d={EMBLEM_PATH} fill={color} />
    </svg>
  );
}

/** variant="light" is for dark backgrounds (sidebar, login); "dark" for documents and the portal. */
// Logo: the mark and the name.
export function Logo({
  variant = 'dark',
  size = 24,
  src,
}: {
  variant?: 'dark' | 'light';
  size?: number;
  src?: string;
}) {
  // A supplied image is used as is.
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img src={src} alt="NexCove" height={size} style={{ height: size, width: 'auto', display: 'block' }} />
    );
  }
  // White on dark, black on light.
  const color = variant === 'light' ? '#FFFFFF' : '#171717';
  // Size relative to 24px.
  const scale = size / 24;
  return (
    <span
      style={{ display: 'inline-flex', alignItems: 'center', gap: 10 * scale, color }}
      aria-label="NexCove"
      role="img"
    >
      {/* The mark, */}
      <Emblem size={size} color={color} />
      {/* then the name. */}
      <span
        aria-hidden
        style={{
          fontFamily: 'var(--font-sans)',
          fontWeight: 500,
          fontSize: 24 * scale * 0.75,
          letterSpacing: 5 * scale * 0.75,
          lineHeight: 1,
        }}
      >
        NEXCOVE
      </span>
    </span>
  );
}
