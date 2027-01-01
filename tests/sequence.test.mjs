// The capture, step and replay flow (src/scripts/pipeline.mjs, sequential-attacks.mjs) and the
// preset conversion, against a small stand-in for PF1 v12's ActionUse#process.
//
// Run from the module root:  node tests/sequence.test.mjs

import assert from "node:assert/strict";

/* ---------------- Stubs ---------------- */

const listeners = {};
const fired = [];
globalThis.Hooks = {
  on: (name, fn) => (listeners[name] ??= []).push(fn),
  once: (name, fn) => (listeners[name] ??= []).push(fn),
  callAll: (name, ...args) => {
    fired.push([name, ...args]);
    for (const fn of listeners[name] ?? []) fn(...args);
  },
  call: (name, ...args) => (listeners[name] ?? []).every((fn) => fn(...args) !== false),
};
const clone = (value) => (value && typeof value === "object" && [Object.prototype, Array.prototype].includes(Object.getPrototypeOf(value))
  ? Array.isArray(value) ? value.map(clone) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]))
  : value);

class AppStub {
  constructor(options) {
    this.options = options;
  }
  get rendered() {
    return !!this.shown;
  }
  render() {
    this.shown = true;
    return Promise.resolve(this);
  }
  async close() {
    this.shown = false;
  }
}
globalThis.foundry = {
  utils: { deepClone: clone },
  applications: { api: { ApplicationV2: AppStub, HandlebarsApplicationMixin: (Base) => Base } },
};
globalThis._loc = (key, data) => (data ? `${key}:${JSON.stringify(data)}` : key);

const settings = { sequentialMode: "always", clearTargetsAfterAttack: true };
let nsh = false;
globalThis.game = {
  modules: { get: (id) => ({ active: id === "lib-wrapper" || (nsh && id === "pf1-new-script-hooks") }) },
  settings: { register: () => {}, get: (_m, key) => settings[key] },
  user: { targets: new Set(["goblin"]) },
};
const notices = [];
globalThis.ui = { notifications: { warn: (m) => notices.push(m), error: (m) => notices.push(m) } };

class TokenLayer {
  setTargets(ids) {
    game.user.targets = new Set(ids);
  }
}
globalThis.foundry.canvas = { layers: { TokenLayer } };
globalThis.canvas = { tokens: new TokenLayer() };

/** What the dialog does: null skips it. */
let dialog = null;
/** What happens on the card, per use. */
const cards = [];
const spent = [];
const scripts = [];

class ActionUse {
  constructor(action, options) {
    this.action = action;
    this.item = action.item;
    this.actor = action.item.actor;
    this.token = options.token ?? null;
    this.shared = {
      event: null, action, rollData: {}, chatMessage: options.chatMessage ?? true, message: null,
      attackBonus: [], damageBonus: [], attacks: [], chatAttacks: [], targets: new Set(game.user.targets),
      conditionals: null, conditionalPartsCommon: {}, template: null, templateData: {}, useOptions: options,
      config: {
        fullAttack: options.fullAttack ?? true, haste: false, charge: false, powerAttack: false, attackBonus: "",
        cost: options.cost ?? 1, areaTemplate: options.areaTemplate ?? action.hasTemplate, attacks: options.attacks,
        rangePenalty: 0, conditionals: {},
      },
      overrides: {},
    };
    Object.defineProperty(this.shared, "fullAttack", {
      get() { return this.config.fullAttack; },
      set(v) { this.config.fullAttack = v; },
    });
    Hooks.callAll("pf1.action.configure", this);
  }
  get _shouldShowDialog() { return !this.shared.useOptions.skipDialog && !!dialog; }
  get usesAmmo() { return false; }
  async checkRequirements() { return 0; }
  async autoSelectAmmo() {}
  getRollData() { return this.shared.rollData; }
  prepareRange() {}
  generateAttacks() {
    this.build();
    // PF1 drops requested attacks that aren't in the list yet.
    const { attacks, config } = this.shared;
    if (config.fullAttack && config.attacks?.length) {
      config.attacks = attacks.map((a) => a.selectionId).filter((id) => config.attacks.includes(id));
    }
  }
  /** Extras sit right after the first attack and are selected by their type; Manyshot shares its index. */
  build() {
    const { config } = this.shared;
    let index = 0;
    let selection = 0;
    const make = (type, label, base) => ({
      type, label, bonuses: [], base,
      index: type === "manyshot" ? index - 1 : index++,
      selectionId: type ?? selection++,
      get activeBonuses() { return [String(this.base), ...this.bonuses.map((b) => b.formula)]; },
    });
    const list = [make(null, "Attack", 6)];
    if (config.fullAttack) {
      if (config.manyshot) list.push(make("manyshot", "Manyshot", 6));
      if (config.haste) list.push(make("haste", "Haste", 6));
      this.action.iteratives.forEach((b, i) => list.push(make(null, `Attack ${i + 2}`, b)));
    }
    this.shared.attacks = list;
  }
  async promptUse() {
    const answer = this.shared.useOptions.skipDialog ? {} : dialog?.(this);
    if (answer === false) return false;
    Object.assign(this.shared.config, answer);
    // PF1 edits the list in place here; generateAttacks() runs only once, before the dialog.
    if (!this.action.extraUses) this.build();
    return true;
  }
  async applyConfig() {
    const { shared } = this;
    const ids = shared.config.attacks;
    if (!shared.fullAttack) shared.attacks = shared.attacks.slice(0, 1);
    else if (ids?.length) shared.attacks = shared.attacks.filter((a) => ids.includes(a.selectionId));
    else if (!this._shouldShowDialog && shared.useOptions.attacks?.length) shared.attacks = [];
    if (shared.config.charge) shared.attackBonus.push("2[Charge]");
    if (shared.config.powerAttack) shared.attackBonus.push("-2[Power Attack]");
  }
  async handleConditionals() {}
  async prepareChargeCost() { this.shared.rollData.chargeCost = this.shared.config.cost; }
  async checkAttackRequirements() { return 0; }
  async executeScriptCalls(category) {
    scripts.push(category);
    if (category === "use") onUseScript?.(this);
    return this.shared;
  }
  async process() {
    const { shared } = this;
    this.getRollData();
    Hooks.callAll("pf1.action.init", this);
    this.generateAttacks();
    if ((nsh || this._shouldShowDialog) && (await this.promptUse()) === false) return undefined;
    await this.applyConfig();
    if (!shared.attacks.length) return undefined;
    await this.handleConditionals();
    await this.prepareChargeCost();
    if (shared.config.areaTemplate) {
      if (areaCancelled) return undefined;
      shared.template = { id: "area", parent: { regions: new Map([["area", true]]) } };
    }
    if (!Hooks.call("pf1.action.prepared", this)) return undefined;
    await this.executeScriptCalls("use");
    if (shared.reject) return undefined;
    if (shared.config.cost) spent.push(shared.config.cost);
    if (this.action.uses.self) {
      this.action.uses.self.value -= 1;
      this.action._source.uses.self.value = this.action.uses.self.value;
    }
    Hooks.callAll("pf1.action.message.configure", this);
    shared.message = { id: `card${cards.length}` };
    cards.push({
      attacks: shared.attacks.map((a) => a.label),
      bonuses: shared.attacks.map((a) => a.bonuses.map((b) => b.formula)),
      attackBonus: [...shared.attackBonus],
      damage: clone(shared.conditionalPartsCommon),
      footnotes: [...(shared.templateData.footnotes ?? [])],
      sequence: shared.sequentialAttack ?? null,
      shared,
    });
    canvas.tokens.setTargets([]);
    await this.executeScriptCalls("postUse");
    Hooks.callAll("pf1.action.finished", this);
    return this;
  }
}
let onUseScript = null;
let areaCancelled = false;

globalThis.pf1 = {
  components: { ActionUse },
  const: { ACTION_ERRORS: {} },
  // What the kit's keepIds() patches.
  models: { item: { abstract: { BaseItemModel: class { static migrateData(source) { return source; } } } } },
  utils: { internal: { addWithUniqueId() {} } },
  dice: { RollPF: { safeRollSync: (f) => ({ total: f.split("+").reduce((n, x) => n + Number.parseInt(x), 0) }) } },
};
globalThis.libWrapper = {
  register(_id, target, fn) {
    const path = target.split(".");
    const name = path.pop();
    const owner = path.reduce((o, k) => o[k], globalThis);
    const original = owner[name];
    owner[name] = function (...args) {
      return fn.call(this, original.bind(this), ...args);
    };
  },
};

const { convertPreset } = await import("../src/scripts/migrate-presets.mjs");
const { openTrackers } = await import("../src/scripts/owners.mjs");
await import("../src/scripts/sequential-attacks.mjs");
// A wrap inside this module's own, as astora-mod's Extra Uses: more entries once PF1's list is built.
Hooks.once("setup", () => {
  const inner = ActionUse.prototype.generateAttacks;
  ActionUse.prototype.generateAttacks = function () {
    inner.call(this);
    for (let i = 1; i < (this.action.extraUses ?? 0); i++) {
      this.shared.attacks.push({ type: null, label: `Use ${i + 1}`, bonuses: [], index: i, selectionId: i, activeBonuses: [] });
    }
  };
});
// A wrap outside this module's own, as astora-mod's teleport pick: adds its key after the scripts.
Hooks.once("ready", () => {
  const inner = ActionUse.prototype.executeScriptCalls;
  ActionUse.prototype.executeScriptCalls = async function (category) {
    const result = await inner.call(this, category);
    if (category === "use" && this.shared.useOptions.sequentialAttacks?.first) this.shared.outer = "picked";
    return result;
  };
});
for (const name of ["init", "setup", "ready"]) for (const fn of listeners[name] ?? []) fn();

/* ---------------- Helpers ---------------- */

let nextId = 0;
function makeAction({ iteratives = [1], hasTemplate = false, self = null, type = "weapon", actor } = {}) {
  actor ??= { uuid: `Actor.${++nextId}`, name: "Attacker", isToken: false, items: [], itemTypes: {}, itemFlags: { boolean: {}, dictionary: {} }, getFlag: () => undefined };
  const item = { name: "Sword", type, actor, charges: 99, hasAction: true };
  const action = {
    id: `act${++nextId}`, name: "Attack", item, iteratives, hasAttack: true, hasTemplate, ammo: {},
    isSelfCharged: self !== null, conditionals: new Map(),
    uses: self === null ? {} : { self: { value: self } },
    _source: { uses: self === null ? {} : { self: { value: self } } },
    async update(data) {
      this._source.uses.self.value = data["uses.self.value"];
      this.uses.self.value = data["uses.self.value"];
    },
    use(options = {}) {
      return new ActionUse(action, options).process();
    },
  };
  item.actions = new Map([[action.id, action]]);
  return action;
}

/** Start a use and give back its tracker once the capture is done. */
async function start(action, options = { skipDialog: true }) {
  const use = action.use(options);
  for (let i = 0; i < 50; i++) await Promise.resolve();
  return { use, tracker: openTrackers.get(action.item.actor.uuid) };
}

let passed = 0;
async function test(name, fn) {
  dialog = null;
  onUseScript = null;
  areaCancelled = false;
  settings.sequentialMode = "always";
  game.user.targets = new Set(["goblin"]);
  for (const list of [cards, spent, scripts, notices, fired]) list.length = 0;
  for (nsh of [false, true]) {
    for (const list of [cards, spent, scripts, notices, fired]) list.length = 0;
    game.user.targets = new Set(["goblin"]);
    areaCancelled = false;
    await fn();
  }
  passed++;
  console.log(`ok  ${name}`);
}
const count = (list, value) => list.filter((v) => v === value).length;

/* ---------------- Tests ---------------- */

await test("a quick full attack becomes one card per attack, paid once", async () => {
  const { use, tracker } = await start(makeAction({ iteratives: [1, -4] }));
  assert.equal(cards.length, 0, "the captured use posts nothing");
  assert.equal(spent.length, 0);
  assert.deepEqual(tracker.blocks[0].attacks.map((r) => [r.label, r.bonus]), [["Attack", "+6"], ["Attack 2", "+1"], ["Attack 3", "-4"]]);

  for (let i = 0; i < 3; i++) assert.equal(await tracker._step(tracker.activeBlock), true);
  assert.deepEqual(cards.map((c) => c.attacks), [["Attack"], ["Attack 2"], ["Attack 3"]]);
  assert.deepEqual(cards.map((c) => [c.sequence.index, c.sequence.isFirst, c.sequence.isLast]), [[0, true, false], [1, false, false], [2, false, true]]);
  assert.deepEqual(spent, [1]);
  assert.deepEqual([...game.user.targets], ["goblin"], "targets stay until the end");
  assert.deepEqual(scripts, ["use"], "Use once, Post Use not yet");

  tracker._finish("completed");
  const result = await use;
  assert.equal(result.shared.message.id, "card2");
  assert.deepEqual(scripts, ["use", "postUse"]);
  assert.equal(game.user.targets.size, 0);
  const resolved = fired.filter(([n]) => n === "pf1SequentialAttacks.blockResolved");
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0][2].id, "card2");
});

await test("Off mode, a lone attack and a class feature stay ordinary uses", async () => {
  settings.sequentialMode = "off";
  await makeAction().use({ skipDialog: true });
  settings.sequentialMode = "always";
  await makeAction({ iteratives: [] }).use({ skipDialog: true });
  await makeAction({ type: "consumable" }).use({ skipDialog: true });
  assert.deepEqual(cards.map((c) => c.attacks.length), [2, 1, 2]);
  assert.equal(openTrackers.size, 0);
});

await test("the dialog's choices and bonuses are replayed on every roll; Charge only on the first", async () => {
  // The render hook never fires here, so the Sequential attack box counts as untouched.
  dialog = (use) => {
    use.shared.attackBonus.push("1[Script]");
    return { powerAttack: true, charge: true, attackBonus: "3" };
  };
  const { use, tracker } = await start(makeAction(), {});
  await tracker._step(tracker.activeBlock);
  await tracker._step(tracker.activeBlock);
  assert.deepEqual(cards.map((c) => c.attackBonus), [["1[Script]", "2[Charge]", "-2[Power Attack]"], ["1[Script]", "-2[Power Attack]"]]);
  assert.equal(cards[1].shared.config.attackBonus, "3");
  tracker._finish("completed");
  await use;
});

await test("Edit Options changes the attacks still to come, and rolls and spends nothing itself", async () => {
  dialog = () => ({ powerAttack: true });
  const { use, tracker } = await start(makeAction({ iteratives: [1, -4] }), {});
  const block = tracker.activeBlock;
  await tracker._step(block);
  dialog = (edit) => {
    assert.equal(edit.shared.config.powerAttack, true, "opens on the current choices");
    return { powerAttack: false, attackBonus: "1" };
  };
  await tracker._editOptions(block);
  dialog = () => false;
  await tracker._editOptions(block);
  assert.equal(cards.length, 1);
  await tracker._step(block);
  assert.deepEqual(cards[1].attackBonus, []);
  assert.equal(cards[1].shared.config.attackBonus, "1");
  assert.deepEqual(cards[1].attacks, ["Attack 2"]);
  assert.deepEqual(spent, [1]);
  tracker._finish("completed");
  await use;
});

await test("Haste gets its own row; Manyshot shares the first attack's row and card", async () => {
  dialog = () => ({ haste: true, manyshot: true });
  const { use, tracker } = await start(makeAction(), {});
  const block = tracker.activeBlock;
  assert.deepEqual(block.attacks.map((r) => r.ids), [[0, "manyshot"], ["haste"], [1]]);
  await tracker._step(block);
  // The extras made the list; an edit can't take them away.
  dialog = () => ({ haste: false });
  await tracker._editOptions(block);
  await tracker._step(block);
  await tracker._step(block);
  assert.deepEqual(cards.map((c) => c.attacks), [["Attack", "Manyshot"], ["Haste"], ["Attack 2"]]);
  tracker._finish("completed");
  await use;
});

await test("a use for a single attack joins an open sequence only when asked", async () => {
  const first = makeAction();
  const { use, tracker } = await start(first);
  await makeAction({ actor: first.item.actor }).use({ skipDialog: true, fullAttack: false });
  assert.equal(tracker.blocks.length, 1);
  assert.deepEqual(cards.map((c) => c.attacks), [["Attack"]]);
  tracker._finish("cancelled");
  await use;
});

await test("a cancelled dialog opens no tracker", async () => {
  dialog = () => false;
  await makeAction().use({});
  assert.equal(openTrackers.size, 0);
  assert.equal(cards.length, 0);
});

await test("uses another module adds to an action are rolled one at a time, or all at once", async () => {
  const missiles = () => Object.assign(makeAction({ iteratives: [] }), { hasAttack: false, extraUses: 4 });
  const { use, tracker } = await start(missiles());
  for (let i = 0; i < 2; i++) assert.equal(await tracker._step(tracker.activeBlock), true, `use ${i + 1}`);
  await tracker._resolveAllRemaining();
  tracker._finish("completed");
  await use;
  assert.deepEqual(cards.map((c) => c.attacks), [["Attack"], ["Use 2"], ["Use 3", "Use 4"]]);
  assert.deepEqual(spent, [1]);
});

await test("Roll All makes one card of what is left", async () => {
  const { use, tracker } = await start(makeAction({ iteratives: [1, -4] }));
  await tracker._step(tracker.activeBlock);
  await tracker._resolveAllRemaining();
  assert.deepEqual(cards.map((c) => c.attacks), [["Attack"], ["Attack 2", "Attack 3"]]);
  assert.deepEqual([cards[1].sequence.batch, cards[1].sequence.count], [true, 2]);
  assert.ok(tracker._completed);
  tracker._finish("completed");
  await use;
});

await test("an action's own charge is spent once and the stored value stays right", async () => {
  const action = makeAction({ iteratives: [1, 1], self: 1 });
  const { use, tracker } = await start(action);
  for (let i = 0; i < 3; i++) await tracker._step(tracker.activeBlock);
  assert.equal(cards.length, 3);
  assert.equal(action._source.uses.self.value, 0);
  assert.equal(action.uses.self.value, 0);
  tracker._finish("completed");
  await use;
});

await test("the area is placed on the first roll; cancelling it leaves the attack", async () => {
  const { use, tracker } = await start(makeAction({ hasTemplate: true }));
  areaCancelled = true;
  assert.equal(await tracker._step(tracker.activeBlock), false);
  assert.equal(tracker.activeBlock.currentIndex, 0);
  assert.equal(spent.length, 0);
  areaCancelled = false;
  await tracker._step(tracker.activeBlock);
  assert.equal(cards[0].shared.template.id, "area");
  await tracker._step(tracker.activeBlock);
  assert.equal(cards[1].shared.template, cards[0].shared.template);
  assert.equal(cards[1].shared.config.areaTemplate, false);
  tracker._finish("completed");
  await use;
});

await test("what the first roll's scripts leave on `shared` reaches later rolls and Post Use", async () => {
  onUseScript = (use) => {
    use.shared.mine = { n: 1 };
    use.shared.templateData.footnotes = ["note"];
  };
  const { use, tracker } = await start(makeAction());
  await tracker._step(tracker.activeBlock);
  await tracker._step(tracker.activeBlock);
  assert.deepEqual(cards.map((c) => c.shared.mine), [{ n: 1 }, { n: 1 }]);
  assert.deepEqual(cards.map((c) => c.footnotes), [["note"], ["note"]]);
  assert.equal(count(scripts, "use"), 1);
  assert.equal(cards[1].shared.outer, "picked");
  tracker._finish("completed");
  await use;
});

await test("a script's reject ends the sequence with nothing spent", async () => {
  onUseScript = (use) => (use.shared.reject = true);
  const { use, tracker } = await start(makeAction());
  await tracker._step(tracker.activeBlock);
  await use;
  assert.equal(cards.length, 0);
  assert.equal(spent.length, 0);
  assert.equal(count(scripts, "postUse"), 0);
  assert.equal(openTrackers.size, 0);
});

await test("a second use joins the open tracker as its own block", async () => {
  const first = makeAction();
  const { use, tracker } = await start(first);
  const second = makeAction({ actor: first.item.actor });
  const joined = await start(second);
  assert.equal(joined.tracker, tracker);
  assert.equal(tracker.blocks.length, 2);
  await tracker._resolveAllRemaining();
  assert.deepEqual(spent, [1, 1]);
  assert.deepEqual(cards.map((c) => c.sequence.isFirstInSequence), [true, false]);
  tracker._finish("completed");
  await Promise.all([use, joined.use]);
  assert.equal(count(scripts, "postUse"), 2);
});

await test("skipping every attack spends nothing and runs no Post Use", async () => {
  const { use, tracker } = await start(makeAction());
  tracker._skipCurrentAttack();
  tracker._skipCurrentAttack();
  tracker._finish("completed");
  await use;
  assert.equal(cards.length + spent.length + scripts.length, 0);
});

assert.equal(convertPreset({ powerAttack: true }), null, "already converted");
assert.deepEqual(
  convertPreset({
    d20: "", "attack-bonus": "2", "power-attack": true, "haste-attack": false, "conditionals.abc": true,
    rollMode: "gmroll", "damage-ability-multiplier": "1.5", "measure-template": null,
  }, true),
  { attackBonus: "2", deadlyAim: true, haste: false, conditionals: { abc: true }, messageMode: "gm", damageAbilityMultiplier: 1.5 },
);
console.log("ok  convertPreset");
console.log(`\n${passed + 1} passed`);
// The completed trackers' close timers would hold the process.
process.exit(0);
