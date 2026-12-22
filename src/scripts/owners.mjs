/* Who a sequence belongs to, and which sequences are open. */

export const MODULE_ID = "pf1-sequential-attacks";
export const SETTING_MODE = "sequentialMode";

/**
 * Item types that never become part of a sequence: consumables and class features are rarely
 * used in a full attack.
 *
 * @param {Item} item
 * @returns {boolean}
 */
export function canJoinSequence(item) {
  if (item?.type === "consumable") return false;
  return !(item?.type === "feat" && item?.subType === "classFeat");
}

/**
 * @param {Actor|null} actor
 * @returns {TokenDocument|Actor|null} The token for an unlinked actor, the actor otherwise.
 */
export function ownerOfActor(actor) {
  if (!actor) return null;
  return actor.isToken ? actor.token : actor;
}

/**
 * The document a sequence belongs to: the token for an unlinked token, so tokens sharing one
 * prototype keep separate sequences, and the actor otherwise.
 *
 * @param {pf1.components.ActionUse} actionUse
 * @returns {TokenDocument|Actor|Item}
 */
export function sequenceOwner(actionUse) {
  return ownerOfActor(actionUse.actor) ?? actionUse.item;
}

/** Open trackers, keyed by owner uuid. */
export const openTrackers = new Map();

/**
 * The owner's open tracker, or null. A tracker that has settled but not yet finished closing
 * counts as closed, so nothing joins a sequence that is already over.
 *
 * @param {TokenDocument|Actor|Item} owner
 */
export function openTrackerFor(owner) {
  const tracker = openTrackers.get(owner.uuid);
  return tracker && !tracker._resolved ? tracker : null;
}
