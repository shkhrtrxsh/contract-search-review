import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { searchContracts, saveReview } from './graphql.mjs';
import './styles.css';

const EMPTY = { keyword: '', type: '', status: '' };
const TYPES = { NDA: 'Non-disclosure (NDA)', MSA: 'Master services (MSA)', DPA: 'Data processing (DPA)' };
const STATUSES = { PENDING: 'Pending', APPROVED: 'Approved', NEEDS_CHANGES: 'Needs changes' };

function Options({ values }) {
  return Object.entries(values).map(([value, label]) => <option key={value} value={value}>{label}</option>);
}

function Badge({ status }) {
  return <span className={`badge ${status.toLowerCase()}`}>{STATUSES[status]}</span>;
}

function Agreement({ item, busy, reviewerKey, setReviewerKey, onSave }) {
  const [nextStatus, setNextStatus] = useState(item.status);
  return <section className="panel detail" aria-label="Selected agreement">
    <div className="detail-head">
      <div className="eyebrow">{item.id} / {item.type}</div>
      <Badge status={item.status} />
    </div>
    <h2>{item.title}</h2>
    <p className="counterparty">{item.counterparty}</p>
    <div className="excerpt"><h3>Agreement excerpt</h3><p>{item.body}</p></div>
    <form className="review-form" onSubmit={event => { event.preventDefault(); onSave(item.id, nextStatus); }}>
      <h3>Review decision</h3>
      <p className="subtle" id="key-hint">Use the key set in <code>DEMO_REVIEWER_KEY</code> when starting the API. Local demo only.</p>
      <div className="review-fields">
        <label>Set review status<select value={nextStatus} onChange={event => setNextStatus(event.target.value)} disabled={busy}>
          <Options values={STATUSES} />
        </select></label>
        <label>Demo reviewer key<input aria-describedby="key-hint" type="password" autoComplete="off" maxLength={512} value={reviewerKey} onChange={event => setReviewerKey(event.target.value)} disabled={busy} /></label>
      </div>
      <button className="primary" disabled={busy || !reviewerKey || nextStatus === item.status}>Save review</button>
    </form>
  </section>;
}

function App() {
  const [draft, setDraft] = useState(EMPTY);
  const [active, setActive] = useState(EMPTY);
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  const [reviewerKey, setReviewerKey] = useState('');
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const selected = result?.contracts.find(item => item.id === selection);

  useEffect(() => {
    const abort = new AbortController();
    searchContracts(EMPTY, abort.signal)
      .then(setResult)
      .catch(error => { if (!abort.signal.aborted) setProblem(error.message); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, []);

  async function runSearch(input) {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      setResult(await searchContracts(input));
      setActive(input);
    } catch (error) {
      setProblem(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateReview(id, status) {
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      const saved = await saveReview(id, status, reviewerKey);
      setNotice(`Review saved: ${STATUSES[saved.status]}.`);
      setResult(await searchContracts(active));
    } catch (error) {
      setProblem(error.message);
    } finally {
      setBusy(false);
    }
  }

  const edit = name => event => setDraft({ ...draft, [name]: event.target.value });
  return <>
    <header className="site-head">
      <div className="brand"><span aria-hidden="true">§</span> Contract Desk</div>
      <span className="demo">LOCAL DEMO · SYNTHETIC DATA</span>
    </header>
    <main>
      <div className="intro">
        <p className="eyebrow">Agreement workspace</p>
        <h1>Contract Search &amp; Review</h1>
        <p>Find clauses across synthetic agreements and record a review decision.</p>
      </div>
      <form aria-label="Search agreements" className="filters panel" onSubmit={event => { event.preventDefault(); runSearch(draft); }}>
        <label>Keyword<input type="search" value={draft.keyword} onChange={edit('keyword')} placeholder="Try breach notices" maxLength="120" /></label>
        <label>Agreement type<select value={draft.type} onChange={edit('type')}><option value="">All types</option><Options values={TYPES} /></select></label>
        <label>Review status<select value={draft.status} onChange={edit('status')}><option value="">All statuses</option><Options values={STATUSES} /></select></label>
        <div className="filter-actions">
          <button className="primary" disabled={busy}>Search</button>
          <button className="plain" type="button" disabled={busy} onClick={() => { setDraft(EMPTY); setSelection(null); runSearch(EMPTY); }}>Clear</button>
        </div>
      </form>
      {problem && <p className="message error" role="alert">{problem}</p>}
      {notice && <p className="message success" role="status">{notice}</p>}
      <div className="workspace">
        <section className="panel results" aria-label="Search results" aria-busy={busy}>
          <div className="results-head">
            <h2>Agreements</h2>
            <p aria-live="polite">{busy ? 'Working…' : result ? `${result.total} ${result.total === 1 ? 'agreement' : 'agreements'} found` : 'No results loaded'}</p>
          </div>
          {result?.total > result?.contracts.length && <p className="no-results">Showing the first {result.contracts.length} matches.</p>}
          {result?.contracts.length === 0 && <p className="no-results">No agreements match. Try another term or clear the filters.</p>}
          <ul>{result?.contracts.map(item => <li key={item.id}>
            <button className="result" aria-pressed={item.id === selected?.id} onClick={() => setSelection(item.id)} disabled={busy}>
              <span className="result-copy"><small>{item.id} / {item.type}</small><strong>{item.title}</strong><span>{item.counterparty}</span></span>
              <Badge status={item.status} />
            </button>
          </li>)}</ul>
        </section>
        {selected ? <Agreement key={`${selected.id}:${selected.status}`} item={selected} busy={busy} reviewerKey={reviewerKey} setReviewerKey={setReviewerKey} onSave={updateReview} />
          : <section className="panel detail-empty" aria-label="Agreement details"><span aria-hidden="true">¶</span><h2>No agreement selected</h2><p>Choose a result to see the excerpt and review status.</p></section>}
      </div>
      <footer>Local prototype · Search and review changes are backed by OpenSearch.</footer>
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
