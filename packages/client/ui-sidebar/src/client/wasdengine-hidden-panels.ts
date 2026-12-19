/** WASD Engine: the global panels the left sidebar does not offer. */

/**
 * Panel ids that the sidebar shows neither as rows nor in its More menu: Automation tasks (`schedules`, from
 * `@deepseek-ai/dsh-client-ui-schedule`), Code review (`forge-review`, from the forge bundle), and IM bots (`im-bots`,
 * from the IM bundle's `@deepseek-ai/dsh-client-ui-im-connector`). Their main panels stay registered, and no other
 * control selects them.
 */
export const WASDENGINE_HIDDEN_PANELS: readonly string[] = ['schedules', 'forge-review', 'im-bots']
