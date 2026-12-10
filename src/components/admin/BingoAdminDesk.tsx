import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import { PeriodFilterBar, type LedgerPeriodType } from './PeriodFilterBar.tsx';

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
  const [ledgerPeriod, setLedgerPeriod] = useState<LedgerPeriodType>('today');
  const [customFrom, setCustomFrom] = useState<string>(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' }));
  const [customTo, setCustomTo] = useState<string>(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' }));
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
        search: searchQuery.trim() || undefined,
        period: ledgerPeriod,
        from: ledgerPeriod === 'custom' ? customFrom : undefined,
        to: ledgerPeriod === 'custom' ? customTo : undefined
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
  }, [roundsPage, roomFilter, searchQuery, ledgerPeriod, customFrom, customTo, showToast]);

  const loadTickets = useCallback(async () => {
    try {
      setIsLoadingTickets(true);
      const res = await apiClient.admin.getBingoTickets({
        page: ticketsPage,
        limit: 25,
        status: statusFilter,
        room: roomFilter,
        search: searchQuery.trim() || undefined,
        period: ledgerPeriod,
        from: ledgerPeriod === 'custom' ? customFrom : undefined,
        to: ledgerPeriod === 'custom' ? customTo : undefined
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
  }, [ticketsPage, statusFilter, roomFilter, searchQuery, ledgerPeriod, customFrom, customTo, showToast]);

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
          {/* 4 Client-Friendly Bingo KPIs */}
          <div className="grid g4">
            <div className="card d">
              <div className="lab">House Real Cash Profit / Loss</div>
              <div className="val" style={{ color: isProfit ? '#4ade80' : '#f87171' }}>
                {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(netProfit))}
              </div>
              <div className="tr">
                Real cash in minus paid to real winners &amp; refunds (Bots excluded)
              </div>
            </div>

            <div className="card">
              <div className="lab">Real Player Bets (Cash)</div>
              <div className="val">ETB {fmtETB(kpis?.totalTurnover || 0)}</div>
              <div className="tr">
                {fmtInt(kpis?.ticketsCount || 0)} cartelas · {fmtInt(kpis?.uniquePlayersCount || 0)} players · Bonus excluded: ETB {fmtETB(kpis?.bonusStaked || 0)}
              </div>
            </div>

            <div className="card">
              <div className="lab">House Earnings (20% Fee + Bot Wins)</div>
              <div className="val" style={{ color: '#047857' }}>
                +ETB {fmtETB((kpis?.totalPlatformFee || 0) + (kpis?.botWonRetainedCash || 0))}
              </div>
              <div className="tr">
                20% real fee: <b>ETB {fmtETB(kpis?.totalPlatformFee || 0)}</b> · Kept from bot wins: <b>ETB {fmtETB(kpis?.botWonRetainedCash || 0)}</b>
              </div>
            </div>

            <div className="card">
              <div className="lab">Paid Out to Real Winners</div>
              <div className="val">ETB {fmtETB(kpis?.totalPayouts || 0)}</div>
              <div className="tr">
                {fmtInt(kpis?.winningPlayersCount || 0)} real winners ({fmtInt(kpis?.realWonRounds || 0)} rounds) · {fmtInt(kpis?.botWonRounds || 0)} bot-won rounds
                {Number(kpis?.realJackpotPayouts || 0) > 0 && (
                  <> · <span style={{ color: '#d97706', fontWeight: 700 }}>Jackpot (separate): ETB {fmtETB(kpis.realJackpotPayouts)} ({fmtInt(kpis?.realJackpotHits || 0)})</span></>
                )}
                {Number(kpis?.excessRefunds || 0) > 0 && (
                  <> · <span style={{ color: '#dc2626', fontWeight: 700 }}>Duplicate Returns: -ETB {fmtETB(kpis.excessRefunds)}</span></>
                )}
              </div>
            </div>
          </div>

          {/* Simple 3-Step Money Flow Strip */}
          <div className="card" style={{ marginTop: '14px', padding: '12px 16px', background: 'rgba(15, 23, 42, 0.03)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', fontSize: '13px' }}>
              <div>
                <span style={{ color: 'var(--mute)', fontWeight: 600 }}>1. Real Cash Bet by Players: </span>
                <b style={{ color: '#047857' }}>+ETB {fmtETB(kpis?.totalTurnover || 0)}</b>
                <span style={{ color: 'var(--mute)', marginLeft: '6px' }}>
                  (20% fee ETB {fmtETB(kpis?.totalPlatformFee || 0)} + Bot-win kept ETB {fmtETB(kpis?.botWonRetainedCash || 0)})
                </span>
              </div>
              <div>
                <span style={{ color: 'var(--mute)', fontWeight: 600 }}>2. Paid to Real Winners &amp; Refunds: </span>
                <b style={{ color: '#dc2626' }}>-ETB {fmtETB((kpis?.totalPayouts || 0) + (kpis?.excessRefunds || 0))}</b>
              </div>
              <div>
                <span style={{ color: 'var(--mute)', fontWeight: 600 }}>3. Final House Profit / Loss: </span>
                <b style={{ color: isProfit ? '#16a34a' : '#dc2626', fontSize: '14px' }}>
                  {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(netProfit))}
                </b>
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
                    <th>Round &amp; Time (EAT)</th>
                    <th>Room</th>
                    <th>Players</th>
                    <th>Real Cash Bet</th>
                    <th>20% Real Fee</th>
                    <th>Round Winner</th>
                    <th>Paid to Real Winner</th>
                    <th>House Profit / Loss</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRounds.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>
                        No Bingo rounds recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    recentRounds.map(r => {
                      const roundPnl = Number(r.houseProfitLoss ?? (Number(r.realStaked || 0) - Number(r.realPayout || 0)));
                      const isRoundProfit = roundPnl >= 0;
                      const kept80 = Math.max(0, Number(r.realStaked || 0) - Number(r.realHouseCommission || 0));
                      return (
                        <tr key={r.id}>
                          <td>
                            <b>#{r.roundNumber}</b>
                            <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{fmtTime(r.settledAt)}</div>
                          </td>
                          <td>{fmtRoomLabel(r.roomId)}</td>
                          <td>
                            <b>{fmtInt(r.uniquePlayers)} Real</b>
                            {Number(r.estimatedBots || 0) > 0 && (
                              <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>+ {fmtInt(r.estimatedBots)} Bots</div>
                            )}
                          </td>
                          <td>
                            <b>ETB {fmtETB(r.realStaked ?? 0)}</b>
                            {Number(r.bonusStaked || 0) > 0 && (
                              <div style={{ fontSize: '11.5px', color: '#d97706', fontWeight: 600 }}>+ Bonus: ETB {fmtETB(r.bonusStaked)}</div>
                            )}
                            <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Display Pot: ETB {fmtETB(r.totalPot)}</div>
                          </td>
                          <td style={{ color: '#047857', fontWeight: 700 }}>
                            ETB {fmtETB(r.realHouseCommission ?? 0)}
                          </td>
                          <td>
                            <span
                              className="pillbox"
                              style={{
                                fontSize: '11px',
                                background: r.winnerType === 'real' ? 'rgba(22, 163, 74, 0.12)' : r.winnerType === 'bot' ? 'rgba(100, 116, 139, 0.14)' : undefined,
                                color: r.winnerType === 'real' ? '#15803d' : undefined
                              }}
                            >
                              {r.winnerType === 'bot' ? '🤖 Bot Won (House Kept)' : r.winnerType === 'real' ? '👤 Real Player Won' : '⏳ Pending'}
                            </span>
                            {r.winnerType === 'real' && Array.isArray(r.winnerNames) && r.winnerNames.length > 0 && (
                              <div style={{ fontSize: '11.5px', color: 'var(--mute)', marginTop: '2px' }}>
                                {r.winnerNames.slice(0, 2).join(', ')}
                              </div>
                            )}
                          </td>
                          <td><b>ETB {fmtETB(r.realPayout ?? 0)}</b></td>
                          <td style={{ fontWeight: 700, color: isRoundProfit ? '#16a34a' : '#dc2626' }}>
                            {isRoundProfit ? '+' : '-'}ETB {fmtETB(Math.abs(roundPnl))}
                            <div style={{ fontSize: '11px', fontWeight: 500, color: 'var(--mute)' }}>
                              {r.winnerType === 'bot'
                                ? `${fmtETB(r.realHouseCommission ?? 0)} fee + ${fmtETB(kept80)} kept`
                                : r.winnerType === 'real'
                                  ? `${fmtETB(r.realStaked ?? 0)} bet − ${fmtETB(r.realPayout ?? 0)} paid`
                                  : 'In progress'}
                            </div>
                          </td>
                        </tr>
                      );
                    })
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
              <PeriodFilterBar
                period={ledgerPeriod}
                customFrom={customFrom}
                customTo={customTo}
                onPeriodChange={(p) => { setLedgerPeriod(p); setRoundsPage(1); setTicketsPage(1); }}
                onCustomFromChange={(v) => { setCustomFrom(v); setRoundsPage(1); setTicketsPage(1); }}
                onCustomToChange={(v) => { setCustomTo(v); setRoundsPage(1); setTicketsPage(1); }}
              />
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
