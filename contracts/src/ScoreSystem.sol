// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract ScoreSystem {
    struct Player {
        uint256 score;
        bool registered;
        bool wonTshirt;
        uint256 lastPlayed;
    }

    address public admin;
    uint256 public constant TSHIRT_COST = 50;
    uint256 public constant COOLDOWN_TIME = 1 days;

    mapping(address => Player) private players;

    event MemberRegistered(address indexed member);
    event GamePlayed(address indexed player, bool won, uint256 guessedNumber, uint256 correctNumber);
    event PointsTransferred(address indexed from, address indexed to, uint256 amount);
    event TshirtWon(address indexed member);
    event PointsDistributed(address indexed to, uint256 amount);

    /// @notice The caller is not the admin.
    error NotAdmin();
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

    constructor() {
        admin = msg.sender;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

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

    function adminGivePoints(address to, uint256 amount) external onlyAdmin {
        if (amount == 0) revert ZeroAmount();
        if (!players[to].registered) revert ReceiverNotMember(to);
        players[to].score += amount;
        emit PointsDistributed(to, amount);
    }

    function getPlayerData(address user) external view returns (uint256, bool, bool, uint256) {
        Player memory p = players[user];
        return (p.score, p.registered, p.wonTshirt, p.lastPlayed);
    }
}
