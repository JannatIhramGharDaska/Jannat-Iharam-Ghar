'use client';

import { useEffect, useState } from 'react';
import PromotionImage from './PromotionImage';

type Option = { id: string; name: string; sku?: string };
type Override = { type: 'PERCENT' | 'FIXED'; value: string | number };
type Kind = 'QUANTITY' | 'SALE';

function newDraft(kind: Kind) {
  return {
    id: '', kind, name: '', message: '', type: 'PERCENT', value: '10', active: false,
    startsAt: '', endsAt: '', productIds: [] as string[], categoryIds: [] as string[],
    allowCoupons: false, allowOffers: false,
    settings: {
      minimum: 2, reward: 1, maxApplications: 1, mixVariants: true,
      subtitle: '', banner: '', badge: '', button: '', homepage: true,
      countdown: false, order: 0, overrides: {} as Record<string, Override>,
    },
  };
}

type Draft = ReturnType<typeof newDraft>;
const input = 'block mt-1 w-full rounded border border-[#765629] bg-[#171717] p-2 text-[#F5E6BB]';
const button = 'rounded border border-[#A57C35] bg-[#211A0E] px-4 py-2 text-[#FFD76A] disabled:opacity-50';
const localDate = (value: string) => value ? new Date(+new Date(value) + 5 * 3600000).toISOString().slice(0, 16) : '';
const toggle = (values: string[], id: string) => values.includes(id) ? values.filter((value) => value !== id) : [...values, id];

export default function PromotionManager({ kind, products, categories }: { kind: Kind; products: Option[]; categories: Option[] }) {
  const sale = kind === 'SALE';
  const [draft, setDraft] = useState(() => newDraft(kind));
  const [rows, setRows] = useState<Draft[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/promotions?kind=' + kind, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load promotions.');
      setRows(result.promotions);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load promotions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [kind]);

  function settings(patch: Partial<Draft['settings']>) {
    setDraft((previous) => ({ ...previous, settings: { ...previous.settings, ...patch } }));
  }

  async function save(value: Draft) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/promotions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save promotion.');
      setNotice('Promotion saved.');
      setDraft(newDraft(kind));
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save promotion.');
    } finally {
      setSaving(false);
    }
  }

  function edit(row: Draft) {
    setDraft({
      ...newDraft(kind), ...row, startsAt: localDate(row.startsAt), endsAt: localDate(row.endsAt),
      settings: { ...newDraft(kind).settings, ...row.settings },
    });
  }

  const matches = products.filter((product) => (product.name + ' ' + (product.sku ?? '')).toLowerCase().includes(search.toLowerCase()));
  const status = (row: Draft) => !row.active ? 'Disabled'
    : row.endsAt && +new Date(row.endsAt) <= Date.now() ? 'Expired'
    : row.startsAt && +new Date(row.startsAt) > Date.now() ? 'Scheduled' : 'Active';

  return (
    <section className="space-y-5 rounded-xl border border-[#765629] bg-[#141414] p-4 text-[#F5E6BB] sm:p-6">
      <h2 className="text-xl font-bold text-[#FFD76A]">{sale ? 'Sale Management' : 'Quantity Discounts'}</h2>
      {loading ? <p role="status">Loading promotions…</p> : rows.length === 0 ? <p>No promotions yet.</p> : (
        <ul className="divide-y divide-[#765629]">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 py-2">
              <strong className="mr-auto">{row.name} <small className="font-normal">({status(row)})</small></strong>
              <button type="button" className={button} disabled={saving} onClick={() => edit(row)}>Edit</button>
              <button type="button" className={button} disabled={saving} onClick={() => {
                if (window.confirm((row.active ? 'Disable ' : 'Enable ') + row.name + '?')) {
                  void save({ ...row, active: !row.active, startsAt: localDate(row.startsAt), endsAt: localDate(row.endsAt) });
                }
              }}>{row.active ? 'Disable' : 'Enable'}</button>
            </li>
          ))}
        </ul>
      )}
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(draft); }}>
        <h3 className="font-semibold">{draft.id ? 'Edit ' + draft.name : sale ? 'New sale campaign' : 'New quantity discount'}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Name<input className={input} required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>Discount type<select className={input} value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })}>
            <option value="PERCENT">{sale ? 'Percentage off' : 'Buy X, get percentage off'}</option>
            <option value="FIXED">{sale ? 'Fixed PKR off' : 'Buy X, get fixed PKR off'}</option>
            {!sale && <><option value="GET_PERCENT">Buy X, get Y at a percentage off</option><option value="FREE">Buy X, get Y free</option></>}
          </select></label>
          {draft.type !== 'FREE' && <label>{draft.type === 'FIXED' ? 'Amount (PKR)' : 'Percentage'}<input className={input} required type="number" min="0.01" step="0.01" max={draft.type === 'FIXED' ? 1000000000 : 100} value={draft.value} onChange={(event) => setDraft({ ...draft, value: event.target.value })} /></label>}
          <label>Start (Pakistan time)<input className={input} type="datetime-local" value={draft.startsAt} onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })} /></label>
          <label>End (Pakistan time)<input className={input} type="datetime-local" value={draft.endsAt} onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })} /></label>
          <label className="sm:col-span-2">{sale ? 'Description' : 'Customer-facing message'}<textarea className={input} value={draft.message} onChange={(event) => setDraft({ ...draft, message: event.target.value })} /></label>
          {sale ? (
            <>
              {(['subtitle', 'badge', 'button', 'banner'] as const).map((field) => (
                <label key={field} className="capitalize">{field === 'banner' ? 'Banner URL' : field === 'button' ? 'Button text' : field}
                  <input className={input} value={draft.settings[field]} onChange={(event) => settings({ [field]: event.target.value })} />
                </label>
              ))}
              <PromotionImage slot="sale-banner" onUpload={(banner) => settings({ banner })} />
              <label>Homepage display order<input className={input} type="number" min="0" value={draft.settings.order} onChange={(event) => settings({ order: Number(event.target.value) })} /></label>
              <label><input type="checkbox" checked={draft.settings.homepage} onChange={(event) => settings({ homepage: event.target.checked })} /> Show on homepage</label>
              <label><input type="checkbox" checked={draft.settings.countdown} onChange={(event) => settings({ countdown: event.target.checked })} /> Show countdown</label>
            </>
          ) : (
            <>
              <label>Minimum qualifying quantity<input className={input} type="number" min="1" required value={draft.settings.minimum} onChange={(event) => settings({ minimum: Number(event.target.value) })} /></label>
              {(draft.type === 'FREE' || draft.type === 'GET_PERCENT') && <label>Reward quantity<input className={input} type="number" min="1" required value={draft.settings.reward} onChange={(event) => settings({ reward: Number(event.target.value) })} /></label>}
              <label>Maximum applications per order<input className={input} type="number" min="1" required value={draft.settings.maxApplications} onChange={(event) => settings({ maxApplications: Number(event.target.value) })} /></label>
              <label><input type="checkbox" checked={draft.settings.mixVariants} onChange={(event) => settings({ mixVariants: event.target.checked })} /> Combine variants of the same product</label>
            </>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Categories</legend>
          <div className="flex flex-wrap gap-3">
            {categories.map((category) => <label key={category.id}><input type="checkbox" checked={draft.categoryIds.includes(category.id)} onChange={() => setDraft({ ...draft, categoryIds: toggle(draft.categoryIds, category.id) })} /> {category.name}</label>)}
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="font-semibold">Products ({draft.productIds.length} selected)</legend>
          {!sale && <p className="text-sm">Leave product and category selections empty for a storewide offer.</p>}
          <input className={input} aria-label="Search products" placeholder="Search by product name or SKU" value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="max-h-48 space-y-2 overflow-auto rounded border border-[#765629] p-2">
            {matches.length === 0 && <p>No matching products.</p>}
            {matches.map((product) => (
              <label key={product.id} className="block">
                <input type="checkbox" checked={draft.productIds.includes(product.id)} onChange={() => {
                  const overrides = { ...draft.settings.overrides };
                  delete overrides[product.id];
                  setDraft({ ...draft, productIds: toggle(draft.productIds, product.id), settings: { ...draft.settings, overrides } });
                }} /> {product.name} {product.sku && <small>({product.sku})</small>}
              </label>
            ))}
          </div>
        </fieldset>
        {sale && draft.productIds.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="font-semibold">Product discount overrides</legend>
            {products.filter((product) => draft.productIds.includes(product.id)).map((product) => {
              const override = draft.settings.overrides[product.id];
              const setOverride = (next?: Override) => {
                const overrides = { ...draft.settings.overrides };
                if (next) overrides[product.id] = next;
                else delete overrides[product.id];
                settings({ overrides });
              };
              return (
                <div key={product.id} className="grid gap-2 sm:grid-cols-3">
                  <label><input type="checkbox" checked={!!override} onChange={(event) => setOverride(event.target.checked ? { type: 'PERCENT', value: 10 } : undefined)} /> {product.name}</label>
                  {override && <>
                    <select aria-label={product.name + ' override type'} className={input} value={override.type} onChange={(event) => setOverride({ ...override, type: event.target.value as Override['type'] })}><option value="PERCENT">Percentage</option><option value="FIXED">Fixed PKR</option></select>
                    <input aria-label={product.name + ' override amount'} className={input} type="number" min="0.01" step="0.01" required value={override.value} onChange={(event) => setOverride({ ...override, value: event.target.value })} />
                  </>}
                </div>
              );
            })}
          </fieldset>
        )}
        <div className="flex flex-wrap gap-4">
          <label><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Enabled</label>
          <label><input type="checkbox" checked={draft.allowCoupons} onChange={(event) => setDraft({ ...draft, allowCoupons: event.target.checked })} /> Allow coupons</label>
          <label><input type="checkbox" checked={draft.allowOffers} onChange={(event) => setDraft({ ...draft, allowOffers: event.target.checked })} /> Allow combining with automatic offers</label>
        </div>
        {error && <p role="alert" className="text-red-300">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="flex gap-2">
          <button className={button} disabled={saving}>{saving ? 'Saving…' : 'Save promotion'}</button>
          {draft.id && <button className={button} type="button" onClick={() => setDraft(newDraft(kind))}>Cancel</button>}
        </div>
      </form>
    </section>
  );
}
