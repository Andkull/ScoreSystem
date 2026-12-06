// jsdom has no matchMedia. This installs one a test can flip while a
// component is mounted. Listeners live in plain Sets, not vi.fn: the Vitest
// config resets mock implementations before every test.

type Listener = (event: MediaQueryListEvent) => void;

export function installMatchMedia(initial: Record<string, boolean> = {}) {
  const state = new Map<string, boolean>(Object.entries(initial));
  const listeners = new Map<string, Set<Listener>>();

  function listenersFor(query: string) {
    let set = listeners.get(query);
    if (!set) {
      set = new Set();
      listeners.set(query, set);
    }
    return set;
  }

  function matchMedia(query: string): MediaQueryList {
    const add = (listener: Listener) => listenersFor(query).add(listener);
    const remove = (listener: Listener) => listenersFor(query).delete(listener);
    // Only what the app reads; the rest of MediaQueryList isn't modelled,
    // which is why this partial fake needs the cast below.
    return {
      get matches() {
        return state.get(query) ?? false;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: Listener) => add(listener),
      removeEventListener: (_type: string, listener: Listener) => remove(listener),
      addListener: add,
      removeListener: remove,
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  }

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  });

  return {
    // Changes the answer and tells whoever is listening, as a browser does.
    set(query: string, matches: boolean) {
      state.set(query, matches);
      for (const listener of listenersFor(query)) {
        listener({ matches, media: query } as MediaQueryListEvent);
      }
    },
    listenerCount(query: string) {
      return listenersFor(query).size;
    },
  };
}

// Back to jsdom's default: no matchMedia at all.
export function removeMatchMedia() {
  Reflect.deleteProperty(window, 'matchMedia');
}
