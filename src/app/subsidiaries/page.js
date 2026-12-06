'use client';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import DashboardLayout from '@/components/Layout/DashboardLayout';
import CustomSelect from '@/components/UI/CustomSelect';
import { hasPermission } from '@/lib/permissions';
import { getSubsidiaries, createSubsidiary, updateSubsidiary, deleteSubsidiary } from '@/lib/api';
import { invalidateEntities, setEntityScope, PARENT_ENTITY } from '@/lib/entityScope';
import { suggestEntityCode } from '@/lib/entityCode';
import {
  Network, Plus, Building2, Search, MoreVertical, Pencil, Power, Trash2, X, Loader2, AlertCircle,
  CheckCircle, Wallet, TrendingUp, TrendingDown, Clock, LayoutDashboard, ArrowRightLeft, Crown, Landmark,
} from 'lucide-react';

const EMPTY_FORM = {
  name: '', code: '', legalName: '', industry: '', description: '',
  registrationNo: '', taxNo: '', incorporationDate: '', ownershipPercent: '100',
  email: '', phone: '', address: '', country: 'Bangladesh', currency: 'BDT',
};

const CURRENCY_OPTIONS = [
  { value: 'BDT', label: 'BDT - Bangladeshi Taka' },
  { value: 'USD', label: 'USD - US Dollar' },
  { value: 'EUR', label: 'EUR - Euro' },
  { value: 'GBP', label: 'GBP - British Pound' },
];

const STATUS_FILTERS = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

const money = (v) => `BDT ${Math.round(v || 0).toLocaleString()}`;
const EMPTY_STATS = { balance: 0, inflow: 0, outflow: 0, investment: 0, transactions: 0, pending: 0, accounts: 0 };

/** Parent > 50% = subsidiary; 100% = wholly owned. Lower stakes are labelled as such so the books stay honest. */
const ownershipLabel = (p) => {
  const pct = Number(p ?? 100);
  if (pct >= 100) return 'Wholly owned';
  if (pct > 50) return `${pct}% owned · Majority`;
  return `${pct}% owned · Minority stake`;
};

export default function SubsidiariesPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const canManage = hasPermission(user, 'subsidiaries');

  const [group, setGroup] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Create / edit modal
  const [editing, setEditing] = useState(null); // null = closed, {} = new, subsidiary = edit
  const [form, setForm] = useState(EMPTY_FORM);
  const [codeTouched, setCodeTouched] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Card menus and confirmations
  const [openMenuId, setOpenMenuId] = useState(null);
  const menuRef = useRef(null);
  const [confirm, setConfirm] = useState(null); // { kind: 'status' | 'delete', subsidiary }
  const [confirmBusy, setConfirmBusy] = useState(false);

  const flash = (type, text) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 5000);
  };

  // Bumped after every change to reload the group with fresh figures
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey(k => k + 1);

  useEffect(() => {
    if (authLoading || !user || !canManage) return;
    let cancelled = false;
    getSubsidiaries({ stats: 1 })
      .then(res => { if (!cancelled) setGroup(res.data); })
      .catch(err => {
        if (cancelled) return;
        setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to load subsidiaries.' });
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [authLoading, user, canManage, refreshKey]);

  useEffect(() => {
    const onClick = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setOpenMenuId(null); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const subsidiaries = useMemo(() => group?.subsidiaries || [], [group]);
  const stats = useMemo(() => group?.stats || {}, [group]);
  const statsFor = (id) => stats[id] || EMPTY_STATS;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subsidiaries.filter(s =>
      (statusFilter === 'all' || s.status === statusFilter) &&
      (!q || [s.name, s.code, s.legalName, s.industry, s.registrationNo].some(v => v?.toLowerCase().includes(q)))
    );
  }, [subsidiaries, search, statusFilter]);

  // Group-level figures: every entity's accounts and approved postings
  const totals = useMemo(() => Object.values(stats).reduce((t, e) => ({
    balance: t.balance + e.balance,
    inflow: t.inflow + e.inflow,
    outflow: t.outflow + e.outflow,
    pending: t.pending + e.pending,
  }), { balance: 0, inflow: 0, outflow: 0, pending: 0 }), [stats]);
  const activeCount = subsidiaries.filter(s => s.status === 'active').length;

  // --- Create / edit ---
  const openCreate = () => {
    setForm(EMPTY_FORM);
    setCodeTouched(false);
    setFormError('');
    setEditing({});
  };

  const openEdit = (sub) => {
    setOpenMenuId(null);
    setForm({
      ...EMPTY_FORM,
      ...Object.fromEntries(Object.keys(EMPTY_FORM).map(k => [k, sub[k] ?? EMPTY_FORM[k]])),
      ownershipPercent: String(sub.ownershipPercent ?? 100),
      incorporationDate: sub.incorporationDate ? sub.incorporationDate.slice(0, 10) : '',
    });
    setCodeTouched(true);
    setFormError('');
    setEditing(sub);
  };

  const closeForm = () => { if (!saving) setEditing(null); };

  const setField = (name, value) => {
    setForm(prev => {
      const next = { ...prev, [name]: value };
      // Keep suggesting a code from the name until the user types their own
      if (name === 'name' && !codeTouched) next.code = value.trim() ? suggestEntityCode(value) : '';
      return next;
    });
  };
  const onInput = (e) => {
    if (e.target.name === 'code') setCodeTouched(true);
    setField(e.target.name, e.target.name === 'code' ? e.target.value.toUpperCase() : e.target.value);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim()) return setFormError('Subsidiary name is required.');
    const pct = Number(form.ownershipPercent);
    if (!(pct > 0 && pct <= 100)) return setFormError('Ownership must be between 0 and 100%.');

    setSaving(true);
    try {
      const payload = { ...form, ownershipPercent: pct };
      if (editing?._id) {
        await updateSubsidiary(editing._id, payload);
        flash('success', `${form.name} updated.`);
      } else {
        const res = await createSubsidiary(payload);
        flash('success', `${res.data.name} (${res.data.code}) created. You can now add its bank accounts and post transactions to it.`);
      }
      setEditing(null);
      invalidateEntities();
      refresh();
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to save subsidiary.');
    } finally {
      setSaving(false);
    }
  };

  // --- Status / delete ---
  const runConfirm = async () => {
    const { kind, subsidiary } = confirm;
    setConfirmBusy(true);
    try {
      if (kind === 'delete') {
        await deleteSubsidiary(subsidiary._id);
        flash('success', `${subsidiary.name} deleted.`);
      } else {
        const status = subsidiary.status === 'active' ? 'inactive' : 'active';
        await updateSubsidiary(subsidiary._id, { status });
        flash('success', `${subsidiary.name} ${status === 'active' ? 'reactivated' : 'deactivated'}.`);
      }
      invalidateEntities();
      refresh();
    } catch (err) {
      flash('error', err.response?.data?.message || 'Action failed.');
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  };

  // Jump into an entity's books: the header switcher follows
  const goTo = (entityId, path) => {
    setEntityScope(user?._id, entityId);
    router.push(path);
  };
  const canViewDashboard = hasPermission(user, 'dashboard');
  const canRecord = hasPermission(user, 'create_transaction');
  const canAccounts = hasPermission(user, 'accounts');

  if (authLoading || (canManage && loading)) {
    return (
      <DashboardLayout>
        <div className="loading-wrap"><Loader2 className="spin" size={32} /></div>
        <style jsx>{`
          .loading-wrap { display: flex; align-items: center; justify-content: center; height: 16rem; color: #94a3b8; }
          .loading-wrap :global(.spin) { animation: spin 1s linear infinite; }
          @keyframes spin { to { transform: rotate(360deg); } }
        `}</style>
      </DashboardLayout>
    );
  }

  if (!canManage) {
    return (
      <DashboardLayout>
        <div className="access-denied">
          <AlertCircle size={40} />
          <h3>Access Restricted</h3>
          <p>You have not been given access to manage subsidiaries.</p>
        </div>
        <style jsx>{`
          .access-denied { max-width: 420px; margin: 4rem auto; padding: 2.5rem 2rem; text-align: center; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; color: #94a3b8; }
          .access-denied h3 { margin: 1rem 0 0.5rem; font-size: 1.125rem; font-weight: 800; color: #0f172a; }
          .access-denied p { margin: 0; font-size: 0.875rem; color: #64748b; }
        `}</style>
      </DashboardLayout>
    );
  }

  const parentStats = statsFor('parent');

  return (
    <DashboardLayout>
      <div className="subs-page animate-fade-in">
        {/* Header */}
        <div className="page-head">
          <div className="title-area">
            <div className="icon-tile"><Network size={26} /></div>
            <div>
              <h2>Subsidiaries</h2>
              <p>Run every company in your group from one place, each with its own books</p>
            </div>
          </div>
          <button className="btn-primary" onClick={openCreate}>
            <Plus size={16} /> New Subsidiary
          </button>
        </div>

        {message && (
          <div className={`banner ${message.type}`}>
            {message.type === 'error' ? <AlertCircle size={18} /> : <CheckCircle size={18} />}
            <span>{message.text}</span>
          </div>
        )}

        {/* Group summary */}
        <div className="summary-grid">
          <SummaryTile icon={<Building2 size={18} />} tone="indigo" label="Entities in Group" value={1 + subsidiaries.length}
            sub={`${activeCount} active subsidiar${activeCount === 1 ? 'y' : 'ies'}`} />
          <SummaryTile icon={<Wallet size={18} />} tone="blue" label="Consolidated Balance" value={money(totals.balance)} sub="All entities' accounts" />
          <SummaryTile icon={<TrendingUp size={18} />} tone="green" label="Group Inflow" value={money(totals.inflow)} sub={`Outflow ${money(totals.outflow)}`} />
          <SummaryTile icon={<Clock size={18} />} tone="amber" label="Pending Approval" value={totals.pending} sub="Across the group" />
        </div>

        {/* Parent company */}
        <h3 className="section-title">Parent Company</h3>
        <div className="entity-card parent-card">
          <div className="ec-head">
            <div className="ec-title-group">
              <div className="ec-icon parent"><Crown size={18} /></div>
              <div className="ec-titles">
                <h4>{group?.parent?.name}</h4>
                <div className="chips"><span className="chip chip-parent">Parent</span></div>
              </div>
            </div>
            {hasPermission(user, 'business_admin') && (
              <Link href="/business-administration" className="ec-link">Company details</Link>
            )}
          </div>
          <EntityFigures s={parentStats} />
          <div className="ec-actions">
            {canViewDashboard && (
              <button className="btn-ghost" onClick={() => goTo(PARENT_ENTITY, '/dashboard')}><LayoutDashboard size={15} /> Dashboard</button>
            )}
            {canRecord && (
              <button className="btn-ghost" onClick={() => goTo(PARENT_ENTITY, '/transactions/create')}><ArrowRightLeft size={15} /> Record Transaction</button>
            )}
          </div>
        </div>

        {/* Subsidiaries */}
        <div className="list-head">
          <h3 className="section-title">Subsidiaries <span className="count">{subsidiaries.length}</span></h3>
          {subsidiaries.length > 0 && (
            <div className="toolbar">
              <div className="search">
                <Search size={15} />
                <input placeholder="Search name, code, registration…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search subsidiaries" />
              </div>
              <div className="status-filter">
                <CustomSelect size="sm" ariaLabel="Status filter" value={statusFilter} onChange={setStatusFilter} options={STATUS_FILTERS} />
              </div>
            </div>
          )}
        </div>

        {subsidiaries.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><Network size={30} /></div>
            <h3>No subsidiaries yet</h3>
            <p>
              Add a subsidiary to keep its transactions and bank accounts separate from {group?.parent?.name}.
              You will be able to post to it, approve its transactions, and see its figures on their own or consolidated with the group.
            </p>
            <button className="btn-primary" onClick={openCreate}><Plus size={16} /> Create your first subsidiary</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty small"><p>No subsidiaries match your search.</p></div>
        ) : (
          <div className="cards-grid">
            {filtered.map(sub => {
              const s = statsFor(sub._id);
              const inactive = sub.status !== 'active';
              const isEmpty = s.transactions === 0 && s.pending === 0 && s.accounts === 0;
              return (
                <div key={sub._id} className={`entity-card ${inactive ? 'inactive' : ''}`}>
                  <div className="ec-head">
                    <div className="ec-title-group">
                      <div className="ec-icon"><Building2 size={18} /></div>
                      <div className="ec-titles">
                        <h4 title={sub.name}>{sub.name}</h4>
                        <div className="chips">
                          <span className="chip chip-code">{sub.code}</span>
                          <span className={`chip ${inactive ? 'chip-inactive' : 'chip-active'}`}>{inactive ? 'Inactive' : 'Active'}</span>
                        </div>
                      </div>
                    </div>
                    <div className="menu-wrap" ref={openMenuId === sub._id ? menuRef : null}>
                      <button className="icon-btn" aria-label={`Actions for ${sub.name}`} onClick={() => setOpenMenuId(openMenuId === sub._id ? null : sub._id)}>
                        <MoreVertical size={16} />
                      </button>
                      {openMenuId === sub._id && (
                        <div className="menu">
                          <button onClick={() => openEdit(sub)}><Pencil size={14} /> Edit details</button>
                          <button onClick={() => { setOpenMenuId(null); setConfirm({ kind: 'status', subsidiary: sub }); }}>
                            <Power size={14} /> {inactive ? 'Reactivate' : 'Deactivate'}
                          </button>
                          <button
                            className="danger"
                            disabled={!isEmpty}
                            title={isEmpty ? undefined : 'Subsidiaries with accounts or transactions can only be deactivated'}
                            onClick={() => { setOpenMenuId(null); setConfirm({ kind: 'delete', subsidiary: sub }); }}
                          >
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <dl className="ec-meta">
                    <div><dt>Ownership</dt><dd>{ownershipLabel(sub.ownershipPercent)}</dd></div>
                    <div><dt>Legal name</dt><dd>{sub.legalName || sub.name}</dd></div>
                    {sub.industry && <div><dt>Industry</dt><dd>{sub.industry}</dd></div>}
                    {sub.registrationNo && <div><dt>Reg. No.</dt><dd className="mono">{sub.registrationNo}</dd></div>}
                  </dl>

                  <EntityFigures s={s} />

                  <div className="ec-actions">
                    {canViewDashboard && (
                      <button className="btn-ghost" onClick={() => goTo(sub._id, '/dashboard')}><LayoutDashboard size={15} /> Dashboard</button>
                    )}
                    {canRecord && !inactive && (
                      <button className="btn-ghost" onClick={() => goTo(sub._id, '/transactions/create')}><ArrowRightLeft size={15} /> Record</button>
                    )}
                    {canAccounts && (
                      <button className="btn-ghost" onClick={() => goTo(sub._id, '/accounts')}><Landmark size={15} /> Accounts</button>
                    )}
                  </div>
                  {!inactive && s.accounts === 0 && (
                    <p className="hint">Add a bank account for {sub.code} before posting transactions with an account.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / edit modal */}
      {editing && (
        <div className="overlay" onClick={e => e.target === e.currentTarget && closeForm()}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="sub-modal-title">
            <div className="modal-head">
              <div>
                <h2 id="sub-modal-title">{editing._id ? 'Edit Subsidiary' : 'New Subsidiary'}</h2>
                <p>{editing._id ? `Update the details of ${editing.name}` : `Register a company owned by ${group?.parent?.name}`}</p>
              </div>
              <button className="icon-btn" onClick={closeForm} aria-label="Close"><X size={16} /></button>
            </div>

            <form onSubmit={handleSave} className="modal-body">
              {formError && <div className="banner error compact"><AlertCircle size={16} /><span>{formError}</span></div>}

              <div className="section-label">Identity</div>
              <div className="grid-2">
                <Field label="Subsidiary name" required full>
                  <input name="name" value={form.name} onChange={onInput} placeholder="e.g. Arionys Technologies" maxLength={120} autoFocus required />
                </Field>
                <Field label="Short code" required hint="Shown on reports and badges. 2–12 letters, numbers or dashes.">
                  <input name="code" value={form.code} onChange={onInput} placeholder="e.g. ATL" maxLength={12} className="mono" required />
                </Field>
                <Field label="Industry">
                  <input name="industry" value={form.industry} onChange={onInput} placeholder="e.g. Software" />
                </Field>
                <Field label="Registered legal name" full>
                  <input name="legalName" value={form.legalName} onChange={onInput} placeholder="As on the certificate of incorporation" />
                </Field>
              </div>

              <div className="section-label">Legal &amp; Ownership</div>
              <div className="grid-2">
                <Field label="Registration number">
                  <input name="registrationNo" value={form.registrationNo} onChange={onInput} placeholder="e.g. C-123456" />
                </Field>
                <Field label="Tax ID (TIN/BIN)">
                  <input name="taxNo" value={form.taxNo} onChange={onInput} />
                </Field>
                <Field label="Incorporation date">
                  <input type="date" name="incorporationDate" value={form.incorporationDate} onChange={onInput} max={new Date().toISOString().slice(0, 10)} />
                </Field>
                <Field label="Parent ownership (%)" required hint={ownershipLabel(form.ownershipPercent || 100)}>
                  <input type="number" name="ownershipPercent" value={form.ownershipPercent} onChange={onInput} min="0.01" max="100" step="0.01" required />
                </Field>
              </div>

              <div className="section-label">Contact &amp; Localization</div>
              <div className="grid-2">
                <Field label="Email">
                  <input type="email" name="email" value={form.email} onChange={onInput} placeholder="accounts@company.com" />
                </Field>
                <Field label="Phone">
                  <input name="phone" value={form.phone} onChange={onInput} />
                </Field>
                <Field label="Address" full>
                  <input name="address" value={form.address} onChange={onInput} />
                </Field>
                <Field label="Country">
                  <input name="country" value={form.country} onChange={onInput} />
                </Field>
                <Field label="Reporting currency">
                  <CustomSelect ariaLabel="Reporting currency" value={form.currency} onChange={v => setField('currency', v)} options={CURRENCY_OPTIONS} />
                </Field>
                <Field label="Notes" full>
                  <textarea name="description" value={form.description} onChange={onInput} rows={2} maxLength={1000} placeholder="Purpose of this entity, anything the team should know" />
                </Field>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-outline" onClick={closeForm} disabled={saving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? <Loader2 size={15} className="spin" /> : editing._id ? <CheckCircle size={15} /> : <Plus size={15} />}
                  {editing._id ? 'Save Changes' : 'Create Subsidiary'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmations */}
      {confirm && (
        <div className="overlay">
          <div className="modal small" role="alertdialog" aria-modal="true">
            <div className="modal-body">
              <h3 className="confirm-title">
                {confirm.kind === 'delete' ? 'Delete subsidiary?' : confirm.subsidiary.status === 'active' ? 'Deactivate subsidiary?' : 'Reactivate subsidiary?'}
              </h3>
              <p className="confirm-text">
                {confirm.kind === 'delete'
                  ? <><strong>{confirm.subsidiary.name}</strong> will be removed permanently. This cannot be undone.</>
                  : confirm.subsidiary.status === 'active'
                    ? <>No new transactions or accounts can be posted to <strong>{confirm.subsidiary.name}</strong>. Its history stays in reports, and pending items can still be reviewed.</>
                    : <><strong>{confirm.subsidiary.name}</strong> will accept new transactions and accounts again.</>}
              </p>
              <div className="modal-actions">
                <button className="btn-outline" onClick={() => setConfirm(null)} disabled={confirmBusy}>Cancel</button>
                <button className={confirm.kind === 'delete' ? 'btn-danger' : 'btn-primary'} onClick={runConfirm} disabled={confirmBusy}>
                  {confirmBusy ? 'Working…' : confirm.kind === 'delete' ? 'Delete' : confirm.subsidiary.status === 'active' ? 'Deactivate' : 'Reactivate'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .subs-page { max-width: var(--page-max-width); margin: 0 auto; padding-bottom: 2rem; }
        .page-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; margin-bottom: 1.75rem; }
        .title-area { display: flex; align-items: center; gap: 1rem; }
        .title-area h2 { margin: 0; font-size: 1.5rem; font-weight: 800; color: #0f172a; }
        .title-area p { margin: 0.25rem 0 0; font-size: 0.875rem; color: #64748b; font-weight: 500; }
        .icon-tile { width: 48px; height: 48px; border-radius: 6px; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #e0e7ff, #c7d2fe); color: #4338ca; flex-shrink: 0; }

        .banner { display: flex; align-items: center; gap: 0.75rem; padding: 0.875rem 1rem; border-radius: 6px; margin-bottom: 1.5rem; font-size: 0.875rem; font-weight: 600; }
        .banner.success { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
        .banner.error { background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
        .banner.compact { margin-bottom: 1rem; }

        .summary-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1rem; margin-bottom: 2rem; }

        .section-title { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 1rem; font-size: 1rem; font-weight: 800; color: #0f172a; }
        .count { padding: 0.05rem 0.5rem; border-radius: 999px; background: #f1f5f9; color: #475569; font-size: 0.75rem; }
        .list-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; margin-top: 2rem; margin-bottom: 1rem; }
        .list-head .section-title { margin: 0; }
        .toolbar { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
        .search { position: relative; display: flex; align-items: center; }
        .search :global(svg) { position: absolute; left: 0.75rem; color: #94a3b8; pointer-events: none; }
        .search input { width: 260px; padding: 0.55rem 0.75rem 0.55rem 2.25rem; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 0.8125rem; font-weight: 500; background: #fff; outline: none; }
        .search input:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,0.1); }
        .status-filter { width: 160px; }

        .cards-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 1.25rem; }
        .entity-card { display: flex; flex-direction: column; gap: 1rem; padding: 1.25rem; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.02); border-top: 3px solid #6366f1; min-width: 0; }
        .entity-card.parent-card { border-top-color: #0f172a; }
        .entity-card.inactive { border-top-color: #cbd5e1; background: #fcfcfd; }
        .entity-card.inactive .ec-titles h4 { color: #64748b; }
        .ec-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; }
        .ec-title-group { display: flex; gap: 0.75rem; align-items: center; min-width: 0; }
        .ec-icon { width: 40px; height: 40px; border-radius: 6px; display: flex; align-items: center; justify-content: center; background: #eef2ff; color: #4f46e5; flex-shrink: 0; }
        .ec-icon.parent { background: #0f172a; color: #fbbf24; }
        .ec-titles { min-width: 0; }
        .ec-titles h4 { margin: 0 0 0.3rem; font-size: 1rem; font-weight: 800; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .chips { display: flex; gap: 0.375rem; flex-wrap: wrap; }
        .chip { padding: 0.1rem 0.5rem; border-radius: 4px; font-size: 0.6875rem; font-weight: 800; letter-spacing: 0.03em; border: 1px solid transparent; }
        .chip-code { background: #ede9fe; color: #6d28d9; border-color: #ddd6fe; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
        .chip-active { background: #dcfce7; color: #166534; border-color: #bbf7d0; }
        .chip-inactive { background: #f1f5f9; color: #64748b; border-color: #e2e8f0; }
        .chip-parent { background: #0f172a; color: #fff; }
        .ec-link { font-size: 0.8125rem; font-weight: 700; color: #4f46e5; text-decoration: none; white-space: nowrap; }
        .ec-link:hover { text-decoration: underline; }

        .ec-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem 1rem; margin: 0; }
        .ec-meta div { min-width: 0; }
        .ec-meta dt { font-size: 0.6875rem; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; }
        .ec-meta dd { margin: 0.1rem 0 0; font-size: 0.8125rem; font-weight: 600; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }

        .ec-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: auto; }
        .hint { margin: -0.25rem 0 0; font-size: 0.75rem; color: #b45309; font-weight: 600; }

        .menu-wrap { position: relative; }
        .menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; min-width: 180px; padding: 0.375rem; background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.12); }
        .menu button { width: 100%; display: flex; align-items: center; gap: 0.5rem; padding: 0.55rem 0.75rem; border: none; background: none; border-radius: 4px; font-size: 0.8125rem; font-weight: 600; color: #0f172a; cursor: pointer; text-align: left; }
        .menu button:hover:not(:disabled) { background: #f8fafc; }
        .menu button.danger { color: #dc2626; }
        .menu button:disabled { color: #cbd5e1; cursor: not-allowed; }

        .btn-primary, .btn-outline, .btn-danger, .btn-ghost { display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; border-radius: 6px; font-weight: 700; cursor: pointer; transition: all 0.2s; font-family: inherit; }
        .btn-primary { padding: 0.625rem 1.125rem; font-size: 0.875rem; border: none; color: #fff; background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%); box-shadow: 0 4px 14px rgba(99,102,241,0.3); }
        .btn-primary:hover:not(:disabled) { transform: translateY(-1px); }
        .btn-primary:disabled, .btn-outline:disabled, .btn-danger:disabled { opacity: 0.6; cursor: not-allowed; transform: none; }
        .btn-outline { padding: 0.625rem 1.125rem; font-size: 0.875rem; background: #fff; color: #334155; border: 1px solid #cbd5e1; }
        .btn-outline:hover:not(:disabled) { background: #f8fafc; }
        .btn-danger { padding: 0.625rem 1.125rem; font-size: 0.875rem; background: #dc2626; color: #fff; border: none; }
        .btn-ghost { padding: 0.45rem 0.75rem; font-size: 0.8125rem; background: #f8fafc; color: #334155; border: 1px solid #e2e8f0; }
        .btn-ghost:hover { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
        .icon-btn { width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 6px; border: 1px solid #e2e8f0; background: #fff; color: #64748b; cursor: pointer; flex-shrink: 0; }
        .icon-btn:hover { background: #f8fafc; color: #0f172a; }

        .empty { text-align: center; padding: 3rem 1.5rem; background: #fff; border: 1px dashed #cbd5e1; border-radius: 8px; }
        .empty.small { padding: 2rem; color: #64748b; font-weight: 600; }
        .empty.small p { margin: 0; }
        .empty-icon { width: 64px; height: 64px; margin: 0 auto 1rem; border-radius: 12px; display: flex; align-items: center; justify-content: center; background: #eef2ff; color: #4f46e5; }
        .empty h3 { margin: 0 0 0.5rem; font-size: 1.125rem; font-weight: 800; color: #0f172a; }
        .empty p { max-width: 520px; margin: 0 auto 1.5rem; font-size: 0.875rem; line-height: 1.6; color: #64748b; }

        .overlay { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 1rem; background: rgba(15,23,42,0.45); backdrop-filter: blur(4px); }
        .modal { width: 100%; max-width: 680px; max-height: calc(100vh - 2rem); display: flex; flex-direction: column; background: #fff; border-radius: 10px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.25); animation: pop 0.2s ease-out; }
        .modal.small { max-width: 440px; }
        .modal-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1.25rem 1.5rem; border-bottom: 1px solid #f1f5f9; }
        .modal-head h2 { margin: 0; font-size: 1.125rem; font-weight: 800; color: #0f172a; }
        .modal-head p { margin: 0.25rem 0 0; font-size: 0.8125rem; color: #64748b; }
        .modal-body { padding: 1.25rem 1.5rem 1.5rem; overflow-y: auto; }
        .section-label { margin: 0.5rem 0 0.75rem; font-size: 0.6875rem; font-weight: 800; color: #6366f1; text-transform: uppercase; letter-spacing: 0.08em; }
        .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0.875rem 1rem; margin-bottom: 1rem; }
        .modal-actions { display: flex; justify-content: flex-end; gap: 0.75rem; margin-top: 0.5rem; padding-top: 1rem; border-top: 1px solid #f1f5f9; }
        .confirm-title { margin: 0 0 0.5rem; font-size: 1.125rem; font-weight: 800; color: #0f172a; }
        .confirm-text { margin: 0 0 1rem; font-size: 0.875rem; line-height: 1.6; color: #475569; }
        :global(.spin) { animation: spin 1s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes pop { from { opacity: 0; transform: scale(0.97); } to { opacity: 1; transform: scale(1); } }
        .animate-fade-in { animation: fadeIn 0.3s ease-out; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }

        @media (max-width: 1024px) { .summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 640px) {
          .summary-grid { grid-template-columns: 1fr; }
          .cards-grid { grid-template-columns: 1fr; }
          .grid-2 { grid-template-columns: 1fr; }
          .toolbar, .search, .search input, .status-filter { width: 100%; }
          .page-head .btn-primary { width: 100%; }
          .modal-actions { flex-direction: column-reverse; }
          .modal-actions button { width: 100%; }
        }
      `}</style>
    </DashboardLayout>
  );
}

function SummaryTile({ icon, tone, label, value, sub }) {
  const tones = {
    indigo: ['#eef2ff', '#4f46e5'], blue: ['#eff6ff', '#2563eb'], green: ['#ecfdf5', '#10b981'], amber: ['#fffbeb', '#d97706'],
  };
  const [bg, fg] = tones[tone];
  return (
    <div className="tile">
      <div className="tile-icon" style={{ background: bg, color: fg }}>{icon}</div>
      <div className="tile-body">
        <span className="tile-label">{label}</span>
        <span className="tile-value">{value}</span>
        {sub && <span className="tile-sub">{sub}</span>}
      </div>
      <style jsx>{`
        .tile { display: flex; gap: 0.875rem; align-items: center; padding: 1.125rem; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; min-width: 0; }
        .tile-icon { width: 40px; height: 40px; border-radius: 6px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .tile-body { display: flex; flex-direction: column; min-width: 0; }
        .tile-label { font-size: 0.6875rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
        .tile-value { font-size: 1.125rem; font-weight: 900; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .tile-sub { font-size: 0.75rem; color: #94a3b8; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      `}</style>
    </div>
  );
}

function EntityFigures({ s }) {
  return (
    <div className="figures">
      <div className="fig wide">
        <span className="fig-label"><Wallet size={12} /> Balance</span>
        <span className={`fig-value big ${s.balance < 0 ? 'neg' : ''}`}>{money(s.balance)}</span>
      </div>
      <div className="fig">
        <span className="fig-label"><TrendingUp size={12} /> Inflow</span>
        <span className="fig-value pos">{money(s.inflow)}</span>
      </div>
      <div className="fig">
        <span className="fig-label"><TrendingDown size={12} /> Outflow</span>
        <span className="fig-value neg">{money(s.outflow)}</span>
      </div>
      <div className="fig-foot">
        <span>{s.accounts} account{s.accounts === 1 ? '' : 's'}</span>
        <span>·</span>
        <span>{s.transactions} approved</span>
        {s.pending > 0 && <><span>·</span><span className="pending">{s.pending} pending</span></>}
      </div>
      <style jsx>{`
        .figures { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; padding: 0.875rem; background: #f8fafc; border: 1px solid #f1f5f9; border-radius: 6px; }
        .fig { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
        .fig.wide { grid-column: 1 / -1; }
        .fig-label { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.6875rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
        .fig-value { font-size: 0.9375rem; font-weight: 800; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
        .fig-value.big { font-size: 1.25rem; font-weight: 900; }
        .fig-value.pos { color: #059669; }
        .fig-value.neg { color: #dc2626; }
        .fig-foot { grid-column: 1 / -1; display: flex; gap: 0.375rem; flex-wrap: wrap; font-size: 0.75rem; font-weight: 600; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 0.625rem; }
        .pending { color: #d97706; }
      `}</style>
    </div>
  );
}

function Field({ label, required, hint, full, children }) {
  return (
    <div className={`field ${full ? 'full' : ''}`}>
      <label>{label}{required && <span className="req"> *</span>}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
      <style jsx>{`
        .field { display: flex; flex-direction: column; gap: 0.375rem; min-width: 0; }
        .field.full { grid-column: 1 / -1; }
        label { font-size: 0.8125rem; font-weight: 700; color: #334155; }
        .req { color: #ef4444; }
        .hint { font-size: 0.75rem; color: #94a3b8; font-weight: 500; }
        .field :global(input), .field :global(textarea) { width: 100%; padding: 0.625rem 0.875rem; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.875rem; font-family: inherit; font-weight: 500; color: #0f172a; background: #fff; outline: none; transition: all 0.2s; }
        .field :global(textarea) { resize: vertical; }
        .field :global(input:focus), .field :global(textarea:focus) { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,0.1); }
        .field :global(input.mono) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.05em; }
      `}</style>
    </div>
  );
}
