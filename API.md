# PF1 Sequential Attacks: API

For macros and modules that start sequences, or that react to attacks made in one.

```js
const api = game.modules.get("pf1-sequential-attacks")?.api;
```

- [Starting a sequence](#starting-a-sequence)
- [Using a saved routine](#using-a-saved-routine)
- [Reacting to attacks](#reacting-to-attacks)
- [Where an attack sits in its sequence](#where-an-attack-sits-in-its-sequence)
- [Keeping data between attacks](#keeping-data-between-attacks)

## Starting a sequence

`startSequence(subject, entries, options)` starts several of one attacker's actions as a single
sequence. If the attacker already has a tracker open, the entries join it.

```js
const { result, dropped } = await api.startSequence(
  token,
  [{ item: clawId, action: actionId }, biteItem],
  { skipDialog: false }
);
```

| Argument | Notes |
|---|---|
| `subject` | The attacker: a Token, TokenDocument, Actor, or uuid. Throws if none is found. |
| `entries` | Items, as documents, ids on the attacker, or uuids. To set more than the item, use an object (below). |
| `options.skipDialog` | `true` quick-rolls every entry. Default `false`. |

An entry given as an object takes:

| Field | Notes |
|---|---|
| `item` | The item, in any of the forms above. |
| `action` | Optional action id. |
| `presets` | Optional attack dialog options, keyed by action id: `{ [actionId]: { powerAttack: true, attackBonus: "2" } }`. The names are those of the system's own config. |

Entries are used one after another through the normal `item.use()`, each with its own attack dialog
unless `skipDialog` is set. The tracker opens once all of them have been tried.

The promise settles when the sequence ends:

- `result` is `"completed"`, `"cancelled"`, or `"empty"` if nothing joined.
- `dropped` lists each entry that was left out, as `{ entry, reason }`.

| `reason` | Why |
|---|---|
| `"notFound"` | No such item. |
| `"owner"` | The item belongs to another actor. |
| `"type"` | The item has no actions, or is a consumable or class feature. |
| `"requirements"` | The system refused the use, for example for lack of charges. |
| `"rejected"` | A script set `shared.reject`. |
| `"cancelled"` | The user closed the dialog. The only reason that shows no warning. |
| `"outside"` | Another module handled the use itself, so it may have rolled and been paid for. |
| `"error"` | The use threw an error, which is in the console. |

## Using a saved routine

```js
await api.useRoutine(routineId, { subject: token });
```

| Option | Notes |
|---|---|
| `subject` | A Token, TokenDocument, or Actor. Without one, the selected tokens are searched, then `actorId`. |
| `actorId` | Id of an actor to fall back on. |
| `shift` | `true` inverts the routine's Quick roll. Read from the keyboard when left out. |

Returns what `startSequence` returns, or `null` if the routine wasn't found or is empty. Dragging a
routine to the hotbar makes a macro with its id filled in.

## Reacting to attacks

Each roll of a sequence is an ordinary use of the action with only that attack selected. The system's
own hooks fire for every card, `pf1.action.finished` included, and `shared.attacks` holds just that
card's attacks.

To do something once per action instead, skip those rolls and listen for the end of the sequence:

```js
Hooks.on("pf1.action.finished", (actionUse) => {
  if (actionUse.shared.useOptions.sequentialAttacks?.step) return; // one roll of a sequence
  /* ... */
});
Hooks.on("pf1SequentialAttacks.blockResolved", (actionUse, message) => { /* ... */ });
```

`blockResolved` fires when the sequence ends, once for each action that rolled at least one attack,
after its Post-Use scripts. It passes that action's **last** roll and its card. `message` is `null` if
the card was hidden.

The use whose dialog opened the sequence is cancelled once its options are known. Its `item.use()`
settles when the sequence ends, with the last roll or `undefined`.

## Where an attack sits in its sequence

While an attack resolves, `shared.sequentialAttack` holds:

| Field | Notes |
|---|---|
| `index`, `total` | The attack's place within its own action, from 0, and how many that action has. |
| `isFirst`, `isLast` | Whether this is the action's first roll, and whether it reaches its last attack. |
| `blockIndex`, `blockCount` | The action's place in the sequence, from 0, and how many actions there are. |
| `isFirstInSequence` | `true` only for the first roll of the whole sequence. |
| `batch`, `count` | Only with Roll All Remaining: `true`, and how many attacks the card holds. |

## Keeping data between attacks

What a module puts on `shared` before the attacks are rolled is kept from one roll to the next.
`shared.rollData` is built fresh for each, so set it on `pf1.action.init`, which fires every time.
