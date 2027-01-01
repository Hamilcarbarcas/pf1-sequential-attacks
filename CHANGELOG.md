# Changelog

<!--
  Release process: before tagging v<x.y.z>, rename the "Unreleased" heading
  below to "## [<x.y.z>] - <YYYY-MM-DD>". The release workflow extracts the
  section whose heading matches the pushed tag and uses it as the GitHub
  release body. If no matching section exists, the release fails.
-->

## [2.0.0] - 2026-12-31

This version needs Foundry v14 and Pathfinder 1e v12. Stay on 1.2.1 for Foundry v13.

### Added
- **Start sequential attack checkbox** in the attack dialog.
- **Several weapons in one sequence.** Enabling sequential attacks on an attack while a sequential 
attack is active adds the new attacks to it. Roll All Remaining posts one card for each.
- **Attack Routines.** Save a set of attacks at the top of the combat tab and start them all as one
  sequence.
  - Drag attacks onto a routine to add them, and drag them within it to reorder.
  - Save attack dialog options for each attack, and quick roll the lot or have options pre-selected.
  - Use routines from the sheet, the token HUD, or the hotbar.
  - Right-click a routine or one of its attacks to open it.
- **Quick rolls.** A full attack rolled without the dialog can now be sequential too.
- **Translation support.**
- **For module developers:** `startSequence` and `useRoutine` start sequences from code, and the
  `pf1SequentialAttacks.blockResolved` hook fires when an action's part of a sequence ends. See the
  [API guide](https://github.com/Hamilcarbarcas/pf1-sequential-attacks/blob/main/API.md) for details.

### Changed
- **Each attack is now an ordinary PF1 attack.** Ammunition, charges, damage, areas, and chat cards 
are handled by the system, and other modules see each attack as it is rolled.
- **The Sequential Attacks setting has three modes:** Always (default; the checkbox starts ticked for full
  attacks), Ask (it starts unticked), and Off. It is saved per user.
- **The dialog's attack selection counts.** The tracker only adds selected attacks.
- **Manyshot shares the first attack's row and card**, as in PF1 v12.
- **Areas are placed on the first roll.**
- **A module that blocks one attack no longer ends the sequence.** You can try that attack again or
  skip it. A script that sets `shared.reject` still ends it.
- **New look for the tracker**, with the buttons regrouped. It follows Foundry's light or dark theme.

### Fixed
- Ammunition picked in the attack dialog was reset to the item's default when the attack wasn't sequential.
- Starting a second sequence replaced the first one's window and left it stuck. Each actor now has its 
own tracker.
- Edit Options stayed grayed out after you canceled its dialog.
- Use scripts that add footnotes caused an error, or their footnotes were lost.
- Other modules' changes to an attack were skipped when it was sequential, with a libWrapper warning.

## [1.2.1] - 2026-06-30

### Fixed
- Missing folder reference in `module.json`.

## [1.2.0] - 2026-06-30

### Added
- **Roll All Remaining.** Button to roll every unresolved attack together in a single chat card when 
two or more remain.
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
