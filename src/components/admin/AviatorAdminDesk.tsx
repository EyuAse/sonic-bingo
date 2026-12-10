import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import { PeriodFilterBar, type LedgerPeriodType } from './PeriodFilterBar.tsx';
import '../../styles/keno-admin.css';

interface AviatorAdminDeskProps {
  view: 'dashboard' | 'ledger';
  onNavigateView?: (tab: 'aviator-dashboard' | 'aviator-ledger') => void;
}

type PeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all';
type FlagStatus = 'disabled' | 'canary' | 'enabled' | 'maintenance';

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

export const AviatorAdminDesk: React.FC<AviatorAdminDeskProps> = ({ view, onNavigateView }) => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  const [period, setPeriod] = useState<PeriodType>('today');
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [isTogglingPause, setIsTogglingPause] = useState(false);
  const [isSavingFlag, setIsSavingFlag] = useState(false);
  const [snapshot, setSnapshot] = useState<any>(null);
  const [kpis, setKpis] = useState<any>(null);
  const [recentRounds, setRecentRounds] = useState<any[]>([]);

  // Feature Flag & Exposure Limits State
  const [flagStatus, setFlagStatus] = useState<FlagStatus>('disabled');
  const [rolloutPercent, setRolloutPercent] = useState<number>(0);
  const [allowedIdsInput, setAllowedIdsInput] = useState<string>('');
  const [minBet, setMinBet] = useState<number>(1);
  const [maxBet, setMaxBet] = useState<number>(500);
  const [maxPayoutCap, setMaxPayoutCap] = useState<number>(20000);

  // Ledger State
  const [ledgerTab, setLedgerTab] = useState<'bets' | 'rounds'>('bets');
  const [ledgerPeriod, setLedgerPeriod] = useState<LedgerPeriodType>('today');
  const [customFrom, setCustomFrom] = useState<string>(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' }));
  const [customTo, setCustomTo] = useState<string>(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' }));
  const [searchQuery, setSearchQuery] = useState('');
  const [betStatusFilter, setBetStatusFilter] = useState<'all' | 'cashed_out' | 'lost' | 'active'>('all');
  const [betFundingFilter, setBetFundingFilter] = useState<'all' | 'cash' | 'bonus'>('all');
  const [roundsPage, setRoundsPage] = useState(1);
  const [roundsTotalPages, setRoundsTotalPages] = useState(1);
  const [roundsList, setRoundsList] = useState<any[]>([]);
  const [betsPage, setBetsPage] = useState(1);
  const [betsTotalPages, setBetsTotalPages] = useState(1);
  const [betsList, setBetsList] = useState<any[]>([]);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);

  const loadOverview = useCallback(async (selectedPeriod: PeriodType, syncFlagInputs = false) => {
    try {
      const res = await apiClient.admin.getAviatorOverview(selectedPeriod);
      if (res.success) {
        setSnapshot(res.snapshot);
        setKpis(res.kpis);
        setRecentRounds(res.recentRounds || []);
        if (syncFlagInputs && res.featureFlag) {
          setFlagStatus(res.featureFlag.status || 'disabled');
          setRolloutPercent(res.featureFlag.rolloutPercent ?? 0);
          setAllowedIdsInput((res.featureFlag.allowedUserIds || []).join(', '));
          setMinBet(res.featureFlag.minBet ?? 1);
          setMaxBet(res.featureFlag.maxBet ?? 500);
          setMaxPayoutCap(res.featureFlag.maxPayoutPerTicket ?? 20000);
        }
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Aviator overview');
    } finally {
      setIsLoadingOverview(false);
    }
  }, [showToast]);

  const loadLedger = useCallback(async () => {
    setIsLoadingLedger(true);
    try {
      if (ledgerTab === 'rounds') {
        const res = await apiClient.admin.getAviatorRounds({
          page: roundsPage,
          limit: 20,
          search: searchQuery,
          period: ledgerPeriod,
          from: ledgerPeriod === 'custom' ? customFrom : undefined,
          to: ledgerPeriod === 'custom' ? customTo : undefined
        });
        if (res.success) {
          setRoundsList(res.rounds || []);
          setRoundsTotalPages(res.pagination?.totalPages || 1);
        }
      } else {
        const res = await apiClient.admin.getAviatorBets({
          page: betsPage,
          limit: 25,
          status: betStatusFilter,
          funding: betFundingFilter,
          search: searchQuery,
          period: ledgerPeriod,
          from: ledgerPeriod === 'custom' ? customFrom : undefined,
          to: ledgerPeriod === 'custom' ? customTo : undefined
        });
        if (res.success) {
          setBetsList(res.bets || []);
          setBetsTotalPages(res.pagination?.totalPages || 1);
        }
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load Aviator ledger');
    } finally {
      setIsLoadingLedger(false);
    }
  }, [ledgerTab, roundsPage, betsPage, betStatusFilter, betFundingFilter, searchQuery, ledgerPeriod, customFrom, customTo, showToast]);

  useEffect(() => {
    loadOverview(period, true);
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadOverview(period, false);
    }, 15000);
    return () => clearInterval(interval);
  }, [period, loadOverview]);

  useEffect(() => {
    if (view === 'ledger') {
      loadLedger();
    }
  }, [view, loadLedger]);

  const handleTogglePause = async () => {
    if (isTogglingPause) return;
    setIsTogglingPause(true);
    try {
      const nextPaused = !snapshot?.isPaused;
      const res = await apiClient.admin.toggleAviatorPause(nextPaused);
      if (res.success) {
        setSnapshot((s: any) => ({ ...(s || {}), isPaused: res.isPaused }));
        showToast(res.isPaused ? '⏸️ Aviator paused between rounds' : '▶️ Aviator resumed');
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to toggle pause');
    } finally {
      setIsTogglingPause(false);
    }
  };

  const handleSaveFlag = async () => {
    if (isSavingFlag) return;
    setIsSavingFlag(true);
    try {
      const allowedList = allowedIdsInput
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiClient.admin.updateAviatorFeatureFlag({
        status: flagStatus,
        rolloutPercent,
        allowedUserIds: allowedList,
        minBet,
        maxBet,
        maxPayoutPerTicket: maxPayoutCap
      });
      if (res.success) {
        showToast('✅ Aviator limits & rollout settings saved');
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to save Aviator settings');
    } finally {
      setIsSavingFlag(false);
    }
  };

  const netPL = Number(kpis?.netProfitLoss || 0);
  const isProfit = netPL >= 0;

  return (
    <div className="keno-admin-scope">
      <div className="top" style={{ flexWrap: 'wrap', gap: '10px' }}>
        {isSidebarCollapsed && (
          <button
            type="button"
            className="btn-chatgpt-toggle"
            onClick={toggleSidebar}
            title="Open sidebar"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        )}
        <h1>{view === 'dashboard' ? '✈️ Aviator Dashboard' : '🚀 Aviator Rounds & Bets'}</h1>

        <span className="pillbox">
          {snapshot?.isPaused
            ? '⏸️ Paused Between Rounds'
            : `🟢 Live · Round #${snapshot?.roundNumber ?? '—'} (${String(snapshot?.phase || 'waiting').toUpperCase()} · ${Number(snapshot?.currentMultiplier ?? 1).toFixed(2)}x)`}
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

            <button
              type="button"
              className={snapshot?.isPaused ? 'k' : 'enqu-btn-secondary'}
              disabled={isTogglingPause}
              onClick={handleTogglePause}
            >
              {isTogglingPause
                ? 'Updating...'
                : snapshot?.isPaused
                  ? '▶ Resume Aviator'
                  : '⏸ Pause Aviator'}
            </button>
          </div>
        )}

        {view === 'ledger' && onNavigateView && (
          <button
            type="button"
            className="enqu-btn-secondary"
            style={{ marginLeft: 'auto' }}
            onClick={() => onNavigateView('aviator-dashboard')}
          >
            ← Aviator Dashboard
          </button>
        )}
      </div>

      {view === 'dashboard' ? (
        <>
          {/* Rollout, Bet Limits & Exposure Control Card */}
          <div className="card" style={{ marginBottom: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
              <div>
                <h3 style={{ margin: 0 }}>🛡️ Rollout Switch, Bet Limits &amp; Max Exposure Guard</h3>
                <div className="tr">
                  Online Players: <b>{fmtInt(snapshot?.onlinePlayers || 0)}</b> · Active Bets: <b>{fmtInt(snapshot?.activeBetsCount || 0)}</b> (ETB {fmtETB(snapshot?.totalActiveStakedETB || 0)}) · Live Exposure: <b style={{ color: '#d97706' }}>ETB {fmtETB(snapshot?.liveExposureETB || 0)}</b> · Target RTP: <b>{snapshot?.theoreticalRtpPercent ?? 96.5}%</b> · Real Cash Only
                </div>
              </div>
              <span className="b ok">{flagStatus.toUpperCase()} · {rolloutPercent}%</span>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="enqu-panel-input"
                value={flagStatus}
                onChange={(e) => setFlagStatus(e.target.value as FlagStatus)}
              >
                <option value="disabled">Disabled (Hidden)</option>
                <option value="canary">Canary (Allowlisted IDs Only)</option>
                <option value="enabled">Enabled (Live)</option>
                <option value="maintenance">Maintenance (Paused)</option>
              </select>

              <input
                type="number"
                min={0}
                max={100}
                className="enqu-panel-input"
                style={{ width: '90px' }}
                value={rolloutPercent}
                onChange={(e) => setRolloutPercent(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                title="Rollout Percentage (0-100)"
              />

              <input
                type="number"
                min={1}
                className="enqu-panel-input"
                style={{ width: '100px' }}
                value={minBet}
                onChange={(e) => setMinBet(Math.max(1, Number(e.target.value) || 1))}
                title="Minimum Bet (ETB)"
                placeholder="Min ETB"
              />

              <input
                type="number"
                min={1}
                className="enqu-panel-input"
                style={{ width: '115px' }}
                value={maxBet}
                onChange={(e) => setMaxBet(Math.max(1, Number(e.target.value) || 500))}
                title="Maximum Bet (ETB)"
                placeholder="Max ETB"
              />

              <input
                type="number"
                min={100}
                className="enqu-panel-input"
                style={{ width: '130px' }}
                value={maxPayoutCap}
                onChange={(e) => setMaxPayoutCap(Math.max(100, Number(e.target.value) || 20000))}
                title="Max Win Cap Per Bet (ETB)"
                placeholder="Max Win Cap"
              />

              <input
                type="text"
                className="enqu-panel-input"
                style={{ flex: '1 1 200px' }}
                placeholder="Canary Allowed IDs (comma separated)..."
                value={allowedIdsInput}
                onChange={(e) => setAllowedIdsInput(e.target.value)}
              />

              <button
                type="button"
                className="k"
                disabled={isSavingFlag}
                onClick={handleSaveFlag}
              >
                {isSavingFlag ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </div>

          {/* 4 Industry Financial KPIs */}
          <div className="grid g4">
            <div className="card d">
              <div className="lab">True Aviator Cash Profit</div>
              <div className="val" style={{ color: isProfit ? '#4ade80' : '#f87171' }}>
                {isProfit ? '+' : '-'}ETB {fmtETB(Math.abs(netPL))}
              </div>
              <div className="tr">
                <span className={isProfit ? 'up' : 'dn'}>
                  {isProfit ? 'Cash Profit' : 'Cash Loss'} ({Number(kpis?.holdPercent || 0).toFixed(2)}% hold)
                </span>
                {' · '}
                {Number(kpis?.bonusTurnover || 0) > 0
                  ? `With Bonus: ${Number(kpis?.totalWithBonusProfitLoss || 0) >= 0 ? '+' : '-'}ETB ${fmtETB(Math.abs(Number(kpis?.totalWithBonusProfitLoss || 0)))}`
                  : 'Real Cash Only (0 Bots)'}
              </div>
            </div>

            <div className="card">
              <div className="lab">Players &amp; Winners</div>
              <div className="val">{fmtInt(kpis?.uniquePlayersCount || 0)} Played · {fmtInt(kpis?.winningPlayersCount || 0)} Won</div>
              <div className="tr">
                <span className="up">{fmtInt(kpis?.betsCount || 0)} bets</span>
                {' · '}
                {fmtInt(kpis?.cashedOutCount || 0)}W / {fmtInt(kpis?.lostBetsCount || 0)}L ({kpis?.cashoutRatePercent ?? 0}%)
              </div>
            </div>

            <div className="card">
              <div className="lab">Total Turnover (Handle)</div>
              <div className="val">ETB {fmtETB(kpis?.totalTurnover || 0)}</div>
              <div className="tr">
                Cash: ETB {fmtETB(kpis?.cashTurnover || 0)} · Bonus: ETB {fmtETB(kpis?.bonusTurnover || 0)}
              </div>
            </div>

            <div className="card">
              <div className="lab">Player Payouts &amp; RTP</div>
              <div className="val">ETB {fmtETB(kpis?.totalPayouts || 0)}</div>
              <div className="tr">
                Actual RTP: <b>{Number(kpis?.actualRtpPercent || 0).toFixed(2)}%</b> · {fmtInt(kpis?.roundsSettled || 0)} rounds · Max: ETB {fmtETB(kpis?.maxSingleWin || 0)}
              </div>
            </div>
          </div>

          {/* Recent Settled Rounds Table */}
          <div className="card" style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
              <div>
                <h3 style={{ margin: 0 }}>Recent Settled Aviator Rounds ({recentRounds.length})</h3>
                <div className="tr" style={{ marginTop: '3px' }}>
                  Rounds Settled: <b>{fmtInt(kpis?.roundsSettled || 0)}</b> · Avg Crash: <b>{kpis?.avgCrashPoint ?? 0}x</b> · Max Crash: <b>{kpis?.maxCrashPoint ?? 0}x</b> · Max Cashout: <b>{kpis?.maxCashoutMult ?? 0}x</b>
                </div>
              </div>
              {onNavigateView && (
                <button
                  type="button"
                  className="enqu-btn-secondary"
                  onClick={() => onNavigateView('aviator-ledger')}
                >
                  Open Full Rounds &amp; Bets Ledger →
                </button>
              )}
            </div>

            <div className="wrap">
              <table>
                <thead>
                  <tr>
                    <th>Round</th>
                    <th>Crash Point</th>
                    <th>Players</th>
                    <th>Bets</th>
                    <th>Total Wagered</th>
                    <th>Player Payout</th>
                    <th>Net GGR</th>
                    <th>Settled At</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingOverview && recentRounds.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '18px', color: 'var(--mute)' }}>
                        Loading Aviator analytics...
                      </td>
                    </tr>
                  ) : recentRounds.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '18px', color: 'var(--mute)' }}>
                        No settled Aviator rounds in this period yet.
                      </td>
                    </tr>
                  ) : (
                    recentRounds.map((r) => {
                      const pl = Number(r.profitLoss || 0);
                      return (
                        <tr key={r.roundNumber}>
                          <td><b>#{r.roundNumber}</b></td>
                          <td><span className="b">{Number(r.crashPoint).toFixed(2)}x</span></td>
                          <td>{fmtInt(r.uniquePlayers)}</td>
                          <td>{fmtInt(r.betsCount)}</td>
                          <td>ETB {fmtETB(r.totalWagered)}</td>
                          <td>ETB {fmtETB(r.totalPayout)}</td>
                          <td style={{ fontWeight: 700, color: pl >= 0 ? '#16a34a' : '#dc2626' }}>
                            {pl >= 0 ? '+' : '-'}ETB {fmtETB(Math.abs(pl))}
                          </td>
                          <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(r.crashedAt)}</td>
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
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
            <div className="tabs" style={{ margin: 0 }}>
              <button
                type="button"
                className={ledgerTab === 'bets' ? 'on' : ''}
                onClick={() => setLedgerTab('bets')}
              >
                🎟️ Individual Bet Logs
              </button>
              <button
                type="button"
                className={ledgerTab === 'rounds' ? 'on' : ''}
                onClick={() => setLedgerTab('rounds')}
              >
                🛡️ Rounds &amp; Provably Fair Audit
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <PeriodFilterBar
                period={ledgerPeriod}
                customFrom={customFrom}
                customTo={customTo}
                onPeriodChange={(p) => { setLedgerPeriod(p); setRoundsPage(1); setBetsPage(1); }}
                onCustomFromChange={(v) => { setCustomFrom(v); setRoundsPage(1); setBetsPage(1); }}
                onCustomToChange={(v) => { setCustomTo(v); setRoundsPage(1); setBetsPage(1); }}
              />
              <input
                type="text"
                className="enqu-panel-input"
                style={{ width: '215px' }}
                placeholder={ledgerTab === 'rounds' ? 'Search Round # or Hash...' : 'Search Round #, Phone, TG ID...'}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setRoundsPage(1);
                  setBetsPage(1);
                }}
              />

              {ledgerTab === 'bets' && (
                <>
                  <select
                    className="enqu-panel-input"
                    value={betStatusFilter}
                    onChange={(e) => {
                      setBetStatusFilter(e.target.value as any);
                      setBetsPage(1);
                    }}
                  >
                    <option value="all">All Status</option>
                    <option value="cashed_out">Cashed Out</option>
                    <option value="lost">Lost</option>
                    <option value="active">Active</option>
                  </select>
                  <select
                    className="enqu-panel-input"
                    value={betFundingFilter}
                    onChange={(e) => {
                      setBetFundingFilter(e.target.value as any);
                      setBetsPage(1);
                    }}
                  >
                    <option value="all">Cash + Bonus</option>
                    <option value="cash">Cash Only</option>
                    <option value="bonus">Bonus Only</option>
                  </select>
                </>
              )}
            </div>
          </div>

          {isLoadingLedger ? (
            <div style={{ textAlign: 'center', padding: '24px', color: 'var(--mute)' }}>
              Loading Aviator ledger...
            </div>
          ) : ledgerTab === 'bets' ? (
            <>
              <div className="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Round</th>
                      <th>Player</th>
                      <th>Slot</th>
                      <th>Bet (ETB)</th>
                      <th>Auto X</th>
                      <th>Cashout X</th>
                      <th>Crash X</th>
                      <th>Payout (ETB)</th>
                      <th>Source</th>
                      <th>Status</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {betsList.length === 0 ? (
                      <tr>
                        <td colSpan={11} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>
                          No Aviator bets found.
                        </td>
                      </tr>
                    ) : (
                      betsList.map((b) => (
                        <tr key={b.id}>
                          <td><b>#{b.roundNumber}</b></td>
                          <td>{b.playerName || b.playerPhone || b.playerTelegramId || b.userId.slice(0, 8)}</td>
                          <td>#{b.slotIndex + 1}</td>
                          <td>ETB {fmtETB(b.betAmount)}</td>
                          <td>{b.autoCashout ? `${b.autoCashout.toFixed(2)}x` : '—'}</td>
                          <td>{b.cashoutMultiplier ? <b>{b.cashoutMultiplier.toFixed(2)}x</b> : '—'}</td>
                          <td>{b.crashPoint ? `${b.crashPoint.toFixed(2)}x` : '—'}</td>
                          <td style={{ fontWeight: 700, color: b.payoutAmount > 0 ? '#16a34a' : 'var(--mute)' }}>
                            ETB {fmtETB(b.payoutAmount)}
                          </td>
                          <td>{b.isBonus ? '🎁 Bonus' : '💵 Cash'}</td>
                          <td>
                            <span className={`b${b.status === 'cashed_out' ? ' ok' : ''}`}>
                              {b.status}
                            </span>
                          </td>
                          <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(b.createdAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', marginTop: '12px' }}>
                <button type="button" className="enqu-btn-secondary" disabled={betsPage <= 1} onClick={() => setBetsPage((p) => p - 1)}>
                  Prev
                </button>
                <span className="tr">Page {betsPage} / {betsTotalPages}</span>
                <button type="button" className="enqu-btn-secondary" disabled={betsPage >= betsTotalPages} onClick={() => setBetsPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Round</th>
                      <th>Crash X</th>
                      <th>Bets</th>
                      <th>Wagered</th>
                      <th>Payout</th>
                      <th>Net GGR</th>
                      <th>Server Seed SHA256</th>
                      <th>Revealed Seed</th>
                      <th>Settled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roundsList.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '20px', color: 'var(--mute)' }}>
                          No rounds found.
                        </td>
                      </tr>
                    ) : (
                      roundsList.map((r) => (
                        <tr key={r.id}>
                          <td><b>#{r.roundNumber}</b></td>
                          <td><span className="b">{Number(r.crashPoint).toFixed(2)}x</span></td>
                          <td>{fmtInt(r.betsCount)}</td>
                          <td>ETB {fmtETB(r.totalWagered)}</td>
                          <td>ETB {fmtETB(r.totalPayout)}</td>
                          <td style={{ fontWeight: 700, color: r.profitLoss >= 0 ? '#16a34a' : '#dc2626' }}>
                            {r.profitLoss >= 0 ? '+' : '-'}ETB {fmtETB(Math.abs(r.profitLoss))}
                          </td>
                          <td style={{ fontFamily: 'monospace', fontSize: '11px' }}>{String(r.serverSeedHash || '').slice(0, 14)}...</td>
                          <td style={{ fontFamily: 'monospace', fontSize: '11px' }}>{r.serverSeed ? `${r.serverSeed.slice(0, 14)}...` : 'Active'}</td>
                          <td style={{ fontSize: '12px', color: 'var(--mute)' }}>{fmtTime(r.crashedAt || r.startedAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', marginTop: '12px' }}>
                <button type="button" className="enqu-btn-secondary" disabled={roundsPage <= 1} onClick={() => setRoundsPage((p) => p - 1)}>
                  Prev
                </button>
                <span className="tr">Page {roundsPage} / {roundsTotalPages}</span>
                <button type="button" className="enqu-btn-secondary" disabled={roundsPage >= roundsTotalPages} onClick={() => setRoundsPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default AviatorAdminDesk;
