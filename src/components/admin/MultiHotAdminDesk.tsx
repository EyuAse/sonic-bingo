import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';

interface MultiHotAdminDeskProps {
  view: 'dashboard' | 'ledger';
  onNavigateView?: (tab: 'multi-hot-dashboard' | 'multi-hot-ledger') => void;
}

const fmt = (n: number | undefined | null) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const MultiHotAdminDesk: React.FC<MultiHotAdminDeskProps> = ({ view, onNavigateView }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [kpis, setKpis] = useState({
    totalSpins: 0,
    uniquePlayers: 0,
    wonSpins: 0,
    pendingCollectCount: 0,
    gambleCount: 0,
    totalWagered: 0,
    totalPayout: 0,
    netHouseProfit: 0,
    actualRtpPercent: 0,
    todaySpins: 0,
    todayWagered: 0,
    todayPayout: 0,
    todayProfit: 0
  });
  const [recentBigWins, setRecentBigWins] = useState<any[]>([]);

  const [spins, setSpins] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalSpinsCount, setTotalSpinsCount] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'all' | 'won' | 'lost' | 'pending_collect'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.admin.getMultiHotOverview();
      if (res?.success) {
        setKpis(res.kpis);
        setRecentBigWins(res.recentBigWins || []);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Multi Hot 5 overview');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSpins = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.admin.getMultiHotSpins({
        page,
        limit: 25,
        status: statusFilter,
        search: searchTerm.trim() || undefined
      });
      if (res?.success) {
        setSpins(res.spins || []);
        setTotalPages(res.totalPages || 1);
        setTotalSpinsCount(res.total || 0);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Multi Hot 5 spins');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, searchTerm]);

  useEffect(() => {
    if (view === 'dashboard') {
      loadDashboard();
    } else {
      loadSpins();
    }
  }, [view, loadDashboard, loadSpins]);

  return (
    <div className="desk-wrap" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Header Bar */}
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', padding: '14px 18px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>
            {view === 'dashboard' ? '🎰 Multi Hot 5 Dashboard' : '🍒 Multi Hot 5 Spins Ledger'}
          </h3>
          <div style={{ fontSize: '0.78rem', color: 'var(--mute)', marginTop: '2px' }}>
            Real-money 5-line slot &amp; X2 Gamble telemetry (excluding test accounts)
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {onNavigateView && (
            <>
              <button
                type="button"
                className={`btn ${view === 'dashboard' ? 'btn-primary' : ''}`}
                onClick={() => onNavigateView('multi-hot-dashboard')}
              >
                Dashboard
              </button>
              <button
                type="button"
                className={`btn ${view === 'ledger' ? 'btn-primary' : ''}`}
                onClick={() => onNavigateView('multi-hot-ledger')}
              >
                Spins Ledger
              </button>
            </>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => (view === 'dashboard' ? loadDashboard() : loadSpins())}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className="card" style={{ padding: '12px 16px', color: '#dc2626', fontWeight: 700 }}>
          ⚠️ {error}
        </div>
      )}

      {view === 'dashboard' ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--mute)' }}>Total Spins (All-Time)</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 900, marginTop: '4px' }}>{kpis.totalSpins.toLocaleString()}</div>
              <div style={{ fontSize: '0.74rem', color: 'var(--mute)', marginTop: '2px' }}>
                {kpis.uniquePlayers} players · {kpis.wonSpins} winning spins
              </div>
            </div>

            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--mute)' }}>Total Wagered</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 900, marginTop: '4px' }}>ETB {fmt(kpis.totalWagered)}</div>
              <div style={{ fontSize: '0.74rem', color: 'var(--mute)', marginTop: '2px' }}>
                Today: ETB {fmt(kpis.todayWagered)} ({kpis.todaySpins} spins)
              </div>
            </div>

            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--mute)' }}>Total Payout</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 900, marginTop: '4px', color: '#d97706' }}>
                ETB {fmt(kpis.totalPayout)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--mute)', marginTop: '2px' }}>
                Actual RTP: {kpis.actualRtpPercent}% · {kpis.gambleCount} X2 gambles
              </div>
            </div>

            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--mute)' }}>Net House Profit</div>
              <div
                style={{
                  fontSize: '1.35rem',
                  fontWeight: 900,
                  marginTop: '4px',
                  color: kpis.netHouseProfit >= 0 ? '#16a34a' : '#dc2626'
                }}
              >
                {kpis.netHouseProfit >= 0 ? '+' : ''}ETB {fmt(kpis.netHouseProfit)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--mute)', marginTop: '2px' }}>
                Today: {kpis.todayProfit >= 0 ? '+' : ''}ETB {fmt(kpis.todayProfit)}
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: '16px' }}>
            <h4 style={{ margin: '0 0 12px 0', fontSize: '0.95rem', fontWeight: 800 }}>🏆 Top Multi Hot 5 Wins</h4>
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
                    <th style={{ padding: '8px' }}>Time</th>
                    <th style={{ padding: '8px' }}>Player</th>
                    <th style={{ padding: '8px' }}>Stake</th>
                    <th style={{ padding: '8px' }}>Mult</th>
                    <th style={{ padding: '8px' }}>X2 Steps</th>
                    <th style={{ padding: '8px' }}>Payout</th>
                    <th style={{ padding: '8px' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentBigWins.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ padding: '18px', textAlign: 'center', color: 'var(--mute)' }}>
                        {loading ? 'Loading...' : 'No winning spins recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    recentBigWins.map((row) => (
                      <tr key={row.id} style={{ borderBottom: '1px solid var(--line)' }}>
                        <td style={{ padding: '8px' }}>{new Date(row.createdAt).toLocaleString()}</td>
                        <td style={{ padding: '8px' }}>
                          <strong>{row.playerName}</strong>
                          <div style={{ fontSize: '0.74rem', color: 'var(--mute)' }}>{row.playerPhone}</div>
                        </td>
                        <td style={{ padding: '8px' }}>ETB {fmt(row.stake)}</td>
                        <td style={{ padding: '8px' }}>{row.multiplier}x</td>
                        <td style={{ padding: '8px' }}>{row.gambleSteps}</td>
                        <td style={{ padding: '8px', fontWeight: 800, color: '#16a34a' }}>+ETB {fmt(row.winAmount)}</td>
                        <td style={{ padding: '8px' }}>{row.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="card" style={{ padding: '16px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '12px', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Search player name, phone, or spin ID..."
              value={searchTerm}
              onChange={(e) => {
                setPage(1);
                setSearchTerm(e.target.value);
              }}
              style={{ flex: '1 1 220px', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--line)' }}
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as any);
              }}
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--line)' }}
            >
              <option value="all">All Statuses</option>
              <option value="won">Won</option>
              <option value="lost">Lost</option>
              <option value="pending_collect">Pending Collect</option>
            </select>
            <span style={{ fontSize: '0.8rem', color: 'var(--mute)' }}>
              {totalSpinsCount.toLocaleString()} total spins
            </span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
                  <th style={{ padding: '8px' }}>Time</th>
                  <th style={{ padding: '8px' }}>Player</th>
                  <th style={{ padding: '8px' }}>Spin ID</th>
                  <th style={{ padding: '8px' }}>Stake</th>
                  <th style={{ padding: '8px' }}>Mult</th>
                  <th style={{ padding: '8px' }}>X2 Steps</th>
                  <th style={{ padding: '8px' }}>Payout</th>
                  <th style={{ padding: '8px' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {spins.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '18px', textAlign: 'center', color: 'var(--mute)' }}>
                      {loading ? 'Loading...' : 'No spins match your filter.'}
                    </td>
                  </tr>
                ) : (
                  spins.map((s) => (
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--line)' }}>
                      <td style={{ padding: '8px' }}>{new Date(s.createdAt).toLocaleString()}</td>
                      <td style={{ padding: '8px' }}>
                        <strong>{s.playerName}</strong>
                        <div style={{ fontSize: '0.74rem', color: 'var(--mute)' }}>{s.playerPhone}</div>
                      </td>
                      <td style={{ padding: '8px', fontFamily: 'monospace', fontSize: '0.76rem' }}>{s.clientSpinId}</td>
                      <td style={{ padding: '8px' }}>ETB {fmt(s.stake)}</td>
                      <td style={{ padding: '8px' }}>{s.multiplier}x</td>
                      <td style={{ padding: '8px' }}>{s.gambleSteps}</td>
                      <td style={{ padding: '8px', fontWeight: 700, color: s.winAmount > 0 ? '#16a34a' : 'var(--mute)' }}>
                        {s.winAmount > 0 ? `+ETB ${fmt(s.winAmount)}` : 'ETB 0.00'}
                      </td>
                      <td style={{ padding: '8px' }}>{s.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
            <button type="button" className="btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              ← Prev
            </button>
            <span style={{ fontSize: '0.82rem', color: 'var(--mute)' }}>
              Page {page} of {totalPages}
            </span>
            <button type="button" className="btn" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default MultiHotAdminDesk;
