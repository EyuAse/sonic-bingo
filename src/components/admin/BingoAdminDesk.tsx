import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';

interface BingoAdminDeskProps {
  view: 'dashboard' | 'ledger';
  onNavigateView?: (tab: 'bingo-dashboard' | 'bingo-ledger') => void;
}

type PeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all';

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
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
};

const fmtRoomLabel = (roomId?: string) => {
  if (roomId === 'room-10') return '10 ETB';
  if (roomId === 'room-20') return '20 ETB';
  if (roomId === 'room-50') return '50 ETB';
  if (roomId === 'room-100') return '100 ETB VIP';
  return roomId || '—';
};

export const BingoAdminDesk: React.FC<BingoAdminDeskProps> = ({ view, onNavigateView }) => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  // Dashboard State
  const [period, setPeriod] = useState<PeriodType>('today');
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [rooms, setRooms] = useState<any[]>([]);
  const [kpis, setKpis] = useState<any>(null);
  const [recentRounds, setRecentRounds] = useState<any[]>([]);

  // Ledger State
  const [ledgerTab, setLedgerTab] = useState<'rounds' | 'tickets'>('rounds');
  const [roomFilter, setRoomFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [roundsPage, setRoundsPage] = useState(1);
  const [roundsTotalPages, setRoundsTotalPages] = useState(1);
  const [roundsList, setRoundsList] = useState<any[]>([]);
  const [isLoadingRounds, setIsLoadingRounds] = useState(false);

  const [ticketsPage, setTicketsPage] = useState(1);
  const [ticketsTotalPages, setTicketsTotalPages] = useState(1);
  const [ticketsList, setTicketsList] = useState<any[]>([]);
  const [isLoadingTickets, setIsLoadingTickets] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      setIsLoadingOverview(true);
      const res = await apiClient.admin.getBingoOverview(period);
      if (res && res.success) {
        setRooms(res.rooms || []);
        setKpis(res.kpis);
        setRecentRounds(res.recentRounds || []);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Bingo dashboard');
    } finally {
      setIsLoadingOverview(false);
    }
  }, [period, showToast]);

  const loadRounds = useCallback(async () => {
    try {
      setIsLoadingRounds(true);
      const res = await apiClient.admin.getBingoRounds({
        page: roundsPage,
        limit: 20,
        room: roomFilter,
        search: searchQuery.trim() || undefined
      });
      if (res && res.success) {
        setRoundsList(res.rounds || []);
        setRoundsTotalPages(res.totalPages || 1);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Bingo rounds');
    } finally {
      setIsLoadingRounds(false);
    }
  }, [roundsPage, roomFilter, searchQuery, showToast]);

  const loadTickets = useCallback(async () => {
    try {
      setIsLoadingTickets(true);
      const res = await apiClient.admin.getBingoTickets({
        page: ticketsPage,
        limit: 25,
        status: statusFilter,
        room: roomFilter,
        search: searchQuery.trim() || undefined
      });
      if (res && res.success) {
        setTicketsList(res.tickets || []);
        setTicketsTotalPages(res.totalPages || 1);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Bingo tickets');
    } finally {
      setIsLoadingTickets(false);
    }
  }, [ticketsPage, statusFilter, roomFilter, searchQuery, showToast]);

  useEffect(() => {
    if (view === 'dashboard') {
      loadOverview();
      const iv = setInterval(loadOverview, 15000);
      return () => clearInterval(iv);
    }
  }, [view, loadOverview]);

  useEffect(() => {
    if (view === 'ledger') {
      if (ledgerTab === 'rounds') loadRounds();
      else loadTickets();
    }
  }, [view, ledgerTab, loadRounds, loadTickets]);

  const netProfit = Number(kpis?.netProfitLoss || 0);
  const isProfit = netProfit >= 0;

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
        <h1>{view === 'dashboard' ? 'Bingo Dashboard' : 'Bingo Rounds & Tickets'}</h1>

        <span className="pillbox">
          🟢 4 Stake Rooms Live (10 / 20 / 50 / 100 ETB)
        </span>

        {view === 'dashboard' && (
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
                  onClick={() => setPeriod(pKey)}
                >
                  {pLabel}
                </button>
              ))}
            </div>

            {onNavigateView && (
              <button
                type="button"
                className="enqu-btn-secondary"
                style={{ padding: '7px 14px', fontSize: '12.5px' }}
                onClick={() => onNavigateView('bingo-ledger')}
              >
                Rounds &amp; Tickets →
              </button>
            )}
          </div>
        )}

        {view === 'ledger' && onNavigateView && (
          <button
            type="button"
            className="enqu-btn-secondary"
            style={{ marginLeft: 'auto', padding: '7px 14px', fontSize: '12.5px' }}
            onClick={() => onNavigateView('bingo-dashboard')}
          >
            ← Bingo Dashboard
          </button>
        )}
      </div>

      {view === 'dashboard' ? (
        <>
          {/* 4 Executive Bingo KPIs */}
          <div className="grid g4">
            <div className="card d">
              <div className="lab">True Bingo Cash Profit</div>
              <div className="val" style={{ color: isProfit ? '#4ade80' : '#f87171' }}>
                {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(netProfit))}
              </div>
              <div className="tr">
                <span className="up">Real 20% Fee: ETB {fmtETB(kpis?.totalPlatformFee || 0)}</span> · Bonus Excluded: ETB {fmtETB(kpis?.bonusStaked || 0)}
              </div>
            </div>

            <div className="card">
              <div className="lab">Real Cash Stakes</div>
              <div className="val">ETB {fmtETB(kpis?.totalTurnover || 0)}</div>
              <div className="tr">
                {fmtInt(kpis?.ticketsCount || 0)} cartelas · {fmtInt(kpis?.uniquePlayersCount || 0)} players · Bonus: ETB {fmtETB(kpis?.bonusStaked || 0)} · Display Pot: ETB {fmtETB(kpis?.displayPotVolume || 0)}
              </div>
            </div>

            <div className="card">
              <div className="lab">Real Winner Payouts</div>
              <div className="val">ETB {fmtETB(kpis?.totalPayouts || 0)}</div>
              <div className="tr">
                {fmtInt(kpis?.wonTicketsCount || 0)} real wins · {fmtInt(kpis?.botWonRounds || 0)} bot-won rounds
              </div>
            </div>

            <div className="card">
              <div className="lab">Rounds Completed</div>
              <div className="val">{fmtInt(kpis?.completedRounds || 0)}</div>
              <div className="tr">
                of {fmtInt(kpis?.totalRounds || 0)} total rounds
              </div>
            </div>
          </div>

          {/* Live 4-Room Monitor */}
          <div className="card" style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0 }}>Live Bingo Rooms</h3>
              <button
                type="button"
                className="enqu-btn-secondary"
                style={{ padding: '5px 12px', fontSize: '12px' }}
                onClick={loadOverview}
                disabled={isLoadingOverview}
              >
                {isLoadingOverview ? 'Refreshing...' : '↻ Refresh'}
              </button>
            </div>
            <div className="grid g4">
              {rooms.map(rm => (
                <div
                  key={rm.roomId}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    background: 'var(--bg, #f8fafc)',
                    border: '1px solid var(--line, #e2e8f0)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <b style={{ fontSize: '14px' }}>{fmtRoomLabel(rm.roomId)}</b>
                    <span className="pillbox" style={{ fontSize: '11px', padding: '2px 8px' }}>
                      {String(rm.phase || 'lobby').toUpperCase()}
                    </span>
                  </div>
                  <div className="tr" style={{ marginTop: '6px' }}>
                    Round #{rm.roundNumber} · {Number(rm.countdown ?? 0)}s
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, marginTop: '6px' }}>
                    Pot: ETB {fmtETB(rm.totalPot)}
                  </div>
                  <div className="tr" style={{ marginTop: '4px' }}>
                    {rm.realPlayers} real · {rm.botPlayers} bots ({rm.totalPlayers} total)
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Recent Bingo Rounds */}
          <div className="card" style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0 }}>Recent Bingo Rounds</h3>
              {onNavigateView && (
                <button
                  type="button"
                  className="enqu-btn-secondary"
                  style={{ padding: '5px 12px', fontSize: '12px' }}
                  onClick={() => onNavigateView('bingo-ledger')}
                >
                  View All Rounds →
                </button>
              )}
            </div>
            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    <th>Round</th>
                    <th>Room</th>
                    <th>Phase</th>
                    <th>Balls</th>
                    <th>Tickets</th>
                    <th>Real Stake</th>
                    <th>Real Fee (20%)</th>
                    <th>Real Payout</th>
                    <th>Display Pot</th>
                    <th>Winner</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRounds.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>
                        No Bingo rounds recorded yet.
                      </td>
                    </tr>
                  ) : (
                    recentRounds.map(r => (
                      <tr key={r.id}>
                        <td><b>#{r.roundNumber}</b></td>
                        <td>{fmtRoomLabel(r.roomId)}</td>
                        <td><span className="pillbox" style={{ fontSize: '11px' }}>{r.phase}</span></td>
                        <td>{r.ballsCalled}</td>
                        <td>{fmtInt(r.ticketsCount)} ({r.uniquePlayers}p)</td>
                        <td><b>ETB {fmtETB(r.realStaked ?? 0)}</b></td>
                        <td style={{ color: '#047857', fontWeight: 700 }}>ETB {fmtETB(r.realHouseCommission ?? 0)}</td>
                        <td><b>ETB {fmtETB(r.realPayout ?? 0)}</b></td>
                        <td style={{ fontSize: '12px', color: 'var(--mute)' }}>ETB {fmtETB(r.totalPot)}</td>
                        <td>
                          <span className="pillbox" style={{ fontSize: '11px' }}>
                            {r.winnerType === 'bot' ? '🤖 Bot' : r.winnerType === 'real' ? '👤 Real' : '⏳'}
                          </span>
                        </td>
                        <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(r.settledAt)}</td>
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
            <div className="tabs" style={{ margin: 0 }}>
              <button
                type="button"
                className={ledgerTab === 'rounds' ? 'on' : ''}
                onClick={() => setLedgerTab('rounds')}
              >
                Bingo Rounds
              </button>
              <button
                type="button"
                className={ledgerTab === 'tickets' ? 'on' : ''}
                onClick={() => setLedgerTab('tickets')}
              >
                Cartela Tickets
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="enqu-panel-input"
                style={{ width: 'auto', padding: '6px 10px', fontSize: '12.5px' }}
                value={roomFilter}
                onChange={e => {
                  setRoomFilter(e.target.value);
                  setRoundsPage(1);
                  setTicketsPage(1);
                }}
              >
                <option value="all">All Rooms</option>
                <option value="room-10">10 ETB Room</option>
                <option value="room-20">20 ETB Room</option>
                <option value="room-50">50 ETB Room</option>
                <option value="room-100">100 ETB VIP</option>
              </select>

              {ledgerTab === 'tickets' && (
                <select
                  className="enqu-panel-input"
                  style={{ width: 'auto', padding: '6px 10px', fontSize: '12.5px' }}
                  value={statusFilter}
                  onChange={e => {
                    setStatusFilter(e.target.value);
                    setTicketsPage(1);
                  }}
                >
                  <option value="all">All Status</option>
                  <option value="won">Won</option>
                  <option value="lost">Lost</option>
                  <option value="active">Active</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              )}

              <input
                type="text"
                className="enqu-panel-input"
                style={{ width: '210px', padding: '6px 10px', fontSize: '12.5px' }}
                placeholder={ledgerTab === 'rounds' ? 'Search round # or winner...' : 'Search player, phone, cartela...'}
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value);
                  setRoundsPage(1);
                  setTicketsPage(1);
                }}
              />
            </div>
          </div>

          {ledgerTab === 'rounds' ? (
            <>
              <div className="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Round</th>
                      <th>Room</th>
                      <th>Phase</th>
                      <th>Balls</th>
                      <th>Tickets</th>
                      <th>Pot</th>
                      <th>House Fee</th>
                      <th>Payout</th>
                      <th>Winners</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoadingRounds ? (
                      <tr><td colSpan={10} style={{ textAlign: 'center', padding: '20px' }}>Loading rounds...</td></tr>
                    ) : roundsList.length === 0 ? (
                      <tr><td colSpan={10} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>No Bingo rounds match your filters.</td></tr>
                    ) : (
                      roundsList.map(r => (
                        <tr key={r.id}>
                          <td><b>#{r.roundNumber}</b></td>
                          <td>{fmtRoomLabel(r.roomId)}</td>
                          <td><span className="pillbox" style={{ fontSize: '11px' }}>{r.phase}</span></td>
                          <td>{Array.isArray(r.drawnNumbers) ? r.drawnNumbers.length : 0}</td>
                          <td>{fmtInt(r.ticketsCount)} ({r.uniquePlayers}p)</td>
                          <td>ETB {fmtETB(r.totalPot)}</td>
                          <td>ETB {fmtETB(r.platformFee)}</td>
                          <td><b>ETB {fmtETB(r.winnerPayout)}</b></td>
                          <td style={{ fontSize: '12px' }}>
                            {Array.isArray(r.winnerNames) && r.winnerNames.length > 0 ? r.winnerNames.join(', ') : '—'}
                          </td>
                          <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(r.settledAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', fontSize: '12.5px', color: 'var(--mute)' }}>
                <span>Page <b>{roundsPage}</b> of <b>{roundsTotalPages}</b></span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="enqu-btn-secondary" disabled={roundsPage <= 1} onClick={() => setRoundsPage(p => Math.max(1, p - 1))}>← Prev</button>
                  <button type="button" className="enqu-btn-secondary" disabled={roundsPage >= roundsTotalPages} onClick={() => setRoundsPage(p => Math.min(roundsTotalPages, p + 1))}>Next →</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th>Room</th>
                      <th>Round</th>
                      <th>Cartela</th>
                      <th>Bet</th>
                      <th>Payout</th>
                      <th>Status</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoadingTickets ? (
                      <tr><td colSpan={8} style={{ textAlign: 'center', padding: '20px' }}>Loading tickets...</td></tr>
                    ) : ticketsList.length === 0 ? (
                      <tr><td colSpan={8} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>No Bingo tickets match your filters.</td></tr>
                    ) : (
                      ticketsList.map(t => (
                        <tr key={t.id}>
                          <td>
                            <b>{t.playerName}</b>
                            <div className="tr">{t.playerPhone}</div>
                          </td>
                          <td>{fmtRoomLabel(t.roomId)}</td>
                          <td><b>#{t.roundNumber}</b></td>
                          <td>#{t.cartelaId}</td>
                          <td>ETB {fmtETB(t.betAmount)}</td>
                          <td><b>ETB {fmtETB(t.payoutAmount)}</b></td>
                          <td>
                            <span
                              className="pillbox"
                              style={{
                                fontSize: '11px',
                                color: t.status === 'won' ? '#15803d' : t.status === 'lost' ? '#b91c1c' : '#92400e'
                              }}
                            >
                              {String(t.status).toUpperCase()}
                            </span>
                          </td>
                          <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(t.createdAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', fontSize: '12.5px', color: 'var(--mute)' }}>
                <span>Page <b>{ticketsPage}</b> of <b>{ticketsTotalPages}</b></span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="enqu-btn-secondary" disabled={ticketsPage <= 1} onClick={() => setTicketsPage(p => Math.max(1, p - 1))}>← Prev</button>
                  <button type="button" className="enqu-btn-secondary" disabled={ticketsPage >= ticketsTotalPages} onClick={() => setTicketsPage(p => Math.min(ticketsTotalPages, p + 1))}>Next →</button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
