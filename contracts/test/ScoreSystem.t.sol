// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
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

        (uint256 score, bool isMember, bool wonTshirt,) = game.getPlayerData(user1);
        assertTrue(isMember);
        assertEq(score, 0);
        assertFalse(wonTshirt);
    }

    function test_AdminGivePoints() public {
        vm.prank(user1);
        game.register();

        game.adminGivePoints(user1, 50);

        (uint256 score,,,) = game.getPlayerData(user1);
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

        (uint256 score1,,,) = game.getPlayerData(user1);
        (uint256 score2,,,) = game.getPlayerData(user2);

        assertEq(score1, 60);
        assertEq(score2, 40);
    }

    function test_BuyTshirt() public {
        vm.prank(user1);
        game.register();

        game.adminGivePoints(user1, 50);

        vm.prank(user1);
        game.buyTshirt();

        (uint256 score,, bool wonTshirt,) = game.getPlayerData(user1);

        assertTrue(wonTshirt);
        assertEq(score, 0);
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

    function test_PlayGame() public {
        vm.prank(user1);
        game.register();

        vm.prank(user1);
        game.playGame(1);
    }

    function test_RevertIfInvalidGuess() public {
        vm.prank(user1);
        game.register();

        vm.prank(user1);

        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InvalidGuess.selector, 4));
        game.playGame(4);
    }

    function test_RevertIfCooldownActive() public {
        vm.prank(user1);
        game.register();

        vm.prank(user1);
        game.playGame(1);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.CooldownActive.selector, block.timestamp + 1 days));
        game.playGame(2);
    }

    function test_PlayGameAfterCooldownPasses() public {
        vm.prank(user1);
        game.register();

        vm.prank(user1);
        game.playGame(1);

        vm.warp(block.timestamp + 1 days);

        vm.prank(user1);
        game.playGame(2);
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

    function test_RevertIfInvalidGuessZero() public {
        _registerWithPoints(user1, 0);

        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.InvalidGuess.selector, 0));
        game.playGame(0);
    }

    function test_RevertIfCooldownOneSecondEarly() public {
        _registerWithPoints(user1, 0);
        vm.prank(user1);
        game.playGame(1);
        uint256 nextPlayAt = block.timestamp + 1 days;

        vm.warp(nextPlayAt - 1);
        vm.prank(user1);
        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.CooldownActive.selector, nextPlayAt));
        game.playGame(2);
    }

    function test_RevertIfUnregisteredPlays() public {
        vm.prank(user1);
        vm.expectRevert(ScoreSystem.NotRegistered.selector);
        game.playGame(1);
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

        (uint256 score,,,) = game.getPlayerData(user1);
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

        (uint256 score1,,,) = game.getPlayerData(user1);
        (uint256 score2,,,) = game.getPlayerData(user2);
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

        (uint256 score,,,) = game.getPlayerData(user1);
        assertEq(score, 50);
    }

    function test_RevertIfGrantAboveCap() public {
        _registerWithPoints(user1, 0);

        vm.expectRevert(abi.encodeWithSelector(ScoreSystem.GrantTooLarge.selector, 51, 50));
        game.adminGivePoints(user1, 51);

        (uint256 score,,,) = game.getPlayerData(user1);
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

        (uint256 score,,,) = game.getPlayerData(user1);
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
        (uint256 score,,,) = game.getPlayerData(user1);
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
}
