/* Routine presets saved on Foundry v13
 *
 * A preset is the attack dialog's choices. PF1 v11 named those by form field ("power-attack");
 * PF1 v12 names them by config key ("powerAttack"), which is what a preset is replayed into.
 * Safe to run twice: a converted preset has no old names left.
 */

import { MODULE_ID } from "./owners.mjs";

/** Actor flags: `routines` is a list, `derived` is `{ [providerId]: { [key]: settings } }`. */
export const FLAG = "routines";
export const DERIVED_FLAG = "derived";

const SETTING_MIGRATED = "presetsMigrated";

const RENAMED = {
  d20: "dice",
  "attack-bonus": "attackBonus",
  "damage-bonus": "damageBonus",
  "damage-ability-multiplier": "damageAbilityMultiplier",
  "power-attack": "powerAttack",
  "primary-attack": "primaryAttack",
  "haste-attack": "haste",
  "rapid-shot": "rapidShot",
  "point-blank-shot": "pointBlankShot",
  "measure-template": "areaTemplate",
  "cl-check": "clCheck",
  "cl-offset": "clOffset",
  "sl-offset": "slOffset",
  rollMode: "messageMode",
};

const MESSAGE_MODES = { publicroll: "public", gmroll: "gm", blindroll: "blind", selfroll: "self" };

/**
 * @param {object} form - One stored preset.
 * @param {boolean} ranged - The action is ranged: PF1 v11's Power Attack box was Deadly Aim there.
 * @returns {object|null} The converted preset, or null when it has no old names.
 */
export function convertPreset(form, ranged = false) {
  if (!Object.keys(form ?? {}).some((key) => key in RENAMED || key.startsWith("conditionals."))) return null;
  const out = {};
  for (const [key, value] of Object.entries(form)) {
    if (key.startsWith("conditionals.")) {
      out.conditionals = { ...(out.conditionals ?? {}), [key.slice(13)]: !!value };
      continue;
    }
    if (key === "conditionals") {
      out.conditionals = { ...(out.conditionals ?? {}), ...value };
      continue;
    }
    // PF1 v11 saved every empty field; an empty one here would replace PF1's own default.
    if (value === "" || value === null || value === undefined) continue;
    let name = RENAMED[key] ?? key;
    if (name === "powerAttack" && ranged) name = "deadlyAim";
    if (name === "messageMode") {
      const mode = MESSAGE_MODES[value];
      if (mode) out.messageMode = mode;
    } else if (name === "damageAbilityMultiplier") {
      if (Number.isFinite(Number(value))) out[name] = Number(value);
    } else out[name] = value;
  }
  return out;
}

/** Convert `{ [actionId]: preset }` in place. Returns how many changed. */
function convertPresets(presets, item) {
  let count = 0;
  for (const [actionId, form] of Object.entries(presets ?? {})) {
    const converted = convertPreset(form, item?.actions?.get(actionId)?.isRanged === true);
    if (!converted) continue;
    presets[actionId] = converted;
    count++;
  }
  return count;
}

/** @returns {{update: object, count: number}|null} One actor's changes. */
function actorUpdate(actor) {
  const flags = foundry.utils.deepClone(actor._source.flags?.[MODULE_ID] ?? {});
  let count = 0;
  const update = {};

  let changed = 0;
  for (const routine of flags[FLAG] ?? []) {
    for (const entry of routine.entries ?? []) changed += convertPresets(entry.presets, actor.items.get(entry.itemId));
  }
  if (changed) update[`flags.${MODULE_ID}.${FLAG}`] = flags[FLAG];
  count += changed;

  for (const [providerId, routines] of Object.entries(flags[DERIVED_FLAG] ?? {})) {
    for (const [key, settings] of Object.entries(routines ?? {})) {
      for (const [itemId, presets] of Object.entries(settings?.presets ?? {})) {
        const converted = convertPresets(presets, actor.items.get(itemId));
        if (!converted) continue;
        // Replaced whole, so the old names go.
        update[`flags.${MODULE_ID}.${DERIVED_FLAG}.${providerId}.${key}.presets.${itemId}`] = _replace(presets);
        count += converted;
      }
    }
  }
  return count ? { update, count } : null;
}

/**
 * Convert every preset in this world: actors, unlinked tokens, and unlocked actor compendiums.
 *
 * @param {object} [options]
 * @param {boolean} [options.dryRun=true] - Report without changing anything.
 * @returns {Promise<Array<{actor: string, presets: number}>>}
 */
export async function migratePresets({ dryRun = true } = {}) {
  const rows = [];
  const run = async (label, actor) => {
    const result = actorUpdate(actor);
    if (!result) return;
    if (!dryRun) await actor.update(result.update);
    rows.push({ actor: label, presets: result.count });
  };

  for (const actor of game.actors) await run(actor.name, actor);
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      // Only a token that stores routines of its own; the rest are the world actor's.
      if (token.actorLink || !token.delta?._source.flags?.[MODULE_ID] || !token.actor) continue;
      await run(`${token.name} (${scene.name})`, token.actor);
    }
  }
  for (const pack of game.packs) {
    if (pack.locked || pack.documentName !== "Actor") continue;
    for (const actor of await pack.getDocuments()) await run(`${actor.name} (${pack.collection})`, actor);
  }

  if (rows.length) console.table(rows);
  return rows;
}

/** Register the once-per-world run and publish the function for checking by hand. */
export function registerPresetMigration() {
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, SETTING_MIGRATED, { scope: "world", config: false, type: Boolean, default: false });
    const module = game.modules.get(MODULE_ID);
    module.api = { ...(module.api ?? {}), migratePresets };
  });

  Hooks.once("ready", async () => {
    if (!game.users.activeGM?.isSelf || game.settings.get(MODULE_ID, SETTING_MIGRATED)) return;
    try {
      // Presets are read against PF1's migrated actions.
      if (pf1.migrations.check().need) {
        await new Promise((resolve) => {
          const id = Hooks.on("pf1.migration.finished", ({ scope } = {}) => {
            if (scope !== "world") return;
            Hooks.off("pf1.migration.finished", id);
            resolve();
          });
        });
      }
      const rows = await migratePresets({ dryRun: false });
      await game.settings.set(MODULE_ID, SETTING_MIGRATED, true);
      const count = rows.reduce((n, row) => n + row.presets, 0);
      if (count) console.log(`${MODULE_ID} | Converted ${count} routine presets.`);
    } catch (err) {
      console.error(`${MODULE_ID} | Converting routine presets failed; it runs again at the next load.`, err);
    }
  });
}
