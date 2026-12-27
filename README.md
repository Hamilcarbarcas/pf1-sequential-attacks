# PF1 Sequential Attacks 

A Foundry VTT module that allows full attacks to be resolved one attack at a time instead of all at once.

**Foundry VTT Compatibility:** v14, with Pathfinder 1e v12  
**Manifest URL:** `https://github.com/Hamilcarbarcas/pf1-sequential-attacks/releases/latest/download/module.json`

## Features

![Example attack control window](assets/attacks-window-screenshot.png)

- **Sequential Attack Resolution**: Roll each attack in a full attack sequence individually
- **Visual Tracker**: Dialog displays all attacks in the sequence with status indicators:
  - Current attack
  - Completed attacks
  - Skipped attacks
  - Pending attacks
- **Per-Attack Control**: 
  - Roll attacks one at a time using the "Roll Next Attack" button
  - Skip individual attacks without rolling them
  - Replace an attack with a trip, disarm, or sunder, or with anything a **Replaces Attack** roll bonus allows
  - Retarget between attacks
  - Toggle buffs/debuffs between attacks
- **Roll All Remaining**: Roll every remaining (unresolved) attack at once in a single chat card, the same as the system's default full attack, to quickly finish out a sequence you no longer need per-attack control over
- **Several Actions, One Sequence**: Add more attacks to an open tracker (claw, claw, bite) and resolve them in any order, while each action's own attacks keep their order
- **Attack Routines**: Save a set of attacks as a named routine on the combat tab, with preset options per attack, and start them all as one sequence from the sheet, the token HUD, or a hotbar macro
- **Attack Bonus Preview**: See the calculated attack bonus for each attack before rolling
- **Progress Tracking**: Dialog shows current attack count
- **Individual Chat Cards**: Each attack posts its own chat message when resolved
- **Theming**: The tracker uses an amber-on-dark theme by default; a per-client **Use Legacy Theme** setting restores the original blue/green/gold color scheme

## Usage

### The Sequential Attacks setting
Each player picks a mode under **Sequential Attacks** in the module settings. The choice is saved per user, so it follows them to any browser.

- **Always (default)**: the attack dialog gains a **Sequential attack** checkbox, ticked for full attacks or when a tracker is already open, unticked otherwise. Ticking Haste or Rapid Shot on a one-attack weapon ticks it too, unless you've already set it yourself.
- **Ask**: the same checkbox, always unticked unless a tracker is already open.
- **Off**: the module stays out of the way entirely.

The dialog's own attack selection still applies: tick two of four attacks and use **Selected**, and the tracker holds only those two.

Quick rolls (no dialog) can't show the checkbox, so they follow a fixed rule: a full attack starts a sequence under **Always**, and joins an open one under either mode. A quick-rolled single attack always resolves normally, so an attack of opportunity never ends up inside a sequence. A quick-rolled weapon counts as a full attack, so roll an iterative-weapon attack of opportunity through the dialog's **Single Attack** button.

### Appearance
The tracker window ships with two color schemes, chosen per client under **Use Legacy Theme**:

- **Off (default)**: amber accent on dark panels, matching this author's other PF1 modules.
- **On**: the module's original scheme, with blue current attack, green resolved, gold skipped, tinted buttons.

This setting affects appearance only. Note that the default theme states its own colors rather than following Foundry's light/dark theme, so it stays dark regardless of your client theme.

### During an Attack
When you have multiple attacks in a full attack sequence and sequential mode is enabled:
1. The attack dialog appears as normal, with the **Sequential attack** checkbox under its attack list
2. After confirming the dialog with the box ticked, a sequential tracker shows all your attacks
3. Click **"Roll Next Attack"** to roll the current attack and post it to chat
4. **"Replace Attack"** to use a combat maneuver or other action in place of the current attack (see [Replacing an attack](#replacing-an-attack))
5. **"Skip"** an attack if you don't want to roll it
6. **"Edit Options"** to change the attack options (Power Attack, flanking, and so on) for the attacks still to come. Haste, Rapid Shot, and Manyshot made the attack list, so they can't be changed here
7. **"Roll All Remaining (N) as one card"** to roll every remaining attack together in a single chat card (the system's own full attack); shown whenever two or more attacks are left. Note: this snapshots actor state once, so buffs toggled *between* the batched attacks are not applied individually.
8. **"Cancel"** to abort the entire sequence. Attacks already rolled stay rolled

**Manyshot** isn't an attack of its own: it shares the first attack's row and is rolled with it, on the same card.

An action with an area asks you to place it on its first roll, and later rolls use the same area. If you cancel the placement, nothing is rolled or spent, and the attack stays current. Targets stay selected until the sequence ends, even with the system's **Clear Targets After Attack** on.

The buttons sit in three rows: **Roll Next Attack**, **Replace Attack**, and **Skip** on top; **Edit Options** and **Cancel** below them; **Roll All Remaining** at the bottom.

The tracker will auto-close when all attacks are resolved.

### Combining several actions
With a tracker open, use another attack from the same actor (or token, for unlinked tokens). Its dialog's checkbox reads **Add to sequential attack** and starts ticked; confirm and the action joins the tracker. Untick it for an attack that isn't part of the full attack, such as an attack of opportunity.

Once a tracker holds more than one action, each gets its own header:

- **Roll** (die icon) rolls that action's next attack. Each action's attacks still go in their own order, but you can switch between actions freely: claw, bite, claw.
- **Roll Next Attack** continues with whichever action you rolled last, moving on when it runs out.
- **Edit options** (sliders icon) reopens that action's attack options.
- **Remove** (×) drops an action that hasn't rolled anything yet. Nothing it would have spent is spent.
- **Roll All Remaining** posts one card per action.

Each action spends its own charges or spell slot and runs its own script calls. Haste and Rapid Shot can be ticked on more than one action. You'll get a warning when that happens, but it isn't blocked.

### Replacing an attack
**Replace Attack** swaps the current attack for something else you're allowed to do in its place. It lists what can stand in for that attack. Pick one and it rolls as its own use, with its own attack dialog (or a quick roll, Shift inverting as usual) and its own chat card. The attack it replaced is marked in the tracker and the sequence moves on. Close the dialog without rolling and nothing changes.

The replacement carries the replaced attack's own bonus, so a trip in place of your second iterative takes the same −5. Options that apply to the whole weapon (Power Attack, two-weapon penalties, and so on) don't carry over; the replacement's own dialog sets those. The replaced weapon spends nothing for that attack.

Where the choices come from:

- **Combat maneuvers** ([PF1 Combat Maneuvers](https://github.com/Hamilcarbarcas/pf1-combat-maneuvers)): any maneuver whose activation is **Attack**, which by default means trip, disarm, and sunder. Offered on melee weapon attacks only. If the weapon whose attack is replaced can make the maneuver, it is listed twice: with that weapon and unarmed.
- **The Replaces Attack roll bonus** ([Roll Bonuses](https://foundryvtt.com/packages/ckl-roll-bonuses)): add it to an item and choose **Replace With**: one of that item's own actions, or a combat maneuver. The choice is offered on every attack the bonus targets. For example, Quick Dirty Trick gets the bonus with **Combat Maneuver: Dirty Trick** and a melee attack target.

The button only appears when one of those modules is active, and is grayed out when nothing can replace the current attack. Feat restrictions such as "only your highest-bonus attack" or "once per round" aren't enforced.

### Attack Routines
A routine is a saved set of attacks that starts as one sequence. Routines live in their own category at the top of the combat tab. Build and change them with the sheet in **Edit** mode; use them in **Play** mode.

- **+** in the category header adds an empty routine. The edit icon on its row opens the routine's own sheet, laid out like an item sheet: click the image to change it, type a new name, set **Quickbar** and **Quick roll** in the sidebar, and write a description. The trash icon deletes the routine.
- **Drag an attack** from the same sheet onto a routine to add it. Drag attacks within a routine to reorder them; that order is the order **Roll Next Attack** follows. Only items already on the actor can be added.
- The rows under a routine are **shortcuts** to the real items. Removing one (the unlink icon) never touches the item itself.
- **Click a routine's name** to collapse or expand it.
- **The die icon** on the routine row uses it.

**Presets.** The sliders icon on an attack opens its real attack dialog, after the action picker for an item with more than one action. Choose options and confirm: nothing is rolled or spent, and the choices are saved for that attack. A set preset shows its icon highlighted. The action you picked becomes the one a quick roll uses. Per-attack ammunition isn't saved; the item's default ammo is used. Script calls don't run while you edit a preset.

**Using a routine.**
- **Quick roll** ticked: every attack uses its saved action and preset with no dialogs.
- Not ticked: every dialog appears as normal, the action picker included, already filled in from the presets.
- **Shift** inverts the choice for that one use.

**Quickbar** (on by default, for saved and auto-built routines alike) shows the routine with the actor's quick actions, both on the sheet and on the token HUD. Click uses it; right-click opens the actor's combat tab. **Drag a routine row to the hotbar** for a macro that uses it on whichever token is selected, so one macro serves every token of an NPC.

For unlinked NPC tokens, build routines on the actor in the sidebar; a routine edited on a single token's own sheet stays with that token.

### Per-attack scripts and animations

Install **pf1-new-script-hooks** (v1.6.0 or later) and its **Per Use** script call category fires
once for each attack in the sequence, as that attack's card is built. `shared.targets` holds the
target *that* attack is aimed at, which is what a per-projectile Sequencer/JB2A effect needs:

```js
// Per Use script call on the action
new Sequence()
  .effect()
    .file("jb2a.chain_lightning.primary.blue")
    .atLocation(token)
    .stretchTo(shared.targets[0])
  .play();
```

The same script also works with sequential mode off: the category fires once per row of the
single card instead, so nothing has to know which mode is in use. Without that module installed,
nothing happens and no script runs.

The system's own **Use** scripts run once per action, on its first roll, and **Post-Use** scripts
once, when the sequence ends. Footnotes a Use script adds show on every card of that action, and
anything it stores on `shared` is still there on the later rolls. A script that sets
`shared.reject = true` ends the sequence.

### Actions that roll no attack

Normally these have nothing to sequence: one use, one card, and the module hands straight off to
the usual flow. If another module gives such an action more than one entry (repeated uses of a
multi-projectile spell like magic missile, which rolls no attack), the tracker walks those uses
one at a time just as it does a full attack, so you can retarget between them. No attack roll is
made for them, and the bonus column stays blank.

### For module developers

Each roll of a sequence is an ordinary use of the action with only that attack selected, so the
system's own hooks fire for every card, `pf1.action.finished` included. `shared.attacks` holds just
that card's attacks. To do something once per action instead, skip those rolls and listen for the
end of the sequence:

```js
Hooks.on("pf1.action.finished", (actionUse) => {
  if (actionUse.shared.useOptions.sequentialAttacks?.step) return; // one roll of a sequence
  /* ... */
});
Hooks.on("pf1SequentialAttacks.blockResolved", (actionUse, message) => { /* ... */ });
```

`blockResolved` fires once for each action that rolled at least one attack, after its Post-Use
scripts. It passes that action's **last** roll and its card; `message` is `null` if the card was
hidden.

What a module puts on `shared` before the attacks are rolled is kept from one roll to the next.
`shared.rollData` is built fresh for each, so stamp it on `pf1.action.init`, which fires every time.

The use whose dialog opened the sequence is cancelled once its options are known, and its
`item.use()` settles when the sequence ends, with the last roll or `undefined`.

To start several of one attacker's actions as a single sequence from code:

```js
const { result, dropped } = await game.modules.get("pf1-sequential-attacks").api.startSequence(
  token,                                          // Token, TokenDocument, Actor, or a uuid
  [{ item: clawId, action: actionId }, biteItem], // Item documents, ids, or uuids; action optional
  { skipDialog: false }                           // true quick-rolls every entry
);
```

Entries are used one after another through the normal `item.use()`, each with its own attack
dialog unless `skipDialog` is set, and the tracker opens once all of them have been tried. If the
attacker already has a tracker open, the entries join it. An entry that can't join (wrong actor,
missing item, failed requirements) is left out with a warning; a cancelled dialog is left out
quietly. Either way it spends nothing. The promise settles when the sequence ends: `result` is
`"completed"`, `"cancelled"`, or `"empty"` if nothing joined, and `dropped` lists each left-out
entry with its reason.

Each entry may also carry `presets`, keyed by action id, holding attack-dialog options to
apply when that action is used, under the system's config names (`powerAttack`, `haste`,
`attackBonus`, and so on). To use a saved Attack Routine instead:

```js
game.modules.get("pf1-sequential-attacks").api.useRoutine(routineId, { subject: token });
```

While an attack resolves, `shared.sequentialAttack` describes where it sits. `index`, `total`,
`isFirst` and `isLast` count within its own action. `blockIndex` and `blockCount` place the action
in the sequence, and `isFirstInSequence` is true only for the first attack of the whole sequence.

### Moving a world from Foundry v13

Presets saved in Attack Routines are converted by themselves the first time a GM loads the world,
after the system's own migration. Locked compendiums are left alone: unlock them and run this in
the console, first without the option to see what would change:

```js
game.modules.get("pf1-sequential-attacks").api.migratePresets({ dryRun: false });
```

## Compatibility

- **Minimum Foundry Version**: 14
- **Verified Version**: 14.371
- **Required Dependencies**:
  - **libWrapper** (https://github.com/ruipin/fvtt-lib-wrapper)
  - **Pathfinder 1e** system v12 or later
- **Optional**:
  - **pf1-new-script-hooks** v1.6.0+: enables the per-attack **Per Use** script call category described above.
  - **[PF1 Manual Rolls](https://github.com/Hamilcarbarcas/pf1-manual-rolls)**: with manual rolls on, **Roll Next Attack** asks for that attack's d20 and damage dice in one prompt, and **Roll All Remaining** asks once per action, for all of its remaining attacks.
  - **[PF1 Combat Maneuvers](https://github.com/Hamilcarbarcas/pf1-combat-maneuvers)**: trip, disarm, and sunder (any maneuver with an **Attack** activation) can replace a melee attack. See [Replacing an attack](#replacing-an-attack).
  - **[Roll Bonuses](https://foundryvtt.com/packages/ckl-roll-bonuses)**: adds the **Replaces Attack** bonus, which lets an item's action or a combat maneuver replace the attacks the bonus targets.
