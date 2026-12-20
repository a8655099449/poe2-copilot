import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { iconSources } from "../lib/icon-sources.js";

let iconsPackVersion = 0;
const iconListeners = new Set<() => void>();

function subscribeIconsPack(onChange: () => void): () => void {
  iconListeners.add(onChange);
  return () => {
    iconListeners.delete(onChange);
  };
}

function getIconsPackVersion(): number {
  return iconsPackVersion;
}

/** 离线图标包（pack-icons）安装完成后通知所有已挂载的 GameIcon 立即重试本地图标路径。 */
export function notifyIconsPackInstalled(): void {
  iconsPackVersion += 1;
  for (const listener of iconListeners) listener();
}

interface GameIconProps {
  sources: readonly (string | null | undefined)[];
  alt: string;
  className: string;
  loading?: "lazy" | "eager";
  fallback?: ReactNode;
}

export function GameIcon({ sources, alt, className, loading, fallback }: GameIconProps) {
  const version = useSyncExternalStore(
    subscribeIconsPack,
    getIconsPackVersion,
    getIconsPackVersion,
  );
  const [failedState, setFailedState] = useState<{ version: number; urls: string[] }>({
    version,
    urls: [],
  });
  const failed = failedState.version === version ? failedState.urls : [];

  useEffect(() => {
    setFailedState((prev) => (prev.version === version ? prev : { version, urls: [] }));
  }, [version]);

  const src = iconSources(sources).find((candidate) => !failed.includes(candidate));
  if (src === undefined) return fallback ?? null;
  return (
    <img
      key={`${version}:${src}`}
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      onError={() =>
        setFailedState((previous) => {
          const urls = previous.version === version ? previous.urls : [];
          return urls.includes(src) ? previous : { version, urls: [...urls, src] };
        })
      }
    />
  );
}
