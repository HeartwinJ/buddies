/** The Buddies mark (copper tile with the smiley) and, optionally, the word mark. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="16" fill="var(--accent)" />
      <circle cx="24" cy="28" r="6" fill="var(--on-accent)" />
      <circle cx="40" cy="28" r="6" fill="var(--on-accent)" />
      <path d="M20 42c6 6 18 6 24 0" stroke="var(--on-accent)" strokeWidth="5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ size = 28, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="brand-lockup">
      <BrandMark size={size} />
      {word && <span className="brand-word">Buddies</span>}
    </span>
  );
}
