import type { OfficialPanel, OfficialSkillDps } from "@poe2-copilot/contracts";
import { asRecord, readNumber } from "./raw-fields.js";

export function parsePanel(raw: unknown, skillsDps: OfficialSkillDps[]): OfficialPanel {
  const node = asRecord(raw);
  return {
    life: readNumber(node, "life"),
    energyShield: readNumber(node, "energy_shield"),
    mana: readNumber(node, "mana"),
    spirit: readNumber(node, "spirit"),
    armour: readNumber(node, "armour"),
    physicalDamageReduction: readNumber(node, "estimated_physical_damage_reduction"),
    evasionRating: readNumber(node, "evasion_rating"),
    evasionChance: readNumber(node, "estimated_evasion_chance"),
    blockChance: readNumber(node, "block_chance"),
    fireResist: readNumber(node, "fire_resistance"),
    coldResist: readNumber(node, "cold_resistance"),
    lightningResist: readNumber(node, "lightning_resistance"),
    chaosResist: readNumber(node, "chaos_resistance"),
    movementSpeed: readNumber(node, "movement_velocity"),
    strength: readNumber(node, "strength"),
    dexterity: readNumber(node, "dexterity"),
    intelligence: readNumber(node, "intelligence"),
    maxPowerCharges: readNumber(node, "maximum_power_charges"),
    maxFrenzyCharges: readNumber(node, "maximum_frenzy_charges"),
    maxEnduranceCharges: readNumber(node, "maximum_endurance_charges"),
    skillsDps,
  };
}
