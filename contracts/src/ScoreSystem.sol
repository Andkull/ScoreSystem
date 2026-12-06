// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

contract ScoreSystem is Ownable2Step {
    struct Player {
        uint256 score;
        bool registered;
        bool wonTshirt;
        uint256 lastPlayed;
    }

    uint256 public constant TSHIRT_COST = 50;
    /// @notice The most points the owner can grant in one `adminGivePoints` call (one T-shirt's worth).
    /// @dev A guard against typos and against a grant so large that later `+=` overflows; it does not
    /// limit the owner's total issuance (repeat calls are allowed). A stolen owner key is covered by
    /// Ownable2Step and key handling, not by this cap.
    uint256 public constant MAX_ADMIN_GRANT = TSHIRT_COST;
    uint256 public constant COOLDOWN_TIME = 1 days;

    mapping(address => Player) private players;

    event MemberRegistered(address indexed member);
    event GamePlayed(address indexed player, bool won, uint256 guessedNumber, uint256 correctNumber);
    event PointsTransferred(address indexed from, address indexed to, uint256 amount);
    event TshirtWon(address indexed member);
    event PointsDistributed(address indexed to, uint256 amount);

    /// @notice The caller has not registered.
    error NotRegistered();
    /// @notice The caller is already registered.
    error AlreadyRegistered();
    /// @notice The guess is not 1, 2 or 3.
    error InvalidGuess(uint256 guess);
    /// @notice The caller played less than COOLDOWN_TIME ago and can play again at `nextPlayAt` (unix seconds).
    error CooldownActive(uint256 nextPlayAt);
    /// @notice The receiving address `to` has not registered.
    error ReceiverNotMember(address to);
    /// @notice The caller has `have` points but the action needs `need`.
    error InsufficientPoints(uint256 have, uint256 need);
    /// @notice The caller already has a T-shirt.
    error TshirtAlreadyClaimed();
    /// @notice The amount is zero.
    error ZeroAmount();
    /// @notice The caller tried to transfer points to themselves.
    error SelfTransfer();
    /// @notice The grant `amount` is above the per-call cap `max` (MAX_ADMIN_GRANT).
    error GrantTooLarge(uint256 amount, uint256 max);
    /// @notice Renouncing ownership is disabled: the game must always have an owner.
    error RenounceDisabled();

    constructor() Ownable(msg.sender) {}

    modifier onlyMember() {
        if (!players[msg.sender].registered) revert NotRegistered();
        _;
    }

    function register() external {
        if (players[msg.sender].registered) revert AlreadyRegistered();

        players[msg.sender].registered = true;
        players[msg.sender].score = 0;
        players[msg.sender].wonTshirt = false;
        players[msg.sender].lastPlayed = 0;

        emit MemberRegistered(msg.sender);
    }

    function playGame(uint256 guess) external onlyMember {
        if (guess < 1 || guess > 3) revert InvalidGuess(guess);

        uint256 lastPlayed = players[msg.sender].lastPlayed;
        if (lastPlayed != 0 && block.timestamp < lastPlayed + COOLDOWN_TIME) {
            revert CooldownActive(lastPlayed + COOLDOWN_TIME);
        }

        players[msg.sender].lastPlayed = block.timestamp;

        uint256 result = (uint256(keccak256(abi.encodePacked(block.timestamp, msg.sender))) % 3) + 1;

        if (guess == result) {
            players[msg.sender].score += 10;
            emit GamePlayed(msg.sender, true, guess, result);
        } else {
            emit GamePlayed(msg.sender, false, guess, result);
        }
    }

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

    function buyTshirt() external onlyMember {
        if (players[msg.sender].wonTshirt) revert TshirtAlreadyClaimed();
        uint256 score = players[msg.sender].score;
        if (score < TSHIRT_COST) revert InsufficientPoints(score, TSHIRT_COST);

        players[msg.sender].score -= TSHIRT_COST;
        players[msg.sender].wonTshirt = true;

        emit TshirtWon(msg.sender);
    }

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

    function getPlayerData(address user) external view returns (uint256, bool, bool, uint256) {
        Player memory p = players[user];
        return (p.score, p.registered, p.wonTshirt, p.lastPlayed);
    }
}
