import { pad, size, toHex, type Address, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appSecretScope,
  commitHashOf,
  findCommitSecret,
  forgetCommitSecret,
  newSalt,
  pruneOlderThan,
  saveCommitSecret,
  secretsStorageKey,
  type SecretScope,
} from './commitSecrets';
import { getErrorMessage, UserFacingError } from './errors';

const DEPLOYER: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ACCOUNT: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const CONTRACT: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

const SCOPE: SecretScope = { chainId: 31337, contract: CONTRACT, account: ACCOUNT };

const SALT_A: Hex = `0x${'11'.repeat(32)}`;
const SALT_B: Hex = `0x${'22'.repeat(32)}`;
const SALT_C: Hex = `0x${'33'.repeat(32)}`;

const STORAGE_REFUSED =
  "Your browser didn't let this site save your guess, so nothing was sent. Allow site data for this page and try again.";

function save(guess: bigint, salt: Hex, now = 1_000, scope = SCOPE): Hex {
  const hash = commitHashOf(guess, salt, scope.account);
  saveCommitSecret(scope, hash, { guess, salt }, localStorage, now);
  return hash;
}

// The secret when found, else undefined: most tests only care about that.
function secretOf(...args: Parameters<typeof findCommitSecret>) {
  const lookup = findCommitSecret(...args);
  return lookup.status === 'found' ? lookup.secret : undefined;
}

function stored(scope = SCOPE): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(secretsStorageKey(scope)) ?? '{}');
}

describe('commitHashOf', () => {
  // Pinned from the contract: commitHashOf(2, bytes32(uint256(12345)), deployer)
  // run on Anvil. If this breaks, commits made here could never be revealed.
  it("matches the contract's commitHashOf", () => {
    const salt = pad(toHex(12345n), { size: 32 });
    expect(commitHashOf(2n, salt, DEPLOYER)).toBe(
      '0x2af368b1e22ec510cc17d41b329ebf20d319b7aa305ca3c0d7cdc938840d2929',
    );
  });

  it('binds the hash to the player', () => {
    expect(commitHashOf(2n, SALT_A, ACCOUNT)).not.toBe(commitHashOf(2n, SALT_A, OTHER));
  });
});

describe('newSalt', () => {
  it('is 32 random bytes, different each time', () => {
    const a = newSalt();
    const b = newSalt();
    expect(size(a)).toBe(32);
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe('secretsStorageKey', () => {
  it('scopes by chain, contract and account, in lower case', () => {
    expect(secretsStorageKey(SCOPE)).toBe(
      `scoresystem:commits:v1:31337:${CONTRACT.toLowerCase()}:${ACCOUNT.toLowerCase()}`,
    );
  });
});

describe('appSecretScope', () => {
  it("uses the app's chain and contract", () => {
    const scope = appSecretScope(ACCOUNT);
    expect(scope.account).toBe(ACCOUNT);
    expect(typeof scope.chainId).toBe('number');
    expect(scope.contract).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

describe('saving and finding a commit secret', () => {
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    error.mockRestore();
  });

  it('finds what was saved', () => {
    const hash = save(2n, SALT_A);
    expect(findCommitSecret(SCOPE, hash, localStorage)).toEqual({
      status: 'found',
      secret: { guess: 2n, salt: SALT_A },
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('finds it whatever the letter case of the hash', () => {
    const hash = save(3n, SALT_A);
    expect(secretOf(SCOPE, hash.toUpperCase().replace('0X', '0x') as Hex, localStorage)).toEqual({
      guess: 3n,
      salt: SALT_A,
    });
  });

  it('uses localStorage by default', () => {
    const hash = commitHashOf(1n, SALT_A, ACCOUNT);
    saveCommitSecret(SCOPE, hash, { guess: 1n, salt: SALT_A });
    expect(secretOf(SCOPE, hash)).toEqual({ guess: 1n, salt: SALT_A });
    expect(localStorage.getItem(secretsStorageKey(SCOPE))).not.toBeNull();
  });

  it('finds nothing for a hash it never saved', () => {
    save(2n, SALT_A);
    expect(findCommitSecret(SCOPE, commitHashOf(1n, SALT_B, ACCOUNT), localStorage)).toEqual({
      status: 'missing',
    });
  });

  it('keeps other accounts, contracts and chains apart', () => {
    const hash = save(2n, SALT_A);
    for (const scope of [
      { ...SCOPE, account: OTHER },
      { ...SCOPE, contract: OTHER },
      { ...SCOPE, chainId: 11155111 },
    ]) {
      expect(secretOf(scope, hash, localStorage)).toBeUndefined();
    }
  });

  it('keeps several commits, saved in strict order', () => {
    const first = save(1n, SALT_A, 5_000);
    // Same millisecond, or a clock that went back: still ordered.
    const second = save(2n, SALT_B, 5_000);
    const third = save(3n, SALT_C, 4_000);
    const entries = stored() as Record<string, { savedAt: number }>;
    expect(entries[first]!.savedAt).toBe(5_000);
    expect(entries[second]!.savedAt).toBe(5_001);
    expect(entries[third]!.savedAt).toBe(5_002);
  });

  describe("when the browser won't store it", () => {
    function expectRefused(run: () => void) {
      let thrown: unknown;
      try {
        run();
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(UserFacingError);
      expect(getErrorMessage(thrown)).toBe(STORAGE_REFUSED);
    }

    it('throws when there is no storage', () => {
      const hash = commitHashOf(2n, SALT_A, ACCOUNT);
      expectRefused(() => saveCommitSecret(SCOPE, hash, { guess: 2n, salt: SALT_A }, null));
    });

    it('throws when writing fails (quota, private mode)', () => {
      const storage = {
        getItem: () => null,
        setItem: () => {
          throw new DOMException('full', 'QuotaExceededError');
        },
        removeItem: () => {},
      };
      const hash = commitHashOf(2n, SALT_A, ACCOUNT);
      expectRefused(() => saveCommitSecret(SCOPE, hash, { guess: 2n, salt: SALT_A }, storage));
    });

    it("throws when what was written doesn't read back", () => {
      // A storage that accepts writes and forgets them.
      const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
      const hash = commitHashOf(2n, SALT_A, ACCOUNT);
      expectRefused(() => saveCommitSecret(SCOPE, hash, { guess: 2n, salt: SALT_A }, storage));
    });

    it('throws when reading storage is refused (SecurityError)', () => {
      const storage = {
        getItem: () => {
          throw new DOMException('denied', 'SecurityError');
        },
        setItem: () => {},
        removeItem: () => {},
      };
      const hash = commitHashOf(2n, SALT_A, ACCOUNT);
      expectRefused(() => saveCommitSecret(SCOPE, hash, { guess: 2n, salt: SALT_A }, storage));
    });
  });

  // Saved but never readable back would send a commit that can't be revealed.
  it.each([
    ['a guess out of range', 4n, SALT_A, undefined],
    ['a salt that is not 32 bytes', 2n, '0x1234' as Hex, commitHashOf(2n, SALT_A, ACCOUNT)],
    ['a hash of another secret', 2n, SALT_A, commitHashOf(3n, SALT_A, ACCOUNT)],
  ])('refuses %s, saving nothing', (_label, guess, salt, hash) => {
    const target = hash ?? commitHashOf(guess, salt, ACCOUNT);
    expect(() =>
      saveCommitSecret(SCOPE, target, { guess, salt }, localStorage, 1),
    ).toThrow();
    expect(localStorage.getItem(secretsStorageKey(SCOPE))).toBeNull();
  });

  it('keeps a copy of unreadable data before saving over it', () => {
    const key = secretsStorageKey(SCOPE);
    localStorage.setItem(key, '{not json');
    const hash = save(2n, SALT_A);
    expect(localStorage.getItem(`${key}:corrupt`)).toBe('{not json');
    expect(secretOf(SCOPE, hash, localStorage)).toEqual({ guess: 2n, salt: SALT_A });
  });

  it("doesn't copy data that is readable", () => {
    save(1n, SALT_A);
    save(2n, SALT_B);
    expect(localStorage.getItem(`${secretsStorageKey(SCOPE)}:corrupt`)).toBeNull();
  });

  it('ignores stored data over 64 KiB, and says so', () => {
    const key = secretsStorageKey(SCOPE);
    const hash = commitHashOf(2n, SALT_A, ACCOUNT);
    const huge = JSON.stringify({
      [hash]: { guess: 2, salt: SALT_A, savedAt: 1 },
      padding: 'x'.repeat(64 * 1024),
    });
    localStorage.setItem(key, huge);
    expect(findCommitSecret(SCOPE, hash, localStorage)).toEqual({ status: 'missing' });
    expect(error).toHaveBeenCalledOnce();

    // Saving treats it as empty.
    const fresh = save(3n, SALT_B);
    expect(Object.keys(stored())).toEqual([fresh]);
  });

  // Only the error's name: V8's JSON.parse message can quote the input,
  // which holds salts.
  it("logs a parse failure without the stored text", () => {
    localStorage.setItem(secretsStorageKey(SCOPE), `{"${SALT_A}": oops`);
    findCommitSecret(SCOPE, commitHashOf(2n, SALT_A, ACCOUNT), localStorage);
    expect(error).toHaveBeenCalledOnce();
    const args = error.mock.calls[0]!;
    expect(args).toContain('SyntaxError');
    expect(args.some((arg: unknown) => arg instanceof Error)).toBe(false);
    expect(JSON.stringify(args)).not.toContain(SALT_A.slice(2, 20));
  });

  it("doesn't log storage blocked by the browser", () => {
    const storage = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(findCommitSecret(SCOPE, commitHashOf(2n, SALT_A, ACCOUNT), storage)).toEqual({
      status: 'unavailable',
    });
    expect(error).not.toHaveBeenCalled();
  });

  // Anything else is a bug, not the browser's setting: logged, once.
  it('logs an unexpected read failure once, still as unavailable', () => {
    const bug = new TypeError('broken');
    const storage = {
      getItem: () => {
        throw bug;
      },
      setItem: () => {},
      removeItem: () => {},
    };
    const hash = commitHashOf(2n, SALT_A, ACCOUNT);
    expect(findCommitSecret(SCOPE, hash, storage)).toEqual({ status: 'unavailable' });
    expect(findCommitSecret(SCOPE, hash, storage)).toEqual({ status: 'unavailable' });
    expect(error).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith(expect.any(String), bug);
  });

  it('reads corrupt data as no commits, and says so once', () => {
    localStorage.setItem(secretsStorageKey(SCOPE), '{not json');
    expect(secretOf(SCOPE, commitHashOf(2n, SALT_A, ACCOUNT), localStorage)).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });

  it('drops a malformed entry and keeps the good ones', () => {
    const good = save(2n, SALT_A);
    const entries = stored();
    const badHash = commitHashOf(1n, SALT_B, ACCOUNT);
    entries[badHash] = { guess: 7, salt: SALT_B, savedAt: 1 };
    entries['0x1234'] = { guess: 1, salt: SALT_B, savedAt: 1 };
    entries[commitHashOf(1n, SALT_C, ACCOUNT)] = { guess: 1, salt: '0x12', savedAt: 1 };
    localStorage.setItem(secretsStorageKey(SCOPE), JSON.stringify(entries));

    expect(secretOf(SCOPE, good, localStorage)).toEqual({ guess: 2n, salt: SALT_A });
    // One log per read, however many entries it dropped.
    expect(error).toHaveBeenCalledOnce();
    expect(secretOf(SCOPE, badHash, localStorage)).toBeUndefined();
  });

  it("doesn't return an entry whose guess or salt no longer gives its hash", () => {
    const hash = save(2n, SALT_A);
    const entries = stored() as Record<string, { guess: number }>;
    entries[hash]!.guess = 3;
    localStorage.setItem(secretsStorageKey(SCOPE), JSON.stringify(entries));
    expect(findCommitSecret(SCOPE, hash, localStorage)).toEqual({ status: 'missing' });
    // Not a normal "missing": something changed the stored data.
    expect(error).toHaveBeenCalledOnce();
  });

  it("returns nothing, without throwing, when storage can't be read", () => {
    const storage = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    // Not "missing": the secret may well be there, once the browser allows it.
    expect(findCommitSecret(SCOPE, commitHashOf(2n, SALT_A, ACCOUNT), storage)).toEqual({
      status: 'unavailable',
    });
    expect(findCommitSecret(SCOPE, commitHashOf(2n, SALT_A, ACCOUNT), null)).toEqual({
      status: 'unavailable',
    });
  });
});

describe('forgetting commit secrets', () => {
  it('forgets only the given hash', () => {
    const a = save(1n, SALT_A, 1);
    const b = save(2n, SALT_B, 2);
    forgetCommitSecret(SCOPE, a.toUpperCase().replace('0X', '0x') as Hex, localStorage);
    expect(secretOf(SCOPE, a, localStorage)).toBeUndefined();
    expect(secretOf(SCOPE, b, localStorage)).toEqual({ guess: 2n, salt: SALT_B });
  });

  it('removes the key once nothing is left', () => {
    const a = save(1n, SALT_A);
    forgetCommitSecret(SCOPE, a, localStorage);
    expect(localStorage.getItem(secretsStorageKey(SCOPE))).toBeNull();
  });

  it('prunes entries saved before the one on chain, keeping it and newer ones', () => {
    const older = save(1n, SALT_A, 1);
    const onChain = save(2n, SALT_B, 2);
    const newer = save(3n, SALT_C, 3);
    pruneOlderThan(SCOPE, onChain, localStorage);
    expect(secretOf(SCOPE, older, localStorage)).toBeUndefined();
    expect(secretOf(SCOPE, onChain, localStorage)).toBeDefined();
    expect(secretOf(SCOPE, newer, localStorage)).toBeDefined();
  });

  it("prunes nothing when the on-chain hash isn't stored here, or is zero", () => {
    const a = save(1n, SALT_A, 1);
    const b = save(2n, SALT_B, 2);
    pruneOlderThan(SCOPE, commitHashOf(3n, SALT_C, ACCOUNT), localStorage);
    pruneOlderThan(SCOPE, `0x${'00'.repeat(32)}`, localStorage);
    expect(secretOf(SCOPE, a, localStorage)).toBeDefined();
    expect(secretOf(SCOPE, b, localStorage)).toBeDefined();
  });

  it("never throws when storage fails (the write it follows already went through)", () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hash = save(1n, SALT_A);
    const storage = {
      getItem: (key: string) => localStorage.getItem(key),
      setItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      removeItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    };
    expect(() => forgetCommitSecret(SCOPE, hash, storage)).not.toThrow();
    expect(() => pruneOlderThan(SCOPE, hash, storage)).not.toThrow();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
