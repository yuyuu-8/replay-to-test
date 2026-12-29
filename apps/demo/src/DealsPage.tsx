import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDeal,
  listDeals,
  PAGE_SIZE,
  STATUSES,
  updateDeal,
  type Deal,
  type DealPage,
  type DealQuery,
  type DealStatus,
} from './api';
import { hasBug } from './bugs';
import { DealDialog, type DealDraft } from './DealDialog';
import { Select } from './Select';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

const NEXT_SORT = { none: 'asc', asc: 'desc', desc: 'none' } as const;
const ARIA_SORT = { none: 'none', asc: 'ascending', desc: 'descending' } as const;

export function DealsPage() {
  const [query, setQuery] = useState<DealQuery>({
    search: '',
    status: null,
    sort: 'none',
    page: 1,
  });
  const [chip, setChip] = useState<DealStatus | null>(null);
  const [data, setData] = useState<DealPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [dialog, setDialog] = useState<Deal | 'new' | null>(null);
  const latestRequest = useRef(0);

  const load = useCallback(async (next: DealQuery) => {
    const request = ++latestRequest.current;
    const page = await listDeals(next);
    if (request !== latestRequest.current && !hasBug('stale-search')) return;
    setData(page);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(query);
  }, [load, query]);

  function change(patch: Partial<DealQuery>) {
    if (!hasBug('selection-kept')) setSelected(new Set());
    setLoading(true);
    setQuery((current) => ({ ...current, ...patch }));
  }

  function filterByStatus(status: DealStatus | null) {
    change(hasBug('page-not-reset') ? { status } : { status, page: 1 });
    if (status !== null || !hasBug('chip-stays')) setChip(status);
  }

  function toggle(ids: number[], on: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  }

  async function submit(draft: DealDraft) {
    if (dialog === 'new') {
      await createDeal(draft);
      await load(query);
    } else if (dialog) {
      await updateDeal(dialog.id, draft);
      if (!hasBug('row-not-refreshed')) await load(query);
    }
    setDialog(null);
  }

  const rows = data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const allSelected = rows.length > 0 && rows.every((deal) => selected.has(deal.id));

  return (
    <section>
      <div className="toolbar">
        <h1>Deals</h1>
        <input
          type="search"
          placeholder="Search merchant"
          value={query.search}
          onChange={(event) => change({ search: event.target.value, page: 1 })}
        />
        <Select
          label="Status"
          placeholder="Any status"
          value={query.status}
          options={STATUSES}
          onChange={(status) => filterByStatus(status as DealStatus)}
        />
        <button className="primary" onClick={() => setDialog('new')}>
          New deal
        </button>
      </div>

      <div className="chips" data-testid="filter-chips">
        {chip && <span className="chip">Status: {chip}</span>}
        {query.status && (
          <button className="link" onClick={() => filterByStatus(null)}>
            Clear filters
          </button>
        )}
      </div>

      {selected.size > 0 && <p className="selection">{selected.size} selected</p>}

      <table aria-label="Deals" aria-busy={loading}>
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Select all"
                checked={allSelected}
                disabled={rows.length === 0}
                onChange={(event) =>
                  toggle(
                    rows.map((deal) => deal.id),
                    event.target.checked,
                  )
                }
              />
            </th>
            <th>Merchant</th>
            <th>Status</th>
            <th>Manager</th>
            <th aria-sort={ARIA_SORT[query.sort]}>
              <div
                className="sortable"
                onClick={() => change({ sort: NEXT_SORT[query.sort], page: 1 })}
              >
                Amount
              </div>
            </th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((deal) => (
            <tr key={deal.id}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Select ${deal.merchant}`}
                  checked={selected.has(deal.id)}
                  onChange={(event) => toggle([deal.id], event.target.checked)}
                />
              </td>
              <td>{deal.merchant}</td>
              <td>{deal.status}</td>
              <td>{deal.manager}</td>
              <td className="number">{money.format(deal.amount)}</td>
              <td>
                <button className="icon" aria-label="Edit" onClick={() => setDialog(deal)}>
                  ✎
                </button>
              </td>
            </tr>
          ))}
          {!loading && rows.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                No deals found
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="pager">
        <span role="status">{loading ? 'Loading…' : `${data?.total ?? 0} deals`}</span>
        <button disabled={query.page <= 1} onClick={() => change({ page: query.page - 1 })}>
          Previous
        </button>
        <span>
          Page {query.page} of {pages}
        </span>
        <button disabled={query.page >= pages} onClick={() => change({ page: query.page + 1 })}>
          Next
        </button>
      </div>

      {dialog && (
        <DealDialog
          deal={dialog === 'new' ? null : dialog}
          onSubmit={submit}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}
