import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

// Keyboard focus across a step change. When a step's action (Connect,
// Switch) had focus as the step went away, its button is gone and focus
// would drop to the page: the next step's heading takes it instead. Not when
// focus was elsewhere or nowhere, e.g. the user switched networks from the
// wallet itself.
//
// The flag lives above the account-keyed page body (App), because a
// successful connect remounts that whole subtree.
export const StepFocusContext = createContext<RefObject<boolean>>({ current: false });

// For the action that goes away. A layout cleanup of the component that
// unmounts runs while its button is still in the document, so it can still
// see whether it had focus.
export function useHandoffSource(actionRef: RefObject<HTMLElement | null>) {
  const flagRef = useContext(StepFocusContext);
  useLayoutEffect(() => {
    const action = actionRef.current;
    return () => {
      if (action && action === document.activeElement) flagRef.current = true;
    };
  }, [actionRef, flagRef]);
}

// For the heading that takes over. `ready` is false for a step with nothing
// to say yet (loading): the hand-off waits for the step after it. `step`
// re-runs the check when the step changes under a heading that stays.
export function useHandoffTarget(
  headingRef: RefObject<HTMLElement | null>,
  step: string,
  ready = true,
) {
  const flagRef = useContext(StepFocusContext);
  useLayoutEffect(() => {
    if (!ready || !flagRef.current) return;
    flagRef.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) headingRef.current?.focus();
  }, [headingRef, flagRef, step, ready]);
}
