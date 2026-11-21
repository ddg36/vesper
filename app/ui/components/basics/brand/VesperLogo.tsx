export function VesperLogo({ size = 20, withWordmark = true, className = "" }: { size?: number; withWordmark?: boolean; className?: string }) {
  return (
    <span className={`vesper-logo ${className}`} style={{ display: 'inline-flex', alignItems: 'center', gap: withWordmark ? 8 : 0, lineHeight: 0 }}>
      {/* Evening star V — two strokes + star */}
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="vesper logo"
        role="img"
      >
        {/* V — soft rounded */}
        <path
          d="M4.5 5.5 L12 19.5 L19.5 5.5"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.95"
        />
        {/* evening star dot — vesper */}
        <circle cx="12" cy="3" r="2.3" fill="currentColor" />
        {/* subtle glow */}
        <circle cx="12" cy="3" r="4.2" fill="currentColor" opacity="0.18" />
      </svg>
      {withWordmark ? (
        <strong style={{ fontWeight: 700, letterSpacing: '-0.02em', fontSize: size * 0.82, lineHeight: 1 }}>vesper</strong>
      ) : null}
    </span>
  );
}

export function VesperMark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return <VesperLogo size={size} withWordmark={false} className={className} />;
}
