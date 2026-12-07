# ScoreSystem

[![CI](https://github.com/Andkull/ScoreSystem/actions/workflows/test.yml/badge.svg)](https://github.com/Andkull/ScoreSystem/actions/workflows/test.yml)

An on-chain daily guessing game. Players register, guess a number once per cooldown (`COOLDOWN_TIME`, currently 24 hours) to earn points, send points to other members, and redeem 50 points for an exclusive T-shirt. The rules live in a Solidity smart contract; a React frontend lets you play the whole game from the browser with MetaMask.

![ScoreSystem frontend connected to a local chain](docs/screenshot.png)

## Features

- **Daily game** – guess a number from 1 to 3; a correct guess earns the contract's `WIN_REWARD` (currently 10 points). A live countdown shows when you can play again.
- **Point transfers** – send points to any registered member, with the address, membership and balance checked as you type.
- **Rewards** – a progress bar tracks your way to 50 points, then redeem them for a T-shirt (one per address).
- **Admin panel** – shown only to the contract admin, for awarding members up to 50 points at a time (repeat grants are allowed).
- **Readable errors** – the contract reverts with custom errors, which the UI turns into plain messages ("You can play again in 3h 12m", "You need 50 points but have 40"), along with wallet rejections and wrong-network errors.

## Tech stack

| Layer | Tools |
|---|---|
| Smart contract | Solidity 0.8.28, Foundry (Forge, Anvil, Cast) |
| Frontend | React 19, TypeScript, Vite, viem |
| Wallet | MetaMask (any EIP-1193 wallet) |
| CI | GitHub Actions: `forge fmt`, build and tests on every push |

## Project structure

```
contracts/                 Foundry project
  src/ScoreSystem.sol      The game contract
  test/ScoreSystem.t.sol   Unit tests (access control, transfers, cooldown with time warps)
  script/Deploy.s.sol      Deploy script
frontend/                  React app
  src/blockchain/          viem clients, ABI, contract calls, error formatting
  src/hooks/               Wallet, player data, transactions, contract config
  src/components/          One component per card (game, transfer, reward, admin)
docs/                      README assets
```

## Run it locally

**Prerequisites:** [Foundry](https://book.getfoundry.sh/getting-started/installation), Node.js 20.19+ or 22.12+, and the MetaMask browser extension.

1. **Start a local chain** in its own terminal:

   ```bash
   anvil
   ```

   Anvil prints ten funded test accounts with their private keys. Keep the terminal open.

2. **Deploy the contract** in a second terminal:

   ```bash
   cd contracts
   forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
   ```

   On a fresh Anvil node this deploys to `0x5FbDB2315678afecb367f032d93F642f64180aa3`, the address the frontend uses by default. The sender (Anvil account #0) becomes the owner (admin). The script also writes the address and deploy block to `contracts/deployments/31337.json` (see [contracts/README.md](contracts/README.md#deployment-file)).

3. **Start the frontend:**

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

   Open http://localhost:5173.

4. **Set up MetaMask:**
   - Add a network with RPC URL `http://127.0.0.1:8545` and chain ID `31337`.
   - Import one or more Anvil accounts using the private keys from step 1. Account #0 sees the admin panel.

> Anvil's keys are public test keys. Never send real funds to them or use them on a real network.

Restarting Anvil wipes the chain, so redeploy (step 2) afterwards. If MetaMask then reports nonce errors, clear its activity data for the account (Settings → Advanced → Clear activity tab data).

## Testing

From the repository root:

```bash
(cd contracts && forge test -vvv)                  # contract unit tests
(cd frontend && npm test)                          # frontend unit and component tests (Vitest)
(cd frontend && npm run lint && npm run build:local)     # lint, typecheck and production build for Anvil
```

## How it works

- **Reads** go through a viem public client straight to the node, so the page can show the T-shirt cost, win reward and cooldown before a wallet connects. Every game number comes from the contract (`WIN_REWARD`, `COOLDOWN_TIME`, `TSHIRT_COST`, `MAX_ADMIN_GRANT`); player data comes from `getPlayerData` as a named struct, including `nextPlayAt`, so the countdown needs no cooldown math in the browser.
- **Writes** follow one flow in `src/blockchain/contractFunctions.ts`: simulate the call first so a revert comes back with the contract's reason before the wallet prompts, send it through the wallet, wait for the receipt, then refresh the player's data. Buttons stay in a pending state until that refresh lands, so they never re-enable against stale data.
- **Game results** are read from the `GamePlayed` event in the transaction receipt.
- **A game is two transactions (commit–reveal).** `commit(hash)` locks in a hidden guess and starts the cooldown; `reveal(guess, salt)` in a later block resolves it (see [contracts/README.md](contracts/README.md#-commitreveal)). The contract side is done; the frontend's play flow is temporarily disabled until #18 wires up commit and reveal.
- **The admin panel** is shown when the connected account matches `owner()`. The contract enforces `onlyOwner` regardless, and caps each grant at `MAX_ADMIN_GRANT` (50). Ownership moves in two steps (`transferOwnership`, then `acceptOwnership` by the new owner) and can't be renounced; the new owner sees the panel after a page reload.

## Limitations

- **Randomness is fair against players, not against block producers.** The winning number comes from the hash of the block that holds the commit, which a player can't know when the guess is committed. A producer without the player's salt can't aim for an outcome, but a player who produces their own commit block, or colludes with whoever does (a builder, a sequencer), can choose that hash and win every time. On local Anvil any player with RPC access can do the same with their own salt, using `evm_snapshot`/`evm_revert` and `evm_setNextBlockTimestamp`. The game assumes a local Anvil chain; there is no Sepolia deployment in v2. On some L2s (Arbitrum, for example) `block.number` and `blockhash` don't have L1 semantics, so the reveal window and the draw would need re-checking there. Acceptable for a points game on a local chain; anything of real value would use a verifiable randomness source such as Chainlink VRF, which was left out to keep the local demo free of subscriptions and LINK.
- **An unrevealed commit is a loss.** A commit has to be revealed within 256 blocks (the reach of `blockhash`), and the salt has to be kept until then. If it isn't revealed, it earns nothing, and the next commit records it as a loss (`CommitForfeited`). Losing the salt therefore costs that day's game, nothing more.
- **One T-shirt per address, not per person.** Registering is free and open to any address, and points move freely between members, so one person can play from several addresses and pool the points into one. Each address still gets one T-shirt. The owner's grants are capped per call, not in total. Fine for points with no value; a real prize would need identity or allowlisted registration.
- **Local by default.** The frontend targets Anvil (chain 31337) in dev unless `VITE_CHAIN_ID`, `VITE_RPC_URL` and `VITE_CONTRACT_ADDRESS` say otherwise (see [frontend/README.md](frontend/README.md#pointing-at-a-different-deployment)).
- **Live updates cover players, not settings.** While a wallet is connected the page watches the contract's events and re-reads any player on screen that an event names, so points sent by someone else appear within a poll (1 s on Anvil, viem's 4 s elsewhere). Events missed while the node was unreachable are caught up by a re-read every 30 s, which also shows an outage as a failed read. Game settings, including who the owner is, are still read once and change on screen only after a reload.
