/**
 * An Escape that only left edit mode must not also deselect the node. The block marks the native event as
 * consumed (event identity, so there is no timing or propagation order to get wrong) and the window-level
 * shortcut handler skips it.
 */
const consumed = new WeakSet<Event>();
export const consumeEscape = (e: Event) => { consumed.add(e); };
export const escapeConsumed = (e: Event) => consumed.has(e);
