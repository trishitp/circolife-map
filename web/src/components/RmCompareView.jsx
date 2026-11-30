import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchActivityCompare } from '../lib/api';
import { rangeEndingToday } from '../lib/fieldDates';
import PeopleFilters from './PeopleFilters';

function fmtKm(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  if (n < 1 && n > 0) return `${Math.round(n * 1000)} m`;
  return `${n.toFixed(1)} km`;
}

function defaultRange() {
  const fmt = (d) => {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
    } catch {
      return d.toISOString().slice(0, 10);
    }
  };
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 6);
  return { from: fmt(from), to: fmt(to) };
}

const SORT_OPTS = [
  { id: 'path_km', label: 'Path km' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'checkin_rate', label: 'Check-in %' },
  { id: 'late_rate', label: 'Late %' },
];

const OPEN_REASON = {
  longest_path: 'longest path day',
  busiest_meetings: 'busiest day',
  most_late: 'most late day',
};

export default function RmCompareView({ options = {}, onOpenWalk, onPlanRoute }) {
  const range0 = useMemo(() => defaultRange(), []);
  const [from, setFrom] = useState(range0.from);
  const [to, setTo] = useState(range0.to);
  const [territory, setTerritory] = useState([]);
  const [userStatus, setUserStatus] = useState([]);
  const [role, setRole] = useState([]);
  const [owner, setOwner] = useState([]);
  const [ownerQ, setOwnerQ] = useState('');
  const [sort, setSort] = useState('path_km');
  const [owners, setOwners] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [meta, setMeta] = useState(null);

  const rangeDays = useMemo(() => {
    if (!from || !to) return 0;
    const a = new Date(`${from}T00:00:00+05:30`).getTime();
    const b = new Date(`${to}T00:00:00+05:30`).getTime();
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
    return Math.floor((b - a) / 864e5) + 1;
  }, [from, to]);

  const load = useCallback(async () => {
    if (!from || !to) return;
    if (rangeDays > 31) {
      setError('Compare range must be 31 days or less');
      setOwners([]);
      setMeta(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchActivityCompare({
        from,
        to,
        sort,
        territory: territory.length ? territory.join(',') : undefined,
        owner: owner.length ? owner.join(',') : undefined,
        role: role.length ? role.join(',') : undefined,
        userStatus: userStatus.length ? userStatus.join(',') : undefined,
      });
      setOwners(data.owners || []);
      setMeta({ total: data.total_owners, from: data.from, to: data.to, sort: data.sort });
    } catch (e) {
      setError(e.message);
      setOwners([]);
    } finally {
      setLoading(false);
    }
  }, [from, to, sort, territory, owner, role, userStatus, rangeDays]);

  useEffect(() => { load(); }, [load]);

  const openWalk = (row) => {
    onOpenWalk?.({
      owner: row.owner,
      date: row.open_day || row.busiest_day || from,
    });
  };

  const setPreset = (days) => {
    const r = rangeEndingToday(days);
    setFrom(r.from);
    setTo(r.to);
  };

  return (
    <div className="activity-compare">
      <div className="page-controls">
        <div className="toolbar activity-toolbar">
          <div className="activity-field activity-range-wrap">
            <span className="activity-field-label">Range (IST)</span>
            <div className="activity-range-presets" role="group" aria-label="Quick date range">
              <button type="button" className="btn ghost sm" onClick={() => setPreset(7)}>7d</button>
              <button type="button" className="btn ghost sm" onClick={() => setPreset(14)}>14d</button>
              <button type="button" className="btn ghost sm" onClick={() => setPreset(31)}>31d</button>
            </div>
          </div>
          <div className="activity-field">
            <label htmlFor="cmp-from">From</label>
            <input id="cmp-from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="activity-field">
            <label htmlFor="cmp-to">To</label>
            <input id="cmp-to" className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="activity-field">
            <label htmlFor="cmp-sort">Sort by</label>
            <select
              id="cmp-sort"
              className="input"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              {SORT_OPTS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </div>
        </div>
        <PeopleFilters
          options={options}
          userStatus={userStatus}
          onUserStatus={setUserStatus}
          role={role}
          onRole={setRole}
          owner={owner}
          onOwner={setOwner}
          ownerQ={ownerQ}
          onOwnerQ={setOwnerQ}
          ownerMode="multi"
          territory={territory}
          onTerritory={setTerritory}
        />
      </div>

      {error && <p className="banner err">{error}</p>}
      {loading && <p className="muted">Loading comparison…</p>}
      {rangeDays > 31 && (
        <p className="banner err">Choose a date range of 31 days or less.</p>
      )}

      {meta && (
        <p className="muted activity-compare-summary">
          <strong>{meta.total}</strong> field agents · {meta.from} → {meta.to}.
          Tap a row for day walk, or use Plan for Routes.
        </p>
      )}

      <div className={`soft-block activity-table-wrap ${loading ? 'is-loading' : ''}`}>
        <div className="activity-mobile-list">
          {!loading && owners.map((row) => (
            <article key={row.owner} className="activity-mobile-card">
              <div className="activity-mobile-card-head">
                <strong>{row.owner}</strong>
                <span className="muted">{fmtKm(row.path_km)} path</span>
              </div>
              <dl className="activity-mobile-kpis">
                <div><dt>Meetings</dt><dd>{row.meetings}</dd></div>
                <div><dt>Check-in</dt><dd>{row.checkin_rate}%</dd></div>
                <div><dt>Late</dt><dd>{row.late_rate}%</dd></div>
              </dl>
              <div className="activity-mobile-card-acts">
                <button type="button" className="btn sm" onClick={() => openWalk(row)}>Day walk</button>
                {onPlanRoute && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => onPlanRoute({
                      owner: row.owner,
                      date: row.open_day || row.busiest_day,
                    })}
                  >
                    Plan route
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
        <table className="activity-table">
          <thead>
            <tr>
              <th>Field agent</th>
              <th className="num">Meetings</th>
              <th className="num">Check-in %</th>
              <th className="num">Missed</th>
              <th className="num">Late %</th>
              <th className="num">Days active</th>
              <th className="num">Avg / day</th>
              <th className="num">Path km</th>
              <th>Open day</th>
              <th className="activity-actions-cell">Actions</th>
            </tr>
          </thead>
          <tbody>
            {!loading && owners.length === 0 && (
              <tr>
                <td colSpan={10} className="muted">No meetings in this range.</td>
              </tr>
            )}
            {owners.map((row) => (
              <tr
                key={row.owner}
                className="activity-row"
                onClick={() => openWalk(row)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openWalk(row);
                  }
                }}
                tabIndex={0}
                role="button"
              >
                <td className="activity-owner">{row.owner}</td>
                <td className="num">{row.meetings}</td>
                <td className="num">{row.checkin_rate}%</td>
                <td className="num">{row.missed_checkin}</td>
                <td className="num">{row.late_rate}%</td>
                <td className="num">{row.days_active}</td>
                <td className="num">{row.avg_meetings_per_active_day}</td>
                <td className="num">{fmtKm(row.path_km)}</td>
                <td className="activity-open-day">
                  <span>{row.open_day || row.busiest_day || '—'}</span>
                  {row.open_day_reason && (
                    <span className="muted activity-open-reason">
                      {OPEN_REASON[row.open_day_reason] || row.open_day_reason}
                    </span>
                  )}
                </td>
                <td className="activity-row-actions activity-actions-cell">
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      openWalk(row);
                    }}
                  >
                    Walk
                  </button>
                  {onPlanRoute && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlanRoute({
                          owner: row.owner,
                          date: row.open_day || row.busiest_day,
                        });
                      }}
                    >
                      Plan
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
