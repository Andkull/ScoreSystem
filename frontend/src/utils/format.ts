import type { Hex } from "viem";

// Works for any 0x value: addresses and transaction hashes.
export function shortenAddress(address: Hex) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function formatDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${seconds}s`
    : `${minutes}m ${seconds}s`;
}

// How long the wait between two guesses is: "24h", or in full when it isn't
// whole hours. Undefined until the config loads, and for no wait at all.
export function cooldownLength(cooldownTime?: bigint) {
  if (cooldownTime === undefined || cooldownTime === 0n) return undefined;
  const seconds = Number(cooldownTime);
  return seconds % 3600 === 0 ? `${seconds / 3600}h` : formatDuration(seconds);
}

// Undefined until the config loads: a bare "Cooldown" chip would read as
// "you're on cooldown", so the badge is left out instead.
export function formatCooldown(cooldownTime?: bigint) {
  if (cooldownTime === undefined) return undefined;
  const length = cooldownLength(cooldownTime);
  return length ? `${length} cooldown` : 'No cooldown';
}

// The countdown as the board's two five-cell words: hours and minutes, then
// minutes and seconds in the last hour, so the flaps only tick every second
// when the wait is nearly over.
export function clockWords(totalSeconds: number): [string, string] {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const two = (n: number) => n.toString().padStart(2, '0');
  return hours > 0
    ? [`${hours}H`, `${two(minutes)}M`]
    : [`${two(minutes)}M`, `${two(seconds)}S`];
}
