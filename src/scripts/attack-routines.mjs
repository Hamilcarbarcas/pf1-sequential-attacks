/* Attack Routines
 *
 * Named, ordered lists of links to attack items on an actor, shown as a category at the
 * top of the PF1 combat tab. Using a routine starts every linked attack as one sequence
 * through the module's startSequence() API. Entries are shortcuts, never items: nothing
 * here creates, changes or deletes an item. See DESIGN.md §10a.
 */

import { registerSheetSection } from "../common/sheet/inject.mjs";
import { MODULE_ID, canJoinSequence } from "./owners.mjs";
import { presetConfig } from "./pipeline.mjs";
import { DERIVED_FLAG, FLAG, registerPresetMigration } from "./migrate-presets.mjs";

const TEMPLATE = "modules/pf1-sequential-attacks/src/templates/attack-routines.hbs";
const SHEET_TEMPLATE = "modules/pf1-sequential-attacks/src/templates/routine-sheet.hbs";
const DRAG_ROUTINE = "pf1-sequential-attacks.routine";
const DRAG_ENTRY = "pf1-sequential-attacks.entry";
const COLLAPSE_KEY = "pf1-sequential-attacks.collapsedRoutines";
const FALLBACK_IMG = "icons/svg/sword.svg";

// ---- Storage ---- //

/**
 * @param {Actor} actor
 * @returns {object[]} A copy of the actor's routines, safe to mutate.
 */
function getRoutines(actor) {
  return foundry.utils.deepClone(actor?.getFlag(MODULE_ID, FLAG) ?? []);
}

/**
 * Read, change and write the actor's routines. Arrays in a document update replace the
 * stored array wholesale, so the whole list is written each time.
 *
 * @param {Actor} actor
 * @param {(routines: object[]) => (boolean|void)} change - Return false to skip the write.
 */
async function updateRoutines(actor, change) {
  const routines = getRoutines(actor);
  if (change(routines) === false) return;
  await actor.setFlag(MODULE_ID, FLAG, routines);
}

/** Change one routine in place; a missing routine skips the write. */
function updateRoutine(actor, routineId, change) {
  return updateRoutines(actor, (routines) => {
    const routine = routines.find((r) => r.id === routineId);
    if (!routine) return false;
    return change(routine);
  });
}

// ---- Derived routines (DESIGN.md §10b) ---- //

/** Provider id → `{ routines(actor) }`, in registration order. */
const providers = new Map();

/**
 * Let another module supply routines built from the actor's current state. `routines(actor)`
 * is called on every sheet render, use, and quickbar build, so it must be synchronous and
 * cheap, and return only routines the actor can use now:
 * `[{ key, name, img, entries: [{ itemId, actionId, force, linkFullAttack }] }]`. `force`
 * holds attack-dialog options the provider decides (PF1's `ActionUseConfiguration` keys, or
 * another module's own), laid over the entry's preset. `linkFullAttack`
 * makes the entry take Single or Full from the routine's first block (DESIGN.md §10.5).
 *
 * @param {string} id - Usually the module id. No ":" allowed.
 * @param {{routines: (actor: Actor) => object[]}} provider
 */
function registerRoutineProvider(id, provider) {
  if (!id || id.includes(":") || typeof provider?.routines !== "function") {
    throw new Error(`${MODULE_ID} | registerRoutineProvider: needs an id without ":" and a routines(actor) function.`);
  }
  providers.set(id, provider);
}

function unregisterRoutineProvider(id) {
  providers.delete(id);
}

/** `[providerId, key]` for a derived routine id; stored routine ids hold no ":". */
function _splitDerivedId(routineId) {
  const at = typeof routineId === "string" ? routineId.indexOf(":") : -1;
  return at > 0 ? [routineId.slice(0, at), routineId.slice(at + 1)] : null;
}

function _derivedSettings(actor, providerId, key) {
  return foundry.utils.deepClone(actor?.getFlag(MODULE_ID, DERIVED_FLAG)?.[providerId]?.[key] ?? {});
}

/**
 * The providers' routines for this actor, in the stored routines' shape, with `derived: true`
 * and each entry's `force`. Presets are stored per item, so they follow a weapon across swaps.
 *
 * @param {Actor} actor
 * @returns {object[]}
 */
function getDerivedRoutines(actor) {
  if (!actor) return [];
  const routines = [];
  for (const [providerId, provider] of providers) {
    let list;
    try {
      list = provider.routines(actor) ?? [];
    } catch (err) {
      console.error(`${MODULE_ID} | Routine provider "${providerId}" failed.`, err);
      continue;
    }
    for (const routine of list) {
      if (!routine?.key || !routine.entries?.length) continue;
      const settings = _derivedSettings(actor, providerId, routine.key);
      routines.push({
        id: `${providerId}:${routine.key}`,
        derived: true,
        name: routine.name,
        img: routine.img ?? null,
        description: settings.description ?? "",
        quickbar: settings.quickbar !== false, // absent reads as on
        quickRoll: !!settings.quickRoll,
        entries: routine.entries.map((entry, index) => ({
          id: `${index}-${entry.itemId}`,
          itemId: entry.itemId,
          actionId: entry.actionId ?? null,
          presets: settings.presets?.[entry.itemId] ?? {},
          force: entry.force ?? {},
          linkFullAttack: !!entry.linkFullAttack,
        })),
      });
    }
  }
  return routines;
}

/** Derived routines first, then the stored ones, as the combat tab shows them. */
function _allRoutines(actor) {
  return [...getDerivedRoutines(actor), ...getRoutines(actor)];
}

/**
 * Change a derived routine's saved settings. Presets for items no longer on the actor are
 * dropped on the way.
 *
 * @param {Actor} actor
 * @param {string} routineId
 * @param {(settings: object) => (boolean|void)} change - Return false to skip the write.
 */
async function updateDerived(actor, routineId, change) {
  const [providerId, key] = _splitDerivedId(routineId) ?? [];
  if (!providerId) return;
  const settings = _derivedSettings(actor, providerId, key);
  if (change(settings) === false) return;
  for (const itemId of Object.keys(settings.presets ?? {})) {
    if (!actor.items.get(itemId)) delete settings.presets[itemId];
  }
  // Replaced whole, so an option missing from a new preset doesn't survive from the old one.
  await actor.update({ [`flags.${MODULE_ID}.${DERIVED_FLAG}.${providerId}.${key}`]: _replace(settings) });
}

/** One saved field of either kind of routine. */
function _saveRoutineField(actor, routineId, field, value) {
  const change = (target) => {
    target[field] = value;
  };
  return _splitDerivedId(routineId) ? updateDerived(actor, routineId, change) : updateRoutine(actor, routineId, change);
}

/** The entry's presets with its provider's forced keys laid over its default action's. */
function _presetsWithForce(entry) {
  const presets = entry.presets ?? {};
  if (!entry.actionId || !entry.force || !Object.keys(entry.force).length) return presets;
  return { ...presets, [entry.actionId]: { ...(presets[entry.actionId] ?? {}), ...entry.force } };
}

function _findEntry(routines, routineId, entryId) {
  const routine = routines.find((r) => r.id === routineId);
  const index = routine?.entries.findIndex((e) => e.id === entryId) ?? -1;
  return { routine, index, entry: index >= 0 ? routine.entries[index] : null };
}

// ---- Collapse state (per user and client, never on the actor) ---- //

function _collapsedSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

function _setCollapsed(key, collapsed) {
  try {
    const set = _collapsedSet();
    if (collapsed) set.add(key);
    else set.delete(key);
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set]));
  } catch {
    // Storage unavailable: collapse still works until the sheet re-renders.
  }
}

// ---- Using a routine ---- //

/**
 * Use a routine: start every entry as one sequence (DESIGN.md §10a "Using a routine").
 * Quick roll uses each entry's default action and preset with no prompts; otherwise every
 * prompt fires as normal, the action picker included, with presets filling the dialogs.
 *
 * @param {string} routineId
 * @param {object} [options]
 * @param {Actor|TokenDocument|Token|null} [options.subject] - Who uses it. Without one, the
 *   controlled tokens are searched, then the actor named by `actorId`.
 * @param {string|null} [options.actorId] - Fallback actor, as stored in hotbar macros.
 * @param {boolean|null} [options.shift] - Shift held; read from the keyboard when omitted.
 * @returns {Promise<object|null>} startSequence()'s result, or null when nothing ran.
 */
async function useRoutine(routineId, { subject = null, actorId = null, shift = null } = {}) {
  const found = _findRoutine(routineId, subject, actorId);
  if (!found) {
    // A derived routine is asked for again here, so one drawn earlier may be gone now.
    const key = _splitDerivedId(routineId) ? "SEQ.Warn.DerivedUnavailable" : "SEQ.Warn.RoutineNotFound";
    ui.notifications.warn(_loc(key));
    return null;
  }
  const { routine, who } = found;
  if (!routine.entries.length) {
    ui.notifications.warn(_loc("SEQ.Warn.RoutineEmpty", { name: routine.name }));
    return null;
  }

  // Shift flips the routine's own quick-roll choice, as it flips PF1's skip-prompt setting.
  const shiftHeld = shift ?? game.keyboard?.isModifierActive?.("Shift") ?? false;
  const skipDialog = !!routine.quickRoll !== shiftHeld;
  // A derived entry always names its action: the provider chose it, so no picker.
  const entries = routine.entries.map((entry) => ({
    item: entry.itemId,
    action: skipDialog || routine.derived ? entry.actionId || undefined : undefined,
    presets: routine.derived ? _presetsWithForce(entry) : (entry.presets ?? {}),
    linkFullAttack: !!entry.linkFullAttack,
  }));

  return game.modules.get(MODULE_ID).api.startSequence(who, entries, { skipDialog });
}

/**
 * @returns {{routine: object, who: Actor|TokenDocument}|null}
 */
function _findRoutine(routineId, subject, actorId) {
  const candidates = [];
  if (subject) candidates.push(subject?.document ?? subject);
  else {
    for (const token of canvas?.tokens?.controlled ?? []) candidates.push(token.document);
    const actor = actorId ? game.actors.get(actorId) : null;
    if (actor) candidates.push(actor);
  }
  for (const who of candidates) {
    const actor = who?.documentName === "Token" ? who.actor : who;
    const routine = _allRoutines(actor).find((r) => r.id === routineId);
    if (routine) return { routine, who };
  }
  return null;
}

// ---- Presets ---- //

/**
 * Edit an entry's preset: a real item.use() shows the real attack dialog (after PF1's action
 * picker for an item with several actions), and pipeline.mjs hands back the choices without
 * anything resolving (DESIGN.md §10a "Presets").
 *
 * @param {Actor} actor
 * @param {string} routineId
 * @param {string} entryId
 * @param {TokenDocument|null} token
 */
async function editPreset(actor, routineId, entryId, token) {
  const derived = !!_splitDerivedId(routineId);
  const { entry } = _findEntry(_allRoutines(actor), routineId, entryId);
  const item = entry ? actor.items.get(entry.itemId) : null;
  if (!item) return;

  const marker = {
    preset: true,
    // A derived entry's forced options show as they will apply.
    presets: derived ? _presetsWithForce(entry) : (entry.presets ?? {}),
    reached: false,
    rendered: false,
    captured: null,
  };
  try {
    const result = await item.use({
      // A derived entry's action is the provider's.
      actionId: derived ? entry.actionId || undefined : undefined,
      skipDialog: false,
      token: token ?? undefined,
      // An item that is spent or off can still have its preset edited.
      cost: 0,
      ignore: { prepared: true, disabled: true },
      sequentialAttacks: marker,
    });
    if (result === null) return; // the action picker was cancelled
  } catch (err) {
    console.error(`${MODULE_ID} | Editing the preset for "${item.name}" failed.`, err);
    return;
  }
  if (!marker.reached) {
    // Another module's wrapper resolved the use before this one ran.
    ui.notifications.warn(_loc("SEQ.Warn.PresetOutside", { name: item.name }));
    return;
  }
  if (!marker.captured) return;
  if (!marker.rendered) {
    ui.notifications.warn(_loc("SEQ.Warn.PresetNoDialog", { name: item.name }));
    return;
  }

  const actionId = marker.captured.action.id;
  const preset = presetConfig(marker.captured);
  if (derived) {
    await updateDerived(actor, routineId, (settings) => {
      settings.presets ??= {};
      settings.presets[item.id] = { ...(settings.presets[item.id] ?? {}), [actionId]: preset };
    });
    return;
  }

  await updateRoutines(actor, (routines) => {
    const { entry: target } = _findEntry(routines, routineId, entryId);
    if (!target) return false;
    target.actionId = actionId;
    target.presets = { ...(target.presets ?? {}), [actionId]: preset };
  });
}

// ---- Combat tab ---- //

/**
 * Row data for one entry, matching PF1's combat rows. Everything comes from the entry's
 * action, which may not be the item's default.
 */
function _entryView(actor, entry) {
  const item = actor.items.get(entry.itemId);
  if (!item) return { id: entry.id, missing: true, name: _loc("SEQ.Routine.Missing"), img: FALLBACK_IMG };

  const { system } = item;
  const action = (entry.actionId && item.actions?.get(entry.actionId)) || item.defaultAction;

  let attackSummary = "";
  if (action?.hasAttack) {
    try {
      const rollData = action.getRollData();
      const bonuses = action
        .getAttacks({ full: true, resolve: true, conditionals: true, bonuses: true, rollData })
        .map((atk) => atk.bonus);
      const highest = Math.max(...bonuses);
      attackSummary = `${bonuses.length} (${highest < 0 ? highest : `+${highest}`}${bonuses.length > 1 ? "/…" : ""})`;
    } catch (err) {
      console.warn(`${MODULE_ID} | Attack summary for "${item.name}" failed.`, err);
    }
  }

  const usesAmmo = !!action?.ammo?.type && action.ammo.cost > 0;
  return {
    id: entry.id,
    name: item.name,
    img: item.img,
    actionName: item.actions?.size > 1 ? action?.name : null,
    // For astora-mod's Usage column.
    activation: action ? item.getLabels?.({ actionId: action.id })?.activation ?? "" : "",
    action,
    hasAttack: !!action?.hasAttack,
    attackSummary,
    hasDamage: !!action?.hasDamage,
    hasRange: !!action?.hasRange,
    isCharged: system.isCharged,
    charges: system.isCharged ? system.charges : null,
    maxCharges: system.isCharged && Number.isFinite(system.maxCharges) ? system.maxCharges : null,
    usesAmmo,
    ammoRemaining: usesAmmo ? item.defaultAmmo?.system.quantity ?? 0 : null,
    hasPreset: !!(action && entry.presets?.[action.id]),
  };
}

/** The routine's own image, else its first linked item's, else a sword. */
function _routineImg(actor, routine) {
  if (routine.img) return routine.img;
  for (const entry of routine.entries) {
    const img = actor.items.get(entry.itemId)?.img;
    if (img) return img;
  }
  return FALLBACK_IMG;
}

registerSheetSection({
  id: `${MODULE_ID}.routines`,
  host: "actor",
  part: "combat",
  anchor: ".attacks-body > .item-groups-list",
  position: "afterbegin",
  required: true,
  // As with PF1's items: using, opening, and dragging work in Play mode, and so do presets; the
  // other row controls are drawn in Edit mode only.
  play: "interactive",
  render: async (sheet) => {
    const { actor } = sheet;
    // astora-mod adds its Usage column on the same render hook, and may run after this one.
    await null;
    const showUsage = !!sheet.element?.querySelector(
      '[data-application-part="combat"] .item-list-header > .item-usage'
    );
    const collapsed = _collapsedSet();
    const routines = _allRoutines(actor).map((routine) => ({
      ...routine,
      img: _routineImg(actor, routine),
      collapsed: collapsed.has(`${actor.uuid}:${routine.id}`),
      entries: routine.entries.map((entry) => _entryView(actor, entry)),
    }));
    return foundry.applications.handlebars.renderTemplate(TEMPLATE, {
      routines,
      edit: !!sheet.isEdit,
      play: !!sheet.isPlay,
      editable: !!sheet.isEditable,
      showUsage,
    });
  },
  activate: (sheet, section, { signal, editable }) => _activateSection(sheet, section, signal, editable),
});

/**
 * @param {ActorSheet} sheet
 * @param {HTMLElement} section - The injected `ol.seq-routines`.
 * @param {AbortSignal} signal - Aborted when the section is replaced.
 * @param {boolean} editable - The user may change this actor, in either mode.
 */
function _activateSection(sheet, section, signal, editable) {
  const { actor } = sheet;
  const token = actor.token ?? null;
  const routineIdOf = (el) => el.closest("[data-routine-id]")?.dataset.routineId;
  const entryIdOf = (el) => el.closest("[data-entry-id]")?.dataset.entryId;
  const on = (selector, event, handler) => {
    for (const el of section.querySelectorAll(selector)) el.addEventListener(event, handler, { signal });
  };

  // Collapse toggles the rows in place; no sheet re-render.
  on(".seq-routine-toggle", "click", (event) => {
    const row = event.currentTarget.closest(".seq-routine");
    const routineId = row.dataset.routineId;
    const nowCollapsed = !row.classList.contains("seq-collapsed");
    row.classList.toggle("seq-collapsed", nowCollapsed);
    for (const el of section.querySelectorAll(`.seq-routine-child[data-routine-id="${routineId}"]`)) {
      el.hidden = nowCollapsed;
    }
    _setCollapsed(`${actor.uuid}:${routineId}`, nowCollapsed);
  });

  on(".seq-routine-use", "click", (event) => {
    event.preventDefault();
    useRoutine(routineIdOf(event.currentTarget), { subject: token ?? actor, shift: event.shiftKey });
  });

  // Dragging a routine row to the hotbar makes a macro (hotbarDrop below).
  on(".seq-routine", "dragstart", (event) => {
    if (event.target !== event.currentTarget) return;
    const data = { type: DRAG_ROUTINE, actorId: actor.id, routineId: event.currentTarget.dataset.routineId };
    event.dataTransfer.setData("text/plain", JSON.stringify(data));
  });

  const openItem = (el) => {
    const { entry } = _findEntry(_allRoutines(actor), routineIdOf(el), entryIdOf(el));
    actor.items.get(entry?.itemId)?.sheet.render({ force: true });
  };
  on(".seq-routine-entry", "contextmenu", (event) => {
    event.preventDefault();
    openItem(event.currentTarget);
  });

  if (!editable) return;

  on(".seq-routine", "contextmenu", (event) => {
    event.preventDefault();
    RoutineSheet.open(actor, routineIdOf(event.currentTarget));
  });

  on(".seq-routine-create", "click", () => {
    updateRoutines(actor, (routines) => {
      routines.push({
        id: foundry.utils.randomID(),
        name: _loc("SEQ.Routine.DefaultName"),
        img: null,
        description: "",
        quickbar: true,
        quickRoll: false,
        entries: [],
      });
    });
  });

  on(".seq-routine-edit", "click", (event) => {
    RoutineSheet.open(actor, routineIdOf(event.currentTarget));
  });

  on(".seq-routine-delete", "click", async (event) => {
    const routineId = routineIdOf(event.currentTarget);
    const current = getRoutines(actor).find((r) => r.id === routineId);
    if (!current) return;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: _loc("SEQ.Routine.Delete") },
      content: `<p>${_loc("SEQ.Routine.DeleteConfirm", { name: foundry.utils.escapeHTML(current.name) })}</p>`,
      rejectClose: false,
    });
    if (!confirmed) return;
    updateRoutines(actor, (routines) => {
      const index = routines.findIndex((r) => r.id === routineId);
      if (index < 0) return false;
      routines.splice(index, 1);
    });
  });

  on(".seq-entry-preset", "click", (event) => {
    event.preventDefault();
    editPreset(actor, routineIdOf(event.currentTarget), entryIdOf(event.currentTarget), token);
  });

  on(".seq-entry-open", "click", (event) => openItem(event.currentTarget));

  on(".seq-entry-remove", "click", (event) => {
    const routineId = routineIdOf(event.currentTarget);
    const entryId = entryIdOf(event.currentTarget);
    updateRoutines(actor, (routines) => {
      const { routine, index } = _findEntry(routines, routineId, entryId);
      if (index < 0) return false;
      routine.entries.splice(index, 1);
    });
  });

  on(".seq-routine-entry", "dragstart", (event) => {
    const data = {
      type: DRAG_ENTRY,
      actorUuid: actor.uuid,
      routineId: routineIdOf(event.currentTarget),
      entryId: entryIdOf(event.currentTarget),
    };
    event.dataTransfer.setData("text/plain", JSON.stringify(data));
  });

  // Drops onto a routine row append; onto an entry, insert before it. Propagation stops so
  // PF1's sheet-level drop handler (item sort / create) never sees these.
  on(".seq-drop-target", "dragover", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  on(".seq-drop-target", "drop", (event) => {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data?.type !== "Item" && data?.type !== DRAG_ENTRY) return;
    event.preventDefault();
    event.stopPropagation();
    _onDropOnRoutine(actor, data, routineIdOf(event.currentTarget), entryIdOf(event.currentTarget));
  });
}

/**
 * @param {Actor} actor
 * @param {object} data - Drag data: a PF1 item, or a routine entry being moved.
 * @param {string} routineId - Routine dropped on.
 * @param {string|undefined} beforeEntryId - Entry dropped on, if any; the new position is before it.
 */
async function _onDropOnRoutine(actor, data, routineId, beforeEntryId) {
  let moving = null;
  if (data.type === DRAG_ENTRY) {
    if (data.actorUuid !== actor.uuid || data.entryId === beforeEntryId) return;
  } else {
    // Only items already on this actor; anything else is not a routine's business.
    const item = data.uuid ? fromUuidSync(data.uuid) : null;
    if (!item || item.parent?.uuid !== actor.uuid) return;
    // The rule startSequence() applies, so a routine never holds an entry that would be left out.
    if (!item.hasAction || !canJoinSequence(item)) {
      ui.notifications.warn(_loc("SEQ.Warn.RoutineItemType", { name: item.name }));
      return;
    }
    moving = { id: foundry.utils.randomID(), itemId: item.id, actionId: null, presets: {} };
  }

  await updateRoutines(actor, (routines) => {
    const target = routines.find((r) => r.id === routineId);
    if (!target) return false;
    if (data.type === DRAG_ENTRY) {
      const { routine, index } = _findEntry(routines, data.routineId, data.entryId);
      if (index < 0) return false;
      [moving] = routine.entries.splice(index, 1);
    }
    const before = beforeEntryId ? target.entries.findIndex((e) => e.id === beforeEntryId) : -1;
    if (before < 0) target.entries.push(moving);
    else target.entries.splice(before, 0, moving);
  });
}

// ---- Routine sheet ---- //

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Edit window for one routine, laid out like PF1's item sheet so it reads as familiar:
 * image and name in the header, Quickbar and Quick roll in the sidebar, a Description tab.
 *
 * PF1 lays its item sheets out as a grid of the window content's children, so the template is
 * a `root` part and its elements land there directly. Each field saves on its own change;
 * nothing re-renders except after the description, so an open editor is never wiped.
 */
class RoutineSheet extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {Actor} actor
   * @param {string} routineId
   */
  constructor(actor, routineId) {
    super({ id: RoutineSheet.idFor(actor, routineId) });
    this.actor = actor;
    this.routineId = routineId;
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1", "sheet", "item", "editable", "seq-routine-sheet"],
    tag: "form",
    window: { icon: "fa-solid fa-list-ol", resizable: true },
    position: { width: 740, height: 620 },
    actions: { editImage: RoutineSheet.#onEditImage },
  };

  static PARTS = {
    body: { template: SHEET_TEMPLATE, root: true },
  };

  static idFor(actor, routineId) {
    return `pf1-seq-routine-${actor.uuid.replaceAll(".", "-")}-${routineId}`;
  }

  /** Open the routine's sheet, or bring an open one forward. */
  static open(actor, routineId) {
    const existing = foundry.applications.instances.get(RoutineSheet.idFor(actor, routineId));
    if (existing) return existing.render({ force: true });
    return new RoutineSheet(actor, routineId).render({ force: true });
  }

  get routine() {
    return _allRoutines(this.actor).find((r) => r.id === this.routineId);
  }

  /** @override – PF1's own "Item – Actor" title format. */
  get title() {
    return `${this.routine?.name ?? ""} – ${this.actor.name}`;
  }

  /** @override */
  async _prepareContext(options) {
    const routine = this.routine ?? {};
    const description = routine.description ?? "";
    return {
      // A derived routine's name and image are its provider's.
      derived: !!_splitDerivedId(this.routineId),
      name: routine.name ?? "",
      img: _routineImg(this.actor, routine.entries ? routine : { entries: [] }),
      quickbar: !!routine.quickbar,
      quickRoll: !!routine.quickRoll,
      count: routine.entries?.length ?? 0,
      description,
      enrichedDescription: await foundry.applications.ux.TextEditor.implementation.enrichHTML(description, {
        secrets: this.actor.isOwner,
        relativeTo: this.actor,
        rollData: this.actor.getRollData?.(),
      }),
    };
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    // The part's content is replaced on every render, so these never pile up.
    const form = this.element;

    form.querySelector('input[name="name"]').addEventListener("change", async (event) => {
      const name = event.currentTarget.value.trim();
      if (!name || context.derived) return;
      await updateRoutine(this.actor, this.routineId, (routine) => {
        routine.name = name;
      });
      if (this.window?.title) this.window.title.textContent = this.title;
    });

    for (const input of form.querySelectorAll('.sidebar input[type="checkbox"]')) {
      input.addEventListener("change", () => {
        _saveRoutineField(this.actor, this.routineId, input.name, input.checked);
      });
    }

    form.querySelector('prose-mirror[name="description"]')?.addEventListener("change", async (event) => {
      await _saveRoutineField(this.actor, this.routineId, "description", event.currentTarget.value ?? "");
      this.render();
    });
  }

  static #onEditImage(event, target) {
    if (_splitDerivedId(this.routineId)) return;
    const current = this.routine?.img ?? "";
    new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current,
      callback: async (path) => {
        await updateRoutine(this.actor, this.routineId, (routine) => {
          routine.img = path;
        });
        target.src = path;
      },
    }).render({ force: true });
  }
}

// A routine deleted while its sheet is open takes the sheet with it.
Hooks.on("updateActor", (actor, change) => {
  if (!foundry.utils.hasProperty(change, `flags.${MODULE_ID}.${FLAG}`)) return;
  const ids = new Set(getRoutines(actor).map((r) => r.id));
  const prefix = `pf1-seq-routine-${actor.uuid.replaceAll(".", "-")}-`;
  for (const app of foundry.applications.instances.values()) {
    if (!(app instanceof RoutineSheet) || !app.id.startsWith(prefix) || _splitDerivedId(app.routineId)) continue;
    if (!ids.has(app.routineId)) app.close();
  }
});

// ---- Quickbars ---- //

/** Routines flagged for the quickbar, in sheet order. */
function _quickRoutines(actor) {
  return _allRoutines(actor).filter((r) => r.quickbar && r.entries.length);
}

/**
 * Click uses the routine (Shift flips quick roll); right-click opens the actor sheet on the
 * combat tab, in place of PF1's open-item-sheet.
 */
function _bindQuickAction(el, actor, routineId, subject) {
  el.addEventListener("click", (event) => {
    event.preventDefault();
    useRoutine(routineId, { subject, shift: event.shiftKey });
  });
  el.addEventListener("contextmenu", async (event) => {
    event.preventDefault();
    await actor.sheet.render({ force: true });
    actor.sheet.changeTab("combat", "primary");
  });
}

/** The sheet's Quick Actions strip, after PF1's own items; like those, it does nothing in Edit mode. */
registerSheetSection({
  id: `${MODULE_ID}.quick-actions`,
  host: "actor",
  part: "summary",
  anchor: ".quick-actions > ol",
  position: "beforeend",
  required: true,
  render: (sheet) => {
    const { actor } = sheet;
    const routines = _quickRoutines(actor);
    if (!routines.length) return null;
    const group = document.createElement("div");
    group.className = "seq-routine-quicks";
    for (const routine of routines) {
      const li = document.createElement("li");
      li.className = "item seq-routine-quick";
      li.classList.toggle("disabled", !sheet.isPlay);
      li.dataset.routineId = routine.id;
      li.dataset.type = "attack"; // PF1 colors the border by item type
      li.dataset.tooltip = "";
      li.ariaLabel = routine.name;
      const img = document.createElement("img");
      img.src = _routineImg(actor, routine);
      img.inert = true;
      li.append(img);
      if (sheet.isPlay) _bindQuickAction(li, actor, routine.id, actor.token ?? actor);
      group.append(li);
    }
    return group;
  },
});

// Token HUD. PF1 adds its own quick-actions column in _onRender, before this hook, and
// skips it entirely when the actor has no item quick actions; build it in that case.
Hooks.on("renderTokenHUD", (hud, root) => {
  const tokenDoc = hud.object?.document;
  const actor = tokenDoc?.actor;
  if (!actor) return;
  const routines = _quickRoutines(actor);
  if (!routines.length) return;

  let column = root.querySelector(".col.actions .below");
  if (!column) {
    const middle = root.querySelector(".col.middle");
    if (!middle) return;
    const wrapper = document.createElement("div");
    wrapper.className = "col actions";
    column = document.createElement("div");
    column.className = "below";
    wrapper.append(column);
    middle.after(wrapper);
  }

  for (const routine of routines) {
    const el = document.createElement("div");
    el.className = "control-icon token-quick-action seq-routine-quick";
    el.dataset.routineId = routine.id;
    el.dataset.tooltip = "";
    el.ariaLabel = routine.name;
    const img = document.createElement("img");
    img.src = _routineImg(actor, routine);
    img.width = 36;
    img.height = 36;
    img.inert = true;
    el.append(img);
    _bindQuickAction(el, actor, routine.id, tokenDoc);
    column.append(el);
  }
});

// ---- Hotbar ---- //

// A routine dragged from the sheet becomes a script macro. Like PF1's item macros it
// resolves a controlled token at run time, so one macro serves every token of an NPC.
Hooks.on("hotbarDrop", (bar, data, slot) => {
  if (data?.type !== DRAG_ROUTINE) return;
  _createRoutineMacro(data, slot);
  return false;
});

async function _createRoutineMacro({ actorId, routineId }, slot) {
  const actor = game.actors.get(actorId);
  const routine = _allRoutines(actor).find((r) => r.id === routineId);
  if (!routine) return;

  const command = `game.modules.get("${MODULE_ID}")?.api?.useRoutine("${routineId}", { actorId: "${actorId}" });`;
  let macro = game.macros.find((m) => m.command === command && m.isOwner);
  macro ??= await Macro.implementation.create({
    name: routine.name,
    type: "script",
    img: _routineImg(actor, routine),
    command,
  });
  if (macro) await game.user.assignHotbarMacro(macro, slot);
}

// ---- API ---- //

Hooks.once("init", () => {
  const module = game.modules.get(MODULE_ID);
  module.api = {
    ...(module.api ?? {}),
    useRoutine,
    getRoutines,
    getDerivedRoutines,
    registerRoutineProvider,
    unregisterRoutineProvider,
  };
  // Cached up front so the section lands in the same frame as the sheet.
  foundry.applications.handlebars.loadTemplates([TEMPLATE, SHEET_TEMPLATE]);
});

registerPresetMigration();
