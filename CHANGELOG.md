# Changelog

<!--
  Release process: before tagging v<x.y.z>, rename the "Unreleased" heading
  below to "## [<x.y.z>] - <YYYY-MM-DD>". The release workflow extracts the
  section whose heading matches the pushed tag and uses it as the GitHub
  release body. If no matching section exists, the release fails.
-->

## [Unreleased]

### Foundry v14 and Pathfinder 1e v12
This version needs Foundry v14 and PF1 v12. Each roll of a sequence is now an ordinary PF1 use of the
action with only that attack selected, instead of a copy of the system's own process. Ammunition,
charges, damage, areas and chat cards are PF1's own.

- **Every card is a full PF1 use.** The system's hooks, and modules that listen to them, see each
  attack as it is rolled.
- **The Sequential attack checkbox sits under the dialog's attack list**, not above the buttons.
- **The dialog's attack selection counts.** Tick two of four attacks and use Selected, and the
  tracker holds those two.
- **Manyshot shares the first attack's row and card**, as in PF1 v12. Ticking Manyshot alone no
  longer ticks the Sequential attack box.
- **Use scripts run after the first attack is rolled**, as PF1 does without this module. A bonus one
  adds to `shared.attackBonus` no longer reaches that roll; use a Pre-Use script for that.
- **An action's area is placed on its first roll.** Cancel the placement and the attack stays current
  with nothing spent.
- **Only `shared.reject` ends a sequence early.** A module that cancels one roll through a hook leaves
  the attack to try again or skip.
- **Pre-Activate scripts no longer run** while you edit a routine's preset or use Edit Options.
- **Attack Routines** are built and changed with the sheet in Edit mode and used in Play mode.
- **Settings on individual actions survive the update from PF1 v11.** Have this module on the first
  time the world loads on v12.
- **Presets are converted** by themselves the first time a GM loads the world. `api.migratePresets`
  does the same for unlocked compendiums.
- **For module developers:** `pf1.action.finished` fires for every card. The new
  `pf1SequentialAttacks.blockResolved(actionUse, message)` fires once per action when the sequence
  ends. Presets
  passed to `startSequence` use PF1 v12's config names (`powerAttack`, not `power-attack`).

### Added
- **Replace Attack.** A new tracker button uses something else in place of the current attack:
  trip, disarm, or sunder (with [PF1 Combat Maneuvers](https://github.com/Hamilcarbarcas/pf1-combat-maneuvers),
  melee attacks only), or anything a **Replaces Attack** roll bonus allows. The replacement rolls on
  its own card with the replaced attack's iterative penalty, and the sequence moves on.
  A trip, disarm, or sunder can be made with the weapon whose attack it replaces, or unarmed.
- **Replaces Attack roll bonus** (with [Roll Bonuses](https://foundryvtt.com/packages/ckl-roll-bonuses)).
  Pick one of the item's own actions or a combat maneuver; it can replace any attack the bonus
  targets. Covers feats such as Quick Dirty Trick.
- **PF1 Manual Rolls.** With [PF1 Manual Rolls](https://github.com/Hamilcarbarcas/pf1-manual-rolls)
  on, Roll Next Attack asks for the attack's dice in one prompt, and Roll All Remaining asks once per
  action. Without that module nothing changes.
- **Routines from other modules.** A module can now add attack routines built from the
  character's current state (for example, what is equipped), shown at the top of Attack Routines
  with a bolt icon while they apply. Their Quick roll, Quickbar, description, and per-weapon presets
  are saved like any routine's. API: `registerRoutineProvider`.
- **Linked Single / Full.** A routine entry (or a `startSequence` entry) marked `linkFullAttack`
  follows the first attack's Single or Full choice: its dialog shows only that button, and a quick
  roll uses it.
- **Presets fill other modules' checkboxes** in a shown attack dialog, such as roll-bonuses'
  conditional modifiers. Before, they only applied on a quick roll.
- **Several actions in one sequence.** With a tracker open, use another attack from the same actor and it joins the tracker (claw, claw, bite). Each action gets its own header with Roll, Edit Options and Remove controls; its attacks keep their order, but you can switch between actions freely. Roll Next continues with the action you rolled last, and Roll All Remaining posts one card per action. Each action spends its own charges and runs its own script calls. A warning appears if Haste or Rapid Shot is ticked on more than one action.
- **Sequential attack checkbox** in the attack dialog, which decides whether the attack starts or joins a sequence. Untick it for an attack that isn't part of the full attack.
- **Attack Routines.** A new category at the top of the combat tab for saved sets of attacks. Drag attacks from the sheet onto a routine, reorder them, and set preset dialog options per attack through the real attack dialog without rolling anything. Using a routine starts every attack as one sequence, either quick-rolled with the presets or through each dialog filled in from them. Routines can appear with the actor's quick actions on the sheet and token HUD, and can be dragged to the hotbar.
- **`startSequence(subject, entries, options)` API** for module developers, at `game.modules.get("pf1-sequential-attacks").api`. Starts several of one attacker's actions as a single sequence (or adds them to its open one), each through its normal attack dialog or quick-rolled. Entries that can't join are left out with a warning and spend nothing.
- **Quickbar on by default** for every routine: new saved routines and routines built by other modules (two-weapon, natural attacks) start with Quickbar ticked. Untick it on the routine's sheet to hide one.
- **Use Legacy Theme** setting (per-client). Restores the tracker window's original blue/green/gold color scheme.
- **Per-Use script calls fire once per attack.** With pf1-new-script-hooks v1.6.0 or later installed, its **Per Use** category runs for each attack as that attack's card is built — the seam for a per-projectile animation, since `shared.targets` has already been refreshed to whatever *that* attack is aimed at. The count and index sequence match what an ordinary one-card full attack produces, so the same script works with sequential mode on or off. Entirely optional: with that module absent, nothing happens. `shared.reject` from such a script cancels the sequence.
- Actions that roll **no attack** can now be sequenced, when something gives them more than one entry in the attack list — a module that makes a magic-missile-style spell resolve several times, for example. Such an action is walked one use at a time like any full attack, so it can be retargeted between uses. Actions that roll no attack and produce a single entry are untouched and hand off to the normal flow exactly as before.

### Changed
- **Tracker buttons regrouped** into three rows: Roll Next Attack, Replace Attack, and Skip; then
  Edit Options and Cancel; then Roll All Remaining.
- **Sequential Full Attacks** is replaced by **Sequential Attacks**, with three modes: **Always** (default; the checkbox starts ticked for full attacks), **Ask** (starts unticked), and **Off**. It is saved per user instead of per browser, so a player's choice follows them to any device. Choices saved under the old setting are not carried over: everyone starts on Always.
- Quick-rolled full attacks now go sequential under Always (and join an open tracker under either mode), with or without pf1-new-script-hooks installed. A quick-rolled single attack always resolves normally.
- Tracker window restyled to match companion modules: amber accent on dark panels, a status rail on the current attack, and an amber-gradient primary button. Purely cosmetic — attack resolution is unchanged.
- All user-facing text (setting, tracker window, buttons, dialog titles, error notifications) is now localizable via `game.i18n` (English `lang/en.json` included).

### Fixed
- A "use" script call that adds a footnote (`shared.templateData.footnotes.push(...)`, as on-hit riders like Trip do) threw "Cannot read properties of undefined (reading 'push')" and stopped the action when it was part of a sequence. Its footnotes now show on each card of that action.
- A one-attack weapon given a second attack by Haste, Rapid Shot, or Manyshot resolved only one attack unless the Sequential attack box was ticked by hand. Under Always the box now ticks itself when those add an attack, and an attack that doesn't go sequential keeps every attack the dialog added.
- **Edit Options** stayed grayed out after cancelling the edit dialog, until another attack was rolled or skipped. Tracker buttons now re-enable whenever an action finishes without redrawing the window.
- The per-attack card built an attack roll unconditionally. An action whose type carries no attack roll now gets damage and effect notes only, matching the system's own behavior.
- The tracker's bonus column printed `+0` on every row for an action with no attack roll. It is now blank in that case.
- Other modules' wrappers on the system's action-use pipeline were skipped whenever sequential mode took over a full attack, and libWrapper warned that this module "did not chain the wrapper". The wrapper now registers earlier, so it runs after every other module's wrapper and skips only the system's own handling.
- Starting a second sequential full attack while another tracker was open replaced the first tracker's window, leaving that sequence stuck with no way to finish it. Each actor (each token, for unlinked tokens) now gets its own tracker, so several can be open at once.

## [1.2.2] - 2026-07-04

### Fixed
- Ammo selected in the attack dialog was reset to the item's default when a ranged attack didn't qualify for sequential mode (a single attack, or "Single Attack" chosen). The per-attack ammo choice is now preserved when handing off to the normal attack flow.

## [1.2.1] - 2026-06-30

### Fixed
- Missing folder reference in `module.json`.

## [1.2.0] - 2026-06-30

### Added
- **Roll All Remaining.** Button to roll every unresolved attack together in a single chat card when two or more remain.
- **Spell support.** Spells are now allowed through the sequential-attack flow.
- **First-attack-only bonuses.** Script calls can push to `shared.firstAttackBonus` and `shared.firstAttackDamageBonus`.

### Changed
- Script call handling reworked to run earlier, before `addAttack`.
- GUI migrated to ApplicationV2 with a Handlebars template.
- Scripts now loaded as ES modules.

### Fixed
- "+0 [undefined]" rendering issue with extra attacks.

## [1.1.0] - 2026-03-28

### Added
- Edit-options button on the dialog for mid-sequence updates.

### Changed
- Dialog colors adjusted for better visibility.

### Fixed
- Reworked attack splitting to fix duplication and script-call issues.
- Check-override implementation.
- Rejection is now checked before the tracker is shown.

## [1.0.2] - 2026-02-27

### Fixed
- Additional bugfix.

## [1.0.1] - 2026-02-27

### Fixed
- libWrapper implementation bugfix.

## [1.0.0] - 2026-02-27

### Added
- Initial release as an installable FoundryVTT v13 module.
- `styles/` included in the release zip.
