import { useState, type FormEvent } from 'react';
import type { Address } from 'viem';
import { adminGivePoints } from '../../blockchain/contractFunctions';
import { useMemberLookup } from '../../hooks/useMemberLookup';
import type { RefreshOptions } from '../../hooks/usePlayerData';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';
import { parsePoints } from '../../utils/points';
import { CardHeading } from '../ui/CardHeading';
import { ShieldIcon } from '../ui/Icons';
import { TxStatus } from '../ui/TxStatus';

type AdminProps = {
  // The admin's account, so an unconfirmed award survives a remount.
  account?: Address;
  // A refresh of the players on screen; see usePlayerData.
  onGiven: (options?: RefreshOptions) => Promise<void>;
  // The contract's MAX_ADMIN_GRANT. The panel only renders once the config
  // (which includes the owner) has loaded, so this is always known; the
  // contract enforces it regardless.
  maxGrant: bigint;
};

// Only rendered for the contract admin; the contract enforces it regardless.
export function AdminComponent({ account, onGiven, maxGrant }: AdminProps) {
  const [memberInput, setMemberInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const giveTx = useTransaction<{ to: Address; amount: bigint }>(
    writeKey(account, 'admin'),
  );
  const given =
    giveTx.status.phase === 'confirmed' ? giveTx.status.result : undefined;

  const {
    member,
    data: memberData,
    error: memberError,
  } = useMemberLookup(memberInput);

  const parsed = parsePoints(amountInput);
  const overLimit = parsed !== undefined && parsed > maxGrant;
  // The amount that may be sent: parsed and within the cap.
  const validAmount = overLimit ? undefined : parsed;
  const amountError =
    amountInput.trim() && parsed === undefined
      ? 'Enter a whole number of points greater than 0.'
      : overLimit
        ? `You can award at most ${maxGrant} points at a time.`
        : undefined;

  const formValid = member !== undefined && validAmount !== undefined;
  // Busy (a write in flight or unconfirmed): aria-disabled rather than
  // disabled, so keyboard focus stays on the button; `disabled` is for
  // invalid input only.
  const busy = !giveTx.canRun;
  const canGive = formValid && !busy;
  const memberOk = member !== undefined && memberData !== undefined;

  async function handleGive(event: FormEvent) {
    event.preventDefault();
    if (!canGive || !member || validAmount === undefined) return;

    const given = { to: member, amount: validAmount };
    const done = await giveTx.run(
      async (tx) => {
        await adminGivePoints(account, member, validAmount, tx.onSubmitted);
        return given;
      },
      onGiven,
      () => given,
      // Refreshes every player on screen, including the member looked up
      // here, whose failed refetch counts.
      [member],
    );
    if (done) {
      // Keep the member selected so their updated balance shows.
      setAmountInput('');
    }
  }

  return (
    <form className='card formCard' onSubmit={handleGive}>
      <CardHeading
        icon={<ShieldIcon />}
        label='ADMIN'
        title='Give Points'
        aside={<span className='badge admin'>Admin only</span>}
      />

      <p className='description'>
        Award points to any registered member, up to {maxGrant.toString()}{' '}
        points at a time. Only you, the contract admin, can see this panel.
      </p>

      {/* Address, amount and button on one row from 768px (.deskFields). */}
      <div className='deskFields'>
        <div>
          <label htmlFor='adminMember'>Member address</label>
          <input
            id='adminMember'
            type='text'
            placeholder='0x...'
            autoComplete='off'
            spellCheck={false}
            aria-invalid={memberError ? true : undefined}
            aria-describedby={
              memberError
                ? 'adminMember-error'
                : memberOk
                  ? 'adminMember-ok'
                  : undefined
            }
            value={memberInput}
            onChange={(e) => {
              setMemberInput(e.target.value);
              giveTx.reset();
            }}
          />
          <div>
            {memberError && (
              <p id='adminMember-error' className='txError fieldMessage'>
                {memberError}
              </p>
            )}
            {memberOk && (
              <p id='adminMember-ok' className='fieldOk fieldMessage'>
                Registered member, {memberData.score.toString()} points
              </p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor='adminAmount'>Amount</label>
          <input
            id='adminAmount'
            type='number'
            min='1'
            max={maxGrant.toString()}
            step='1'
            placeholder='Amount of points'
            aria-invalid={amountError ? true : undefined}
            aria-describedby={amountError ? 'adminAmount-error' : undefined}
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              giveTx.reset();
            }}
          />
          <div>
            {amountError && (
              <p id='adminAmount-error' className='txError fieldMessage'>
                {amountError}
              </p>
            )}
          </div>
        </div>

        <button
          type='submit'
          // The calm zone's utility: the orange stays with the game's action.
          className='secondaryButton'
          disabled={!formValid}
          aria-disabled={busy || undefined}
          aria-describedby={giveTx.sendDescription}
        >
          {giveTx.pending && <span className='spinner' aria-hidden='true' />}
          {giveTx.pending ? 'Giving...' : 'Give Points'}
        </button>
      </div>

      <TxStatus
        state={giveTx.status}
        // This card's refresh; see TransferComponent.
        onCheckAgain={() => void giveTx.checkAgain({ onSettled: onGiven })}
        checking={giveTx.checking}
        pausedHintId={giveTx.pausedHintId}
        success={
          given &&
          `Gave ${given.amount.toString()} points to ${shortenAddress(given.to)}.`
        }
      />
    </form>
  );
}
