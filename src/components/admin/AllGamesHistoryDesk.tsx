import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';

type PeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all';
type GameFilter = 'all' | 'bingo' | 'keno' | 'aviator';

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

export const AllGamesHistoryDesk: React.FC = () => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  const [gameFilter, setGameFilter] = useState<GameFilter>('all');
  const [period, setPeriod] = useState<PeriodType>('today');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [scope, setScope] = useState<'real' | 'all'>('real');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [kpis, setKpis] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const loadHistory = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await apiClient.admin.getAllGamesHistory({
        game: gameFilter,
        period,
        status: statusFilter,
        scope,
        search: searchQuery.trim() || undefined,
        page,
        limit: 25
      });
      if (res && res.success) {
        setKpis(res.kpis);
        setItems(res.items || []);
        setTotalPages(res.totalPages || 1);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load All Games History');
    } finally {
      setIsLoading(false);
    }
  }, [gameFilter, period, statusFilter, scope, searchQuery, page, showToast]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const houseProfit = Number(kpis?.houseProfit || 0);
  const isProfit = houseProfit >= 0;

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
        <h1>All Games History</h1>
        <span className="pillbox">Bingo + Fast Keno + Aviator Unified Ledger</span>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div className="tabs" style={{ margin: 0 }}>
            {(
              [
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['week', '7D'],
                ['month', '30D'],
                ['all', 'All']
              ] as Array<[PeriodType, string]>
            ).map(([pKey, pLabel]) => (
              <button
                key={pKey}
                type="button"
                className={period === pKey ? 'on' : ''}
                onClick={() => {
                  setPeriod(pKey);
                  setPage(1);
                }}
              >
                {pLabel}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Unified KPIs */}
      <div className="grid g4">
        <div className="card d">
          <div className="lab">Combined House Profit</div>
          <div className="val" style={{ color: isProfit ? '#4ade80' : '#f87171' }}>
            {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(houseProfit))}
          </div>
          <div className="tr">
            <span className={isProfit ? 'up' : 'dn'}>Bingo + Keno + Aviator net margin</span>
          </div>
        </div>

        <div className="card">
          <div className="lab">Total Wagered</div>
          <div className="val">ETB {fmtETB(kpis?.totalWagered || 0)}</div>
          <div className="tr">{fmtInt(kpis?.totalTickets || 0)} total tickets</div>
        </div>

        <div className="card">
          <div className="lab">Total Payouts</div>
          <div className="val">ETB {fmtETB(kpis?.totalPayout || 0)}</div>
          <div className="tr">Settled player winnings</div>
        </div>

        <div className="card">
          <div className="lab">Game Breakdown</div>
          <div className="val" style={{ fontSize: '20px' }}>
            {fmtInt(kpis?.bingoCount || 0)} B · {fmtInt(kpis?.kenoCount || 0)} K · {fmtInt(kpis?.aviatorCount || 0)} A
          </div>
          <div className="tr">Bingo cartelas vs Keno tickets vs Aviator</div>
        </div>
      </div>

      {/* Filter Bar & Table */}
      <div className="card" style={{ marginTop: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <div className="tabs" style={{ margin: 0 }}>
            {(
              [
                ['all', 'All Games'],
                ['bingo', 'Bingo'],
                ['keno', 'Fast Keno'],
                ['aviator', '✈️ Aviator']
              ] as Array<[GameFilter, string]>
            ).map(([gKey, gLabel]) => (
              <button
                key={gKey}
                type="button"
                className={gameFilter === gKey ? 'on' : ''}
                onClick={() => {
                  setGameFilter(gKey);
                  setPage(1);
                }}
              >
                {gLabel}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              className="enqu-panel-input"
              style={{ width: 'auto', minWidth: '145px', padding: '6px 10px', fontSize: '12.5px' }}
              value={scope}
              onChange={e => {
                setScope(e.target.value === 'all' ? 'all' : 'real');
                setPage(1);
              }}
            >
              <option value="real">Real Players Only</option>
              <option value="all">Include Test/Bots</option>
            </select>

            <select
              className="enqu-panel-input"
              style={{ width: 'auto', minWidth: '120px', padding: '6px 10px', fontSize: '12.5px' }}
              value={statusFilter}
              onChange={e => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Status</option>
              <option value="won">Won</option>
              <option value="lost">Lost</option>
              <option value="active">Active</option>
              <option value="refunded">Refunded</option>
              <option value="cancelled">Cancelled</option>
            </select>

            <input
              type="text"
              className="enqu-panel-input"
              style={{ width: '220px', padding: '6px 10px', fontSize: '12.5px' }}
              placeholder="Search player, phone, round #..."
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <div className="wrap">
          <table>
            <thead>
              <tr>
                <th>Game</th>
                <th>Round</th>
                <th>Player</th>
                <th>Room / Mode</th>
                <th>Detail</th>
                <th>Bet</th>
                <th>Payout</th>
                <th>Status</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '22px' }}>
                    Loading unified game history...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '22px', color: 'var(--mute)' }}>
                    No Bingo, Keno, or Aviator bets match these filters.
                  </td>
                </tr>
              ) : (
                items.map(item => (
                  <tr key={`${item.gameType}-${item.id}`}>
                    <td>
                      <span
                        className="pillbox"
                        style={{
                          fontSize: '11px',
                          background:
                            item.gameType === 'bingo'
                              ? '#fee2e2'
                              : item.gameType === 'keno'
                                ? '#dcfce7'
                                : '#f3e8ff',
                          color:
                            item.gameType === 'bingo'
                              ? '#991b1b'
                              : item.gameType === 'keno'
                                ? '#166534'
                                : '#6b21a8'
                        }}
                      >
                        {item.gameType === 'bingo' ? 'BINGO' : item.gameType === 'keno' ? 'KENO' : 'AVIATOR'}
                      </span>
                    </td>
                    <td><b>#{item.roundNumber}</b></td>
                    <td>
                      <b>{item.playerName}</b>
                      <div className="tr">{item.playerPhone}</div>
                    </td>
                    <td style={{ fontSize: '12.5px' }}>{item.channel}</td>
                    <td style={{ fontSize: '12.5px' }}>{item.detail}</td>
                    <td>ETB {fmtETB(item.betAmount)}</td>
                    <td><b>ETB {fmtETB(item.payoutAmount)}</b></td>
                    <td>
                      <span
                        className="pillbox"
                        style={{
                          fontSize: '11px',
                          color: item.status === 'won' ? '#15803d' : item.status === 'lost' ? '#b91c1c' : '#92400e'
                        }}
                      >
                        {String(item.status).toUpperCase()}
                      </span>
                    </td>
                    <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(item.createdAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', fontSize: '12.5px', color: 'var(--mute)' }}>
          <span>Page <b>{page}</b> of <b>{totalPages}</b></span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="enqu-btn-secondary" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>
              ← Prev
            </button>
            <button type="button" className="enqu-btn-secondary" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>
              Next →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
