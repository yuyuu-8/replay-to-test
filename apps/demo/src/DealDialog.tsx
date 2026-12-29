import { useState } from 'react';
import { MANAGERS, type Deal } from './api';
import { hasBug } from './bugs';
import { Select } from './Select';

export interface DealDraft {
  merchant: string;
  manager: string;
  amount: number;
  note: string;
}

interface Props {
  deal: Deal | null;
  onSubmit: (draft: DealDraft) => Promise<void>;
  onClose: () => void;
}

const abandonedNotes = new Map<number, string>();

function formatAmount(text: string): string {
  return text.replace(/[^\d-]/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function DealDialog({ deal, onSubmit, onClose }: Props) {
  const [merchant, setMerchant] = useState(deal?.merchant ?? '');
  const [manager, setManager] = useState<string | null>(deal?.manager ?? null);
  const [amount, setAmount] = useState(deal ? formatAmount(String(deal.amount)) : '');
  const [note, setNote] = useState(
    (deal && hasBug('draft-kept') ? abandonedNotes.get(deal.id) : undefined) ?? deal?.note ?? '',
  );
  const [wasInvalid, setWasInvalid] = useState(false);
  const [busy, setBusy] = useState(false);

  const numeric = Number(amount.replace(/,/g, ''));
  const amountError = amount !== '' && !(numeric >= 1000) ? 'The minimum amount is 1,000' : '';
  const complete = merchant.trim() !== '' && manager !== null && amount !== '' && !amountError;
  const stuck = hasBug('save-stuck') && wasInvalid;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!complete) return;
    if (busy && !hasBug('double-create')) return;
    setBusy(true);
    await onSubmit({ merchant: merchant.trim(), manager: manager!, amount: numeric, note });
  }

  function cancel() {
    if (deal) abandonedNotes.set(deal.id, note);
    onClose();
  }

  return (
    <div className="backdrop">
      <form
        className="card dialog"
        role="dialog"
        aria-modal="true"
        aria-label={deal ? 'Edit deal' : 'New deal'}
        onSubmit={submit}
      >
        <h2>{deal ? 'Edit deal' : 'New deal'}</h2>
        <label>
          Merchant
          <input value={merchant} onChange={(event) => setMerchant(event.target.value)} />
        </label>
        <div className="field">
          <span>Manager</span>
          <Select
            label="Manager"
            placeholder="Choose a manager"
            value={manager}
            options={MANAGERS}
            onChange={setManager}
          />
        </div>
        <label>
          Amount
          <input
            inputMode="numeric"
            value={amount}
            onChange={(event) => setAmount(formatAmount(event.target.value))}
            onBlur={() => setWasInvalid(wasInvalid || amountError !== '')}
          />
        </label>
        {amountError && <p role="alert">{amountError}</p>}
        {deal && (
          <label>
            Note
            <textarea value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        )}
        <div className="actions">
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={!complete || stuck}>
            {deal ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}
