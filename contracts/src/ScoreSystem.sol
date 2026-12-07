// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title ScoreSystem
/// @notice A daily guess-the-number game (1, 2 or 3) with points, transfers and a T-shirt to redeem.
/// @dev A game is played in two steps (commit–reveal, #2): `commit` locks in a hidden guess and starts
/// the cooldown; `reveal` resolves it in a later block from the commit block's hash, which a player
/// cannot know when the guess is committed. A player who produces the commit block, or colludes with its
/// producer, can choose that hash knowing their own salt and so pick the outcome; a producer without the
/// salt can't target one (see `reveal` and README Limitations). Assumed chain: local Anvil. Streaks (#37)
/// count won games and reset after a long gap between plays.
contract ScoreSystem is Ownable2Step {
    /// @dev Storage layout. Unpacked by design: packing it (#7) was dropped for v2 as a breaking change
    /// with little gain for a demo. `PlayerView` keeps the read API stable either way.
    struct Player {
        uint256 score;
        bool registered;
        bool wonTshirt;
        uint256 lastPlayed;
        bytes32 commitHash;
        uint256 commitBlock;
        uint256 currentStreak;
        uint256 bestStreak;
    }

    /// @notice A player as `getPlayerData` returns it. Decoupled from the storage struct `Player`,
    /// so storage can be repacked or extended without changing this read API.
    /// @param score Current points.
    /// @param registered Whether the address has registered.
    /// @param wonTshirt Whether the player has already bought their T-shirt.
    /// @param lastPlayed Unix seconds of the last `commit` (a play starts at its commit), or 0 if never played.
    /// @param nextPlayAt Same value as `nextPlayAt(user)`.
    /// @param commitHash The pending commit's hash, or 0 if none is pending.
    /// @param commitBlock The block of the pending commit, or 0 if none is pending. `commitBlock != 0` is
    /// the signal that a commit is pending (whether its window is still open or not, see `commitExpired`).
    /// @param revealDeadlineBlock The last block in which the pending commit can be revealed, or 0 if none.
    /// @param commitExpired True if a commit is pending and its reveal window has closed: it counts as a
    /// loss and is cleared by the next `commit`. The one field that depends on `block.number`.
    /// @param currentStreak Won games in the current streak; 0 if the streak has lapsed
    /// (`block.timestamp > streakDeadline`), even before the next commit stores the reset.
    /// @param bestStreak The longest streak so far.
    /// @param streakDeadline The last unix second at which a commit keeps the streak alive, or 0 if never played.
    struct PlayerView {
        uint256 score;
        bool registered;
        bool wonTshirt;
        uint256 lastPlayed;
        uint256 nextPlayAt;
        bytes32 commitHash;
        uint256 commitBlock;
        uint256 revealDeadlineBlock;
        bool commitExpired;
        uint256 currentStreak;
        uint256 bestStreak;
        uint256 streakDeadline;
    }

    /// @notice Points `buyTshirt` spends on the caller's one T-shirt.
    uint256 public constant TSHIRT_COST = 50;
    /// @notice The most points the owner can grant in one `adminGivePoints` call (one T-shirt's worth).
    /// @dev A guard against typos and against a grant so large that later `+=` overflows; it does not
    /// limit the owner's total issuance (repeat calls are allowed). A stolen owner key is covered by
    /// Ownable2Step and key handling, not by this cap.
    uint256 public constant MAX_ADMIN_GRANT = TSHIRT_COST;
    /// @notice Time between two commits. It starts at the commit, not at the reveal.
    uint256 public constant COOLDOWN_TIME = 1 days;
    /// @notice Points a correct guess earns.
    uint256 public constant WIN_REWARD = 10;
    /// @notice Blocks after the commit block in which `reveal` works: commit block + 1 to commit block + 256,
    /// exactly the blocks in which `blockhash(commitBlock)` is available.
    uint256 public constant REVEAL_WINDOW = 256;
    /// @notice The longest gap between two commits that keeps a streak alive (two cooldown periods).
    /// A gap of exactly this length keeps it; one second more resets it.
    uint256 public constant STREAK_WINDOW = 2 * COOLDOWN_TIME;

    mapping(address => Player) private players;

    /// @notice An address registered as a player.
    /// @param member The new player.
    event MemberRegistered(address indexed member);
    /// @notice A hidden guess was committed in `commitBlock`; the cooldown starts now.
    /// @param player The player who committed.
    /// @param commitHash The committed hash, see `commitHashOf`.
    /// @param commitBlock The block the commit landed in; its hash, with the salt and the player, seeds the draw.
    event Committed(address indexed player, bytes32 commitHash, uint256 commitBlock);
    /// @notice A committed guess was revealed and resolved.
    /// @dev Only revealed games emit this, so counting `GamePlayed` logs undercounts losses (#18): an
    /// abandoned commit is a loss that shows up only as `CommitForfeited` on the next commit, or never
    /// if the player stops playing.
    /// @param player The player who revealed.
    /// @param won Whether the guess matched the drawn number (and WIN_REWARD was added).
    /// @param guessedNumber The revealed guess, 1, 2 or 3.
    /// @param correctNumber The drawn number, 1, 2 or 3.
    event GamePlayed(address indexed player, bool won, uint256 guessedNumber, uint256 correctNumber);
    /// @notice The unrevealed commit from `commitBlock` was resolved as a loss by a newer commit
    /// (its reveal window had closed, or the player committed again after the cooldown).
    /// @param player The player whose commit was forfeited.
    /// @param commitBlock The block of the forfeited commit.
    event CommitForfeited(address indexed player, uint256 commitBlock);
    /// @notice The player's streak changed: a win revealed by the streak deadline added one, or a gap of
    /// more than STREAK_WINDOW reset it.
    /// @param player The player whose streak changed.
    /// @param currentStreak The streak after the change (0 after a reset).
    /// @param bestStreak The longest streak so far.
    event StreakUpdated(address indexed player, uint256 currentStreak, uint256 bestStreak);
    /// @notice A player sent points to another player.
    /// @param from The sender.
    /// @param to The receiver.
    /// @param amount Points sent.
    event PointsTransferred(address indexed from, address indexed to, uint256 amount);
    /// @notice A player spent TSHIRT_COST points on their T-shirt.
    /// @param member The player who claimed it.
    event TshirtWon(address indexed member);
    /// @notice The owner granted points to a player.
    /// @param to The receiving player.
    /// @param amount Points granted (at most MAX_ADMIN_GRANT).
    event PointsDistributed(address indexed to, uint256 amount);

    /// @notice The caller has not registered.
    error NotRegistered();
    /// @notice The caller is already registered.
    error AlreadyRegistered();
    /// @notice The revealed guess is not 1, 2 or 3 (it matched the commit, so that commit can only expire).
    /// @param guess The revealed guess.
    error InvalidGuess(uint256 guess);
    /// @notice The caller committed less than COOLDOWN_TIME ago and can commit again at `nextPlayAt` (unix seconds).
    /// @param nextPlayAt The earliest unix time of the next allowed commit.
    error CooldownActive(uint256 nextPlayAt);
    /// @notice The caller has no commit to reveal.
    error NoPendingCommit();
    /// @notice Reveal is only possible from block `firstRevealBlock` (the block after the commit).
    /// @param firstRevealBlock The first block in which the reveal works.
    error RevealTooEarly(uint256 firstRevealBlock);
    /// @notice The reveal window closed after block `lastRevealBlock`; the commit counts as a loss.
    /// @param lastRevealBlock The last block in which the reveal was allowed.
    error RevealWindowClosed(uint256 lastRevealBlock);
    /// @notice The guess and salt do not hash to the caller's commit.
    error CommitMismatch();
    /// @notice The commit block's hash is unavailable, so there is nothing fair to draw from.
    /// @dev A defensive guard: unreachable on Ethereum L1, where `blockhash` covers exactly the reveal
    /// window. Kept for chains whose `blockhash` differs (some L2s) and for test overrides.
    error BlockhashUnavailable();
    /// @notice The commit hash is zero, the value that means "no commit".
    error ZeroCommit();
    /// @notice The receiving address `to` has not registered.
    /// @param to The unregistered receiver.
    error ReceiverNotMember(address to);
    /// @notice The caller has `have` points but the action needs `need`.
    /// @param have The caller's points.
    /// @param need The points the action needs.
    error InsufficientPoints(uint256 have, uint256 need);
    /// @notice The caller already has a T-shirt.
    error TshirtAlreadyClaimed();
    /// @notice The amount is zero.
    error ZeroAmount();
    /// @notice The caller tried to transfer points to themselves.
    error SelfTransfer();
    /// @notice The grant `amount` is above the per-call cap `max` (MAX_ADMIN_GRANT).
    /// @param amount The requested grant.
    /// @param max The per-call cap, MAX_ADMIN_GRANT.
    error GrantTooLarge(uint256 amount, uint256 max);
    /// @notice Renouncing ownership is disabled: the game must always have an owner.
    error RenounceDisabled();

    /// @notice Deploys the game with the deployer as its owner.
    constructor() Ownable(msg.sender) {}

    /// @dev Reverts with `NotRegistered` unless the caller has registered.
    modifier onlyMember() {
        if (!players[msg.sender].registered) revert NotRegistered();
        _;
    }

    /// @notice Registers the caller as a player with 0 points.
    function register() external {
        if (players[msg.sender].registered) revert AlreadyRegistered();

        players[msg.sender].registered = true;
        players[msg.sender].score = 0;
        players[msg.sender].wonTshirt = false;
        players[msg.sender].lastPlayed = 0;

        emit MemberRegistered(msg.sender);
    }

    /// @notice Step 1 of a game: lock in a hidden guess and start the cooldown.
    /// @dev Allowed exactly when `block.timestamp >= nextPlayAt(msg.sender)`. A still-unrevealed earlier
    /// commit is resolved as a loss first (`CommitForfeited`); forfeiting is never better than revealing.
    /// If more than STREAK_WINDOW has passed since the previous commit, the streak resets here
    /// (`StreakUpdated`). Reveal with `reveal(guess, salt)` in a later block, within REVEAL_WINDOW blocks.
    /// @param commitHash `keccak256(abi.encode(uint256 guess, bytes32 salt, address player))`, see `commitHashOf`.
    /// The salt must be 32 random bytes: with a guessable salt anyone can try the three guesses against
    /// the hash and read the guess before the reveal. Must not be zero (`ZeroCommit`).
    function commit(bytes32 commitHash) external onlyMember {
        if (commitHash == bytes32(0)) revert ZeroCommit();
        Player storage p = players[msg.sender];
        uint256 last = p.lastPlayed;
        uint256 next = _nextPlayAt(last);
        if (block.timestamp < next) revert CooldownActive(next);

        uint256 previousCommitBlock = p.commitBlock;
        if (previousCommitBlock != 0) emit CommitForfeited(msg.sender, previousCommitBlock);

        if (last != 0 && block.timestamp - last > STREAK_WINDOW && p.currentStreak != 0) {
            p.currentStreak = 0;
            emit StreakUpdated(msg.sender, 0, p.bestStreak);
        }

        p.lastPlayed = block.timestamp;
        p.commitHash = commitHash;
        p.commitBlock = block.number;

        emit Committed(msg.sender, commitHash, block.number);
    }

    /// @notice Step 2 of a game: reveal the committed guess and resolve it.
    /// @dev Works from the block after the commit up to REVEAL_WINDOW blocks after it. The winning number is
    /// `keccak256(abi.encode(blockhash(commitBlock), salt, player)) % 3 + 1`: the commit block's hash does
    /// not exist when the guess is committed. A win adds WIN_REWARD, and one to the streak if revealed by
    /// the streak deadline (`lastPlayed + STREAK_WINDOW`; a later reveal is only possible on an idle chain
    /// such as Anvil). A loss changes neither. Emits `GamePlayed`, and `StreakUpdated` when the streak grows.
    /// @param guess The committed guess, 1, 2 or 3.
    /// @param salt The secret salt used in the commit hash.
    function reveal(uint256 guess, bytes32 salt) external onlyMember {
        Player storage p = players[msg.sender];
        uint256 commitBlock = p.commitBlock;
        if (commitBlock == 0) revert NoPendingCommit();
        if (block.number <= commitBlock) revert RevealTooEarly(commitBlock + 1);
        if (block.number > commitBlock + REVEAL_WINDOW) revert RevealWindowClosed(commitBlock + REVEAL_WINDOW);
        if (commitHashOf(guess, salt, msg.sender) != p.commitHash) revert CommitMismatch();
        if (guess < 1 || guess > 3) revert InvalidGuess(guess);
        bytes32 seed = blockhash(commitBlock);
        if (seed == bytes32(0)) revert BlockhashUnavailable();

        // Not fair against a player who controls the commit block: the result also depends on the salt,
        // which only the player knows, so a producer (or builder or sequencer) without it can't target an
        // outcome, but a player who produces the commit block or colludes with its producer can choose its
        // hash and win every time. On local Anvil any player with RPC access can do the same with their own
        // salt (evm_snapshot/evm_revert, evm_setNextBlockTimestamp). Assumed chain: local Anvil.
        // `blockhash` and `block.number` don't have L1 semantics on some L2s (e.g. Arbitrum), so re-check
        // the window and the draw before deploying to one. Use VRF for anything of real value; see README
        // Limitations.
        uint256 result = (uint256(keccak256(abi.encode(seed, salt, msg.sender))) % 3) + 1;
        bool won = guess == result;

        p.commitHash = bytes32(0);
        p.commitBlock = 0;
        bool streakGrew = won && block.timestamp <= p.lastPlayed + STREAK_WINDOW;
        uint256 streak;
        uint256 best;
        if (won) p.score += WIN_REWARD;
        if (streakGrew) {
            streak = p.currentStreak + 1;
            best = p.bestStreak;
            p.currentStreak = streak;
            if (streak > best) {
                best = streak;
                p.bestStreak = best;
            }
        }

        emit GamePlayed(msg.sender, won, guess, result);
        if (streakGrew) emit StreakUpdated(msg.sender, streak, best);
    }

    /// @notice Sends `amount` of the caller's points to another registered player.
    /// @param to The receiving player.
    /// @param amount Points to send; must be non-zero and at most the caller's score.
    function transferPoints(address to, uint256 amount) external onlyMember {
        if (amount == 0) revert ZeroAmount();
        if (to == msg.sender) revert SelfTransfer();
        if (!players[to].registered) revert ReceiverNotMember(to);
        uint256 score = players[msg.sender].score;
        if (score < amount) revert InsufficientPoints(score, amount);

        players[msg.sender].score -= amount;
        players[to].score += amount;

        emit PointsTransferred(msg.sender, to, amount);
    }

    /// @notice Spends TSHIRT_COST points on the caller's one T-shirt.
    function buyTshirt() external onlyMember {
        if (players[msg.sender].wonTshirt) revert TshirtAlreadyClaimed();
        uint256 score = players[msg.sender].score;
        if (score < TSHIRT_COST) revert InsufficientPoints(score, TSHIRT_COST);

        players[msg.sender].score -= TSHIRT_COST;
        players[msg.sender].wonTshirt = true;

        emit TshirtWon(msg.sender);
    }

    /// @notice Owner only: grants up to MAX_ADMIN_GRANT points to a registered player.
    /// @param to The receiving player.
    /// @param amount Points to grant, 1 to MAX_ADMIN_GRANT.
    function adminGivePoints(address to, uint256 amount) external onlyOwner {
        if (amount == 0) revert ZeroAmount();
        if (amount > MAX_ADMIN_GRANT) revert GrantTooLarge(amount, MAX_ADMIN_GRANT);
        if (!players[to].registered) revert ReceiverNotMember(to);
        players[to].score += amount;
        emit PointsDistributed(to, amount);
    }

    /// @notice Always reverts with `RenounceDisabled` for the owner (non-owners get `OwnableUnauthorizedAccount`).
    /// @dev Hand control over with `transferOwnership` + `acceptOwnership` instead.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @notice The hash `commit` expects: `keccak256(abi.encode(guess, salt, player))` with types
    /// (uint256, bytes32, address). Standard ABI encoding (not packed), so viem's
    /// `keccak256(encodeAbiParameters(...))` with the same types reproduces it exactly.
    /// @dev Binding the player stops anyone from copying another player's commit or reveal.
    /// @param guess The guess, 1, 2 or 3.
    /// @param salt A secret, random 32-byte value (not a counter or a word): with a guessable salt, anyone
    /// can hash the three possible guesses and read yours from the commit. Keep it until the reveal.
    /// @param player The address that will commit and reveal.
    /// @return The commit hash.
    function commitHashOf(uint256 guess, bytes32 salt, address player) public pure returns (bytes32) {
        return keccak256(abi.encode(guess, salt, player));
    }

    /// @notice Everything the app shows about a player, as one named struct.
    /// @dev Never reverts: an unregistered address returns all zero/false fields. `commitExpired` depends on
    /// `block.number` and `currentStreak` on `block.timestamp`; every other field is stored state.
    /// @param user The address to look up.
    /// @return view_ The player's fields, plus derived values so clients need no cooldown or window math.
    function getPlayerData(address user) external view returns (PlayerView memory view_) {
        Player storage p = players[user];
        uint256 commitBlock = p.commitBlock;
        uint256 revealDeadline = commitBlock == 0 ? 0 : commitBlock + REVEAL_WINDOW;
        uint256 streakDeadline = p.lastPlayed == 0 ? 0 : p.lastPlayed + STREAK_WINDOW;
        view_ = PlayerView({
            score: p.score,
            registered: p.registered,
            wonTshirt: p.wonTshirt,
            lastPlayed: p.lastPlayed,
            nextPlayAt: _nextPlayAt(p.lastPlayed),
            commitHash: p.commitHash,
            commitBlock: commitBlock,
            revealDeadlineBlock: revealDeadline,
            commitExpired: commitBlock != 0 && block.number > revealDeadline,
            currentStreak: streakDeadline != 0 && block.timestamp > streakDeadline ? 0 : p.currentStreak,
            bestStreak: p.bestStreak,
            streakDeadline: streakDeadline
        });
    }

    /// @notice The earliest unix time (seconds) at which `user` passes `commit`'s cooldown check:
    /// the cooldown allows a commit exactly when `block.timestamp >= nextPlayAt(user)`.
    /// @dev The cooldown starts at the commit, not the reveal. Depends only on stored state, never on
    /// `block.timestamp`, so clients can cache it and count down locally. Returns 0 (no cooldown pending)
    /// when the player has never played, and also for an unregistered address; registration is a separate
    /// gate (`commit` reverts with `NotRegistered`). Once the cooldown has passed the value is a timestamp
    /// in the past, until the next commit.
    /// @param user The address to look up.
    /// @return The unix time of the next allowed commit, or 0 if no cooldown applies.
    function nextPlayAt(address user) external view returns (uint256) {
        return _nextPlayAt(players[user].lastPlayed);
    }

    /// @dev The single source of the cooldown rule, shared by `commit` and the views.
    function _nextPlayAt(uint256 lastPlayed) private pure returns (uint256) {
        return lastPlayed == 0 ? 0 : lastPlayed + COOLDOWN_TIME;
    }
}
