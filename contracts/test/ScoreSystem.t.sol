// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ScoreSystem} from "../src/ScoreSystem.sol";

contract ScoreSystemTest is Test {
    ScoreSystem public game;

    address public admin;
    address public user1 = address(0x1);
    address public user2 = address(0x2);

    function setUp() public {
        admin = address(this);
        game = new ScoreSystem();
    }

    function test_AdminIsDeployer() public view {
        assertEq(game.admin(), admin);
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

        game.adminGivePoints(user1, 100);

        (uint256 score,,,) = game.getPlayerData(user1);
        assertEq(score, 100);
    }

    function test_RevertIfUserGivesPoints() public {
        vm.prank(user1);
        game.register();

        vm.prank(user1);

        vm.expectRevert(ScoreSystem.NotAdmin.selector);
        game.adminGivePoints(user1, 1000);
    }

    function test_TransferPoints() public {
        vm.startPrank(user1);
        game.register();
        vm.stopPrank();

        game.adminGivePoints(user1, 100);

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

    function _registerWithPoints(address who, uint256 points) internal {
        vm.prank(who);
        game.register();
        if (points > 0) game.adminGivePoints(who, points);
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
        vm.expectRevert(ScoreSystem.NotAdmin.selector);
        game.adminGivePoints(user1, 0);
    }

    function test_RevertIfOutsiderGivesPoints() public {
        _registerWithPoints(user1, 0);
        address outsider = address(0xBEEF);

        vm.prank(outsider);
        vm.expectRevert(ScoreSystem.NotAdmin.selector);
        game.adminGivePoints(user1, 1000);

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
    function testFuzz_TransferPoints(uint256 balance, uint256 amount) public {
        balance = bound(balance, 1, type(uint128).max);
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
}
