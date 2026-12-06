# ScoreSystem Smart Contract

A decentralized guessing game built with Solidity and the [Foundry](https://book.getfoundry.sh/) development framework. This project was built to demonstrate core smart contract mechanics including state management, access control, time-based restrictions (cooldowns), and comprehensive unit testing.

## 🎮 Features

- **User Registration:** Players must register before interacting with the game.
- **Daily Guessing Game:** Players guess a number between 1 and 3. A correct guess earns `WIN_REWARD` (10) points. Includes a strict `COOLDOWN_TIME` (24-hour) cooldown preventing spam.
- **Point Economy:** Players can securely transfer their earned points to other registered members.
- **Rewards Store:** Players who accumulate 50 points can redeem them for a virtual T-Shirt.
- **Admin Controls:** The deployer becomes the owner (OpenZeppelin `Ownable2Step`) and can grant up to `MAX_ADMIN_GRANT` (50) points per call. Ownership is handed over in two steps (`transferOwnership`, then `acceptOwnership`) and can't be renounced.

## 📖 Read API

The game's numbers are public constants, so clients read them instead of hardcoding them: `WIN_REWARD` (10), `COOLDOWN_TIME` (1 day), `TSHIRT_COST` (50) and `MAX_ADMIN_GRANT` (50).

- `getPlayerData(address) returns (PlayerView)` – a named struct `{ score, registered, wonTshirt, lastPlayed, nextPlayAt }`. It never reverts; an unregistered address returns all zero/false fields. `PlayerView` is separate from the storage struct, so storage can change without changing this API.
- `nextPlayAt(address) returns (uint256)` – the earliest unix time at which the player passes the cooldown: `playGame` is allowed by the cooldown exactly when `block.timestamp >= nextPlayAt`. It is `0` for a player who has never played, and also for an unregistered address (registration is a separate check: `playGame` reverts with `NotRegistered`). It depends only on stored state, so once the cooldown has passed it is a timestamp in the past until the next play; clients can cache it and count down locally.

> **Note on Randomness:** For simplicity and local demonstration purposes, this project uses `block.timestamp` alongside `msg.sender` to generate pseudo-random numbers. In a mainnet production environment, a verifiable randomness oracle (such as Chainlink VRF) would be implemented to prevent validator manipulation.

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

The project includes a robust test suite testing access controls, point transfers, and time-manipulation for the 24-hour cooldown logic. Run the tests via:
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