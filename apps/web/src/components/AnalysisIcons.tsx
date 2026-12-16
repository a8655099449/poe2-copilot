import type { DamageType } from "@poe2-copilot/contracts";

interface IconProps {
  className?: string;
}

export function SwordBurstIcon({ className = "size-4 text-gold" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
      <path d="M13 19l6-6" />
      <path d="M16 16l4 4" />
      <path d="M19 21l2-2" />
      <path d="M14.5 6.5 18 3h3v3l-3.5 3.5" />
      <path d="M5 14l4 4" />
      <path d="M7 17l-3 3" />
    </svg>
  );
}

export function ShieldHeartIcon({ className = "size-4 text-good" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 21s-7-3.5-7-10V5l7-2 7 2v6c0 6.5-7 10-7 10Z" />
      <path d="M12 15.2c-1.8-1.3-3-2.5-3-3.9a1.8 1.8 0 0 1 3-1.3 1.8 1.8 0 0 1 3 1.3c0 1.4-1.2 2.6-3 3.9Z" />
    </svg>
  );
}

export function LifeOrbIcon({ className = "size-4 text-rose-400" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16.5c-2.6-1.8-4.2-3.4-4.2-5.4a2.4 2.4 0 0 1 4.2-1.6 2.4 2.4 0 0 1 4.2 1.6c0 2-1.6 3.6-4.2 5.4Z" />
    </svg>
  );
}

export function EnergyShieldIcon({ className = "size-4 text-sky-400" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3 4.5 6.5v5.8c0 4.6 3.2 7.8 7.5 8.7 4.3-.9 7.5-4.1 7.5-8.7V6.5L12 3Z" />
      <path d="M12 7v10" />
      <path d="M8.5 11.5h7" />
    </svg>
  );
}

export function SpiritIcon({ className = "size-4 text-amber-300" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3c2.5 2.7 4 5.2 4 8a4 4 0 1 1-8 0c0-2.8 1.5-5.3 4-8Z" />
      <circle cx="12" cy="12.5" r="1.4" fill="currentColor" />
      <path d="M8 19h8" />
    </svg>
  );
}

export function ManaOrbIcon({ className = "size-4 text-blue-400" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3.5c3.2 4 5.5 7 5.5 10a5.5 5.5 0 1 1-11 0c0-3 2.3-6 5.5-10Z" />
      <path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5" />
    </svg>
  );
}

export function ArmourIcon({ className = "size-4 text-slate-300" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 4 5 7l2 3v9h10v-9l2-3-3-3-2.5 2h-3L8 4Z" />
      <path d="M12 6v13" />
    </svg>
  );
}

export function EvasionIcon({ className = "size-4 text-emerald-300" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 12h11a3 3 0 1 0-3-3" />
      <path d="M4 16h14a2.5 2.5 0 1 1-2.5 2.5" />
      <path d="M4 8h7" />
    </svg>
  );
}

export function BlockIcon({ className = "size-4 text-amber-200" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 4v5M12 15v5M4 12h5M15 12h5" />
    </svg>
  );
}

export function CritIcon({ className = "size-4 text-amber-300" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m12 3 2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4L12 3Z" />
    </svg>
  );
}

export function RateSpeedIcon({ className = "size-4 text-cyan-300" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 13l4-4" />
      <path d="M20 13a8 8 0 1 0-16 0" />
      <path d="M5 17h14" />
    </svg>
  );
}

export function HitIcon({ className = "size-3.5 text-gold" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m4 20 7-7" />
      <path d="M14 4l6 6-8 8-6-6 8-8Z" />
    </svg>
  );
}

export function DotIcon({ className = "size-3.5 text-ember" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3s5 4.6 5 9a5 5 0 1 1-10 0c0-4.4 5-9 5-9Z" />
      <path d="M12 12v4" />
    </svg>
  );
}

export function AlertRiskIcon({ className = "size-4 text-orange-300" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m12 3 9 16H3L12 3Z" />
      <path d="M12 9.5v4" />
      <circle cx="12" cy="16" r="0.6" fill="currentColor" />
    </svg>
  );
}

export function SwapIcon({ className = "size-3.5" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7 7h11l-3-3" />
      <path d="M17 17H6l3 3" />
    </svg>
  );
}

export function SaveIcon({ className = "size-3.5" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 4h11l3 3v13H5V4Z" />
      <path d="M8 4v5h7V4" />
      <path d="M8 20v-6h8v6" />
    </svg>
  );
}

export function SaveAsIcon({ className = "size-3.5" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="8" y="8" width="11" height="12" rx="1.5" />
      <path d="M5 16H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
      <path d="M13.5 11.5v5M11 14h5" />
    </svg>
  );
}

export function DetailIcon({ className = "size-3" }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

export function ElementIcon({
  type,
  className = "size-3.5",
}: {
  type: DamageType;
  className?: string;
}) {
  switch (type) {
    case "fire":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`${className} text-orange-400`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3c2.5 3 5 5.6 5 9.2A5 5 0 1 1 7 12.2c0-2 1-3.8 2.2-5.2.3 1.4 1.3 2.3 2.3 2.5C11 7.2 11.4 5 12 3Z" />
        </svg>
      );
    case "cold":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`${className} text-sky-400`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5 4.2 16.5" />
        </svg>
      );
    case "lightning":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`${className} text-amber-300`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M13 2 5 13h6l-1 9 9-12h-6l0-8Z" />
        </svg>
      );
    case "chaos":
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`${className} text-fuchsia-400`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7a5 5 0 0 1 3 9M12 17a5 5 0 0 1-3-9" />
          <circle cx="12" cy="12" r="1.3" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={`${className} text-slate-300`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14.5 4.5 19.5 9.5 9 20H4v-5L14.5 4.5Z" />
          <path d="M12 7l5 5" />
        </svg>
      );
  }
}

export function AilmentIcon({
  type,
  className = "size-3.5",
}: {
  type: "ignite" | "bleed" | "poison";
  className?: string;
}) {
  if (type === "ignite") return <ElementIcon type="fire" className={className} />;
  if (type === "bleed") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className={`${className} text-red-400`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3.5c3 4 5.5 7 5.5 10.2a5.5 5.5 0 1 1-11 0c0-3.2 2.5-6.2 5.5-10.2Z" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`${className} text-emerald-400`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3h6M10 3v5l-4.5 7.8A2.5 2.5 0 0 0 7.7 19.5h8.6a2.5 2.5 0 0 0 2.2-3.7L14 8V3" />
    </svg>
  );
}
