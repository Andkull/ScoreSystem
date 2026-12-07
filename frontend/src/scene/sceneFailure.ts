// A scene that failed (its chunk, a throw while drawing, a lost context)
// stays off until the page is reloaded. Kept here, outside any component:
// the board remounts when the account or the step changes, and a new mount
// must not try, fail and log all over again.
let failed = false;

export const sceneFailure = {
  get failed() {
    return failed;
  },
  mark() {
    failed = true;
  },
  resetForTests() {
    failed = false;
  },
};
