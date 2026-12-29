import {bindingLabel,normalizeBinding} from './bindings';

export const TRIGGERS = ['hold', 'press', 'not-pressed', 'automatic'] as const;
export type Trigger = typeof TRIGGERS[number];
// Automatic is for Travel Path only: a state machine would leave every state immediately.
export type StateTrigger = Exclude<Trigger, 'automatic'>;
export const STATE_TRIGGERS = ['hold', 'press', 'not-pressed'] as const satisfies readonly StateTrigger[];
export const TRIGGER_OPTIONS: [Trigger, string][] = [['hold', 'Hold'], ['press', 'Press'], ['not-pressed', 'Not Pressed'], ['automatic', 'Automatic']];
export const STATE_TRIGGER_OPTIONS = TRIGGER_OPTIONS.filter(([value]) => value !== 'automatic');

// Automatic transitions keep their saved key so switching back restores it, but it has no effect.
export const activeBinding = (edge: {trigger: Trigger; key: string}) => edge.trigger === 'automatic' ? undefined : normalizeBinding(edge.key);
export const transitionInputLabel = (edge: {trigger: Trigger; key: string}) => edge.trigger === 'automatic' ? 'Automatic' : bindingLabel(edge.key);

// Not Pressed is continuously eligible while released, including at startup.
export function triggerActive(trigger: Trigger, binding: string, held: ReadonlySet<string>, pressed: ReadonlySet<string>): boolean {
    if (trigger === 'automatic') return true;
    const key = normalizeBinding(binding);
    if (!key) return false;
    switch (trigger) {
        case 'hold': return held.has(key);
        case 'press': return pressed.has(key);
        case 'not-pressed': return !held.has(key);
        default: return false;
    }
}
