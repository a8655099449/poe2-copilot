import {
  BuildDeleteInputSchema,
  BuildExportInputSchema,
  BuildImportInputSchema,
  BuildInspectInputSchema,
  BuildListOutputSchema,
  BuildSelectInputSchema,
  CharacterBundleSchema,
  SkillGroupSchema,
} from "@poe2-copilot/contracts";
import { expect, it } from "vitest";

it("requires explicit deletion confirmation for a local build ID", () => {
  expect(BuildDeleteInputSchema.safeParse({ buildId: "build_001", confirm: true }).success).toBe(
    true,
  );
  expect(BuildDeleteInputSchema.safeParse({ buildId: "build_001" }).success).toBe(false);
  expect(BuildDeleteInputSchema.safeParse({ buildId: "../build_001", confirm: true }).success).toBe(
    false,
  );
});

it("keeps skill group metadata optional and supports an explicit full skill list", () => {
  const group = { label: null, enabled: true, mainSkill: "Twister", gems: [] };
  expect(SkillGroupSchema.parse(group)).toEqual(group);
  expect(
    SkillGroupSchema.parse({ ...group, isMain: true, pobIndex: 4, slot: "Weapon 1" }),
  ).toMatchObject({ isMain: true, pobIndex: 4, slot: "Weapon 1" });
  expect(SkillGroupSchema.safeParse({ ...group, pobIndex: 0 }).success).toBe(false);
  expect(
    BuildInspectInputSchema.parse({ buildId: "build_001", section: "skills", slot: "*" }).slot,
  ).toBe("*");
});

it("accepts an older roster and validates both kinds of selection", () => {
  expect(
    BuildListOutputSchema.safeParse({ activeBuildId: null, totalCount: 0, builds: [] }).success,
  ).toBe(true);
  expect(BuildSelectInputSchema.safeParse({ selection: "player", buildId: null }).success).toBe(
    true,
  );
  expect(
    BuildSelectInputSchema.safeParse({ selection: "active", buildId: "build_001" }).success,
  ).toBe(true);
  expect(
    BuildSelectInputSchema.safeParse({ selection: "unknown", buildId: "build_001" }).success,
  ).toBe(false);
});

it("accepts export detail and dispatches a portable character to its importer", () => {
  expect(BuildExportInputSchema.safeParse({ buildId: "build_001", detail: "share" }).success).toBe(
    true,
  );
  expect(
    BuildImportInputSchema.safeParse({
      sourceType: "character_code",
      payload: "POE2C1-H4sI",
    }).success,
  ).toBe(true);
  expect(BuildExportInputSchema.safeParse({ buildId: "build_001", detail: "full" }).success).toBe(
    true,
  );
  expect(BuildExportInputSchema.safeParse({ buildId: "build_001", detail: "raw" }).success).toBe(
    false,
  );
  expect(
    BuildImportInputSchema.safeParse({ sourceType: "character_bundle", payload: "{}" }).success,
  ).toBe(true);
  expect(
    CharacterBundleSchema.safeParse({ format: "poe2-copilot-character", version: 1 }).success,
  ).toBe(false);
});
