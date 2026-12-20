import Markdown, { type Components } from "react-markdown";
import { openExternalUrl } from "../api/openExternal.js";
import { useLanguage } from "../lib/i18n.js";

const components: Components = {
  a: ({ children, href }) =>
    href ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          void openExternalUrl(href);
        }}
      >
        {children}
      </a>
    ) : (
      children
    ),
};

export function ReleaseNotes({ notes, releaseUrl }: { notes: string; releaseUrl: string }) {
  const { t } = useLanguage();
  return (
    <div className="release-notes min-w-0 wrap-anywhere text-xs leading-relaxed text-slate-300">
      <Markdown
        skipHtml
        disallowedElements={["img"]}
        components={components}
        urlTransform={(href) => {
          try {
            const url = new URL(href, releaseUrl);
            return url.protocol === "https:" ? url.href : undefined;
          } catch {
            return undefined;
          }
        }}
      >
        {notes.trim() || t("该版本暂无更新说明。")}
      </Markdown>
    </div>
  );
}
