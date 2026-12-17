import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import { PeriodFilterBar, type LedgerPeriodType } from './PeriodFilterBar.tsx';

interface MultiHotAdminDeskProps {
  view: 'dashboard' | 'ledger';
  onNavigateView?: (tab: 'multi-hot-dashboard' | 'multi-hot-ledger') => void;
}

const fmtETB = (n: number | undefined | null) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const fmtInt = (n: number | undefined | null) => Number(n || 0).toLocaleString('en-US');

const fmtTime = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return `${d.toLocaleString('en-US', {
    timeZone: 'Africa/Addis_Ababa',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  })} EAT`;
};

export const MultiHotAdminDesk: React.FC<MultiHotAdminDeskProps> = ({ view, onNavigateView }) => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' });
  const [period, setPeriod] = useState<LedgerPeriodType>('today');
  const [customFrom, setCustomFrom] = useState<string>(todayIso);
  const [customTo, setCustomTo] = useState<string>(todayIso);

  const [loading, setLoading] = useState(true);
  const [periodLabel, setPeriodLabel] = useState('Today (EAT)');
  const [kpis, setKpis] = useState({
    totalSpins: 0,
    uniquePlayers: 0,
    winningPlayers: 0,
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'collected' | 'lost' | 'pending_collect'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.admin.getMultiHotOverview({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res?.success) {
        setKpis(res.kpis);
        setPeriodLabel(res.periodLabel || 'Today (EAT)');
        setRecentBigWins(res.recentBigWins || []);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Multi Hot 5 dashboard');
    } finally {
      setLoading(false);
    }
  }, [period, customFrom, customTo, showToast]);

  const loadSpins = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.admin.getMultiHotSpins({
        page,
        limit: 25,
        status: statusFilter,
        search: searchTerm.trim() || undefined,
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res?.success) {
        setSpins(res.spins || []);
        setPeriodLabel(res.periodLabel || 'Today (EAT)');
        setTotalPages(res.totalPages || 1);
        setTotalSpinsCount(res.total || 0);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Multi Hot 5 spins');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, searchTerm, period, customFrom, customTo, showToast]);

  useEffect(() => {
    if (view === 'dashboard') {
      loadDashboard();
    } else {
      loadSpins();
    }
  }, [view, loadDashboard, loadSpins]);

  const isProfit = kpis.netHouseProfit >= 0;
  const holdPercent = kpis.totalWagered > 0 ? ((kpis.netHouseProfit / kpis.totalWagered) * 100) : 0;

  return (
    <div className="enqu-dashboard-main" style={{ width: '100%' }}>
      {/* Enqu Header Bar */}
      <div className="hd">
        {isSidebarCollapsed && (
          <button
            type="button"
            className="enqu-hamburger-btn"
            onClick={toggleSidebar}
            title="Show Sidebar"
            style={{ marginRight: '6px' }}
          >
            ☰
          </button>
        )}

        <div>
          <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>
            {view === 'dashboard' ? '🎰 Multi Hot 5 Dashboard' : '🍒 Multi Hot 5 Spins Ledger'}
          </h1>
          <div style={{ fontSize: '0.78rem', color: 'var(--mute)', marginTop: '2px' }}>
            {periodLabel} · Real-money 5-line slot &amp; X2 Gamble telemetry (excluding test accounts)
          </div>
        </div>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <PeriodFilterBar
            period={period}
            customFrom={customFrom}
            customTo={customTo}
            onPeriodChange={(p) => {
              setPage(1);
              setPeriod(p);
            }}
            onCustomFromChange={(v) => {
              setPage(1);
              setCustomFrom(v);
            }}
            onCustomToChange={(v) => {
              setPage(1);
              setCustomTo(v);
            }}
          />

          {onNavigateView && (
            <button
              type="button"
              className="enqu-btn-secondary"
              style={{ padding: '7px 14px', fontSize: '12.5px' }}
              onClick={() => onNavigateView(view === 'dashboard' ? 'multi-hot-ledger' : 'multi-hot-dashboard')}
            >
              {view === 'dashboard' ? 'Spins Ledger →' : '← Multi Hot Dashboard'}
            </button>
          )}

          <button
            type="button"
            className="k"
            style={{ padding: '7px 14px', fontSize: '12.5px' }}
            onClick={() => (view === 'dashboard' ? loadDashboard() : loadSpins())}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {view === 'dashboard' ? (
        <>
          {/* 4 Enqu KPI Cards */}
          <div className="grid g4">
            <div className="card d">
              <div className="lab">True Multi Hot 5 Profit</div>
              <div className="val" style={{ color: isProfit ? '#4ade80' : '#f87171' }}>
                {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(kpis.netHouseProfit))}
              </div>
              <div className="tr">
                <span className={isProfit ? 'up' : 'dn'}>
                  {isProfit ? 'House Profit' : 'House Loss'} ({holdPercent.toFixed(1)}% hold)
                </span>
                {' · '}Real Cash Only
              </div>
            </div>

            <div className="card">
              <div className="lab">Players &amp; Spins</div>
              <div className="val">
                {fmtInt(kpis.uniquePlayers)} Played · {fmtInt(kpis.winningPlayers)} Won
              </div>
              <div className="tr">
                <span className="up">{fmtInt(kpis.totalSpins)} spins</span>
                {' · '}
                {fmtInt(kpis.wonSpins)}W / {fmtInt(Math.max(0, kpis.totalSpins - kpis.wonSpins))}L
              </div>
            </div>

            <div className="card">
              <div className="lab">Total Wagered (Turnover)</div>
              <div className="val">ETB {fmtETB(kpis.totalWagered)}</div>
              <div className="tr">
                Today: ETB {fmtETB(kpis.todayWagered)} ({fmtInt(kpis.todaySpins)} spins)
              </div>
            </div>

            <div className="card">
              <div className="lab">Player Payouts &amp; RTP</div>
              <div className="val">ETB {fmtETB(kpis.totalPayout)}</div>
              <div className="tr">
                Actual RTP: <b>{Number(kpis.actualRtpPercent || 0).toFixed(1)}%</b> · {fmtInt(kpis.gambleCount)} X2 gambles
              </div>
            </div>
          </div>

          {/* Top Wins Table */}
          <div className="card" style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <h3 style={{ margin: 0 }}>🏆 Top Multi Hot 5 Wins ({periodLabel})</h3>
                <div className="tr" style={{ marginTop: '3px' }}>
                  Pending Collect: <b>{fmtInt(kpis.pendingCollectCount)}</b> · Today P&amp;L:{' '}
                  <b style={{ color: kpis.todayProfit >= 0 ? '#16a34a' : '#dc2626' }}>
                    {kpis.todayProfit >= 0 ? '+' : '-'}ETB {fmtETB(Math.abs(kpis.todayProfit))}
                  </b>
                </div>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Player</th>
                    <th>Stake</th>
                    <th>Mult</th>
                    <th>X2 Steps</th>
                    <th>Payout</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentBigWins.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '24px', color: 'var(--mute)' }}>
                        {loading ? 'Loading Multi Hot 5 wins...' : 'No winning spins in this period.'}
                      </td>
                    </tr>
                  ) : (
                    recentBigWins.map((row) => (
                      <tr key={row.id}>
                        <td>{fmtTime(row.createdAt)}</td>
                        <td>
                          <b>{row.playerName}</b>
                          <div style={{ fontSize: '11px', color: 'var(--mute)' }}>{row.playerPhone}</div>
                        </td>
                        <td>ETB {fmtETB(row.stake)}</td>
                        <td><span className="pill">{row.multiplier}x</span></td>
                        <td>{row.gambleSteps}</td>
                        <td style={{ fontWeight: 700, color: '#16a34a' }}>+ETB {fmtETB(row.winAmount)}</td>
                        <td>
                          <span className={`pill ${row.status === 'collected' ? 'ok' : 'warn'}`}>
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="card">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '14px', alignItems: 'center' }}>
            <input
              type="text"
              className="enqu-panel-input"
              placeholder="Search player name, phone, or spin ID..."
              value={searchTerm}
              onChange={(e) => {
                setPage(1);
                setSearchTerm(e.target.value);
              }}
              style={{ flex: '1 1 240px', margin: 0 }}
            />
            <select
              className="enqu-panel-input"
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as any);
              }}
              style={{ width: 'auto', minWidth: '160px', margin: 0 }}
            >
              <option value="all">All Statuses</option>
              <option value="collected">Won / Collected</option>
              <option value="lost">Lost</option>
              <option value="pending_collect">Pending Collect</option>
            </select>
            <span className="pill">{fmtInt(totalSpinsCount)} spins</span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Player</th>
                  <th>Spin ID</th>
                  <th>Stake</th>
                  <th>Mult</th>
                  <th>X2 Steps</th>
                  <th>Payout</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {spins.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '24px', color: 'var(--mute)' }}>
                      {loading ? 'Loading Multi Hot 5 spins...' : 'No spins match your filter.'}
                    </td>
                  </tr>
                ) : (
                  spins.map((s) => (
                    <tr key={s.id}>
                      <td>{fmtTime(s.createdAt)}</td>
                      <td>
                        <b>{s.playerName}</b>
                        <div style={{ fontSize: '11px', color: 'var(--mute)' }}>{s.playerPhone}</div>
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: '11.5px' }}>{s.clientSpinId}</td>
                      <td>ETB {fmtETB(s.stake)}</td>
                      <td><span className="pill">{s.multiplier}x</span></td>
                      <td>{s.gambleSteps}</td>
                      <td style={{ fontWeight: 700, color: s.winAmount > 0 ? '#16a34a' : 'var(--mute)' }}>
                        {s.winAmount > 0 ? `+ETB ${fmtETB(s.winAmount)}` : 'ETB 0.00'}
                      </td>
                      <td>
                        <span className={`pill ${s.status === 'collected' ? 'ok' : s.status === 'pending_collect' ? 'warn' : ''}`}>
                          {s.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '14px' }}>
            <button
              type="button"
              className="enqu-btn-secondary"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => p - 1)}
            >
              ← Prev
            </button>
            <span style={{ fontSize: '12.5px', color: 'var(--mute)' }}>
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              className="enqu-btn-secondary"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default MultiHotAdminDesk;
