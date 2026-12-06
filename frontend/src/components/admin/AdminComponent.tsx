import { useState, type FormEvent } from 'react';
import type { Address } from 'viem';
import { adminGivePoints } from '../../blockchain/contractFunctions';
import { useMemberLookup } from '../../hooks/useMemberLookup';
import { useTransaction } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';
import { parsePoints } from '../../utils/points';
import { CardHeading } from '../ui/CardHeading';
import { ShieldIcon } from '../ui/Icons';

type AdminProps = {
  onGiven: () => Promise<void>;
  // The contract's MAX_ADMIN_GRANT. The panel only renders once the config
  // (which includes the owner) has loaded, so this is always known; the
  // contract enforces it regardless.
  maxGrant: bigint;
};

// Only rendered for the contract admin; the contract enforces it regardless.
export function AdminComponent({ onGiven, maxGrant }: AdminProps) {
  const [memberInput, setMemberInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [given, setGiven] = useState<{ to: Address; amount: bigint }>();
  const giveTx = useTransaction();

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

  const canGive =
    member !== undefined && validAmount !== undefined && !giveTx.pending;
  const memberOk = member !== undefined && memberData !== undefined;

  async function handleGive(event: FormEvent) {
    event.preventDefault();
    if (!canGive || !member || validAmount === undefined) return;

    setGiven(undefined);
    const receipt = await giveTx.run(
      () => adminGivePoints(member, validAmount),
      // Refreshes every player on screen, including the member looked up here.
      onGiven,
    );
    if (receipt) {
      setGiven({ to: member, amount: validAmount });
      // Keep the member selected so their updated balance shows.
      setAmountInput('');
    }
  }

  return (
    <form className='card formCard adminCard' onSubmit={handleGive}>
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

      <div className='adminFields'>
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
              setGiven(undefined);
            }}
          />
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
              setGiven(undefined);
            }}
          />
          {amountError && (
            <p id='adminAmount-error' className='txError fieldMessage'>
              {amountError}
            </p>
          )}
        </div>
      </div>

      <button type='submit' className='primaryButton' disabled={!canGive}>
        {giveTx.pending && <span className='spinner' aria-hidden='true' />}
        {giveTx.pending ? 'Giving...' : 'Give Points'}
      </button>

      {giveTx.pending && <p className='txHint'>Waiting for confirmation...</p>}
      {giveTx.error && <p className='txError'>{giveTx.error}</p>}
      {given && (
        <p className='fieldOk txSuccess'>
          Gave {given.amount.toString()} points to {shortenAddress(given.to)}.
        </p>
      )}
    </form>
  );
}
