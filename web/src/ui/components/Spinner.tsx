const KEYFRAMES_ID = "spinner-keyframes";

if (typeof document !== "undefined" && !document.getElementById(KEYFRAMES_ID)) {
  const style = document.createElement("style");
  style.id = KEYFRAMES_ID;
  style.textContent = "@keyframes spinner-rotate { to { transform: rotate(360deg); } }";
  document.head.appendChild(style);
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg
      role="presentation"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      style={{ animation: "spinner-rotate 0.6s linear infinite", flexShrink: 0 }}
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="2" opacity="0.25" />
      <path
        d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
