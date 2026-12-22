/* Sequential Attacks
 *
 * Full attacks resolved one attack at a time. The tracker window lists every attack; each roll
 * is an ordinary PF1 use of just that attack, with its own card, so targets and buffs can
 * change in between. pipeline.mjs captures a use's options and replays them into those rolls.
 */

import { MODULE_ID, SETTING_MODE, canJoinSequence, ownerOfActor, sequenceOwner, openTrackers, openTrackerFor } from "./owners.mjs";
import { registerPipeline, baseOptions, carryOver, selfChargeHold, targetHold } from "./pipeline.mjs";
import { keepIds } from "../common/migration/keep-ids.mjs";
import { replaceAvailable, replacementCandidates } from "./replace-attack.mjs";

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

const SETTING_LEGACY_THEME = "legacyTheme";

// Our saved routines name actions by id: PF1 v12 must keep the ids when it converts v11 data.
Hooks.once("init", keepIds);

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTING_MODE, {
    name: "SEQ.Settings.Mode.Name",
    hint: "SEQ.Settings.Mode.Hint",
    scope: "user",
    config: true,
    type: String,
    choices: {
      off: "SEQ.Settings.Mode.Off",
      ask: "SEQ.Settings.Mode.Ask",
      always: "SEQ.Settings.Mode.Always",
    },
    default: "always",
  });

  // Picks the palette the tracker window is stamped with (sequential-attacks.css).
  game.settings.register(MODULE_ID, SETTING_LEGACY_THEME, {
    name: "SEQ.Settings.LegacyTheme.Name",
    hint: "SEQ.Settings.LegacyTheme.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });

  const module = game.modules.get(MODULE_ID);
  module.api = { ...(module.api ?? {}), startSequence };
});

/* -------------------------------------------- */
/*  Captured uses                               */
/* -------------------------------------------- */

registerPipeline({
  /** Join the attacker's open sequence, or start one. Resolves when the sequence ends. */
  async sequence(actionUse, captured) {
    const block = new SequenceBlock(captured);
    const owner = sequenceOwner(actionUse);
    // The tracker may have opened or closed while the dialog was up.
    const open = openTrackerFor(owner);
    if (open) {
      open.addBlock(block);
      open.render();
      await open.ended;
    } else {
      const tracker = new SequentialAttackTracker(owner);
      tracker.addBlock(block);
      await tracker.run();
    }
    return block.lastUse ?? undefined;
  },

  /** A use from startSequence(). The user may have closed the tracker while its dialog was up. */
  async batch(_actionUse, captured, { tracker, report }) {
    if (tracker._resolved) {
      report({ ok: false, reason: "closed" });
      return undefined;
    }
    const block = new SequenceBlock(captured);
    tracker.addBlock(block);
    report({ ok: true, block });
    if (tracker.rendered) tracker.render();
    await tracker.ended;
    return block.lastUse ?? undefined;
  },
});

/* -------------------------------------------- */
/*  Blocks                                      */
/* -------------------------------------------- */

/**
 * One action's share of a sequence: its captured options, its attacks, and its own
 * once-per-use bookkeeping (DESIGN.md §2, §7).
 */
class SequenceBlock {
  static #nextId = 0;

  /** @param {object} captured - From the capture in pipeline.mjs. */
  constructor(captured) {
    this.id = `block-${++SequenceBlock.#nextId}`;
    this.captured = captured;
    this.attacks = captured.attacks;
    this.currentIndex = 0; // head: next unresolved attack
    this.resolvedIndices = new Set();
    this.skippedIndices = new Set();
    this.replacedIndices = new Map(); // index -> label of what stood in for it (DESIGN.md §14)
    this.scriptFootnotes = []; // footnotes the Use scripts added; shown on each of the block's cards
    this.template = null; // the area placed on the block's first roll
    this.lastStep = null; // marker of the block's latest resolved roll
  }

  get item() {
    return this.captured.item;
  }

  get action() {
    return this.captured.action;
  }

  /** The use that stands for the block: its latest roll, or the captured one before any. */
  get actionUse() {
    return this.lastUse ?? this.captured.actionUse;
  }

  /** @returns {pf1.components.ActionUse|null} */
  get lastUse() {
    return this.lastStep?.use ?? null;
  }

  /** At least one attack rolled, so the block has paid its cost and owes its Post Use scripts. */
  get resolvedAny() {
    return !!this.lastStep;
  }

  get done() {
    return this.currentIndex >= this.attacks.length;
  }

  get remaining() {
    return Math.max(0, this.attacks.length - this.currentIndex);
  }
}

/* -------------------------------------------- */
/*  Tracker                                     */
/* -------------------------------------------- */

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

class SequentialAttackTracker extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {TokenDocument|Actor|Item} owner - From sequenceOwner(). One open tracker per owner.
   */
  constructor(owner) {
    // ApplicationV2 joins `classes` with the defaults and keys instances by id, so the palette
    // and the per-owner id both go through super().
    const theme = game.settings.get(MODULE_ID, SETTING_LEGACY_THEME) ? "seq-theme-legacy" : "seq-theme-amber";
    super({ id: `pf1-sequential-attack-tracker-${owner.uuid.replaceAll(".", "-")}`, classes: [theme] });
    this.owner = owner;
    /** @type {SequenceBlock[]} */
    this.blocks = [];
    this.activeBlockIndex = 0; // block that Roll Next / Skip / Edit Options act on
    this.sequenceStarted = false; // an attack has been spent; gates first-attack bonuses and charge
    this._multiBlock = false; // sticky once two blocks have been held (DESIGN.md §4)
    this._completed = false;
    this._resolved = false; // the sequence is over, whatever the window is doing
    this._busy = false; // an async action is in flight
    this._rolling = null; // promise of the roll in flight
    this._replacing = false; // the Replace Attack picker is showing (DESIGN.md §14)
    this._autoCloseTimer = null;
    this._resolve = null;
    /** Settles after the end-of-sequence work; joined uses await it. */
    this.ended = new Promise((resolve) => (this._resolveEnded = resolve));
  }

  static DEFAULT_OPTIONS = {
    classes: ["pf1-sequential-attacks", "sequential-attack-tracker-app"],
    tag: "div",
    window: {
      title: "SEQ.Window.Title",
      icon: "fa-solid fa-crosshairs",
      resizable: false,
      minimizable: false,
    },
    position: { width: 360, height: "auto" },
    actions: {
      rollNext: SequentialAttackTracker.#onRollNext,
      rollAll: SequentialAttackTracker.#onRollAll,
      skip: SequentialAttackTracker.#onSkip,
      editOptions: SequentialAttackTracker.#onEditOptions,
      cancel: SequentialAttackTracker.#onCancel,
      done: SequentialAttackTracker.#onDone,
      rollBlock: SequentialAttackTracker.#onRollBlock,
      editBlock: SequentialAttackTracker.#onEditBlock,
      removeBlock: SequentialAttackTracker.#onRemoveBlock,
      replace: SequentialAttackTracker.#onReplace,
      replaceWith: SequentialAttackTracker.#onReplaceWith,
      replaceBack: SequentialAttackTracker.#onReplaceBack,
    },
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/src/templates/attack-tracker.hbs` },
  };

  /** @override – the item's name for one block, the attacker's once there are several. */
  get title() {
    const name = this._multiBlock ? this.owner.name : this.blocks[0]?.item.name;
    return _loc("SEQ.Title", { name: name ?? "" });
  }

  /** @type {SequenceBlock} */
  get activeBlock() {
    return this.blocks[this.activeBlockIndex];
  }

  /* ---------------- Sequence ---------------- */

  /** Add one action's block. Every block, the first included, enters here (DESIGN.md §10). */
  addBlock(block) {
    this._warnDuplicateExtras(block);
    this.blocks.push(block);
    if (this.blocks.length > 1) this._multiBlock = true;

    // A finished sequence still waiting to auto-close reopens for the new block.
    if (this._completed && !this._resolved) {
      this._completed = false;
      clearTimeout(this._autoCloseTimer);
      this._autoCloseTimer = null;
    }
    if (this.activeBlock.done) this.activeBlockIndex = this.blocks.length - 1;
  }

  /**
   * Haste and Rapid Shot each grant one extra attack, but every block's dialog offers them.
   * Warn when a second block claims one (DESIGN.md §7).
   */
  _warnDuplicateExtras(added) {
    const claims = ({ captured }, extra) => captured.fullAttack && !!captured.config[extra];
    for (const extra of ["haste", "rapidShot"]) {
      if (!claims(added, extra) || !this.blocks.some((block) => claims(block, extra))) continue;
      ui.notifications.warn(_loc("SEQ.Warn.DuplicateExtra", { extra: _loc(`PF1.ChangeFlags.${extra}`) }));
    }
  }

  /**
   * Open the tracker, wait for the sequence to end, then finish its blocks.
   *
   * @returns {Promise<string>} "completed" or "cancelled"
   */
  async run() {
    openTrackers.set(this.owner.uuid, this);
    const result = await new Promise((resolve) => {
      this._resolve = resolve;
      this.render({ force: true });
    });
    try {
      // Closed while a roll was resolving: that roll still counts.
      await this._rolling;
      await this._endSequence();
    } finally {
      this._resolveEnded(result);
    }
    return result;
  }

  /**
   * Clear targets once, then run each block's Post Use scripts and fire
   * `pf1SequentialAttacks.blockResolved(actionUse, message)`, in block order.
   */
  async _endSequence() {
    const blocks = this.blocks.filter((block) => block.resolvedAny);
    if (!blocks.length) return;

    if (game.settings.get("pf1", "clearTargetsAfterAttack") && game.user.targets.size) canvas.tokens?.setTargets([]);

    for (const { lastStep } of blocks) {
      const { use } = lastStep;
      lastStep.ending = true;
      try {
        await use.executeScriptCalls("postUse");
      } catch (err) {
        console.error(`${MODULE_ID} | Post Use scripts of ${use.item?.name} failed:`, err);
      }
      Hooks.callAll("pf1SequentialAttacks.blockResolved", use, use.shared.message ?? null);
    }
  }

  /** Remove a block that has rolled nothing (DESIGN.md §4). It has spent nothing either. */
  _removeBlock(block) {
    if (block.resolvedAny || this.blocks.length < 2) return;
    const active = this.activeBlock;
    const index = this.blocks.indexOf(block);
    this.blocks.splice(index, 1);

    // The block after a removed active one slides into its index and takes over.
    this.activeBlockIndex = active === block ? Math.min(index, this.blocks.length - 1) : this.blocks.indexOf(active);
    this._advanceIfDone();
    this.render();
  }

  /**
   * After the active block's head moves: mark the sequence complete once every block is
   * done, otherwise move off an emptied active block to the next one with attacks left.
   */
  _advanceIfDone() {
    if (this.blocks.every((b) => b.done)) {
      this._completed = true;
      return;
    }
    if (!this.activeBlock.done) return;
    const n = this.blocks.length;
    for (let step = 1; step < n; step++) {
      const i = (this.activeBlockIndex + step) % n;
      if (!this.blocks[i].done) {
        this.activeBlockIndex = i;
        return;
      }
    }
  }

  /** The active block's head attack, or null once nothing is left to roll. */
  _headAttack() {
    const block = this.activeBlock;
    if (!block || block.done || this._completed) return null;
    return block.attacks[block.currentIndex] ?? null;
  }

  /** @returns {SequenceBlock|undefined} The block a per-block control belongs to. */
  _blockFrom(target) {
    const id = target.closest("[data-block-id]")?.dataset.blockId;
    return this.blocks.find((b) => b.id === id);
  }

  /* ---------------- Rolling ---------------- */

  /**
   * Roll a block's next attack, or everything it has left on one card, as one use of its action.
   *
   * @param {SequenceBlock} block
   * @param {object} [options]
   * @param {boolean} [options.all=false] - Every remaining attack of the block on one card.
   * @returns {Promise<boolean>} False when nothing resolved; the attack then stays where it was.
   */
  _step(block, options) {
    const roll = this.#roll(block, options);
    // Its failure is the caller's to report; run() only waits for it to be over.
    this._rolling = roll.catch(() => {});
    return roll;
  }

  async #roll(block, { all = false } = {}) {
    const { captured } = block;
    const action = block.item.actions?.get(block.action.id);
    if (!action) throw new Error(`"${block.action.name}" is no longer on "${block.item.name}".`);

    const start = block.currentIndex;
    const rows = all ? block.attacks.slice(start) : [block.attacks[start]];
    // Block-level "first" gates what an action pays and does once; sequence-level "first"
    // gates the first-attack-only bonuses and Charge.
    const first = !block.resolvedAny;
    const firstInSequence = !this.sequenceStarted;

    const step = {
      step: true,
      block,
      rows,
      first,
      firstInSequence,
      skipped: captured.skipped,
      // Deleted with the scene's areas, or by a cancelled later roll.
      template: block.template?.parent?.regions?.has(block.template.id) ? block.template : null,
      targets: targetHold(),
      selfCharge: !first && action.isSelfCharged ? selfChargeHold(action) : null,
      ending: false,
      use: null,
      context: {
        index: start,
        total: block.attacks.length,
        isFirst: first,
        isLast: start + rows.length >= block.attacks.length,
        ...(all ? { batch: true, count: rows.length } : {}),
        blockIndex: this.blocks.indexOf(block),
        blockCount: this.blocks.length,
        isFirstInSequence: firstInSequence,
      },
    };

    let result;
    try {
      result = await action.use({
        ...baseOptions(captured),
        skipDialog: true,
        attacks: rows.flatMap((row) => row.ids),
        // Charges and spell slots are paid once per action, unless each attack has its own cost.
        cost: first || action.uses?.perAttack ? captured.config.cost : 0,
        areaTemplate: first && captured.config.areaTemplate === true,
        sequentialAttacks: step,
      });
    } finally {
      step.targets.release();
      await step.selfCharge?.restore(block.item.actions?.get(block.action.id));
    }

    if (!result || result.error) {
      // A script that refuses the use ends the sequence. Anything else (a cancelled area, a
      // hook that said no) leaves the attack to try again or skip.
      if (step.use?.shared.reject) this._finish("cancelled");
      else this.render();
      return false;
    }

    carryOver(step);
    block.lastStep = step;
    block.template = step.use.shared.template ?? null;
    for (let i = 0; i < rows.length; i++) block.resolvedIndices.add(start + i);
    block.currentIndex = start + rows.length;
    this.sequenceStarted = true;
    this._advanceIfDone();
    this.render();
    return true;
  }

  /** Everything left, one card per block in block order. */
  async _resolveAllRemaining() {
    for (const block of this.blocks) {
      if (block.done) continue;
      if (!(await this._step(block, { all: true })) || this._resolved) return;
    }
  }

  /**
   * Reopen a block's attack dialog to change the options of its remaining attacks. Nothing is
   * rolled or spent, and Cancel changes nothing.
   *
   * @param {SequenceBlock} block
   */
  async _editOptions(block) {
    const { captured } = block;
    const action = block.item.actions?.get(block.action.id);
    if (!action) throw new Error(`"${block.action.name}" is no longer on "${block.item.name}".`);

    const edit = { edit: true, block, captured: null };
    await action.use({
      ...baseOptions(captured),
      skipDialog: false,
      // Already paid, or about to be: running out must not block the dialog.
      cost: 0,
      ignore: { ...captured.options.ignore, prepared: true, disabled: true },
      sequentialAttacks: edit,
    });
    if (!edit.captured) return;

    // The attack list is settled, so what made it stays.
    const { attacks, fullAttack, cost, areaTemplate, haste, rapidShot, manyshot } = captured.config;
    captured.config = {
      ...edit.captured.config, attacks, fullAttack, cost, areaTemplate, haste, rapidShot, manyshot,
    };
    captured.chosen = captured.chosen.union(edit.captured.chosen);
    Object.assign(captured.carry, edit.captured.carry);
    this.render();
  }

  /**
   * Use a replacement in place of the active block's head (DESIGN.md §14). The replacement is
   * its own use, with its own dialog and card; the head counts as spent only if that resolved.
   * The replaced block pays nothing for it.
   *
   * @param {string} key - A candidate key from replacementCandidates().
   */
  async _replaceCurrentAttack(key) {
    const block = this.activeBlock;
    const idx = block.currentIndex;
    const row = this._headAttack();
    const candidate = row ? replacementCandidates(block.actionUse, row).find((c) => c.key === key) : null;
    if (!candidate) {
      this._replacing = false;
      this.render();
      return;
    }

    const replace = { formula: row.formula, label: this.#headLabel(block, row) };
    await candidate.use({ token: block.captured.token ?? undefined, sequentialAttacks: { replace } });

    // Closed or cancelled while the replacement's dialog was up: leave it be.
    if (this._resolved) return;
    if (!replace.reached) {
      // Another module handled the use before process(); whether it rolled is unknown.
      ui.notifications.warn(_loc("SEQ.Warn.ReplaceOutside", { name: candidate.label }));
    }
    if (replace.resolved) {
      block.replacedIndices.set(idx, candidate.label);
      block.currentIndex = idx + 1;
      this.sequenceStarted = true;
      this._replacing = false;
      this._advanceIfDone();
    }
    this.render();
  }

  #headLabel(block, row) {
    return this._multiBlock ? `${block.item.name}, ${row.label}` : row.label;
  }

  /** Skip the active block's head without rolling it. */
  _skipCurrentAttack() {
    const block = this.activeBlock;
    this._replacing = false;
    block.skippedIndices.add(block.currentIndex);
    block.currentIndex++;
    this._advanceIfDone();
    this.render();
  }

  /* ---------------- Rendering ---------------- */

  /**
   * Row data for one block's attacks.
   *
   * @param {SequenceBlock} block
   * @param {string} headStatus - Status for the block's head: "current" on the active
   *   block, "head" on the others.
   */
  _blockRows(block, headStatus) {
    return block.attacks.map((row, i) => {
      const replacement = block.replacedIndices.get(i);
      let status = "pending";
      let icon = "fa-circle-notch";
      let { label } = row;
      if (replacement !== undefined) {
        status = "replaced";
        icon = "fa-right-left";
        label = _loc("SEQ.Replace.RowLabel", { label, replacement });
      } else if (block.skippedIndices.has(i)) {
        status = "skipped";
        icon = "fa-forward";
      } else if (block.resolvedIndices.has(i)) {
        status = "resolved";
        icon = "fa-circle-check";
      } else if (i === block.currentIndex && !this._completed) {
        status = headStatus;
        icon = "fa-crosshairs";
      }
      return { label, status, icon, bonus: row.bonus };
    });
  }

  /**
   * Template data for the Replace Attack button and its picker (DESIGN.md §14). The button
   * shows whenever a replacement source exists for this actor, disabled when nothing can
   * stand in for the current attack.
   */
  _replaceContext() {
    const block = this.activeBlock;
    const row = this._headAttack();
    if (!row || !replaceAvailable(block.item.actor)) {
      this._replacing = false;
      return { show: false, enabled: false, open: false };
    }
    const open = this._replacing;
    const candidates = replacementCandidates(block.actionUse, row, { preview: open });
    if (!candidates.length) {
      this._replacing = false;
      return { show: true, enabled: false, open: false };
    }
    if (!open) return { show: true, enabled: true, open: false };
    return {
      show: true,
      enabled: true,
      open: true,
      target: this.#headLabel(block, row),
      rows: candidates.map(({ key, label, img, hint, bonus }) => ({ key, label, img, hint, bonus })),
    };
  }

  /** @override */
  async _prepareContext(options) {
    const base = await super._prepareContext(options);
    const remainingCount = this.blocks.reduce((n, b) => n + b.remaining, 0);
    const isLast = remainingCount === 1;
    const replace = this._replaceContext();

    const context = {
      ...base,
      multi: this._multiBlock,
      completed: this._completed,
      // With one attack left, "Roll Final Attack" makes the same card.
      showRollAll: !this._completed && remainingCount >= 2 && !replace.open,
      remainingCount,
      nextLabel: _loc(isLast ? "SEQ.Button.RollFinal" : "SEQ.Button.RollNext"),
      nextIcon: isLast ? "fa-flag-checkered" : "fa-dice-d20",
      replace,
    };

    if (!this._multiBlock) {
      const block = this.activeBlock;
      const total = block.attacks.length;
      return Object.assign(context, {
        itemName: block.item.name,
        actionName: block.action.name,
        progress: `${this._completed ? total : block.currentIndex + 1} / ${total}`,
        rows: this._blockRows(block, "current"),
      });
    }

    const total = this.blocks.reduce((n, b) => n + b.attacks.length, 0);
    return Object.assign(context, {
      ownerName: this.owner.name,
      progress: `${total - remainingCount} / ${total}`,
      blocks: this.blocks.map((block) => {
        const active = block === this.activeBlock && !this._completed;
        const n = block.attacks.length;
        return {
          id: block.id,
          itemName: block.item.name,
          actionName: block.action.name,
          progress: `${n - block.remaining} / ${n}`,
          active,
          done: block.done,
          rows: block.done ? [] : this._blockRows(block, active ? "current" : "head"),
          canRoll: !block.done && !this._completed,
          canRemove: this.blocks.length > 1 && !this._completed && !block.resolvedAny,
        };
      }),
    });
  }

  /** @override – refit the window, and schedule its close once the whole sequence resolved. */
  async _onRender(context, options) {
    await super._onRender(context, options);
    // Blocks come and go between renders; refit the window to its content.
    if (this._multiBlock) this.setPosition({ height: "auto" });
    if (this._completed && !this._autoCloseTimer && !this._resolved) {
      // Small delay so the user can see the final state.
      this._autoCloseTimer = setTimeout(() => this._finish("completed"), 800);
    }
  }

  /** @override – closing before completion is treated as a cancel. */
  async close(options) {
    if (openTrackers.get(this.owner.uuid) === this) openTrackers.delete(this.owner.uuid);
    clearTimeout(this._autoCloseTimer);
    this._autoCloseTimer = null;
    if (!this._resolved) {
      this._resolved = true;
      this._resolve?.("cancelled");
    }
    return super.close(options);
  }

  /** @override – a roll that ends after the window closed must not bring it back. */
  render(...args) {
    if (this._resolved) return Promise.resolve(this);
    return super.render(...args);
  }

  /** Settle the run() promise and close the window (idempotent). */
  _finish(result) {
    if (this._resolved) return;
    this._resolved = true;
    this._resolve?.(result);
    this.close();
  }

  /* ---------------- Actions ---------------- */

  /**
   * Wrap an async action so it can't be double-invoked and surfaces errors.
   * The clicked button is disabled synchronously; the work re-renders on completion.
   */
  async #runAction(target, fn, errorKey) {
    if (this._busy) return;
    this._busy = true;
    if (target) target.disabled = true;
    try {
      await fn.call(this);
    } catch (err) {
      const msg = _loc(errorKey);
      console.error(`${MODULE_ID} | ${msg}`, err);
      ui.notifications.error(_loc("SEQ.Error.Notify", { msg }));
      this.render();
    } finally {
      this._busy = false;
      // Matters only when nothing re-rendered, such as a cancelled Edit Options dialog.
      if (target) target.disabled = false;
    }
  }

  static #onRollNext(event, target) {
    return this.#runAction(target, () => this._step(this.activeBlock), "SEQ.Error.ResolveAttack");
  }

  static #onRollAll(event, target) {
    return this.#runAction(target, this._resolveAllRemaining, "SEQ.Error.ResolveRemaining");
  }

  static #onSkip() {
    if (this._busy || !this._headAttack()) return;
    this._skipCurrentAttack();
  }

  static #onEditOptions(event, target) {
    return this.#runAction(target, () => this._editOptions(this.activeBlock), "SEQ.Error.EditOptions");
  }

  /** Roll a specific block's head; that block becomes the active one (DESIGN.md §4). */
  static #onRollBlock(event, target) {
    const block = this._blockFrom(target);
    if (!block || block.done) return;
    return this.#runAction(target, () => {
      this.activeBlockIndex = this.blocks.indexOf(block);
      this._replacing = false;
      return this._step(block);
    }, "SEQ.Error.ResolveAttack");
  }

  static #onEditBlock(event, target) {
    const block = this._blockFrom(target);
    if (!block) return;
    return this.#runAction(target, () => this._editOptions(block), "SEQ.Error.EditOptions");
  }

  static #onRemoveBlock(event, target) {
    const block = this._blockFrom(target);
    if (!block) return;
    return this.#runAction(target, () => this._removeBlock(block), "SEQ.Error.RemoveBlock");
  }

  /** Open the Replace Attack picker for the active block's head. */
  static #onReplace(event, target) {
    // A dead button is aria-disabled rather than disabled, so its tooltip still shows.
    if (this._busy || !this._headAttack() || target.getAttribute("aria-disabled") === "true") return;
    this._replacing = true;
    this.render();
  }

  static #onReplaceBack() {
    this._replacing = false;
    this.render();
  }

  static #onReplaceWith(event, target) {
    const { key } = target.dataset;
    if (!key) return;
    return this.#runAction(target, () => this._replaceCurrentAttack(key), "SEQ.Error.ReplaceAttack");
  }

  static #onCancel() {
    this._finish("cancelled");
  }

  static #onDone() {
    this._finish("completed");
  }
}

/* -------------------------------------------- */
/*  Batch-start API (DESIGN.md §10)             */
/* -------------------------------------------- */

/**
 * Start several of one attacker's actions as a single sequence, or add them to the
 * attacker's open one. Each entry goes through the ordinary item.use(), one after
 * another, so each shows its own attack dialog unless `skipDialog` is set. A new tracker
 * renders once every entry has been tried, holding all of them from its first frame.
 *
 * An entry that can't join is left out with a warning (DESIGN.md §10.4); one whose
 * dialog was cancelled is left out silently.
 *
 * An entry with `linkFullAttack` takes Single or Full from the first entry that joined
 * (DESIGN.md §10.5): its dialog offers only that button, and a quick roll uses it.
 *
 * @param {Actor|TokenDocument|Token|string} subject - The attacker, or its uuid.
 * @param {Array<Item|string|{item: Item|string, action?: string, presets?: object, linkFullAttack?: boolean}>} entries -
 *   Items as documents, ids on the attacker, or uuids, each optionally with an action id.
 *   `presets` maps action ids to attack-dialog options (PF1's `ActionUseConfiguration` keys).
 * @param {object} [options]
 * @param {boolean} [options.skipDialog=false] - Quick-roll every entry.
 * @returns {Promise<{result: string, dropped: Array<{entry: *, reason: string}>}>} Settles
 *   when the sequence ends. `result` is "completed", "cancelled", or "empty" when nothing joined.
 */
async function startSequence(subject, entries, { skipDialog = false } = {}) {
  const attacker = _resolveAttacker(subject);
  if (!attacker) throw new Error(`${MODULE_ID} | startSequence: no attacker found for ${subject}`);
  const owner = ownerOfActor(attacker.actor);

  // Registered before any dialog opens, so a manual use from the same attacker meanwhile
  // joins this sequence instead of opening a second tracker under the same id.
  let tracker = openTrackerFor(owner);
  const isNew = !tracker;
  if (isNew) {
    tracker = new SequentialAttackTracker(owner);
    openTrackers.set(owner.uuid, tracker);
  }

  const dropped = [];
  let firstFullAttack = null;
  for (const entry of entries) {
    const item = _resolveEntryItem(attacker.actor, entry);
    const linked = entry?.linkFullAttack ? firstFullAttack : null;
    let reason;
    if (!item) reason = "notFound";
    else if (ownerOfActor(item.actor)?.uuid !== owner.uuid) reason = "owner";
    else if (!item.hasAction || !canJoinSequence(item)) reason = "type";
    else {
      const joined = await _useIntoSequence(tracker, item, entry, attacker.token, skipDialog, linked);
      reason = joined.reason;
      if (joined.block) firstFullAttack ??= joined.block.captured.fullAttack;
    }

    if (reason) {
      dropped.push({ entry, reason });
      if (reason !== "cancelled") {
        const name = item?.name ?? String(entry?.item ?? entry);
        console.warn(`${MODULE_ID} | startSequence: "${name}" left out (${reason}).`);
        ui.notifications.warn(_loc(reason === "outside" ? "SEQ.Warn.BatchOutside" : "SEQ.Warn.BatchNotAdded", { name }));
      }
    }
    // An already-open tracker can be closed by the user mid-batch.
    if (tracker._resolved) break;
  }

  if (!isNew) return { result: await tracker.ended, dropped };

  if (!tracker.blocks.length) {
    if (openTrackers.get(owner.uuid) === tracker) openTrackers.delete(owner.uuid);
    tracker._resolved = true;
    tracker._resolveEnded("empty");
    return { result: "empty", dropped };
  }

  return { result: await tracker.run(), dropped };
}

/**
 * item.use() one entry into the tracker. Settles as soon as the capture reports; the use
 * itself stays pending until the sequence ends.
 *
 * @param {boolean|null} fullAttack - Single (false) or Full (true) fixed by a linked entry.
 * @returns {Promise<{reason: string|null, block?: SequenceBlock}>} `reason` is null when the
 *   entry joined, otherwise why it didn't: a reported reason, "cancelled" for a cancelled
 *   action picker, "outside" when the use resolved without reaching the sequence, or "error".
 */
function _useIntoSequence(tracker, item, entry, token, skipDialog, fullAttack = null) {
  return new Promise((resolve) => {
    let reported = false;
    const report = ({ ok, reason, block }) => {
      reported = true;
      resolve(ok ? { reason: null, block } : { reason });
    };
    const { action: actionId, presets } = entry?.documentName ? {} : entry;
    item
      .use({
        actionId,
        skipDialog,
        token: token ?? undefined,
        sequentialAttacks: { tracker, report, presets, fullAttack },
      })
      .then((result) => {
        // Unreported means another module's wrapper resolved the use before this one ran.
        if (!reported) resolve({ reason: result === null ? "cancelled" : "outside" });
      })
      .catch((err) => {
        console.error(`${MODULE_ID} | startSequence: "${item.name}" threw.`, err);
        if (!reported) resolve({ reason: "error" });
      });
  });
}

/**
 * @param {Actor|TokenDocument|Token|string} subject
 * @returns {{actor: Actor, token: TokenDocument|null}|null}
 */
function _resolveAttacker(subject) {
  if (typeof subject === "string") subject = fromUuidSync(subject);
  if (subject?.document?.documentName === "Token") subject = subject.document; // placeable
  if (subject?.documentName === "Token") return subject.actor ? { actor: subject.actor, token: subject } : null;
  if (subject?.documentName === "Actor") return { actor: subject, token: subject.token ?? null };
  return null;
}

/**
 * @param {Actor} actor - The attacker.
 * @param {Item|string|{item: Item|string, action?: string}} entry
 * @returns {Item|null}
 */
function _resolveEntryItem(actor, entry) {
  const ref = entry?.documentName ? entry : typeof entry === "object" ? entry?.item : entry;
  if (ref?.documentName === "Item") return ref;
  if (typeof ref !== "string") return null;
  return actor.items.get(ref) ?? (ref.includes(".") ? fromUuidSync(ref) : null);
}
