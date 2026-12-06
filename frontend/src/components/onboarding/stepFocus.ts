import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';

// Keyboard focus across a step change. When a step's action (Connect,
// Switch) had focus as the step went away, its button is gone and focus
// would drop to the page: the next step's heading takes it instead. Not when
// focus was elsewhere or nowhere, e.g. the user switched networks from the
// wallet itself.
//
// The flag lives above the account-keyed page body (App), because a
// successful connect remounts that whole subtree.
export const StepFocusContext = createContext<RefObject<boolean>>({ current: false });

// The flag itself, for the component that provides the context. A hand-off
// can wait (through the read of the player's record, which may fail and sit
// there for minutes): it is given up as soon as the user presses a key or
// clicks, so a heading that turns up later doesn't pull them back. Not on
// `focusin`: that also fires when the tab gets focus back from the wallet's
// own window. The press that starts a step's action comes before the action
// goes away, so it never clears the hand-off it leads to.
export function useStepFocusFlag(): RefObject<boolean> {
  const flagRef = useRef(false);
  useEffect(() => {
    const giveUp = () => {
      flagRef.current = false;
    };
    document.addEventListener('pointerdown', giveUp, true);
    document.addEventListener('keydown', giveUp, true);
    return () => {
      document.removeEventListener('pointerdown', giveUp, true);
      document.removeEventListener('keydown', giveUp, true);
    };
  }, []);
  return flagRef;
}

// For the action that goes away. A layout cleanup of the component that
// unmounts runs while its button is still in the document, so it can still
// see whether it had focus.
export function useHandoffSource(actionRef: RefObject<HTMLElement | null>) {
  const flagRef = useContext(StepFocusContext);
  // This component's own cleanup raised the flag.
  const raised = useRef(false);
  useLayoutEffect(() => {
    // The effect running again after its cleanup means the action didn't go
    // away (StrictMode's mount-time pass in development, with an autofocused
    // action): take the hand-off back.
    if (raised.current) {
      raised.current = false;
      flagRef.current = false;
    }
    const action = actionRef.current;
    return () => {
      if (action && action === document.activeElement) {
        flagRef.current = true;
        raised.current = true;
      }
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
