# PF1 Sequential Attacks 

A Foundry VTT module that allows full attacks to be resolved one attack at a time instead of all at once.

**Foundry VTT Compatibility:** v14, with Pathfinder 1e v12  
**Manifest URL:** `https://github.com/Hamilcarbarcas/pf1-sequential-attacks/releases/latest/download/module.json`

## Features

<img src="assets/attack-tracker.png" alt="The tracker partway through a longsword full attack: first attack rolled, second one next" width="360">

- **Sequential Attack Resolution**: Roll each attack in a full attack sequence individually
- **Visual Tracker**: Dialog displays all attacks in the sequence with status indicators:
  - Current attack
  - Completed attacks
  - Skipped attacks
  - Pending attacks
- **Per-Attack Control**: 
  - Roll attacks one at a time using the "Roll Next Attack" button
  - Skip individual attacks without rolling them
  - Retarget or change attack options between attacks
  - Toggle buffs/debuffs between attacks
- **Roll All Remaining**: Roll every remaining (unresolved) attack at once in a single chat card, the same as the system's default full attack, to quickly finish out a sequence you no longer need per-attack control over
- **Several Actions, One Sequence**: Add more attacks to an open tracker (claw, claw, bite) and resolve them in any order, while each action's own attacks keep their order
- **Attack Routines**: Save a set of attacks as a named routine on the combat tab, with preset options per attack, and start them all as one sequence from the sheet, the token HUD, or a hotbar macro
- **Attack Bonus Preview**: See the calculated attack bonus for each attack before rolling
- **Progress Tracking**: Dialog shows current attack count
- **Individual Chat Cards**: Each attack posts its own chat message when resolved
- **Light and Dark**: The tracker follows your Foundry theme for applications

## Usage

A sequential attack checkbox is added to attack dialogs, except for consumables and class features. Checking it for an action with multiple attacks starts a sequential attack dialog. 

If a dialog is already present, any attacks with the option selected are added to the existing sequential attack. 

Single attacks with no pre-existing sequential attack dialog resolve without triggering a sequential attack, unless you check the option yourself.

### Mod Settings

- **Always (default)**: The **Start sequential attack** option defaults on for full attacks.
- **Ask**: The **Start sequential attack** option defaults off.
- **Off**: No option is present, sequential attacks are never triggered.

With **Always** or **Ask**, the option defaults on when a sequential attack is already open.

The dialog's own attack selection still applies: only selected attacks are added to a sequential attack.

Quick rolls use the default setting for the user. A quick-rolled single attack is never part of a sequential attack.

### Sequential Attack Options

In a sequential attack, the following options are available.
- **Roll Next Attack** rolls the next attack in line. If multiple different attacks are present in the sequential attack (such as two weapons when dual wielding) a roll option is present for each grouping, allowing you to attack in any order.
- **Edit Options** re-opens the attack dialog to change options for remaining attacks in that action. If multiple different attacks are present, this option is present for each grouping.
- **Skip** skips the current attack.
- **Cancel** cancels the entire sequential attack.
- **Roll All Remaining** rolls all remaining attacks in a single chat card. If multiple attack groups are present it creates one chat card per group.
- **Remove this action** removes all attacks of the given group from the sequential attack. It is available until one of them is rolled.

**Manyshot** isn't an attack of its own: it shares the first attack's row and is rolled with it, on the same card.

An action with an area asks you to place it on its first roll, and later rolls use the same area. If you cancel the placement, nothing is rolled or spent, and the attack stays current. Targets stay selected until the sequence ends, even with the system's **Clear Targets After Attack** on.

The tracker will auto-close when all attacks are resolved or cancelled.

### Attack Routines

<img src="assets/attack-routines.png" alt="Two attack routines at the top of the combat tab" width="790">

A routine is a saved set of attacks that starts as one sequence. Routines get their own category at the top of the combat tab.

When the actor sheet is in **Edit** mode, clicking the **+** on the category header creates a new routine. 

Dragging items in the combat tab into a routine adds them to it. Dragging items within a routine re-orders them.

Right-clicking a routine allows you to give it a description, choose an icon, assign it to quick actions, and toggle quick roll for the entire routine. Left-clicking a routine collapses or expands the routine. Clicking the die button for a routine uses it.

**Presets.** The sliders icon on an attack within a routine opens its attack dialog. You can choose options and confirm them in this window, and these options will be saved as defaults whenever this routine is used. If an attack has a preset configured, the icon is highlighted. Per-attack ammunition cannot be set in this way, and script calls do not run when editing a preset.

**Using a routine.** With **quick roll** ticked, every attack uses its saved action and preset with no dialogs. Otherwise every dialog appears as normal, with any configured presets selected.

**Quickbar** (on by default) shows the routine with the actor's quick actions. Dragging a routine onto the hotbar creates a macro to use it like any other attack.

### Script calls

The system's own **Use** scripts run once per action, on its first roll, and **Post-Use** scripts run once, when the sequence ends. Footnotes a Use script adds show on every card of that action, and anything it stores on `shared` is still present for all of that action's rolls. A script that sets `shared.reject = true` ends the sequence.

### API

For macros and modules that start sequences or react to attacks made in one, see [API.md](API.md).

## Compatibility

- **Minimum Foundry Version**: 14
- **Verified Version**: 14.371
- **Required Dependencies**:
  - **libWrapper** (https://github.com/ruipin/fvtt-lib-wrapper)
  - **Pathfinder 1e** system v12 or later
