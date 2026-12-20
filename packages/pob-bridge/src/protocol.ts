import {
  CharacterStatsSchema,
  CombatDetailsSchema,
  DefensePanelSchema,
  WeaponSetSchema,
} from "@poe2-copilot/contracts";
import { z } from "zod";
import type { CalcStatsResult, DiffItemResult, StatWeightsResult } from "./types.js";

const nullableNumber = z.number().nullable();

export const EnginePanelSchema = DefensePanelSchema.extend({
  engineWarnings: z.array(z.string()).optional(),
  fullDps: nullableNumber,
  characterStats: CharacterStatsSchema.optional(),
  combatDetails: CombatDetailsSchema.optional(),
  weaponSetUsed: WeaponSetSchema.optional(),
  patchVersion: z.string().nullable().optional(),
});

export const DiffItemResultSchema = z.object({
  baseline: EnginePanelSchema,
  candidate: EnginePanelSchema,
  requirementBroken: z.boolean(),
  attributeShortfalls: z.array(
    z.object({
      attribute: z.enum(["strength", "dexterity", "intelligence"]),
      required: z.number().int(),
      actual: z.number().int(),
    }),
  ),
});

export const StatWeightsResultSchema = z.object({
  engineWarnings: z.array(z.string()).optional(),
  baseline: z.object({
    fullDps: nullableNumber,
    ehp: nullableNumber,
  }),
  weights: z.array(
    z.object({
      stat: z.string().min(1),
      unit: z.string().min(1),
      gainPct: z.number(),
      gainValue: nullableNumber,
    }),
  ),
});

export const PingResultSchema = z.object({
  version: z.string().nullable(),
  patchVersion: z.string().nullable().optional(),
});

export const WarmupResultSchema = z.object({
  ready: z.boolean(),
  version: z.string().nullable(),
  patchVersion: z.string().nullable().optional(),
});

export const RpcEnvelopeSchema = z.object({
  id: z.union([z.number(), z.string()]),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z
    .object({
      code: z.string().min(1),
      message: z.string().min(1),
    })
    .optional(),
});

export type EnginePanel = z.infer<typeof EnginePanelSchema>;

export function parsePanel(result: unknown): CalcStatsResult {
  return EnginePanelSchema.parse(result);
}

export function parseDiffItem(result: unknown): DiffItemResult {
  return DiffItemResultSchema.parse(result);
}

export function parseStatWeights(result: unknown): StatWeightsResult {
  return StatWeightsResultSchema.parse(result);
}
