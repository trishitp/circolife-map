import { useCallback, useEffect, useState } from 'react';
import { fetchGaps, fetchGapsSummary, markGapReviewed } from '../lib/api';

const LAYER_LABEL = {
  leads: 'Leads', accounts: 'Accounts', meetings: 'Meetings', assets: 'Assets',
};

function toCsv(rows) {
  const cols = ['layer', 'source_id', 'title', 'owner_name', 'territory', 'reason', 'address_raw', 'pincode', 'crm_url'];
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

export default function GapsPanel({ onFocusMap, initialSearch = '' }) {
  const [summary, setSummary] = useState(null);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [layer, setLayer] = useState('');
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [reviewed, setReviewed] = useState('no');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const limit = 100;

  useEffect(() => {
    if (initialSearch && initialSearch !== q) {
      setQ(initialSearch);
      setQDebounced(initialSearch);
      setOffset(0);
    }
  }, [initialSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const loadSummary = useCallback(() => {
    fetchGapsSummary().then(setSummary).catch((e) => setError(e.message));
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGaps({ layer, q: qDebounced, reviewed, limit, offset });
      setRows(data.rows);
      setTotal(data.total);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [layer, qDebounced, reviewed, offset]);

  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(() => { loadRows(); }, [loadRows]);

  const exportCsv = () => {
    const blob = new Blob([toCsv(rows)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `circolife-gaps-${layer || 'all'}-${Date.now()}.csv`;
    a.click();
  };

  const filtersActive = Boolean(q || (reviewed && reviewed !== 'no') || layer);

  return (
    <div className="page-panel gaps-panel">
      <header className="page-head page-head--tight">
        <div>
          <h1>Gaps</h1>
          <p>Records missing the address or location needed to plot on the map.</p>
        </div>
        <div className="activity-head-actions">
          <button type="button" className="btn ghost sm" onClick={exportCsv} disabled={!rows.length}>
            Export CSV
          </button>
        </div>
      </header>

      {error && <div className="banner err">{error}</div>}

      {summary && (
        <div className="stat-grid">
          {summary.layers.map((l) => (
            <button
              key={l.layer}
              type="button"
              className={`stat-card ${layer === l.layer ? 'on' : ''}`}
              onClick={() => { setLayer(layer === l.layer ? '' : l.layer); setOffset(0); }}
            >
              <span className="stat-label">{LAYER_LABEL[l.layer]}</span>
              <span className="stat-value">{l.unplottable.toLocaleString('en-IN')}</span>
              <span className="stat-sub">
                {l.pctUnplottable}% of {l.total.toLocaleString('en-IN')}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="page-controls">
        <div className="toolbar activity-toolbar">
          <div className="activity-field activity-field--grow">
            <label className="activity-field-label" htmlFor="gaps-search">Search</label>
            <input
              id="gaps-search"
              className="input"
              placeholder="Name, owner, territory, or ID"
              value={q}
              onChange={(e) => { setQ(e.target.value); setOffset(0); }}
            />
          </div>
          <div className="activity-field">
            <label className="activity-field-label" htmlFor="gaps-reviewed">Review</label>
            <select
              id="gaps-reviewed"
              className="input"
              value={reviewed}
              onChange={(e) => { setReviewed(e.target.value); setOffset(0); }}
            >
              <option value="">All</option>
              <option value="no">Unreviewed</option>
              <option value="yes">Reviewed</option>
            </select>
          </div>
          <button type="button" className="btn ghost sm" onClick={() => loadRows()} disabled={loading}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>

        {(summary?.byReason?.length > 0 || summary?.softGaps?.length > 0) && (
          <details className="routes-advanced-tools">
            <summary>Why & weak precision{filtersActive ? ' · filters on' : ''}</summary>
            {summary?.byReason?.length > 0 && (
              <ul className="reason-list page-controls-insight">
                {summary.byReason.slice(0, 8).map((r) => (
                  <li key={`${r.layer}-${r.reason}`}>
                    <span className="layer-chip">{LAYER_LABEL[r.layer] || r.layer}</span>
                    <span className="reason-text">{r.reason}</span>
                    <strong>{r.n.toLocaleString('en-IN')}</strong>
                  </li>
                ))}
              </ul>
            )}
            {summary?.softGaps?.length > 0 && (
              <div className="chip-row page-controls-insight">
                {summary.softGaps.map((s) => (
                  <span key={`${s.layer}-${s.precision}`} className="chip static">
                    {LAYER_LABEL[s.layer]} · {s.precision}: {s.n.toLocaleString('en-IN')}
                  </span>
                ))}
              </div>
            )}
          </details>
        )}
      </div>

      <div className={`soft-block activity-table-wrap ${loading ? 'is-loading' : ''}`}>
        <table className="data-table activity-table">
          <thead>
            <tr>
              <th>Layer</th>
              <th>Title</th>
              <th>Reason</th>
              <th>Owner</th>
              <th>Territory</th>
              <th>Pin</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.layer}-${r.source_id}`}>
                <td><span className={`layer-chip ${r.layer}`}>{LAYER_LABEL[r.layer]}</span></td>
                <td>
                  <div className="cell-title">{r.title || r.source_id}</div>
                  {r.address_raw && <div className="cell-sub">{r.address_raw}</div>}
                </td>
                <td className="cell-reason">{r.reason}</td>
                <td>{r.owner_name || '—'}</td>
                <td>{r.territory || '—'}</td>
                <td>{r.pincode || '—'}</td>
                <td className="cell-actions">
                  {r.crm_url && (
                    <a href={r.crm_url} target="_blank" rel="noreferrer" className="link">CRM</a>
                  )}
                  {onFocusMap && (r.territory || r.source_id) && (
                    <button
                      type="button"
                      className="link btn-link"
                      onClick={() => onFocusMap({
                        territory: r.territory,
                        layer: r.layer,
                        sourceId: r.source_id,
                      })}
                    >
                      Map
                    </button>
                  )}
                  {!r.reviewed_at && (
                    <button
                      type="button"
                      className="link btn-link"
                      onClick={async () => {
                        await markGapReviewed(r.layer, r.source_id);
                        loadRows();
                        loadSummary();
                      }}
                    >
                      Review
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && !loading && (
              <tr><td colSpan={7} className="empty">No gaps match these filters.</td></tr>
            )}
          </tbody>
        </table>

        <div className="activity-mobile-list" aria-hidden={false}>
          {rows.map((r) => (
            <article key={`m-${r.layer}-${r.source_id}`} className="activity-mobile-card">
              <div className="activity-mobile-card-head">
                <span className={`layer-chip ${r.layer}`}>{LAYER_LABEL[r.layer]}</span>
                <strong>{r.title || r.source_id}</strong>
              </div>
              <p className="muted">{r.reason}</p>
              <p className="muted">
                {[r.owner_name, r.territory, r.pincode].filter(Boolean).join(' · ') || '—'}
              </p>
              <div className="activity-mobile-card-acts">
                {r.crm_url && (
                  <a href={r.crm_url} target="_blank" rel="noreferrer" className="btn ghost sm">CRM</a>
                )}
                {onFocusMap && (r.territory || r.source_id) && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => onFocusMap({
                      territory: r.territory,
                      layer: r.layer,
                      sourceId: r.source_id,
                    })}
                  >
                    Map
                  </button>
                )}
                {!r.reviewed_at && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={async () => {
                      await markGapReviewed(r.layer, r.source_id);
                      loadRows();
                      loadSummary();
                    }}
                  >
                    Review
                  </button>
                )}
              </div>
            </article>
          ))}
          {!rows.length && !loading && (
            <p className="empty muted">No gaps match these filters.</p>
          )}
        </div>
      </div>

      <div className="pager">
        <span>{total.toLocaleString('en-IN')} records</span>
        <div className="pager-btns">
          <button type="button" className="btn ghost sm" disabled={offset <= 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}>Prev</button>
          <button type="button" className="btn ghost sm" disabled={offset + limit >= total}
            onClick={() => setOffset(offset + limit)}>Next</button>
        </div>
      </div>

      <details className="activity-footnote-wrap">
        <summary className="activity-footnote-toggle">How gaps work</summary>
        <p className="muted">
          Unplottable rows lack coordinates and a usable address. Soft gaps have a weak
          precision (pincode/territory). Export covers the current page of results.
        </p>
      </details>
    </div>
  );
}
