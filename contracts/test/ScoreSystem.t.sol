// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {ScoreSystem} from "../src/ScoreSystem.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

contract ScoreSystemTest is Test {
    ScoreSystem public game;

    address public owner;
    address public user1 = address(0x1);
    address public user2 = address(0x2);

    function setUp() public {
        owner = address(this);
        game = new ScoreSystem();
    }

    function test_OwnerIsDeployer() public view {
        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), address(0));
    }

    function test_Register() public {
        vm.prank(user1);
        game.register();

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertTrue(p.registered);
        assertEq(p.score, 0);
        assertFalse(p.wonTshirt);
        assertEq(p.lastPlayed, 0);
        assertEq(p.nextPlayAt, 0);
        assertEq(p.commitHash, bytes32(0));
        assertEq(p.commitBlock, 0);
        assertEq(p.revealDeadlineBlock, 0);
        assertFalse(p.commitExpired);
        assertEq(p.currentStreak, 0);
        assertEq(p.bestStreak, 0);
        assertEq(p.streakDeadline, 0);
    }

    function test_AdminGivePoints() public {
        vm.prank(user1);
        game.register();

        game.adminGivePoints(user1, 50);

        uint256 score = game.getPlayerData(user1).score;
        assertEq(score, 50);
    }

    function test_RevertIfUserGivesPoints() public {
        vm.prank(user1);
        game.register();

        vm.prank(user1);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user1));
        game.adminGivePoints(user1, 10);
    }

    function test_TransferPoints() public {
        _registerWithPoints(user1, 100);

        vm.prank(user2);
        game.register();

        vm.prank(user1);
        game.transferPoints(user2, 40);

        uint256 score1 = game.getPlayerData(user1).score;
        uint256 score2 = game.getPlayerData(user2).score;

        assertEq(score1, 60);
        assertEq(score2, 40);
    }

    function test_BuyTshirt() public {
        vm.prank(user1);
        game.register();

        game.adminGivePoints(user1, 50);

        vm.prank(user1);
        game.buyTshirt();

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);

        assertTrue(p.wonTshirt);
        assertEq(p.score, 0);
    }

    function test_RevertIfInsufficientPoints() public {
        vm.prank(user1);
        game.register();
        vm.prank(user2);
        game.register();

        game.adminGivePoints(user1, 10);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InsufficientPoints.selector, 10, 20));
        game.transferPoints(user2, 20);
    }

    function test_RevertIfAlreadyRegistered() public {
        vm.startPrank(user1);

        game.register();

        vm.expectRevert(ScoreSystem.AlreadyRegistered.selector);
        game.register();

        vm.stopPrank();
    }

    // --- Custom errors (#3) and zero/self transfers (#5) ---

    /// Registers `who` and grants `points` in chunks of at most MAX_ADMIN_GRANT.
    function _registerWithPoints(address who, uint256 points) internal {
        vm.prank(who);
        game.register();
        uint256 maxGrant = game.MAX_ADMIN_GRANT();
        while (points > 0) {
            uint256 grant = points < maxGrant ? points : maxGrant;
            game.adminGivePoints(who, grant);
            points -= grant;
        }
    }

    function test_RevertIfUnregisteredTransfers() public {
        _registerWithPoints(user2, 0);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NotRegistered.selector);
        game.transferPoints(user2, 1);
    }

    function test_RevertIfUnregisteredBuysTshirt() public {
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NotRegistered.selector);
        game.buyTshirt();
    }

    function test_RevertIfReceiverNotMember() public {
        _registerWithPoints(user1, 100);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.ReceiverNotMember.selector, user2));
        game.transferPoints(user2, 10);
    }

    function test_RevertIfAdminGivesToNonMember() public {
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.ReceiverNotMember.selector, user1));
        game.adminGivePoints(user1, 10);
    }

    function test_RevertIfNotEnoughPointsForTshirt() public {
        _registerWithPoints(user1, 49);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InsufficientPoints.selector, 49, 50));
        game.buyTshirt();
    }

    function test_RevertIfTshirtAlreadyClaimed() public {
        // Exactly 50 points: after the first buy the score is 0, so both checks
        // apply and the claimed check must win (checking points first would
        // revert with InsufficientPoints(0, 50) here).
        _registerWithPoints(user1, 50);
        vm.prank(user1);
        game.buyTshirt();

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.TshirtAlreadyClaimed.selector);
        game.buyTshirt();
    }

    function test_RevertIfZeroTransfer() public {
        _registerWithPoints(user1, 100);
        _registerWithPoints(user2, 0);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.ZeroAmount.selector);
        game.transferPoints(user2, 0);
    }

    function test_RevertIfSelfTransfer() public {
        _registerWithPoints(user1, 100);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.SelfTransfer.selector);
        game.transferPoints(user1, 10);
    }

    function test_RevertIfZeroSelfTransfer() public {
        // The exact case from #5: nothing moves and no event is emitted.
        _registerWithPoints(user1, 0);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.ZeroAmount.selector);
        game.transferPoints(user1, 0);
    }

    function test_RevertIfAdminGivesZero() public {
        _registerWithPoints(user1, 0);

        vm.expectRevert(ScoreSystem.ZeroAmount.selector);
        game.adminGivePoints(user1, 0);
    }

    function test_RevertIfAdminGivesZeroToNonMember() public {
        // Input check before membership check.
        vm.expectRevert(ScoreSystem.ZeroAmount.selector);
        game.adminGivePoints(user1, 0);
    }

    function test_RevertIfNonAdminGivesZero() public {
        // Access control fires before any input check.
        _registerWithPoints(user1, 0);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user1));
        game.adminGivePoints(user1, 0);
    }

    function test_RevertIfOutsiderGivesPoints() public {
        _registerWithPoints(user1, 0);
        address outsider = address(0xBEEF);

        vm.prank(outsider);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, outsider));
        game.adminGivePoints(user1, 10);

        uint256 score = game.getPlayerData(user1).score;
        assertEq(score, 0);
    }

    function test_AdminGivePointsEmitsEvent() public {
        _registerWithPoints(user1, 0);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.PointsDistributed(user1, 10);
        game.adminGivePoints(user1, 10);
    }

    function test_TransferEmitsEvent() public {
        _registerWithPoints(user1, 100);
        _registerWithPoints(user2, 0);

        vm.expectEmit(true, true, false, true, address(game));
        emit ScoreSystem.PointsTransferred(user1, user2, 40);
        vm.prank(user1);
        game.transferPoints(user2, 40);
    }

    /// Any amount up to the balance moves exactly; above it reverts with both numbers.
    /// Balances come from capped grants (see _registerWithPoints), so they are bounded
    /// to 20 grants' worth; the amount still spans the full uint256 range.
    function testFuzz_TransferPoints(uint256 balance, uint256 amount) public {
        balance = bound(balance, 1, 20 * game.MAX_ADMIN_GRANT());
        amount = bound(amount, 0, type(uint256).max);
        _registerWithPoints(user1, balance);
        _registerWithPoints(user2, 0);

        vm.prank(user1);
        if (amount == 0) {
            vm.expectRevert(ScoreSystem.ZeroAmount.selector);
            game.transferPoints(user2, amount);
        } else if (amount > balance) {
            vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InsufficientPoints.selector, balance, amount));
            game.transferPoints(user2, amount);
            amount = 0;
        } else {
            game.transferPoints(user2, amount);
        }

        uint256 score1 = game.getPlayerData(user1).score;
        uint256 score2 = game.getPlayerData(user2).score;
        assertEq(score1, balance - amount);
        assertEq(score2, amount);
        assertEq(score1 + score2, balance);
    }

    // --- Grant cap and two-step ownership (#4) ---

    function test_MaxAdminGrantEqualsTshirtCost() public view {
        assertEq(game.MAX_ADMIN_GRANT(), game.TSHIRT_COST());
        assertEq(game.MAX_ADMIN_GRANT(), 50);
    }

    function test_GrantAtCapSucceeds() public {
        _registerWithPoints(user1, 0);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.PointsDistributed(user1, 50);
        game.adminGivePoints(user1, 50);

        uint256 score = game.getPlayerData(user1).score;
        assertEq(score, 50);
    }

    function test_RevertIfGrantAboveCap() public {
        _registerWithPoints(user1, 0);

        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.GrantTooLarge.selector, 51, 50));
        game.adminGivePoints(user1, 51);

        uint256 score = game.getPlayerData(user1).score;
        assertEq(score, 0);
    }

    function test_RevertIfGrantAboveCapToNonMember() public {
        // Input checks before membership check.
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.GrantTooLarge.selector, 51, 50));
        game.adminGivePoints(user1, 51);
    }

    function test_RevertIfNonOwnerGrantsAboveCap() public {
        // Access control fires before the cap check.
        _registerWithPoints(user1, 0);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user1));
        game.adminGivePoints(user1, 51);
    }

    /// Over the full uint256 range: 1..50 credits exactly, 0 and >50 revert and credit nothing.
    function testFuzz_AdminGivePoints(uint256 amount) public {
        _registerWithPoints(user1, 0);

        if (amount == 0) {
            vm.expectRevert(ScoreSystem.ZeroAmount.selector);
            game.adminGivePoints(user1, amount);
        } else if (amount > game.MAX_ADMIN_GRANT()) {
            vm.expectRevert(abi.encodeWithSelector(ScoreSystem.GrantTooLarge.selector, amount, game.MAX_ADMIN_GRANT()));
            game.adminGivePoints(user1, amount);
        } else {
            vm.expectEmit(true, false, false, true, address(game));
            emit ScoreSystem.PointsDistributed(user1, amount);
            game.adminGivePoints(user1, amount);
        }

        uint256 score = game.getPlayerData(user1).score;
        assertEq(score, amount > 0 && amount <= game.MAX_ADMIN_GRANT() ? amount : 0);
    }

    function test_TransferOwnershipTwoStep() public {
        address newOwner = address(0xA11CE);
        _registerWithPoints(user1, 0);

        vm.expectEmit(true, true, false, false, address(game));
        emit Ownable2Step.OwnershipTransferStarted(owner, newOwner);
        game.transferOwnership(newOwner);

        // Nothing changes until the new owner accepts: the nominee can't grant yet.
        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), newOwner);
        vm.prank(newOwner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, newOwner));
        game.adminGivePoints(user1, 10);

        vm.expectEmit(true, true, false, false, address(game));
        emit Ownable.OwnershipTransferred(owner, newOwner);
        vm.prank(newOwner);
        game.acceptOwnership();

        assertEq(game.owner(), newOwner);
        assertEq(game.pendingOwner(), address(0));

        // The old owner has lost the grant power; the new one has it.
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        game.adminGivePoints(user1, 10);

        vm.prank(newOwner);
        game.adminGivePoints(user1, 10);
        uint256 score = game.getPlayerData(user1).score;
        assertEq(score, 10);
    }

    /// A wrongly nominated address can be replaced, and the first nominee then can't accept.
    function test_OwnerCanReplacePendingOwner() public {
        address wrong = address(0xBAD);
        address right = address(0xA11CE);
        game.transferOwnership(wrong);

        vm.expectEmit(true, true, false, false, address(game));
        emit Ownable2Step.OwnershipTransferStarted(owner, right);
        game.transferOwnership(right);
        assertEq(game.pendingOwner(), right);

        vm.prank(wrong);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, wrong));
        game.acceptOwnership();

        vm.prank(right);
        game.acceptOwnership();
        assertEq(game.owner(), right);
    }

    /// Nominating address(0) cancels a pending transfer; the owner keeps control.
    function test_OwnerCanCancelPendingTransfer() public {
        address nominee = address(0xA11CE);
        game.transferOwnership(nominee);

        vm.expectEmit(true, true, false, false, address(game));
        emit Ownable2Step.OwnershipTransferStarted(owner, address(0));
        game.transferOwnership(address(0));
        assertEq(game.pendingOwner(), address(0));

        vm.prank(nominee);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, nominee));
        game.acceptOwnership();
        assertEq(game.owner(), owner);
    }

    /// Any address other than the owner is refused by every owner-only function.
    function testFuzz_RevertIfNotOwner(address caller) public {
        vm.assume(caller != owner);

        vm.startPrank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        game.adminGivePoints(user1, 1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        game.transferOwnership(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        game.renounceOwnership();
        vm.stopPrank();

        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), address(0));
    }

    function test_RevertIfNonOwnerTransfersOwnership() public {
        address attacker = address(0xBAD);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        game.transferOwnership(attacker);

        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), address(0));
    }

    function test_RevertIfAttackerAcceptsPendingOwnership() public {
        address newOwner = address(0xA11CE);
        address attacker = address(0xBAD);
        game.transferOwnership(newOwner);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        game.acceptOwnership();

        // The pending transfer is untouched and the owner unchanged.
        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), newOwner);
    }

    function test_RevertIfOwnerRenounces() public {
        vm.expectRevert(ScoreSystem.RenounceDisabled.selector);
        game.renounceOwnership();

        assertEq(game.owner(), owner);
    }

    function test_RevertIfNonOwnerRenounces() public {
        // renounceOwnership keeps onlyOwner, so outsiders hit the ownership check first.
        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user1));
        game.renounceOwnership();

        assertEq(game.owner(), owner);
    }

    function test_RevertIfOwnerRenouncesWhileTransferPending() public {
        // Renouncing must not clear or hijack a pending transfer either.
        address newOwner = address(0xA11CE);
        game.transferOwnership(newOwner);

        vm.expectRevert(ScoreSystem.RenounceDisabled.selector);
        game.renounceOwnership();

        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), newOwner);
    }

    // --- Commit–reveal (#2), streaks (#37) and the read API (#6) ---

    bytes32 internal constant SALT = keccak256("salt");
    address internal constant ANVIL_0 = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;

    /// The commit hash, computed independently of the contract: abi.encode(uint256, bytes32, address).
    function _hash(uint256 guess, bytes32 salt, address who) internal pure returns (bytes32) {
        return keccak256(abi.encode(guess, salt, who));
    }

    /// Commits `guess` for `who` in the current block and returns that block.
    function _commit(address who, uint256 guess, bytes32 salt) internal returns (uint256 commitBlock) {
        commitBlock = block.number;
        vm.prank(who);
        game.commit(_hash(guess, salt, who));
    }

    /// The draw `reveal` makes, re-implemented from the spec: the commit block's hash, the salt and the player.
    function _draw(uint256 commitBlock, bytes32 salt, address who) internal view returns (uint256) {
        return (uint256(keccak256(abi.encode(blockhash(commitBlock), salt, who))) % 3) + 1;
    }

    /// The winning number of a commit (rewritten for #2). It only exists once the commit block is
    /// mined: in the commit block itself `blockhash(commitBlock)` is 0, so there is nothing to compute.
    function _winningGuess(uint256 commitBlock, bytes32 salt, address who) internal view returns (uint256) {
        require(block.number > commitBlock, "commit block hash not known yet");
        return _draw(commitBlock, salt, who);
    }

    /// Sets the commit block's hash so the draw comes out as `want`, so tests pick outcomes deterministically.
    function _forceDraw(uint256 commitBlock, bytes32 salt, address who, uint256 want) internal {
        for (uint256 i = 1;; ++i) {
            vm.setBlockhash(commitBlock, keccak256(abi.encode("forced", i)));
            if (_draw(commitBlock, salt, who) == want) return;
        }
    }

    /// One full game at the current time: commit `guess`, mine a block, force a win or a loss, reveal.
    function _play(address who, uint256 guess, bool win) internal {
        uint256 commitBlock = _commit(who, guess, SALT);
        vm.roll(block.number + 1);
        _forceDraw(commitBlock, SALT, who, win ? guess : (guess % 3) + 1);
        vm.prank(who);
        game.reveal(guess, SALT);
    }

    /// Logs the game emitted since `vm.recordLogs()` (the test's own `emit` for expectEmit is recorded too).
    function _gameLogCount() internal view returns (uint256 count) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(game)) ++count;
        }
    }

    function test_Constants() public view {
        assertEq(game.WIN_REWARD(), 10);
        assertEq(game.REVEAL_WINDOW(), 256);
        assertEq(game.STREAK_WINDOW(), 2 * game.COOLDOWN_TIME());
    }

    // Commit hash encoding: the golden vector the frontend (#18) must reproduce with viem's
    // keccak256(encodeAbiParameters([uint256, bytes32, address], [guess, salt, player])).
    function test_CommitHashGoldenVector() public view {
        bytes32 expected = 0xf545719bd851c898b8ddbcf3d4e83b6c65e24dbd7ea7e00b0e540817cf321eb7;
        assertEq(game.commitHashOf(2, bytes32(uint256(1)), ANVIL_0), expected);
        assertEq(_hash(2, bytes32(uint256(1)), ANVIL_0), expected);
    }

    function testFuzz_CommitHashOfMatchesAbiEncode(uint256 guess, bytes32 salt, address who) public view {
        assertEq(game.commitHashOf(guess, salt, who), _hash(guess, salt, who));
    }

    // --- commit ---

    function test_CommitStoresHashAndStartsCooldown() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        vm.roll(100);
        bytes32 h = _hash(2, SALT, user1);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.Committed(user1, h, 100);
        vm.prank(user1);
        game.commit(h);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.lastPlayed, 1_000_000);
        assertEq(p.nextPlayAt, 1_000_000 + 1 days);
        assertEq(game.nextPlayAt(user1), p.nextPlayAt);
        assertEq(p.commitHash, h);
        assertEq(p.commitBlock, 100);
        assertEq(p.revealDeadlineBlock, 356);
        assertFalse(p.commitExpired);
        assertEq(p.score, 0);
    }

    function test_RevertIfUnregisteredCommits() public {
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NotRegistered.selector);
        game.commit(_hash(1, SALT, user1));
    }

    function test_RevertIfCommitDuringCooldown() public {
        _registerWithPoints(user1, 0);
        _commit(user1, 1, SALT);
        uint256 next = block.timestamp + 1 days;

        // Same block, and one second before the cooldown ends.
        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.CooldownActive.selector, next));
        game.commit(_hash(2, SALT, user1));

        vm.warp(next - 1);
        vm.roll(block.number + 1);
        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.CooldownActive.selector, next));
        game.commit(_hash(2, SALT, user1));
    }

    /// A zero hash is refused before anything changes (no forfeit, no cooldown): 0 is the "no commit" value.
    function test_RevertIfZeroCommit() public {
        _registerWithPoints(user1, 0);
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.ZeroCommit.selector);
        game.commit(bytes32(0));
        assertEq(game.getPlayerData(user1).lastPlayed, 0);

        // With a commit pending and the cooldown over, the earlier commit is not forfeited.
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.warp(block.timestamp + 1 days);
        vm.roll(commitBlock + 1);
        vm.recordLogs();
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.ZeroCommit.selector);
        game.commit(bytes32(0));
        assertEq(_gameLogCount(), 0);
        assertEq(game.getPlayerData(user1).commitBlock, commitBlock);
    }

    /// Order of checks: registration first, then the zero hash, then the cooldown.
    function test_ZeroCommitCheckOrder() public {
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NotRegistered.selector);
        game.commit(bytes32(0));

        _registerWithPoints(user1, 0);
        _commit(user1, 1, SALT);
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.ZeroCommit.selector);
        game.commit(bytes32(0));
    }

    /// The cooldown runs from the commit, not from the reveal.
    function test_CooldownStartsAtCommit() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        uint256 commitBlock = _commit(user1, 1, SALT);

        vm.warp(1_000_000 + 1 hours);
        vm.roll(commitBlock + 1);
        vm.prank(user1);
        game.reveal(1, SALT);

        assertEq(game.nextPlayAt(user1), 1_000_000 + 1 days);
        assertEq(game.getPlayerData(user1).lastPlayed, 1_000_000);

        vm.warp(1_000_000 + 1 days - 1);
        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.CooldownActive.selector, 1_000_000 + 1 days));
        game.commit(_hash(2, SALT, user1));

        vm.warp(1_000_000 + 1 days);
        _commit(user1, 2, SALT);
    }

    // --- reveal ---

    function test_RevealWin() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 2, SALT);
        vm.roll(commitBlock + 1);
        _forceDraw(commitBlock, SALT, user1, 2);
        assertEq(_winningGuess(commitBlock, SALT, user1), 2);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.GamePlayed(user1, true, 2, 2);
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.StreakUpdated(user1, 1, 1);
        vm.prank(user1);
        game.reveal(2, SALT);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, game.WIN_REWARD());
        assertEq(p.commitHash, bytes32(0));
        assertEq(p.commitBlock, 0);
        assertEq(p.revealDeadlineBlock, 0);
        assertFalse(p.commitExpired);
        assertEq(p.currentStreak, 1);
        assertEq(p.bestStreak, 1);
    }

    function test_RevealLoss() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 2, SALT);
        vm.roll(commitBlock + 1);
        _forceDraw(commitBlock, SALT, user1, 3);

        vm.recordLogs();
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.GamePlayed(user1, false, 2, 3);
        vm.prank(user1);
        game.reveal(2, SALT);
        // Only GamePlayed: a loss leaves the streak alone, so no StreakUpdated.
        assertEq(_gameLogCount(), 1);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, 0);
        assertEq(p.commitBlock, 0);
        assertEq(p.currentStreak, 0);
    }

    /// Without forcing anything, the draw is the one derived from the commit block's real hash.
    function test_RevealDrawsFromCommitBlockHash() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 5);
        uint256 correct = _winningGuess(commitBlock, SALT, user1);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.GamePlayed(user1, correct == 1, 1, correct);
        vm.prank(user1);
        game.reveal(1, SALT);
    }

    /// #2 acceptance: the result is not known when the guess is committed. In the commit block the
    /// hash the draw uses does not exist yet; from the same committed state and the same reveal,
    /// two different commit-block hashes give two different results.
    function test_ResultUnknownAtCommitTime() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        assertEq(blockhash(commitBlock), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.RevealTooEarly.selector, commitBlock + 1));
        vm.prank(user1);
        game.reveal(1, SALT);

        vm.roll(commitBlock + 1);
        uint256 snap = vm.snapshotState();

        _forceDraw(commitBlock, SALT, user1, 1);
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.GamePlayed(user1, true, 1, 1);
        vm.prank(user1);
        game.reveal(1, SALT);

        vm.revertToState(snap);
        _forceDraw(commitBlock, SALT, user1, 2);
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.GamePlayed(user1, false, 1, 2);
        vm.prank(user1);
        game.reveal(1, SALT);
    }

    function test_RevertIfRevealInSameBlock() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.RevealTooEarly.selector, commitBlock + 1));
        game.reveal(1, SALT);
    }

    function test_RevealOnLastWindowBlock() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 256);
        assertFalse(game.getPlayerData(user1).commitExpired);

        vm.prank(user1);
        game.reveal(1, SALT);
        assertEq(game.getPlayerData(user1).commitBlock, 0);
    }

    function test_RevertIfRevealAfter256Blocks() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 257);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertTrue(p.commitExpired);
        assertEq(p.revealDeadlineBlock, commitBlock + 256);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.RevealWindowClosed.selector, commitBlock + 256));
        game.reveal(1, SALT);
    }

    function testFuzz_RevealWindow(uint256 delay) public {
        delay = bound(delay, 0, 600);
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + delay);

        vm.prank(user1);
        if (delay == 0) {
            vm.expectRevert(abi.encodeWithSelector(ScoreSystem.RevealTooEarly.selector, commitBlock + 1));
        } else if (delay > 256) {
            vm.expectRevert(abi.encodeWithSelector(ScoreSystem.RevealWindowClosed.selector, commitBlock + 256));
        }
        game.reveal(1, SALT);
        // Revealed: no commit left. Reverted: the commit is still there.
        bool revealed = delay >= 1 && delay <= 256;
        assertEq(game.getPlayerData(user1).commitBlock, revealed ? 0 : commitBlock);
        assertEq(game.getPlayerData(user1).commitExpired, delay > 256);
    }

    function test_RevertIfWrongSalt() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 1);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(1, keccak256("other salt"));
    }

    function test_RevertIfWrongGuess() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 1);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(2, SALT);
    }

    /// Attacker path: a copied (guess, salt) is useless to anyone else, because the hash binds the player.
    function test_RevertIfOtherPlayerRevealsCopiedPreimage() public {
        _registerWithPoints(user1, 0);
        _registerWithPoints(user2, 0);
        _commit(user1, 1, SALT);
        _commit(user2, 2, keccak256("user2 salt"));
        vm.roll(block.number + 1);

        vm.prank(user2);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(1, SALT);

        // An attacker with no commit gets nothing either.
        address attacker = address(0xBAD);
        _registerWithPoints(attacker, 0);
        vm.prank(attacker);
        vm.expectRevert(ScoreSystem.NoPendingCommit.selector);
        game.reveal(1, SALT);
    }

    /// The same hash committed by another player can't be revealed by them: the player is in the hash.
    function test_RevertIfOtherPlayerCommitsCopiedHash() public {
        _registerWithPoints(user1, 0);
        _registerWithPoints(user2, 0);
        bytes32 h = _hash(1, SALT, user1);
        vm.prank(user2);
        game.commit(h);
        vm.roll(block.number + 1);

        vm.prank(user2);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(1, SALT);
    }

    function test_RevertIfRevealWithoutCommit() public {
        _registerWithPoints(user1, 0);
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NoPendingCommit.selector);
        game.reveal(1, SALT);
    }

    function test_RevertIfRevealTwice() public {
        _registerWithPoints(user1, 0);
        _play(user1, 1, true);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NoPendingCommit.selector);
        game.reveal(1, SALT);
        assertEq(game.getPlayerData(user1).score, game.WIN_REWARD());
    }

    function test_RevertIfUnregisteredReveals() public {
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NotRegistered.selector);
        game.reveal(1, SALT);
    }

    /// A commit to a guess outside 1..3 can never resolve: reveal refuses it and the commit expires as a loss.
    function test_RevertIfCommittedGuessOutOfRange() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 4, SALT);
        vm.roll(commitBlock + 1);
        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InvalidGuess.selector, 4));
        game.reveal(4, SALT);

        _registerWithPoints(user2, 0);
        commitBlock = _commit(user2, 0, SALT);
        vm.roll(commitBlock + 1);
        vm.prank(user2);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InvalidGuess.selector, 0));
        game.reveal(0, SALT);
    }

    /// Never draw from a zero hash (an unavailable block hash).
    function test_RevertIfCommitBlockHashUnavailable() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 1);
        vm.setBlockhash(commitBlock, bytes32(0));

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.BlockhashUnavailable.selector);
        game.reveal(1, SALT);
    }

    /// Any valid guess and any salt: the outcome is the spec's draw, and the reward follows it.
    function testFuzz_CommitReveal(uint256 guess, bytes32 salt, bytes32 commitBlockHash) public {
        guess = bound(guess, 1, 3);
        vm.assume(commitBlockHash != bytes32(0));
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, guess, salt);
        vm.roll(commitBlock + 1);
        vm.setBlockhash(commitBlock, commitBlockHash);
        uint256 correct = _draw(commitBlock, salt, user1);
        assertGe(correct, 1);
        assertLe(correct, 3);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.GamePlayed(user1, guess == correct, guess, correct);
        vm.prank(user1);
        game.reveal(guess, salt);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, guess == correct ? game.WIN_REWARD() : 0);
        assertEq(p.currentStreak, guess == correct ? 1 : 0);
        assertEq(p.commitBlock, 0);
    }

    /// Any preimage other than the committed one is refused.
    function testFuzz_RevertIfWrongPreimage(uint256 guess, bytes32 salt, uint256 otherGuess, bytes32 otherSalt) public {
        vm.assume(guess != otherGuess || salt != otherSalt);
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, guess, salt);
        vm.roll(commitBlock + 1);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(otherGuess, otherSalt);
    }

    /// Any committed guess outside 1..3 is refused at reveal, so the commit can only expire as a loss.
    function testFuzz_RevertIfGuessOutOfRange(uint256 guess, bytes32 salt) public {
        vm.assume(guess < 1 || guess > 3);
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, guess, salt);
        vm.roll(commitBlock + 1);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InvalidGuess.selector, guess));
        game.reveal(guess, salt);

        vm.roll(commitBlock + game.REVEAL_WINDOW() + 1);
        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertTrue(p.commitExpired);
        assertEq(p.score, 0);
    }

    /// A commit copied from another player is useless: the hash binds the committer, so the copier
    /// can't reveal it even with the original player's guess and salt.
    function testFuzz_RevertIfCopiedCommitRevealed(uint256 guess, bytes32 salt) public {
        guess = bound(guess, 1, 3);
        _registerWithPoints(user1, 0);
        _registerWithPoints(user2, 0);
        bytes32 victimHash = _hash(guess, salt, user1);
        vm.prank(user2);
        game.commit(victimHash);
        vm.roll(block.number + 1);

        vm.prank(user2);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(guess, salt);
    }

    /// A win adds exactly WIN_REWARD to any reachable balance (bounded only to keep the grant loop short);
    /// a loss leaves it unchanged.
    function testFuzz_RevealRewardOnAnyBalance(uint256 balance, uint256 guess, bool win) public {
        balance = bound(balance, 0, 1_000);
        guess = bound(guess, 1, 3);
        _registerWithPoints(user1, balance);

        _play(user1, guess, win);

        assertEq(game.getPlayerData(user1).score, balance + (win ? game.WIN_REWARD() : 0));
    }

    // --- Unrevealed commits count as a loss ---

    function test_ExpiredCommitIsLossOnNextCommit() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);

        vm.warp(1_000_000 + 1 days);
        uint256 commitBlock = _commit(user1, 2, SALT);
        vm.roll(commitBlock + 300);
        // Exactly STREAK_WINDOW after the unrevealed commit, but 3 days after the last revealed game:
        // the gap is measured from the unrevealed commit, so the streak survives.
        vm.warp(1_000_000 + 1 days + game.STREAK_WINDOW());
        assertTrue(game.getPlayerData(user1).commitExpired);
        assertEq(game.getPlayerData(user1).currentStreak, 1);

        vm.recordLogs();
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.CommitForfeited(user1, commitBlock);
        _commit(user1, 3, SALT);
        assertEq(_gameLogCount(), 2); // CommitForfeited + Committed: no StreakUpdated.

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, game.WIN_REWARD());
        // The expired commit was an on-time play: the streak survives it unchanged.
        assertEq(p.currentStreak, 1);
        assertEq(p.bestStreak, 1);
        assertEq(p.commitBlock, block.number);
        assertFalse(p.commitExpired);
    }

    /// Mirror of the above, one second later: the gap from the unrevealed commit is too long.
    function test_ExpiredCommitThenLateCommitResetsStreak() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);

        vm.warp(1_000_000 + 1 days);
        uint256 commitBlock = _commit(user1, 2, SALT);
        vm.roll(commitBlock + 300);
        vm.warp(1_000_000 + 1 days + game.STREAK_WINDOW() + 1);
        assertEq(game.getPlayerData(user1).currentStreak, 0);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.CommitForfeited(user1, commitBlock);
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.StreakUpdated(user1, 0, 1);
        _commit(user1, 3, SALT);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.currentStreak, 0);
        assertEq(p.bestStreak, 1);
    }

    /// On anvil a day can pass in a handful of blocks. Once the cooldown is over, a new commit
    /// supersedes an unrevealed one as a loss, so a lost salt never locks a player out.
    function test_NewCommitAfterCooldownForfeitsUnrevealedCommit() public {
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.warp(block.timestamp + 1 days);
        vm.roll(commitBlock + 1);
        assertFalse(game.getPlayerData(user1).commitExpired);

        bytes32 newSalt = keccak256("new salt");
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.CommitForfeited(user1, commitBlock);
        _commit(user1, 2, newSalt);

        // The old preimage no longer matches anything.
        vm.roll(block.number + 1);
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(1, SALT);
        assertEq(game.getPlayerData(user1).score, 0);
    }

    function test_CommitAfterRevealForfeitsNothing() public {
        _registerWithPoints(user1, 0);
        _play(user1, 1, false);
        vm.warp(block.timestamp + 1 days);

        vm.recordLogs();
        _commit(user1, 1, SALT);
        // Only Committed.
        assertEq(_gameLogCount(), 1);
    }

    /// Pins an assumption behind "an unrevealed commit is a loss": on a real chain the reveal window
    /// (REVEAL_WINDOW blocks) is far shorter than the cooldown. At whole-block granularity the window has
    /// closed by the end of the cooldown for any steady block time up to COOLDOWN_TIME / (REVEAL_WINDOW + 1)
    /// = 336 s. Ethereum L1 has 12 s blocks.
    function test_RevealWindowShorterThanCooldownOnRealChain() public view {
        assertLt(game.REVEAL_WINDOW() * 12, game.COOLDOWN_TIME());
        assertEq(game.COOLDOWN_TIME() / (game.REVEAL_WINDOW() + 1), 336);
    }

    /// With steady block times the earliest next commit always finds the old window closed, so a forfeit at
    /// commit only ever hits a commit that could no longer be revealed. Only an idle chain (Anvil) reaches
    /// a forfeit inside the window, see test_NewCommitAfterCooldownForfeitsUnrevealedCommit.
    function testFuzz_ForfeitAtCommitHitsClosedWindowAtSteadyBlockTimes(uint256 blockTime) public {
        blockTime = bound(blockTime, 1, game.COOLDOWN_TIME() / (game.REVEAL_WINDOW() + 1));
        _registerWithPoints(user1, 0);
        uint256 commitBlock = _commit(user1, 1, SALT);

        vm.warp(block.timestamp + game.COOLDOWN_TIME());
        vm.roll(commitBlock + game.COOLDOWN_TIME() / blockTime);
        assertTrue(game.getPlayerData(user1).commitExpired);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.CommitForfeited(user1, commitBlock);
        _commit(user1, 2, SALT);
    }

    /// A commit replaced while its window is still open (Anvil): the old one is forfeited, the new one
    /// is the only one that can be revealed, and it resolves from its own block's hash.
    function testFuzz_CommitReplacedInsideWindow(uint256 delay, uint256 gap, bytes32 newSalt, uint256 guess) public {
        delay = bound(delay, 1, game.REVEAL_WINDOW());
        gap = bound(gap, game.COOLDOWN_TIME(), game.STREAK_WINDOW());
        guess = bound(guess, 1, 3);
        vm.assume(newSalt != SALT);
        _registerWithPoints(user1, 0);
        uint256 oldBlock = _commit(user1, 1, SALT);
        vm.roll(oldBlock + delay);
        vm.warp(block.timestamp + gap);
        assertFalse(game.getPlayerData(user1).commitExpired);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.CommitForfeited(user1, oldBlock);
        uint256 newBlock = _commit(user1, guess, newSalt);
        vm.roll(newBlock + 1);

        vm.prank(user1);
        vm.expectRevert(ScoreSystem.CommitMismatch.selector);
        game.reveal(1, SALT);

        uint256 correct = _draw(newBlock, newSalt, user1);
        vm.prank(user1);
        game.reveal(guess, newSalt);
        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, guess == correct ? game.WIN_REWARD() : 0);
        assertEq(p.currentStreak, guess == correct ? 1 : 0);
        assertEq(p.commitBlock, 0);
    }

    // --- Streaks (#37) ---

    function test_StreakGrowsOnWins() public {
        _registerWithPoints(user1, 0);
        for (uint256 i = 1; i <= 3; ++i) {
            uint256 commitBlock = _commit(user1, 2, SALT);
            vm.roll(commitBlock + 1);
            _forceDraw(commitBlock, SALT, user1, 2);
            vm.expectEmit(true, false, false, true, address(game));
            emit ScoreSystem.StreakUpdated(user1, i, i);
            vm.prank(user1);
            game.reveal(2, SALT);
            vm.warp(block.timestamp + 1 days);
        }
        assertEq(game.getPlayerData(user1).score, 3 * game.WIN_REWARD());
    }

    function test_StreakUnchangedOnLoss() public {
        _registerWithPoints(user1, 0);
        _play(user1, 1, true);
        vm.warp(block.timestamp + 1 days);
        _play(user1, 1, true);
        vm.warp(block.timestamp + 1 days);
        _play(user1, 1, false);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.currentStreak, 2);
        assertEq(p.bestStreak, 2);

        // And the next win continues from there.
        vm.warp(block.timestamp + 1 days);
        _play(user1, 1, true);
        assertEq(game.getPlayerData(user1).currentStreak, 3);
    }

    function test_StreakSurvivesExactBoundaryPlay() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);

        vm.warp(1_000_000 + game.STREAK_WINDOW());
        assertEq(game.getPlayerData(user1).streakDeadline, block.timestamp);
        assertEq(game.getPlayerData(user1).currentStreak, 1);
        vm.recordLogs();
        uint256 commitBlock = _commit(user1, 1, SALT);
        assertEq(_gameLogCount(), 1); // Committed only: no reset.

        vm.roll(commitBlock + 1);
        _forceDraw(commitBlock, SALT, user1, 1);
        vm.prank(user1);
        game.reveal(1, SALT);
        assertEq(game.getPlayerData(user1).currentStreak, 2);
    }

    function test_StreakResetsAfterGap() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);
        vm.warp(1_000_000 + 1 days);
        _play(user1, 1, true);

        vm.warp(1_000_000 + 1 days + game.STREAK_WINDOW() + 1);
        // The view already shows the lapsed streak as 0; the best is kept.
        assertEq(game.getPlayerData(user1).currentStreak, 0);
        assertEq(game.getPlayerData(user1).bestStreak, 2);

        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.StreakUpdated(user1, 0, 2);
        uint256 commitBlock = _commit(user1, 1, SALT);
        vm.roll(commitBlock + 1);
        _forceDraw(commitBlock, SALT, user1, 1);
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.StreakUpdated(user1, 1, 2);
        vm.prank(user1);
        game.reveal(1, SALT);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.currentStreak, 1);
        assertEq(p.bestStreak, 2);
    }

    function test_StreakResetThenLossStaysZero() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);
        vm.warp(1_000_000 + 10 days);
        _play(user1, 1, false);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.currentStreak, 0);
        assertEq(p.bestStreak, 1);
    }

    function test_StreakViewLapsesAfterDeadline() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.streakDeadline, 1_000_000 + 2 days);
        assertEq(p.currentStreak, 1);

        vm.warp(p.streakDeadline);
        assertEq(game.getPlayerData(user1).currentStreak, 1);
        vm.warp(p.streakDeadline + 1);
        assertEq(game.getPlayerData(user1).currentStreak, 0);
        assertEq(game.getPlayerData(user1).bestStreak, 1);
        // Stored-state only, like nextPlayAt.
        assertEq(game.getPlayerData(user1).streakDeadline, p.streakDeadline);
    }

    /// A win revealed exactly at the streak deadline still counts towards the streak.
    function test_RevealAtStreakDeadlineExtendsStreak() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);
        vm.warp(1_000_000 + 1 days);
        uint256 commitBlock = _commit(user1, 1, SALT);

        vm.roll(commitBlock + 10);
        vm.warp(1_000_000 + 1 days + game.STREAK_WINDOW());
        _forceDraw(commitBlock, SALT, user1, 1);
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.StreakUpdated(user1, 2, 2);
        vm.prank(user1);
        game.reveal(1, SALT);
        assertEq(game.getPlayerData(user1).currentStreak, 2);
    }

    /// Anvil only (an idle chain, so the reveal can land past the streak deadline inside 256 blocks): a win revealed after the streak
    /// deadline earns its points but does not extend the lapsed streak, so StreakUpdated never reports a
    /// value the view would not show.
    function test_LateRevealAfterStreakDeadlineDoesNotExtendStreak() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 1, true);
        vm.warp(1_000_000 + 1 days);
        uint256 commitBlock = _commit(user1, 1, SALT);

        vm.roll(commitBlock + 10);
        vm.warp(1_000_000 + 1 days + game.STREAK_WINDOW() + 1);
        _forceDraw(commitBlock, SALT, user1, 1);
        vm.recordLogs();
        vm.prank(user1);
        game.reveal(1, SALT);
        assertEq(_gameLogCount(), 1); // GamePlayed only: no StreakUpdated.

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, 2 * game.WIN_REWARD());
        assertEq(p.currentStreak, 0);
        assertEq(p.bestStreak, 1);

        // The next commit stores the reset.
        vm.expectEmit(true, false, false, true, address(game));
        emit ScoreSystem.StreakUpdated(user1, 0, 1);
        _commit(user1, 2, SALT);
    }

    /// Model of the streak rules, compared with the contract over random intervals and outcomes.
    /// Each play is a win, a loss, or a commit that is never revealed (a loss, forfeited by the next commit).
    function testFuzz_StreakOverPlayIntervals(uint256 seed) public {
        _registerWithPoints(user1, 0);
        uint256 t = 1_000_000;
        uint256 last;
        uint256 cur;
        uint256 best;

        for (uint256 i; i < 10; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            if (i > 0) t += bound(r >> 8, 1 days, 4 days);
            uint256 outcome = r % 3; // 0 loss, 1 win, 2 never revealed
            bool win = outcome == 1;
            vm.warp(t);

            // The view's effective streak before the play.
            uint256 expectedView = (last != 0 && t > last + 2 days) ? 0 : cur;
            assertEq(game.getPlayerData(user1).currentStreak, expectedView);

            if (last != 0 && t - last > 2 days) cur = 0;
            if (win) ++cur;
            if (cur > best) best = cur;
            last = t;

            if (outcome == 2) {
                _commit(user1, 1, SALT);
                vm.roll(block.number + 1);
            } else {
                _play(user1, 1, win);
            }
            ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
            assertEq(p.currentStreak, cur);
            assertEq(p.bestStreak, best);
            assertEq(p.streakDeadline, t + 2 days);
            assertLe(p.currentStreak, p.bestStreak);
        }
    }

    // --- Read API (#6): PlayerView and nextPlayAt, now anchored on commit ---

    function test_PlayerViewForUnregistered() public view {
        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, 0);
        assertFalse(p.registered);
        assertFalse(p.wonTshirt);
        assertEq(p.lastPlayed, 0);
        assertEq(p.nextPlayAt, 0);
        assertEq(p.commitBlock, 0);
        assertFalse(p.commitExpired);
        assertEq(p.currentStreak, 0);
        assertEq(p.streakDeadline, 0);
    }

    function test_PlayerViewAfterPlaying() public {
        _registerWithPoints(user1, 0);
        vm.warp(1_000_000);
        _play(user1, 3, true);

        ScoreSystem.PlayerView memory p = game.getPlayerData(user1);
        assertEq(p.score, game.WIN_REWARD());
        assertTrue(p.registered);
        assertFalse(p.wonTshirt);
        assertEq(p.lastPlayed, 1_000_000);
        assertEq(p.nextPlayAt, 1_000_000 + game.COOLDOWN_TIME());
        assertEq(p.nextPlayAt, game.nextPlayAt(user1));
        assertEq(p.currentStreak, 1);
        assertEq(p.bestStreak, 1);
        assertEq(p.streakDeadline, 1_000_000 + game.STREAK_WINDOW());
    }

    function test_NextPlayAtUnregisteredIsZero() public view {
        // Registration is a separate gate: commit still reverts NotRegistered.
        assertEq(game.nextPlayAt(user1), 0);
    }

    function test_NextPlayAtNeverPlayedIsZero() public {
        _registerWithPoints(user1, 0);
        assertEq(game.nextPlayAt(user1), 0);

        // 0 means "no cooldown": the first commit goes through at once.
        _commit(user1, 1, SALT);
    }

    function test_NextPlayAtExactlyAtBoundary() public {
        _registerWithPoints(user1, 0);
        _commit(user1, 1, SALT);
        uint256 next = game.nextPlayAt(user1);

        vm.warp(next);
        vm.roll(block.number + 1);
        // Stored state only: the value does not move with the clock.
        assertEq(game.nextPlayAt(user1), next);
        _commit(user1, 2, SALT);

        assertEq(game.nextPlayAt(user1), next + 1 days);
    }

    function test_NextPlayAtAfterCooldownStaysInThePast() public {
        _registerWithPoints(user1, 0);
        _commit(user1, 1, SALT);
        uint256 next = game.nextPlayAt(user1);

        vm.warp(next + 3 days);
        assertEq(game.nextPlayAt(user1), next);
        assertLe(game.nextPlayAt(user1), block.timestamp);
    }

    /// Reference model of the cooldown rule, written independently of the contract.
    function _modelNextPlayAt(uint256 lastCommit) internal pure returns (uint256) {
        if (lastCommit == 0) return 0;
        return lastCommit + 1 days;
    }

    /// Differential fuzz (#6 audit): over three attempts at random times, commit succeeds exactly when
    /// the model says the cooldown is over, and nextPlayAt always equals the model.
    function testFuzz_CooldownPredicateMatchesModel(uint256 start, uint256 gap1, uint256 gap2) public {
        start = bound(start, 1, type(uint64).max);
        gap1 = bound(gap1, 0, 3 days);
        gap2 = bound(gap2, 0, 3 days);
        _registerWithPoints(user1, 0);

        uint256 last;
        uint256[3] memory times = [start, start + gap1, start + gap1 + gap2];
        for (uint256 i; i < 3; ++i) {
            vm.warp(times[i]);
            vm.roll(block.number + 1);
            uint256 modelNext = _modelNextPlayAt(last);
            assertEq(game.nextPlayAt(user1), modelNext);

            vm.prank(user1);
            if (block.timestamp >= modelNext) {
                game.commit(_hash(1, SALT, user1));
                last = block.timestamp;
            } else {
                vm.expectRevert(abi.encodeWithSelector(ScoreSystem.CooldownActive.selector, modelNext));
                game.commit(_hash(1, SALT, user1));
            }
            assertEq(game.nextPlayAt(user1), _modelNextPlayAt(last));
            assertEq(game.getPlayerData(user1).lastPlayed, last);
        }
    }
}

