import { useState, type FormEvent } from 'react';
import type { Address } from 'viem';
import {
  transferPoints,
  type PlayerData,
} from '../../blockchain/contractFunctions';
import { useMemberLookup } from '../../hooks/useMemberLookup';
import type { RefreshOptions } from '../../hooks/usePlayerData';
import { writeKey } from '../../blockchain/pendingWrites';
import { useTransaction } from '../../hooks/useTransaction';
import { shortenAddress } from '../../utils/format';
import { parsePoints } from '../../utils/points';
import { CardHeading } from '../ui/CardHeading';
import { TransferIcon } from '../ui/Icons';
import { TxStatus } from '../ui/TxStatus';

type TransferProps = {
  address?: Address;
  player?: PlayerData;
  // A refresh of the players on screen; see usePlayerData.
  onTransferred: (options?: RefreshOptions) => Promise<void>;
};

export function TransferComponent({
  address,
  player,
  onTransferred,
}: TransferProps) {
  const [recipientInput, setRecipientInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const transferTx = useTransaction<{ to: Address; amount: bigint }>(
    writeKey(address, 'transfer'),
  );
  const sent =
    transferTx.status.phase === 'confirmed'
      ? transferTx.status.result
      : undefined;

  // Undefined after a failed read of a player already seen (BodyComponent
  // keeps this card): the form stays editable, nothing is sent, and no
  // balance is made up.
  const known = player !== undefined;
  const registered = player?.registered ?? false;
  const score = player?.score ?? 0n;

  const { member: recipient, error: recipientError } = useMemberLookup(
    recipientInput,
    address,
  );

  const amount = parsePoints(amountInput);
  let amountError: string | undefined;
  if (amountInput.trim() && amount === undefined) {
    amountError = 'Enter a whole number of points greater than 0.';
  } else if (known && amount !== undefined && amount > score) {
    amountError = `You only have ${score.toString()} points.`;
  }

  const formValid =
    registered &&
    recipient !== undefined &&
    amount !== undefined &&
    amount <= score;
  // Busy (a write in flight or unconfirmed): aria-disabled rather than
  // disabled, so keyboard focus stays on the button; `disabled` is for
  // invalid input only.
  const busy = !transferTx.canRun;
  const canTransfer = formValid && !busy;

  async function handleTransfer(event: FormEvent) {
    event.preventDefault();
    if (!canTransfer || !recipient || amount === undefined) return;

    const transfer = { to: recipient, amount };
    const done = await transferTx.run(
      async (tx) => {
        await transferPoints(address, recipient, amount, tx.onSubmitted);
        return transfer;
      },
      onTransferred,
      () => transfer,
      // The recipient's balance changed too: its failed refetch counts.
      [recipient],
    );
    if (done) {
      setRecipientInput('');
      setAmountInput('');
    }
  }

  return (
    <form className='card formCard' onSubmit={handleTransfer}>
      <CardHeading icon={<TransferIcon />} label='POINTS' title='Transfer Points' />

      <p className='description'>
        Send some of your points to another registered member.
      </p>

      {/* Address, amount and button on one row from 768px (.deskFields). */}
      <div className='deskFields'>
        <div>
          <label htmlFor='transferRecipient'>Member address</label>
          <input
            id='transferRecipient'
            type='text'
            placeholder='0x...'
            autoComplete='off'
            spellCheck={false}
            disabled={known && !registered}
            aria-invalid={recipientError ? true : undefined}
            aria-describedby={recipientError ? 'transferRecipient-error' : undefined}
            value={recipientInput}
            onChange={(e) => {
              setRecipientInput(e.target.value);
              transferTx.reset();
            }}
          />
          <div>
            {recipientError && (
              <p id='transferRecipient-error' className='txError fieldMessage'>
                {recipientError}
              </p>
            )}
            {recipient && <p className='fieldOk fieldMessage'>Registered member</p>}
          </div>
        </div>

        <div>
          <label htmlFor='transferAmount'>Amount</label>
          <input
            id='transferAmount'
            type='number'
            min='1'
            step='1'
            placeholder='Amount of points'
            disabled={known && !registered}
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              transferTx.reset();
            }}
          />
          <div>
            {amountError && <p className='txError fieldMessage'>{amountError}</p>}
            {!known && (
              <p className='txHint fieldMessage'>
                Can't read your points right now, so nothing can be sent yet.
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
          aria-describedby={transferTx.sendDescription}
        >
          {transferTx.pending && <span className='spinner' aria-hidden='true' />}
          {transferTx.pending ? 'Transferring...' : 'Transfer Points'}
        </button>
      </div>

      <TxStatus
        state={transferTx.status}
        // This card's refresh, not the one stored by the card that sent it
        // (it may have remounted); the sent transfer's details and recipient
        // stay stored and are passed to it.
        onCheckAgain={() => void transferTx.checkAgain({ onSettled: onTransferred })}
        checking={transferTx.checking}
        pausedHintId={transferTx.pausedHintId}
        success={
          sent &&
          `Sent ${sent.amount.toString()} points to ${shortenAddress(sent.to)}.`
        }
      />
    </form>
  );
}
