import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { NinjaStatistics } from "../src/components/NinjaHarPreview.js";

it("忍者网预览同时显示全量、页内覆盖率、缺失项和未匹配编号", () => {
  const html = renderToStaticMarkup(
    createElement(NinjaStatistics, {
      stats: {
        search: {
          searchId: "search_1",
          overview: "demo",
          className: null,
          rows: 100,
          matched: 12000,
          columnCount: 28,
          dpsReported: 63,
          dpsMissing: 37,
          life: { min: 800, median: 1600, max: 2000 },
          level: null,
          energyShield: null,
        },
        groups: {
          skills: {
            denominator: 12000,
            scope: "matches",
            total: 1,
            entries: [{ id: 42, name: null, nameSource: null, count: 3000, percent: 25 }],
          },
        },
        rows: [],
        dictionaryVersions: {},
      },
    }),
  );
  expect(html).toContain("12,000");
  expect(html).toContain("缺失 37 行");
  expect(html).toContain("生命 1600");
  expect(html).toContain("#42 25%");
});
