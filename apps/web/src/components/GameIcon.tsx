import { type ReactNode, useState } from "react";
import { iconSources } from "../lib/icon-sources.js";

interface GameIconProps {
  sources: readonly (string | null | undefined)[];
  alt: string;
  className: string;
  loading?: "lazy" | "eager";
  fallback?: ReactNode;
}

export function GameIcon({ sources, alt, className, loading, fallback }: GameIconProps) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = iconSources(sources).find((candidate) => !failed.includes(candidate));
  if (src === undefined) return fallback ?? null;
  return (
    <img
      key={src}
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      onError={() => setFailed((previous) => [...previous, src])}
    />
  );
}
