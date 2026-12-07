// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {ScoreSystem} from "../src/ScoreSystem.sol";

/// @notice Deploys ScoreSystem and records where it landed in
/// `deployments/<chainId>.json` for the frontend to read.
/// @dev Holds no keys: pass the sender on the command line
/// (`--account <keystore>`, or `--unlocked --sender <addr>` on Anvil).
contract DeployScoreSystem is Script {
    /// @notice Deploys the contract and writes the deployment file.
    /// @dev A dry run (no `--broadcast`) writes `<chainId>-dry-run.json`
    /// instead, so a simulated address never overwrites a real deployment.
    /// `deployBlock` is the block the script ran against; the deploy
    /// transaction is mined at or after it, so it is a safe lower bound for
    /// event queries.
    /// The file is written while the script executes, before forge broadcasts
    /// the transactions: after an interrupted or failed broadcast it can name an
    /// address with no code. Check `cast code <address>` before trusting it.
    /// @return game The deployed ScoreSystem.
    function run() external returns (ScoreSystem game) {
        uint256 deployBlock = block.number;

        vm.startBroadcast();
        game = new ScoreSystem();
        vm.stopBroadcast();

        console.log("ScoreSystem deployed at:", address(game));
        // The owner is whoever signed the deploy, which can differ from the
        // script's msg.sender (--account, --sender): ask the contract.
        console.log("Owner:", game.owner());

        string memory path = _deploymentPath();
        _writeDeployment(path, address(game), deployBlock);
        console.log("Deployment written to:", path);
    }

    function _deploymentPath() internal view returns (string memory) {
        string memory suffix = vm.isContext(VmSafe.ForgeContext.ScriptDryRun) ? "-dry-run.json" : ".json";
        return string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), suffix);
    }

    function _writeDeployment(string memory path, address game, uint256 deployBlock) internal {
        string memory key = "deployment";
        vm.serializeAddress(key, "address", game);
        vm.serializeUint(key, "chainId", block.chainid);
        string memory json = vm.serializeUint(key, "deployBlock", deployBlock);
        vm.writeJson(json, path);
    }
}
