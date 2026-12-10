import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import { PeriodFilterBar, type LedgerPeriodType } from './PeriodFilterBar.tsx';

interface JackpotAnalyticsDeskProps {
  view: 'dashboard' | 'rounds';
  onNavigateView?: (tab: 'jackpot-dashboard' | 'jackpot-rounds') => void;
}

const fmtETB = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const fmtInt = (n: number) => Number(n || 0).toLocaleString('en-US');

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

const fmtRoomLabel = (roomId?: string) => {
  if (roomId === 'room-10') return '10 ETB';
  if (roomId === 'room-20') return '20 ETB';
  if (roomId === 'room-50') return '50 ETB';
  if (roomId === 'room-100') return '100 ETB VIP';
  return roomId || '—';
};

export const JackpotAnalyticsDesk: React.FC<JackpotAnalyticsDeskProps> = ({ view, onNavigateView }) => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  const [period, setPeriod] = useState<LedgerPeriodType>('today');
  const [customFrom, setCustomFrom] = useState<string>(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' }));
  const [customTo, setCustomTo] = useState<string>(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' }));
  const [roomFilter, setRoomFilter] = useState<string>('all');
  const [winnerType, setWinnerType] = useState<'all' | 'real' | 'bot'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [pools, setPools] = useState<any[]>([]);
  const [kpis, setKpis] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);

  const loadData = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await apiClient.admin.getBingoJackpotAnalytics({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        room: view === 'rounds' ? roomFilter : 'all',
        winnerType: view === 'rounds' ? winnerType : 'all',
        search: view === 'rounds' ? (searchQuery.trim() || undefined) : undefined,
        page: view === 'rounds' ? page : 1,
        limit: view === 'rounds' ? 25 : 10
      });
      if (res && res.success) {
        setPools(res.pools || []);
        setKpis(res.kpis || null);
        setItems(res.items || []);
        setTotalPages(res.totalPages || 1);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Jackpot analytics');
    } finally {
      setIsLoading(false);
    }
  }, [period, customFrom, customTo, view, roomFilter, winnerType, searchQuery, page, showToast]);

  useEffect(() => {
    loadData();
    if (view === 'dashboard') {
      const iv = setInterval(loadData, 15000);
      return () => clearInterval(iv);
    }
  }, [loadData, view]);

  const netPL = Number(kpis?.jackpotNetProfitLoss || 0);
  const isProfit = netPL >= 0;

  return (
    <div className="enqu-dashboard-main">
      {/* Header */}
      <div className="top" style={{ flexWrap: 'wrap', gap: '10px' }}>
        {isSidebarCollapsed && (
          <button
            type="button"
            className="btn-chatgpt-toggle"
            onClick={toggleSidebar}
            title="Open sidebar"
            style={{ marginRight: '8px' }}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        )}
        <h1>{view === 'dashboard' ? 'Jackpot Dashboard' : 'Jackpot Rounds & Winners'}</h1>

        <span className="pillbox">👑 Progressive Pools (500 / 1,000 / 2,500 / 5,000 ETB)</span>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <PeriodFilterBar
            period={period}
            customFrom={customFrom}
            customTo={customTo}
            onPeriodChange={(p) => { setPeriod(p); setPage(1); }}
            onCustomFromChange={(v) => { setCustomFrom(v); setPage(1); }}
            onCustomToChange={(v) => { setCustomTo(v); setPage(1); }}
          />
          {onNavigateView && (
            <button
              type="button"
              className="enqu-btn-secondary"
              style={{ padding: '7px 14px', fontSize: '12.5px' }}
              onClick={() => onNavigateView(view === 'dashboard' ? 'jackpot-rounds' : 'jackpot-dashboard')}
            >
              {view === 'dashboard' ? 'Rounds & Winners →' : '← Jackpot Dashboard'}
            </button>
          )}
        </div>
      </div>

      {view === 'dashboard' ? (
        <>
          {/* 4 Executive Jackpot KPIs */}
          <div className="grid g4">
            <div className="card d">
              <div className="lab">Jackpot House Profit / Loss</div>
              <div className="val" style={{ color: isProfit ? '#4ade80' : '#f87171' }}>
                {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(netPL))}
              </div>
              <div className="tr">
                Real 2.4% collected minus paid to real winners (Bot resets = ETB 0.00 loss)
              </div>
            </div>

            <div className="card">
              <div className="lab">Real Jackpot Contributions (2.4%)</div>
              <div className="val">ETB {fmtETB(kpis?.realJackpotCollected || 0)}</div>
              <div className="tr">
                From {fmtInt(kpis?.contributingRounds || 0)} fee-enabled Bingo rounds
              </div>
            </div>

            <div className="card">
              <div className="lab">Paid to Real Jackpot Winners</div>
              <div className="val">ETB {fmtETB(kpis?.realJackpotPaidOut || 0)}</div>
              <div className="tr">
                {fmtInt(kpis?.realHitsCount || 0)} real winners · {fmtInt(kpis?.botResetsCount || 0)} bot resets (0 ETB loss)
              </div>
            </div>

            <div className="card">
              <div className="lab">Total Live Pools (4 Rooms)</div>
              <div className="val">ETB {fmtETB(kpis?.totalLivePools || 0)}</div>
              <div className="tr">
                Accumulating from 2.4% of each room&apos;s pot
              </div>
            </div>
          </div>

          {/* Live 4 Room Pools Progress */}
          <div className="card" style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ margin: 0 }}>Live Room Jackpot Pools</h3>
              <button
                type="button"
                className="enqu-btn-secondary"
                style={{ padding: '5px 12px', fontSize: '12px' }}
                onClick={loadData}
                disabled={isLoading}
              >
                {isLoading ? 'Refreshing...' : '↻ Refresh'}
              </button>
            </div>
            <div className="grid g4">
              {pools.map(p => (
                <div
                  key={p.roomId}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    background: 'var(--bg, #f8fafc)',
                    border: '1px solid var(--line, #e2e8f0)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <b style={{ fontSize: '14px' }}>{p.name}</b>
                    <span className="pillbox" style={{ fontSize: '11px', padding: '2px 8px' }}>
                      {p.progressPercent}%
                    </span>
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 700, marginTop: '8px' }}>
                    ETB {fmtETB(p.balance)} <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--mute)' }}>/ {fmtETB(p.target)}</span>
                  </div>
                  <div style={{ height: '6px', borderRadius: '999px', background: 'rgba(148,163,184,0.25)', marginTop: '8px', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, p.progressPercent)}%`, height: '100%', background: '#eab308' }} />
                  </div>
                  <div className="tr" style={{ marginTop: '6px' }}>
                    Remaining: ETB {fmtETB(Math.max(0, p.target - p.balance))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Plain-English Rules Strip */}
          <div className="card" style={{ marginTop: '14px', padding: '12px 16px', background: 'rgba(234, 179, 8, 0.08)' }}>
            <div style={{ fontSize: '13px', lineHeight: 1.5 }}>
              <b>How Players Win the Jackpot:</b> Every fee-enabled round puts <b>2.4%</b> of the pot into that room&apos;s pool (starting from <b>0 ETB</b>). When a pool reaches its target (<b>10 ETB → 500 ETB</b> · <b>20 ETB → 1,000 ETB</b> · <b>50 ETB → 2,500 ETB</b> · <b>100 ETB VIP → 5,000 ETB</b>), the round winner wins the Jackpot on top of the round prize. <b>Bot wins in Room 10 reset the pool at 0 ETB house loss.</b>
            </div>
          </div>

          {/* Recent Jackpot Hits */}
          <div className="card" style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0 }}>Recent Jackpot Hits</h3>
              {onNavigateView && (
                <button
                  type="button"
                  className="enqu-btn-secondary"
                  style={{ padding: '5px 12px', fontSize: '12px' }}
                  onClick={() => onNavigateView('jackpot-rounds')}
                >
                  View All Rounds &amp; Winners →
                </button>
              )}
            </div>
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    <th>Round &amp; Time (EAT)</th>
                    <th>Room</th>
                    <th>Winner</th>
                    <th>Type</th>
                    <th>Balls</th>
                    <th>Jackpot Amount</th>
                    <th>House Impact</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>
                        No Jackpot hits recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    items.map(it => (
                      <tr key={it.id}>
                        <td>
                          <b>{it.roundNumber ? `#${it.roundNumber}` : 'Round'}</b>
                          <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{fmtTime(it.wonAt)}</div>
                        </td>
                        <td>{fmtRoomLabel(it.roomId)}</td>
                        <td>
                          <b>{it.winnerName}</b>
                          <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{it.winnerPhone}</div>
                        </td>
                        <td>
                          <span className="pillbox" style={{ fontSize: '11px' }}>
                            {it.isBot ? '🤖 Bot Reset' : '👤 Real Winner'}
                          </span>
                        </td>
                        <td>{it.ballsCount} balls</td>
                        <td><b>ETB {fmtETB(it.amount)}</b></td>
                        <td style={{ fontWeight: 700, color: it.isBot ? 'var(--mute)' : '#dc2626' }}>
                          {it.isBot ? 'ETB 0.00 (No Loss)' : `-ETB ${fmtETB(it.amount)}`}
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="enqu-panel-input"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '12.5px' }}
                value={roomFilter}
                onChange={e => { setRoomFilter(e.target.value); setPage(1); }}
              >
                <option value="all">All Rooms</option>
                <option value="room-10">10 ETB Room (500)</option>
                <option value="room-20">20 ETB Room (1,000)</option>
                <option value="room-50">50 ETB Room (2,500)</option>
                <option value="room-100">100 ETB VIP (5,000)</option>
              </select>

              <select
                className="enqu-panel-input"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '12.5px' }}
                value={winnerType}
                onChange={e => { setWinnerType(e.target.value as any); setPage(1); }}
              >
                <option value="all">Real Players &amp; Bots</option>
                <option value="real">Real Winners Only</option>
                <option value="bot">Bot Resets Only (0 ETB Loss)</option>
              </select>

              <input
                type="text"
                className="enqu-panel-input"
                style={{ width: '220px', padding: '6px 10px', fontSize: '12.5px' }}
                placeholder="Search winner, phone, round #..."
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setPage(1); }}
              />
            </div>

            <div style={{ fontSize: '12.5px', color: 'var(--mute)' }}>
              Real Payouts: <b style={{ color: '#dc2626' }}>ETB {fmtETB(kpis?.realJackpotPaidOut || 0)}</b> · Bot Resets: <b>{fmtInt(kpis?.botResetsCount || 0)}</b>
            </div>
          </div>

          <div className="wrap">
            <table>
              <thead>
                <tr>
                  <th>Round &amp; Time (EAT)</th>
                  <th>Room</th>
                  <th>Winner</th>
                  <th>Type</th>
                  <th>Balls Called</th>
                  <th>Jackpot Amount</th>
                  <th>House Impact</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '24px', color: 'var(--mute)' }}>
                      Loading Jackpot rounds...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '24px', color: 'var(--mute)' }}>
                      No Jackpot rounds matched your filter.
                    </td>
                  </tr>
                ) : (
                  items.map(it => (
                    <tr key={it.id}>
                      <td>
                        <b>{it.roundNumber ? `#${it.roundNumber}` : 'Round'}</b>
                        <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{fmtTime(it.wonAt)}</div>
                      </td>
                      <td>{fmtRoomLabel(it.roomId)}</td>
                      <td>
                        <b>{it.winnerName}</b>
                        <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{it.winnerPhone}</div>
                      </td>
                      <td>
                        <span className="pillbox" style={{ fontSize: '11px' }}>
                          {it.isBot ? '🤖 Bot Reset' : '👤 Real Winner'}
                        </span>
                      </td>
                      <td>{it.ballsCount} balls</td>
                      <td><b>ETB {fmtETB(it.amount)}</b></td>
                      <td style={{ fontWeight: 700, color: it.isBot ? 'var(--mute)' : '#dc2626' }}>
                        {it.isBot ? 'ETB 0.00 (No Loss)' : `-ETB ${fmtETB(it.amount)}`}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
            <span style={{ fontSize: '12.5px', color: 'var(--mute)' }}>Page {page} of {totalPages}</span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="enqu-btn-secondary" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Prev</button>
              <button type="button" className="enqu-btn-secondary" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
