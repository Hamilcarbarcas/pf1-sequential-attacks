/* Capture, step, replay
 *
 * PF1 v12 can roll any subset of a full attack as one ordinary use (`useOptions.attacks`), so
 * this module never rolls, spends or posts anything itself:
 *
 *  1. Capture. The attack dialog runs as usual. When the use is to be sequenced, the promptUse
 *     wrap keeps the chosen options and the attack list, then cancels that use before anything
 *     rolls or is spent.
 *  2. Step. Each roll is a fresh `action.use()` of the same action with the dialog skipped and
 *     only the wanted attacks selected (SequentialAttackTracker#_step).
 *  3. Replay. `pf1.action.configure` puts the captured options back into each step's config.
 *
 * `useOptions.sequentialAttacks` marks the uses this module starts:
 *   {step: true, block, ...}      one roll of a sequence
 *   {tracker, report, ...}        a use started by startSequence()
 *   {edit: true, block}           the tracker's Edit Options dialog
 *   {preset: true, presets}       a routine's preset dialog
 *   {replace: {...}}              a replacement for one attack (replace-attack.mjs)
 */

import { MODULE_ID, SETTING_MODE, canJoinSequence, sequenceOwner, openTrackerFor } from "./owners.mjs";

/** @typedef {pf1.components.ActionUse} ActionUse */

const EXTRAS = ["haste", "rapidShot", "manyshot"];

/** Config that follows the target, so it is worked out again per step unless it was set by hand. */
const RANGE_KEYS = new Set(["rangeIncrement", "rangePenalty", "pointBlankShot"]);

/** Config the step call decides for itself. `config` is a leftover PF1's dialog form merges in. */
const CALL_KEYS = new Set(["config", "attacks", "fullAttack", "cost", "areaTemplate", "templateCount"]);

/**
 * Keys on `shared` that belong to one use: PF1 fills the first group late, the rest are this
 * module's and pf1-new-script-hooks' own signals.
 */
const USE_KEYS = new Set([
  "ammoUsage", "save", "saveDC", "totalChargeCost", "conditionalParts", "item",
  "reject", "skipDialog", "resumeConfig", "sequentialAttack", "category", "use", "actionScoped",
  "firstAttackBonus", "firstAttackDamageBonus",
]);

/** @param {ActionUse} actionUse */
export const markerOf = (actionUse) => actionUse?.shared?.useOptions?.sequentialAttacks ?? null;

/** pf1-new-script-hooks sends a skipped dialog through promptUse too; PF1 alone does not. */
const promptsWhenSkipped = () => !!game.modules.get("pf1-new-script-hooks")?.active;

/**
 * A use whose choices may be captured.
 *
 * @typedef {object} Draft
 * @property {"use"|"batch"|"edit"|"preset"} kind
 * @property {string[]} born - Keys PF1 had put on `shared` before any module ran.
 * @property {object|null} before - The config as it stood before the dialog.
 * @property {object|null} mark - Sizes of the bonus lists before the dialog.
 * @property {boolean} inert - An action with no attack roll and one entry: nothing to sequence.
 * @property {boolean} rendered - The dialog was shown.
 * @property {boolean} checked - The Sequential attack box.
 * @property {boolean} touched - The user set the box themselves.
 * @property {boolean} joining - A tracker is already open for this attacker.
 * @property {boolean} followCount - Always mode with no open tracker: the untouched box, and a
 *   skipped dialog, go by the number of attacks.
 * @property {boolean|null} linked - Single (false) or Full (true) fixed by the routine.
 * @property {object|null} captured
 * @property {object|null} error - What process() returns when the use fails its requirements.
 */

/** @type {WeakMap<ActionUse, Draft>} */
const drafts = new WeakMap();

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

let handlers = null;

/**
 * @param {object} callbacks
 * @param {(actionUse: ActionUse, captured: object) => Promise<*>} callbacks.sequence - Runs a
 *   captured use's sequence; resolves to what process() returns.
 * @param {(actionUse: ActionUse, captured: object, batch: object) => Promise<*>} callbacks.batch -
 *   The same for a use startSequence() made.
 */
export function registerPipeline(callbacks) {
  handlers = callbacks;

  // "setup" is ahead of the usual "ready" registrations, so this wrap lands innermost and other
  // modules' process() wraps still run around a captured use.
  Hooks.once("setup", () => {
    if (!game.modules.get("lib-wrapper")?.active) {
      console.error(`${MODULE_ID} | libWrapper is not active. Sequential attacks are unavailable.`);
      return;
    }
    libWrapper.register(MODULE_ID, "pf1.components.ActionUse.prototype.process", processWrapper, "MIXED");
  });

  // At "ready", so the capture runs after every other wrap of the dialog: pf1-cover-and-sight's
  // total cover question can still cancel the use.
  Hooks.once("ready", () => {
    if (!game.modules.get("lib-wrapper")?.active) return;
    const register = (target, fn, type) => libWrapper.register(MODULE_ID, target, fn, type);
    register("pf1.components.ActionUse.prototype.promptUse", promptUseWrapper, "WRAPPER");
    register("pf1.components.ActionUse.prototype.generateAttacks", generateAttacksWrapper, "WRAPPER");
    register("pf1.components.ActionUse.prototype.executeScriptCalls", scriptCallsWrapper, "MIXED");
    register("foundry.canvas.layers.TokenLayer.prototype.setTargets", setTargetsWrapper, "MIXED");
  });

  Hooks.on("pf1.action.configure", onConfigure);
  // These two return nothing: false would cancel the use or its card.
  Hooks.on("pf1.action.prepared", onPrepared);
  Hooks.on("pf1.action.message.configure", onMessage);
  // pf1-new-script-hooks: the action's own Use scripts have run as well.
  Hooks.on("pf1ScriptCallsRun", (actionUse, category) => {
    const step = markerOf(actionUse);
    if (step?.step && category === "use") recordFootnotes(actionUse, step);
  });
  Hooks.on("renderActionDialog", onRenderDialog);
}

/* -------------------------------------------- */
/*  process()                                   */
/* -------------------------------------------- */

/** @this {ActionUse} */
async function processWrapper(wrapped, ...args) {
  const marker = markerOf(this);
  if (marker?.step) return wrapped(...args);
  if (marker?.replace) {
    const { replace } = marker;
    replace.reached = true;
    const result = await wrapped(...args);
    replace.resolved = result === this;
    return result;
  }

  if (marker?.edit || marker?.preset) {
    const draft = createDraft(this, marker.edit ? "edit" : "preset");
    marker.reached = true;
    await wrapped(...args);
    marker.rendered = draft.rendered;
    marker.captured = draft.captured;
    return undefined;
  }

  if (marker?.tracker) return processBatch(this, marker, () => wrapped(...args));

  // Off is a true bail: no interception, no checkbox.
  const mode = game.settings.get(MODULE_ID, SETTING_MODE);
  if (mode === "off" || !canJoinSequence(this.item)) return wrapped(...args);

  const open = !!openTrackerFor(sequenceOwner(this));
  const draft = createDraft(this, "use", {
    checked: open,
    joining: open,
    followCount: mode === "always" && !open,
  });
  const result = await runDraft(this, draft, () => wrapped(...args));
  if (draft.error) return draft.error;
  if (!draft.captured) return result;
  return handlers.sequence(this, draft.captured);
}

/** A use from startSequence(): joins that sequence without asking, or reports why it can't. */
async function processBatch(actionUse, batch, next) {
  const fail = (reason, result) => {
    batch.report({ ok: false, reason });
    return result;
  };
  if (sequenceOwner(actionUse).uuid !== batch.tracker.owner.uuid) return fail("owner");
  if (!canJoinSequence(actionUse.item)) return fail("type");

  const draft = createDraft(actionUse, "batch", {
    linked: typeof batch.fullAttack === "boolean" ? batch.fullAttack : null,
  });
  const result = await runDraft(actionUse, draft, next);
  const error = draft.error ?? (result?.error ? result : null);
  if (error) return fail("requirements", error);
  if (!draft.captured) return fail(actionUse.shared.reject ? "rejected" : "cancelled");
  return handlers.batch(actionUse, draft.captured, batch);
}

/** @returns {Draft} */
function createDraft(actionUse, kind, state = {}) {
  const draft = {
    kind,
    born: Object.keys(actionUse.shared),
    before: null,
    mark: null,
    inert: false,
    rendered: false,
    checked: false,
    touched: false,
    joining: false,
    followCount: false,
    linked: null,
    captured: null,
    error: null,
    ...state,
  };
  drafts.set(actionUse, draft);
  return draft;
}

/**
 * Run a draft through PF1's process(), which reaches the capture in promptUse. PF1 alone never
 * calls promptUse for a skipped dialog, so that case walks the same steps up to it here.
 */
async function runDraft(actionUse, draft, next) {
  if (promptsWhenSkipped() || actionUse._shouldShowDialog) return next();

  const code = await actionUse.checkRequirements();
  if (code > 0) return { error: code, code };
  await actionUse.autoSelectAmmo();
  actionUse.getRollData();
  actionUse.generateAttacks();
  if (!isSequenced(actionUse, draft)) {
    drafts.delete(actionUse);
    return next();
  }

  actionUse.prepareRange();
  Hooks.callAll("pf1.action.init", actionUse);
  draft.before = null;
  actionUse.generateAttacks();
  await capture(actionUse, draft);
  return undefined;
}

/* -------------------------------------------- */
/*  Capture                                     */
/* -------------------------------------------- */

/** @this {ActionUse} */
async function promptUseWrapper(wrapped, ...args) {
  const draft = drafts.get(this);
  if (!draft) return wrapped(...args);

  // What the dialog phase adds to the bonus lists is replayed. What came before it is added
  // again on every step by whoever added it.
  draft.mark = markBonuses(this.shared);
  const result = await wrapped(...args);
  if (result === false || !isSequenced(this, draft)) return result;
  await capture(this, draft);
  return false;
}

/** Attacks the dialog's choice leaves. Manyshot shares the first attack's row and card. */
function chosenCount(actionUse) {
  const { shared } = actionUse;
  const attacks = shared.attacks.filter((atk) => atk.type !== "manyshot");
  if (!shared.fullAttack) return Math.min(1, attacks.length);
  const selected = shared.config.attacks;
  return selected?.length ? attacks.filter((atk) => selected.includes(atk.selectionId)).length : attacks.length;
}

/**
 * Whether this use becomes part of a sequence (DESIGN.md §5, §6). An untouched box never
 * sequences a lone attack on its own, so an attack of opportunity doesn't open a tracker.
 */
function isSequenced(actionUse, draft) {
  if (draft.kind !== "use") return true;
  if (draft.inert) return false;
  const count = chosenCount(actionUse);
  const open = !!openTrackerFor(sequenceOwner(actionUse));
  if (!draft.rendered) return count > 1 && (open || draft.followCount);
  if (draft.touched) return draft.checked;
  return count > 1 ? draft.checked : open;
}

const markBonuses = (shared) => ({
  attack: shared.attackBonus.length,
  damage: shared.damageBonus.length,
  parts: Object.fromEntries(Object.entries(shared.conditionalPartsCommon).map(([k, v]) => [k, v?.length ?? 0])),
});

/** Bonus parts added since `mark`. */
function bonusesSince(shared, mark) {
  const parts = {};
  for (const [key, value] of Object.entries(shared.conditionalPartsCommon)) {
    const added = (value ?? []).slice(mark.parts[key] ?? 0);
    if (added.length) parts[key] = foundry.utils.deepClone(added);
  }
  return {
    attack: shared.attackBonus.slice(mark.attack),
    damage: shared.damageBonus.slice(mark.damage),
    parts,
  };
}

const blank = (value) => value === undefined || value === null || value === "";

function sameValue(a, b) {
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  if (typeof a === "object" || typeof b === "object") return JSON.stringify(a) === JSON.stringify(b);
  return String(a) === String(b);
}

/** Config keys the user (or a script around the dialog) decided, as opposed to defaults. */
function chosenKeys(actionUse, draft, config) {
  const { shared } = actionUse;
  const keys = new Set();
  for (const [key, value] of Object.entries(config)) {
    if (CALL_KEYS.has(key) || key === "conditionals") continue;
    // A resumed use (pf1-new-script-hooks) had its choices made earlier.
    if (shared.resumeConfig ? !RANGE_KEYS.has(key) : !sameValue(value, draft.before?.[key])) keys.add(key);
  }
  for (const key of RANGE_KEYS) if (shared.overrides[key] !== undefined) keys.add(key);
  return keys;
}

/** What other modules have put on `shared`, to be carried from step to step. */
function moduleState(shared, born) {
  const known = new Set(born);
  return Object.fromEntries(Object.entries(shared).filter(([key]) => !known.has(key) && !USE_KEYS.has(key)));
}

/**
 * Keep a use's choices and its attack list. The use is thrown away afterwards, so PF1's own
 * steps can run on it to work out which attacks are left after the selection, ammunition,
 * charges and any other module's limits.
 */
async function capture(actionUse, draft) {
  const { shared, action, item } = actionUse;

  if (draft.kind === "batch") {
    const fullAttack = draft.linked ?? (draft.rendered ? null : presetFor(actionUse)?.fullAttack);
    if (typeof fullAttack === "boolean") shared.config.fullAttack = fullAttack;
  }

  const config = foundry.utils.deepClone(shared.config);
  delete config.config;
  const captured = {
    // `shared` holds its action and token weakly, so the block keeps them alive.
    actionUse,
    action,
    item,
    token: actionUse.token,
    event: shared.event ?? null,
    chatMessage: shared.chatMessage,
    options: { ...shared.useOptions },
    config,
    chosen: chosenKeys(actionUse, draft, config),
    fullAttack: shared.fullAttack,
    skipped: !draft.rendered,
    bonuses: draft.mark ? bonusesSince(shared, draft.mark) : { attack: [], damage: [], parts: {} },
    firstAttack: [...(shared.firstAttackBonus ?? [])],
    firstDamage: [...(shared.firstAttackDamageBonus ?? [])],
    carry: moduleState(shared, draft.born),
    attacks: [],
  };

  if (draft.kind === "edit" || draft.kind === "preset") {
    draft.captured = captured;
    return;
  }

  const fail = (code) => {
    draft.error = { error: code, code };
  };

  await actionUse.applyConfig();
  if (!shared.attacks.length) {
    ui.notifications.warn("PF1.Application.ActionUse.NoMatchingAttacks", { localize: true });
    return;
  }
  if (action.ammo.type && action.ammo.cost > 0) {
    shared.attacks = actionUse._filterAttacksByAmmo();
    if (!shared.attacks.length) {
      ui.notifications.error("PF1.AmmoUsage.Depleted", { localize: true });
      fail(pf1.const.ACTION_ERRORS.INSUFFICIENT_AMMO);
      return;
    }
  }
  await actionUse.handleConditionals();
  await actionUse.prepareChargeCost();
  const cost = shared.rollData.chargeCost;
  if (cost !== 0 && action.uses?.perAttack) {
    const charges = item.charges;
    shared.attacks = shared.attacks.filter((_, index) => charges >= (index + 1) * cost);
    if (!shared.attacks.length) {
      ui.notifications.error("PF1.Charge.Depleted", { localize: true });
      fail(pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES);
      return;
    }
  }
  const code = await actionUse.checkAttackRequirements();
  if (code > 0) {
    fail(code);
    return;
  }

  captured.attacks = buildRows(actionUse);
  draft.captured = captured;
}

/**
 * The tracker's rows. Manyshot joins the first attack's: PF1 selects and rolls them together.
 *
 * @returns {Array<{ids: Array<number|string>, index: number, label: string, type: string|null,
 *   ammo: Record<string, string>, formula: string, bonus: string}>}
 */
function buildRows(actionUse) {
  const { shared, action } = actionUse;
  const rows = [];
  for (const atk of shared.attacks) {
    let row = rows.at(-1);
    if (atk.type === "manyshot" && row?.index === atk.index) {
      row.ids.push(atk.selectionId);
      row.label = _loc("SEQ.Attack.WithManyshot", { label: row.label, manyshot: atk.label });
    } else {
      const formula = atk.activeBonuses.join(" + ");
      row = {
        ids: [atk.selectionId],
        index: atk.index,
        label: atk.label,
        type: atk.type,
        ammo: {},
        formula,
        // An action with no attack roll has no bonus to show; every row would read +0.
        bonus: action.hasAttack ? signed(minimumTotal(formula, shared.rollData)) : "",
      };
      rows.push(row);
    }
    if (atk.ammo) row.ammo[atk.selectionId] = atk.ammo.id;
  }
  return rows;
}

/** A bonus formula's lowest total, as PF1's combat tab shows it. */
export function minimumTotal(formula, rollData) {
  if (!formula) return 0;
  return pf1.dice.RollPF.safeRollSync(formula, rollData, undefined, undefined, { minimize: true }).total ?? 0;
}

export const signed = (total) => (total >= 0 ? `+${total}` : `${total}`);

/* -------------------------------------------- */
/*  Replay                                      */
/* -------------------------------------------- */

/** The stored preset for the action actually being used, or null. */
const presetFor = (actionUse) => markerOf(actionUse)?.presets?.[actionUse.action?.id] ?? null;

/** Fires in the ActionUse constructor, before roll data, attacks or the dialog exist. */
function onConfigure(actionUse) {
  const marker = markerOf(actionUse);
  if (!marker) return;
  const { shared } = actionUse;

  if (marker.step) {
    const { captured } = marker.block;
    marker.use = actionUse;
    replayConfig(actionUse, captured.config, captured.chosen);
    shared.config.fullAttack = captured.fullAttack;
    if (!marker.firstInSequence) shared.config.charge = false;
    replayBonuses(shared, captured.bonuses);
    Object.assign(shared, captured.carry);
    shared.firstAttackBonus = [];
    shared.firstAttackDamageBonus = [];
    shared.sequentialAttack = marker.context;
    if (marker.template) {
      shared.template = marker.template;
      // The placed area already decides the targets.
      shared.config.targetSpacing = 0;
    }
    return;
  }

  if (marker.edit) {
    const { captured } = marker.block;
    replayConfig(actionUse, captured.config, captured.chosen);
    Object.assign(shared, captured.carry);
    return;
  }

  const preset = presetFor(actionUse);
  if (!preset) return;
  replayConfig(actionUse, preset, new Set(blank(preset.pointBlankShot) ? [] : ["pointBlankShot"]));
  if (preset.attacks?.length) shared.config.attacks = [...preset.attacks];
  if (actionUse.action.hasTemplate && typeof preset.areaTemplate === "boolean") {
    shared.config.areaTemplate = preset.areaTemplate;
  }
}

/** Copy captured options into a new use. */
function replayConfig(actionUse, config, chosen) {
  const { shared, action } = actionUse;
  for (const [key, value] of Object.entries(config)) {
    if (CALL_KEYS.has(key)) continue;
    if (RANGE_KEYS.has(key)) {
      if (!chosen.has(key)) continue;
      shared.overrides[key] = value;
    }
    shared.config[key] = foundry.utils.deepClone(value);
  }
  // PF1 throws on a conditional the action no longer has.
  for (const id of Object.keys(shared.config.conditionals ?? {})) {
    if (!action.conditionals.get(id)) delete shared.config.conditionals[id];
  }
}

function replayBonuses(shared, { attack, damage, parts }) {
  shared.attackBonus.push(...attack);
  shared.damageBonus.push(...damage);
  for (const [key, added] of Object.entries(parts)) addParts(shared, key, foundry.utils.deepClone(added));
}

function addParts(shared, key, parts) {
  shared.conditionalPartsCommon[key] = [...(shared.conditionalPartsCommon[key] ?? []), ...parts];
}

/**
 * Put the user's own choices back once more: modules that set options from the situation
 * (`pf1.action.init`) have run since the replay, and a choice made in the dialog wins over them.
 */
function reapplyChoices(actionUse, captured) {
  for (const key of captured.chosen) {
    if (key in captured.config) actionUse.shared.config[key] = foundry.utils.deepClone(captured.config[key]);
  }
}

/**
 * Build the attack list and keep the requested selection. PF1 drops requested attacks it doesn't
 * find, before modules that wrap this method have added theirs (astora-mod's Extra Uses).
 */
function generateSelected(actionUse, generate) {
  const { shared } = actionUse;
  const requested = shared.config.attacks ?? [];
  const result = generate();
  if (requested.length && shared.fullAttack) {
    const wanted = new Set([...requested, ...(shared.config.attacks ?? [])]);
    shared.config.attacks = shared.attacks.map((atk) => atk.selectionId).filter((id) => wanted.has(id));
  }
  return result;
}

/** @this {ActionUse} */
function generateAttacksWrapper(wrapped, ...args) {
  const { shared, action } = this;
  const marker = markerOf(this);

  if (marker?.step) {
    reapplyChoices(this, marker.block.captured);
    if (!marker.firstInSequence) shared.config.charge = false;
    const result = generateSelected(this, () => wrapped(...args));
    restoreAmmo(this, marker.rows);
    if (marker.firstInSequence) addFirstAttackBonuses(this, marker);
    return result;
  }

  if (marker?.replace) {
    for (const type of EXTRAS) shared.config[type] = false;
    const result = wrapped(...args);
    narrowToReplacement(shared, marker.replace);
    return result;
  }

  const draft = drafts.get(this);
  if (!draft) return wrapped(...args);
  if (marker?.edit) reapplyChoices(this, marker.block.captured);
  draft.before ??= foundry.utils.deepClone(shared.config);
  // Scripts around the dialog can push to these.
  shared.firstAttackBonus ??= [];
  shared.firstAttackDamageBonus ??= [];
  const result = generateSelected(this, () => wrapped(...args));
  draft.inert = draft.kind === "use" && !action.hasAttack && shared.attacks.length <= 1;
  return result;
}

/** Give each attack the ammunition picked for it; PF1 hands out the default in firing order. */
function restoreAmmo(actionUse, rows) {
  if (!actionUse.usesAmmo) return;
  const available = actionUse.getAmmo();
  for (const atk of actionUse.shared.attacks) {
    const id = rows.find((row) => row.ids.includes(atk.selectionId))?.ammo[atk.selectionId];
    const ammo = id ? available.find((entry) => entry.id === id) : null;
    if (ammo) atk.ammo = ammo;
  }
}

/** Bonuses for the first attack of the whole sequence only. */
function addFirstAttackBonuses(actionUse, step) {
  const { shared, action } = actionUse;
  const { firstAttack, firstDamage } = step.block.captured;
  const atk = shared.attacks.find((a) => a.selectionId === step.rows[0].ids[0]);
  if (!atk) return;
  for (const part of firstAttack) atk.bonuses.push({ formula: String(part), value: String(part) });
  if (!firstDamage.length) return;
  if (action.hasAttack) {
    // `true` adds the part to the first damage roll instead of giving it one of its own.
    const parts = firstDamage.map((part) => (Array.isArray(part) ? part : [String(part), [], true]));
    addParts(shared, `damage.attack_${atk.index}.normal`, parts);
  } else if (step.rows.length === 1) shared.damageBonus.push(...firstDamage);
}

/** A replacement is one attack that carries the replaced attack's own bonus. */
function narrowToReplacement(shared, replace) {
  const [first] = shared.attacks;
  if (!first) return;
  // In place: other modules hold this array.
  shared.attacks.length = 1;
  first.label = _loc("SEQ.Replace.CardLabel", { label: first.label, replaced: replace.label });
  if (replace.formula) first.bonuses.push({ formula: replace.formula, value: replace.formula });
}

/* -------------------------------------------- */
/*  Around one step                             */
/* -------------------------------------------- */

/**
 * "Use" scripts run once per action, on its first roll, and "Post Use" once at the end of the
 * sequence. pf1-new-script-hooks applies the same rule to the action's own scripts.
 *
 * @this {ActionUse}
 */
async function scriptCallsWrapper(wrapped, category, ...args) {
  const step = markerOf(this);
  if (!step?.step) return wrapped(category, ...args);
  const { shared } = this;

  if (category === "postUse") return step.ending ? wrapped(category, ...args) : shared;
  if (category !== "use") return wrapped(category, ...args);

  // With no card PF1 never reaches the message hook, which otherwise starts the hold.
  if (!shared.chatMessage) step.targets.hold();
  if (!step.first) {
    shared.templateData.footnotes = [...(shared.templateData.footnotes ?? []), ...step.block.scriptFootnotes];
    return shared;
  }
  step.scriptBaseline = {
    keys: new Set(Object.keys(shared)),
    footnotes: new Set(shared.templateData.footnotes ?? []),
  };
  const result = await wrapped(category, ...args);
  recordFootnotes(this, step);
  return result;
}

/** Footnotes the first roll's scripts added, for the action's later cards. */
function recordFootnotes(actionUse, step) {
  const { shared } = actionUse;
  const { scriptBaseline: baseline } = step;
  if (!baseline) return;
  step.scriptFootnotes = (shared.templateData.footnotes ?? []).filter((note) => !baseline.footnotes.has(note));
}

/** After a step resolved: keep what modules and scripts left on `shared` for the next one. */
export function carryOver(step) {
  const { block, use, scriptBaseline: baseline } = step;
  const { carry } = block.captured;
  // Compared only now: a wrap around the script calls adds its keys after the scripts have run.
  const added = baseline ? Object.keys(use.shared).filter((key) => !baseline.keys.has(key) && !USE_KEYS.has(key)) : [];
  for (const key of [...Object.keys(carry), ...added]) carry[key] = use.shared[key];
  if (step.first) block.scriptFootnotes = step.scriptFootnotes ?? [];
}

function onPrepared(actionUse) {
  const step = markerOf(actionUse);
  if (step?.step) step.selfCharge?.hold(actionUse.action);
}

function onMessage(actionUse) {
  const step = markerOf(actionUse);
  if (step?.step) step.targets.hold();
}

let targetHolds = 0;

/**
 * PF1's "clear targets after attack" fires on every use; during a sequence the targets stay
 * until its end. Holding twice counts once, and so does releasing.
 */
export function targetHold() {
  let held = false;
  return {
    hold: () => {
      if (!held) targetHolds++;
      held = true;
    },
    release: () => {
      if (held) targetHolds--;
      held = false;
    },
  };
}

/** @this {foundry.canvas.layers.TokenLayer} */
function setTargetsWrapper(wrapped, targetIds, options = {}, ...args) {
  const count = targetIds?.size ?? targetIds?.length ?? 0;
  if (targetHolds > 0 && count === 0 && (options.mode ?? "replace") === "replace") return undefined;
  return wrapped(targetIds, options, ...args);
}

/**
 * An action with its own charge pays once per sequence, but PF1 lowers it on every use. Showing
 * PF1 one more than is stored, right before it writes, leaves the stored value as it was.
 *
 * @param {pf1.models.components.Action} action
 */
export function selfChargeHold(action) {
  const storedOn = (current) => current?._source.uses?.self?.value;
  const stored = storedOn(action);
  return {
    hold: (current) => {
      if (current.uses?.self) current.uses.self.value = stored + 1;
    },
    /** @param {pf1.models.components.Action|undefined} current - The action as it is now. */
    restore: async (current) => {
      if (!current?.uses?.self) return;
      if (storedOn(current) !== stored) await current.update({ "uses.self.value": stored });
      else current.uses.self.value = stored;
    },
  };
}

/** Options for a step or an Edit Options use, from the use that was captured. */
export function baseOptions(captured) {
  const options = { ...captured.options };
  for (const key of [
    "attacks", "skipAttacks", "skipDialog", "cost", "sequentialAttacks", "actionId", "fullAttack",
    "ammo", "messageMode", "rollMode", "measureTemplate",
  ]) {
    delete options[key];
  }
  return { ...options, event: captured.event, token: captured.token ?? undefined, chatMessage: captured.chatMessage };
}

/** The options worth keeping in a routine preset: not what follows the target of the moment. */
export function presetConfig(captured) {
  const config = foundry.utils.deepClone(captured.config);
  for (const key of [
    "cost", "templateCount", "targetSpacing", "rangeIncrement", "rangePenalty", "rangeIncrementPenalty",
  ]) {
    delete config[key];
  }
  if (!captured.chosen.has("pointBlankShot")) delete config.pointBlankShot;
  config.fullAttack = captured.fullAttack;
  return config;
}

/* -------------------------------------------- */
/*  The attack dialog                           */
/* -------------------------------------------- */

function onRenderDialog(app, _element, _context, options) {
  try {
    const { actionUse } = app;
    const root = app.element;
    if (markerOf(actionUse)?.replace) dressReplacement(root);
    const draft = drafts.get(actionUse);
    if (!draft) return;
    draft.rendered = true;
    if (options?.isFirstRender && draft.kind !== "use") fillStored(app);
    if (draft.kind === "edit") dressEdit(root);
    else if (draft.kind === "preset") addPresetNote(root);
    else if (draft.kind === "batch") dressLinked(root, draft.linked);
    else if (!draft.inert) dressCheckbox(root, actionUse, draft);
  } catch (err) {
    console.error(`${MODULE_ID} | Changing the attack dialog failed:`, err);
  }
}

/** The preset note, above the buttons. It sits outside PF1's parts, so re-renders keep it. */
function addPresetNote(root) {
  if (root.querySelector(".seq-preset-note")) return;
  const note = document.createElement("p");
  note.className = "hint seq-preset-note";
  note.textContent = _loc("SEQ.Dialog.PresetNote");
  root.querySelector('[data-application-part="footer"]')?.before(note);
}

/**
 * The Sequential attack checkbox (DESIGN.md §5.1), under the attack list. An action with no attack
 * roll has no list; there it goes above the message mode. PF1 replaces the main part on every
 * change, so the row is built again on each render.
 */
function dressCheckbox(root, actionUse, draft) {
  // Haste and Rapid Shot change the list, and the box follows until the user sets it.
  if (draft.followCount && !draft.touched) {
    draft.checked = actionUse.shared.attacks.filter((atk) => atk.type !== "manyshot").length > 1;
  }
  root.querySelector(".seq-dialog-row")?.remove();
  const row = document.createElement("div");
  row.className = "form-group seq-dialog-row";
  const label = document.createElement("label");
  label.className = "checkbox";
  // No name: the choice belongs to this use, not to the config PF1 collects.
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = draft.checked;
  input.addEventListener("change", (event) => {
    event.stopPropagation();
    draft.checked = input.checked;
    draft.touched = true;
  });
  label.append(input, ` ${_loc(draft.joining ? "SEQ.Dialog.Join" : "SEQ.Dialog.Start")}`);
  row.append(label);

  const main = root.querySelector('[data-application-part="main"]');
  const attacks = main?.querySelector(".attacks");
  const modeRow = main?.querySelector('select[name="messageMode"]')?.closest(".form-group");
  if (attacks) attacks.after(row);
  else if (modeRow) modeRow.before(row);
  else root.querySelector('[data-application-part="footer"]')?.before(row);
}

const buttonOf = (root, action) => root.querySelector(`footer [data-action="${action}"]`);

/** Leave one of the footer's buttons and let Enter press it. */
function keepButton(root, action) {
  const kept = buttonOf(root, action);
  if (!kept) return null;
  for (const button of root.querySelectorAll("footer [data-action]")) {
    if (button === kept) continue;
    const group = button.closest(".attack-mode-options");
    if (group && !group.contains(kept)) group.remove();
    else button.remove();
  }
  kept.type = "submit";
  return kept;
}

function disableExtras(root) {
  for (const type of EXTRAS) {
    const input = root.querySelector(`input[name="config.${type}"]`);
    if (input) input.disabled = true;
  }
}

/** Edit Options: the attack list is settled, so only the options and one button remain. */
function dressEdit(root) {
  root.querySelector(".attacks")?.style.setProperty("display", "none");
  disableExtras(root);
  const button = keepButton(root, "fullAttack");
  if (!button) return;
  button.closest(".attack-mode-options")?.querySelector("span")?.remove();
  button.textContent = _loc("SEQ.Button.OK");
}

/** A replacement is always one attack. */
function dressReplacement(root) {
  disableExtras(root);
  if (buttonOf(root, "singleAttack")) keepButton(root, "singleAttack");
}

/** A routine entry that follows the first one offers only the button that one was given. */
function dressLinked(root, linked) {
  if (linked === null || !buttonOf(root, "singleAttack")) return;
  const kept = keepButton(root, linked ? "fullAttack" : "singleAttack");
  if (kept) kept.dataset.tooltip = "SEQ.Dialog.LinkedFullAttack";
}

/**
 * The replayed config fills PF1's own fields. Its conditionals live on the dialog, and other
 * modules' checkboxes on their own inputs, so both are set here, once.
 */
function fillStored(app) {
  const { config } = app.shared;

  let changed = false;
  for (const [id, enabled] of Object.entries(config.conditionals ?? {})) {
    const entry = app.conditionals[id];
    if (!entry || entry.enabled === !!enabled) continue;
    entry.enabled = !!enabled;
    changed = true;
  }
  if (changed) {
    app._refreshAttackBonuses();
    app.render({ parts: ["main"] });
  }

  const flags = Object.entries(config).filter(([, value]) => typeof value === "boolean");
  // Other modules add their inputs on later render hooks; `change` lets each record its state.
  queueMicrotask(() => {
    for (const [key, value] of flags) {
      const input = app.element?.querySelector(`input[type="checkbox"][name="${CSS.escape(key)}"]`);
      if (!input || input.checked === value) continue;
      input.checked = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
}
