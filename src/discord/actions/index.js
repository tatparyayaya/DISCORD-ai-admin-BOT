import { serverActions } from './serverActions.js';
import { channelActions } from './channelActions.js';
import { roleActions } from './roleActions.js';
import { memberActions } from './memberActions.js';
import { voiceActions } from './voiceActions.js';
import { messageActions } from './messageActions.js';

/**
 * Central extensible registry of all Discord administrative actions.
 */
export class ActionRegistry {
  /**
   * @param {Array<object>} [actions]
   */
  constructor(actions) {
    /** @type {Map<string, object>} */
    this.actions = new Map();
    const list = actions || [
      ...serverActions,
      ...channelActions,
      ...roleActions,
      ...memberActions,
      ...voiceActions,
      ...messageActions,
    ];
    for (const action of list) {
      this.register(action);
    }
  }

  /**
   * Registers a new Discord action handler.
   * @param {object} action
   */
  register(action) {
    if (!action?.name || typeof action.execute !== 'function') {
      throw new Error('Action definition must include a name and execute() function.');
    }
    this.actions.set(action.name, action);
  }

  /**
   * Looks up an action by name.
   * @param {string} name
   * @returns {object | undefined}
   */
  get(name) {
    return this.actions.get(name);
  }

  /**
   * Returns all registered actions.
   * @returns {Array<object>}
   */
  list() {
    return Array.from(this.actions.values());
  }
}
