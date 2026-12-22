export function GoatIllustration({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="140"
      height="140"
      viewBox="0 0 140 140"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Cribl-style goat with charts/data theme */}
      <circle cx="70" cy="70" r="68" fill="currentColor" opacity="0.06" />
      <circle cx="70" cy="70" r="50" fill="currentColor" opacity="0.04" />

      {/* Bar chart behind goat */}
      <rect x="22" y="85" width="10" height="30" rx="2" fill="currentColor" opacity="0.15" />
      <rect x="36" y="70" width="10" height="45" rx="2" fill="currentColor" opacity="0.15" />
      <rect x="50" y="55" width="10" height="60" rx="2" fill="currentColor" opacity="0.15" />
      <rect x="64" y="65" width="10" height="50" rx="2" fill="currentColor" opacity="0.15" />
      <rect x="78" y="50" width="10" height="65" rx="2" fill="currentColor" opacity="0.15" />
      <rect x="92" y="60" width="10" height="55" rx="2" fill="currentColor" opacity="0.15" />
      <rect x="106" y="40" width="10" height="75" rx="2" fill="currentColor" opacity="0.15" />

      {/* Trend line */}
      <polyline
        points="27,82 41,67 55,52 69,62 83,47 97,57 111,37"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        opacity="0.5"
      />

      {/* Goat silhouette - stylized jumping goat */}
      <g transform="translate(35, 8) scale(0.5)" opacity="0.7">
        {/* Body */}
        <ellipse cx="75" cy="60" rx="30" ry="18" fill="currentColor" />
        {/* Head */}
        <circle cx="110" cy="40" r="14" fill="currentColor" />
        {/* Snout */}
        <ellipse cx="122" cy="44" rx="8" ry="6" fill="currentColor" />
        {/* Horns */}
        <path d="M105 28 Q98 12 108 8" stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none" />
        <path d="M112 26 Q118 10 128 12" stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none" />
        {/* Ear */}
        <ellipse cx="104" cy="32" rx="5" ry="3" fill="currentColor" transform="rotate(-20 104 32)" />
        {/* Eye */}
        <circle cx="114" cy="38" r="2" fill="currentColor" opacity="0.3" />
        {/* Beard */}
        <path d="M118 50 Q116 62 112 66" stroke="currentColor" strokeWidth="3" strokeLinecap="round" fill="none" />
        {/* Front legs */}
        <path d="M90 74 L95 100" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        <path d="M100 72 L108 98" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        {/* Back legs */}
        <path d="M55 74 L48 100" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        <path d="M65 74 L60 100" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        {/* Tail */}
        <path d="M46 52 Q30 40 34 30" stroke="currentColor" strokeWidth="3" strokeLinecap="round" fill="none" />
        {/* Hooves */}
        <rect x="92" y="98" width="8" height="4" rx="2" fill="currentColor" />
        <rect x="105" y="96" width="8" height="4" rx="2" fill="currentColor" />
        <rect x="44" y="98" width="8" height="4" rx="2" fill="currentColor" />
        <rect x="56" y="98" width="8" height="4" rx="2" fill="currentColor" />
      </g>

      {/* Dollar signs / credit symbols */}
      <text x="18" y="48" fontSize="14" fontWeight="bold" fill="currentColor" opacity="0.2">$</text>
      <text x="112" y="30" fontSize="12" fontWeight="bold" fill="currentColor" opacity="0.2">$</text>
    </svg>
  );
}
