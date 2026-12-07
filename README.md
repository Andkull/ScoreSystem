# ScoreSystem

[![CI](https://github.com/Andkull/ScoreSystem/actions/workflows/test.yml/badge.svg)](https://github.com/Andkull/ScoreSystem/actions/workflows/test.yml)

An on-chain daily guessing game. Players register, guess a number once per cooldown (`COOLDOWN_TIME`, currently 24 hours) to earn points, build a win streak, send points to other members, and redeem 50 points for an exclusive T-shirt. The rules live in a Solidity smart contract; a React frontend lets you play the whole game from the browser with MetaMask, on a split-flap departure board.

![A game on the board: pick a number, lock it in, reveal, and the flaps spin to the result](docs/demo.gif)

## Features

- **Daily game in two steps** – pick 1, 2 or 3 and lock it in (a hidden commit), then reveal it in a later block; a correct guess earns the contract's `WIN_REWARD` (currently 10 points). The flaps spin to the drawn number. A live countdown shows when you can play again.
- **Win streaks** – each won game adds one, kept on-chain; a gap of more than two cooldowns resets it.
- **Point transfers** – send points to any registered member, with the address, membership and balance checked as you type.
- **Rewards** – a progress bar tracks your way to 50 points, then redeem them for a T-shirt (one per address).
- **Admin panel** – shown only to the contract admin, for awarding members up to 50 points at a time (repeat grants are allowed).
- **Readable errors** – the contract reverts with custom errors, which the UI turns into plain messages ("You can play again in 3h 12m", "You need 50 points but have 40"), along with wallet rejections and wrong-network errors.
- **Live updates** – points sent by someone else, or a grant from the owner, appear without a reload.
- **A 3D board where it runs well** – on capable hardware the board is drawn as real flap units in WebGL, loaded only after the page is usable. Phones get a lighter version; reduced motion and forced colours get the plain board, which is complete on its own.

![The board after a won game, with points, streak and the reward card below](docs/screenshot.png)

## Tech stack

| Layer | Tools |
|---|---|
| Smart contract | Solidity 0.8.28, Foundry (Forge, Anvil, Cast), OpenZeppelin `Ownable2Step` |
| Frontend | React 19, TypeScript, Vite, viem, TanStack Query, three.js (React Three Fiber) |
| Wallet | MetaMask (any EIP-1193 wallet) |
| Tests | Forge unit and fuzz tests; Vitest + Testing Library |
| CI | GitHub Actions on every push: `forge fmt`, build and tests; ABI drift check; frontend lint (incl. a stylesheet checker), tests, Anvil build and bundle-size budget |

## Project structure

```
contracts/                 Foundry project
  src/ScoreSystem.sol      The game contract
  test/ScoreSystem.t.sol   Unit and fuzz tests (access control, commit–reveal, streaks, cooldown with time warps)
  script/Deploy.s.sol      Deploy script; writes deployments/<chainId>.json
frontend/                  React app
  src/blockchain/          viem clients, generated ABI, contract calls, commit secrets, error formatting
  src/hooks/               Wallet, player data, transactions, live updates, contract config
  src/components/          The board, onboarding steps and one folder per card (game, transfer, reward, admin)
  src/scene/               The lazy-loaded 3D board
  src/styles/              Design tokens and one stylesheet per component
  scripts/                 ABI sync, stylesheet checker, bundle budget
docs/                      README media, design direction and performance budget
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

   On a fresh Anvil node this deploys to `0x5FbDB2315678afecb367f032d93F642f64180aa3`, the address the frontend uses by default. The sender (Anvil account #0) becomes the owner (admin). The script also writes the address and deploy block to `contracts/deployments/31337.json` (see [contracts/README.md](contracts/README.md#deployment-file)). If the node isn't fresh, the address differs: put it in `frontend/.env.local` as `VITE_CONTRACT_ADDRESS` (copy `frontend/.env.example`; see [frontend/README.md](frontend/README.md#pointing-at-a-different-deployment)).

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

**After changing the contract**, regenerate the frontend's ABI (`src/blockchain/abi.ts` is generated, and CI fails if it drifts):

```bash
(cd contracts && forge build)
(cd frontend && npm run sync-abi)
```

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
- **A game is two transactions (commit–reveal).** "Lock in guess" sends `commit(hash)`, where the hash is `keccak256(abi.encode(guess, salt, player))` with a fresh 32-byte random salt; that hides the guess and starts the cooldown. "Reveal guess" sends `reveal(guess, salt)` in a later block, and the contract draws the number from the commit block's hash, the salt and the player (see [contracts/README.md](contracts/README.md#-commitreveal)). The salt and guess are saved in the browser's localStorage before the commit is sent and deleted once the reveal is mined, so a reload or a closed tab between the two steps can still reveal.
- **Game results** are read from the `GamePlayed` event in the reveal's receipt.
- **The admin panel** is shown when the connected account matches `owner()`. The contract enforces `onlyOwner` regardless, and caps each grant at `MAX_ADMIN_GRANT` (50). Ownership moves in two steps (`transferOwnership`, then `acceptOwnership` by the new owner) and can't be renounced; the new owner sees the panel after a page reload.

## Limitations

- **Randomness is fair against players, not against block producers.** The winning number comes from the hash of the block that holds the commit, which a player can't know when the guess is committed. A producer without the player's salt can't aim for an outcome, but a player who produces their own commit block, or colludes with whoever does (a builder, a sequencer), can choose that hash and win every time. On local Anvil any player with RPC access can do the same with their own salt, using `evm_snapshot`/`evm_revert` and `evm_setNextBlockTimestamp`. The game assumes a local Anvil chain; there is no Sepolia deployment in v2. On some L2s (Arbitrum, for example) `block.number` and `blockhash` don't have L1 semantics, so the reveal window and the draw would need re-checking there. Acceptable for a points game on a local chain; anything of real value would use a verifiable randomness source such as Chainlink VRF, which was left out to keep the local demo free of subscriptions and LINK.
- **An unrevealed commit is a loss.** A commit has to be revealed within 256 blocks (the reach of `blockhash`), and the salt has to be kept until then. If it isn't revealed, it earns nothing, and the next commit records it as a loss (`CommitForfeited`). Losing the salt therefore costs that day's game, nothing more.
- **One T-shirt per address, not per person.** Registering is free and open to any address, and points move freely between members, so one person can play from several addresses and pool the points into one. Each address still gets one T-shirt. The owner's grants are capped per call, not in total. Fine for points with no value; a real prize would need identity or allowlisted registration.
- **Local by default.** The frontend targets Anvil (chain 31337) in dev unless `VITE_CHAIN_ID`, `VITE_RPC_URL` and `VITE_CONTRACT_ADDRESS` say otherwise (see [frontend/README.md](frontend/README.md#pointing-at-a-different-deployment)).
- **Live updates cover players, not settings.** While a wallet is connected the page watches the contract's events and re-reads any player on screen that an event names, so points sent by someone else appear within a poll (1 s on Anvil, viem's 4 s elsewhere). Events missed while the node was unreachable are caught up by a re-read every 30 s, which also shows an outage as a failed read. Game settings, including who the owner is, are still read once and change on screen only after a reload.
