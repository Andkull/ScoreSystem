# ScoreSystem Smart Contract

A decentralized guessing game built with Solidity and the [Foundry](https://book.getfoundry.sh/) development framework. This project was built to demonstrate core smart contract mechanics including state management, access control, time-based restrictions (cooldowns), and comprehensive unit testing.

## 🎮 Features

- **User Registration:** Players must register before interacting with the game.
- **Daily Guessing Game:** Players guess a number between 1 and 3 in two steps, commit then reveal, so the result can't be predicted. A correct guess earns `WIN_REWARD` (10) points. A strict `COOLDOWN_TIME` (24-hour) cooldown, counted from the commit, prevents spam.
- **Streaks:** Each player has a `currentStreak` of won games and a `bestStreak`. Playing on time keeps the streak; a long gap resets it.
- **Point Economy:** Players can securely transfer their earned points to other registered members.
- **Rewards Store:** Players who accumulate 50 points can redeem them for a virtual T-Shirt.
- **Admin Controls:** The deployer becomes the owner (OpenZeppelin `Ownable2Step`) and can grant up to `MAX_ADMIN_GRANT` (50) points per call. Ownership is handed over in two steps (`transferOwnership`, then `acceptOwnership`) and can't be renounced.

## 📖 Read API

The game's numbers are public constants, so clients read them instead of hardcoding them: `WIN_REWARD` (10), `COOLDOWN_TIME` (1 day), `REVEAL_WINDOW` (256 blocks), `STREAK_WINDOW` (2 days), `TSHIRT_COST` (50) and `MAX_ADMIN_GRANT` (50).

- `getPlayerData(address) returns (PlayerView)` – a named struct. It never reverts; an unregistered address returns all zero/false fields. `PlayerView` is separate from the storage struct, so storage can change without changing this API.

  | Field | Meaning |
  | --- | --- |
  | `score`, `registered`, `wonTshirt` | As before. |
  | `lastPlayed` | Unix time of the last `commit` (a play starts at its commit), `0` if never played. |
  | `nextPlayAt` | Same as `nextPlayAt(address)`. |
  | `commitHash`, `commitBlock` | The pending commit, both `0` when none is pending. |
  | `revealDeadlineBlock` | Last block in which the pending commit can be revealed (`commitBlock + 256`), `0` when none. |
  | `commitExpired` | A commit is pending and its window has closed: it is a loss, cleared by the next `commit`. |
  | `currentStreak` | Won games in the current streak; already `0` once the streak has lapsed, before the next commit stores the reset. |
  | `bestStreak` | Longest streak so far. |
  | `streakDeadline` | Last unix second at which a commit keeps the streak (`lastPlayed + STREAK_WINDOW`), `0` if never played. |

  `commitExpired` depends on `block.number` and `currentStreak` on `block.timestamp`; every other field is stored state.
- `nextPlayAt(address) returns (uint256)` – the earliest unix time at which the player passes the cooldown: `commit` is allowed exactly when `block.timestamp >= nextPlayAt`. The cooldown starts at the commit, not the reveal. It is `0` for a player who has never played, and also for an unregistered address (registration is a separate check: `commit` reverts with `NotRegistered`). It depends only on stored state, so once the cooldown has passed it is a timestamp in the past until the next commit; clients can cache it and count down locally.
- `commitHashOf(guess, salt, player) returns (bytes32)` – the hash `commit` expects (pure; see below).

## 🎲 Commit–reveal

A game takes two transactions:

1. **`commit(bytes32 hash)`** locks in a hidden guess and starts the cooldown. Emits `Committed(player, commitHash, commitBlock)`. A zero hash reverts with `ZeroCommit` (0 means "no commit").
2. **`reveal(uint256 guess, bytes32 salt)`** from the block after the commit up to 256 blocks after it. The contract checks the hash, then draws the winning number from the hash of the commit block, which didn't exist when the guess was committed:

   ```solidity
   correct = uint256(keccak256(abi.encode(blockhash(commitBlock), salt, player))) % 3 + 1;
   ```

   Emits `GamePlayed(player, won, guessedNumber, correctNumber)`, plus `StreakUpdated` when a win grows the streak. Only revealed games emit `GamePlayed`, so counting those logs undercounts losses: an abandoned commit shows up only as `CommitForfeited` on the next commit, or not at all if the player stops.

**The hash** is `keccak256(abi.encode(uint256 guess, bytes32 salt, address player))`: standard ABI encoding, not `encodePacked`, so every field is a full 32-byte word and there is no packing ambiguity. In viem:

```ts
const hash = keccak256(encodeAbiParameters(
  [{ type: "uint256" }, { type: "bytes32" }, { type: "address" }],
  [guess, salt, player],
));
```

Use a fresh random 32-byte salt for every game and keep it until the reveal. A guessable salt (a counter, a word) gives the guess away: with only three possible guesses, anyone can hash each one against the commit. Golden vector (checked in `test_CommitHashGoldenVector`): guess `2`, salt `0x00…01` (`bytes32(uint256(1))`), player `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` gives `0xf545719bd851c898b8ddbcf3d4e83b6c65e24dbd7ea7e00b0e540817cf321eb7`.

**Reveal errors:** `NoPendingCommit`, `RevealTooEarly(firstRevealBlock)` (same block as the commit), `RevealWindowClosed(lastRevealBlock)` (more than 256 blocks later), `CommitMismatch` (wrong guess or salt, or someone else's preimage: the player is part of the hash), `InvalidGuess(guess)` (a committed guess outside 1–3), `BlockhashUnavailable` (a defensive guard: unreachable on Ethereum L1, where `blockhash` covers exactly the reveal window).

**Unrevealed commits are losses.** A commit that is never revealed earns nothing. The next `commit` (allowed once the cooldown has passed) records it with `CommitForfeited(player, commitBlock)`, whether its window has closed or not: on Anvil a day can pass in a few blocks, so this keeps a player with a lost salt from being locked out, and forfeiting is never better than revealing. `getPlayerData(...).commitExpired` shows an expired commit before that happens.

**Gas.** At reveal time the commit block's hash is fixed, so a simulation takes the same path as the mined transaction. But wallets estimate gas at the latest block, which can fail where the pending block (where the transaction will mine) is fine: a reveal sent right after its commit still reverts `RevealTooEarly` there, and on an idle chain a commit can still hit `CooldownActive` because the latest block's timestamp is older than the cooldown's end. The frontend therefore simulates both at the pending block and sends them with fixed gas limits. `reveal`: 150,000; measured on Anvil, a first win (the costliest path) is estimated at 109,919 gas at the pending block and uses 100,319 after refunds, a loss about 31,000. `commit`: 130,000; measured with `forge test --isolate --gas-report`, a player's first commit (three storage slots set from zero) is the costliest at 92,949 gas, against 80,877 for a commit after a reveal that also resets the streak and 48,242 for one that forfeits an unrevealed commit and resets the streak.

## 🔥 Streaks

A streak counts days **won**, and the gap is measured between commits:

- A win adds 1 to `currentStreak` (and raises `bestStreak` if it passes it). A loss, including an unrevealed commit, leaves it unchanged.
- A win revealed after the streak deadline (`lastPlayed + STREAK_WINDOW`) still earns its points but doesn't add to the lapsed streak, so `StreakUpdated` never reports a value `getPlayerData` wouldn't show. Only an idle chain such as Anvil can get there: on a real chain the 256-block reveal window closes long before.
- If more than `STREAK_WINDOW` (two cooldowns, 2 days) passes between two commits, the streak resets to 0 at the second commit (`StreakUpdated(player, 0, bestStreak)`), before that game's result applies. A commit exactly `STREAK_WINDOW` after the previous one keeps the streak.
- An unrevealed commit is still a play on time: it keeps the streak alive for the next one.
- `StreakUpdated(player, currentStreak, bestStreak)` is emitted whenever either value changes.

> **Note on randomness:** a player can't predict the result, but it is not fair against a player who controls the commit block. The result is drawn from the commit block's hash together with the player's secret salt. A block producer (or builder or sequencer) who doesn't know the salt can't aim for an outcome. A player who produces the commit block, or colludes with whoever does, can choose that block's hash knowing their salt and so win every time, not just bias it by withholding a block. On local Anvil any player with RPC access can do the same with their own salt (`evm_snapshot`/`evm_revert`, `evm_setNextBlockTimestamp`). The contract assumes local Anvil; there is no Sepolia deployment in v2. On some L2s (Arbitrum, for example) `block.number` and `blockhash` don't have L1 semantics, so re-check the window and the draw before deploying to one. Fine for a points game on a local chain; anything of real value should use a verifiable randomness source such as Chainlink VRF.

## 🛠️ Prerequisites

You will need to have [Foundry](https://book.getfoundry.sh/getting-started/installation) installed on your machine.

## 🚀 Quick Start

1. Install Dependencies

Make sure you have the standard Foundry testing libraries installed:
```shell
forge install
```

2. Build the Project

Compile the smart contracts to ensure everything is structurally sound:
```shell
forge build
```

3. Run Tests

The project includes a robust test suite testing access controls, point transfers, commit–reveal (block rolls and controlled block hashes), streaks, and time-manipulation for the 24-hour cooldown logic. Run the tests via:
```shell
forge test
```
To see a detailed trace of the tests (including gas usage and specific function calls), run:
```shell
forge test -vvv
```

4. Local Deployment & Testing

To interact with the contract locally, you can start Foundry's local Ethereum node:
```shell
anvil
```
Once Anvil is running, deploy the contract with the included script. Anvil's accounts are unlocked, so no private key is needed; the sender becomes the contract owner:
```shell
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
```
On a fresh Anvil node this deploys to `0x5FbDB2315678afecb367f032d93F642f64180aa3`, the address the frontend uses by default. Restarting Anvil wipes the chain, so redeploy after every restart.

The script never holds keys: pass the sender on the command line (`--unlocked --sender` on Anvil, `--account <keystore>` elsewhere).

### Handing over ownership

The owner (the admin in the UI) can't renounce, only hand over, in two steps. Until the new address accepts, the current owner keeps full control and can replace the nominee, or cancel by nominating `address(0)`. On Anvil, moving ownership from account #0 to account #1:

```shell
GAME=0x5FbDB2315678afecb367f032d93F642f64180aa3
cast send $GAME "transferOwnership(address)" 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 --unlocked --from 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
cast call $GAME "pendingOwner()(address)"   # must print the address you meant to nominate
cast send $GAME "acceptOwnership()" --unlocked --from 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
cast call $GAME "owner()(address)"
```

Before the nominee accepts, check that `pendingOwner()` prints exactly the address you meant to nominate. If it doesn't, nominate again or cancel: an address nobody controls can never accept, so the transfer just stays pending until you replace it. After accepting, `owner()` should print the new address. The new owner sees the admin panel after reloading the app.

Elsewhere, use `--account <keystore>` instead of `--unlocked --from`. **On any deployment other than a local Anvil node, the owner must be a hardware wallet or a multisig**, never a hot deployer key: the owner can mint points without limit (see below), so the key's custody is the real control.

`renounceOwnership` is declared `view` because it always reverts. ABI-driven tools may list it as a read, but `cast send` and wallets still send a transaction, which reverts with `RenounceDisabled`.

`MAX_ADMIN_GRANT` (50) caps a single grant to catch typos; it doesn't limit the owner's total issuance, since grants can be repeated. A per-period limit was skipped for the local-only v2; revisit it before any public deployment.

### Deployment file

After a broadcast the script writes `deployments/<chainId>.json` (Anvil: `deployments/31337.json`):

```json
{
  "address": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  "chainId": 31337,
  "deployBlock": 0
}
```

- `deployBlock` is the block the script ran against. The deploy transaction is mined at or after it, so use it as the starting block when querying the contract's events.
- A dry run (no `--broadcast`) writes `deployments/<chainId>-dry-run.json` instead, so a simulated address never replaces a real one.
- `foundry.toml` grants the scripts read-write access to `deployments/` only.
- The JSON files are git-ignored and only the folder is committed: they describe one machine's node, and an Anvil restart makes them stale. Copy the address into the frontend's `VITE_CONTRACT_ADDRESS` (see `frontend/README.md`).

### Frontend ABI

The frontend's ABI (`frontend/src/blockchain/abi.ts`) is generated from this project's build output. After changing the contract, run `forge build` here, then `npm run sync-abi` in `frontend/`, and commit the regenerated file. The frontend's typecheck then fails wherever it is out of date with the contract.
You can also connect tools like Remix IDE to your local node to manually interact with the contract's functions, or use Foundry's built-in cast CLI.