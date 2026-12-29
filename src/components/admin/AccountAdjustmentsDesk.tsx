import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';

type PeriodType = 'today' | 'yesterday' | '7d' | '30d' | 'all';
type DirectionFilter = 'all' | 'credit' | 'debit';

interface AdjustmentItem {
  id: string;
  userId: string;
  playerName: string;
  playerPhone: string;
  telegramUsername?: string;
  publicId?: number;
  playerStatus: string;
  actionType: 'Credit' | 'Debit';
  walletType: 'Withdrawable' | 'Bonus';
  amount: number;
  signedAmount: number;
  balanceAfter: number;
  currentBalance: number;
  currentBonus: number;
  totalDeposited: number;
  totalApprovedWithdrawn: number;
  reason: string;
  note: string;
  description: string;
  referenceCode: string;
  performedBy: string;
  eatTime: string;
  createdAt: string;
}

const fmtETB = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const fmtInt = (n: number) => Number(n || 0).toLocaleString('en-US');

export const AccountAdjustmentsDesk: React.FC = () => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  const [period, setPeriod] = useState<PeriodType>('all');
  const [direction, setDirection] = useState<DirectionFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [items, setItems] = useState<AdjustmentItem[]>([]);
  const [kpis, setKpis] = useState({
    totalCreditsAmount: 0,
    totalCreditsCount: 0,
    totalDebitsAmount: 0,
    totalDebitsCount: 0,
    netAdjustment: 0,
    todayCreditsAmount: 0,
    todayCreditsCount: 0,
    distinctPlayersCount: 0
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  const loadAdjustments = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await apiClient.admin.getPlayerAdjustmentsHistory({
        period,
        direction,
        search: searchQuery.trim() || undefined,
        page,
        limit: 25
      });
      if (res && res.success) {
        setItems(res.adjustments || []);
        setKpis(res.kpis);
        setTotalCount(res.totalCount || 0);
        setTotalPages(res.totalPages || 1);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to load account adjustments history');
    } finally {
      setIsLoading(false);
    }
  }, [period, direction, searchQuery, page, showToast]);

  useEffect(() => {
    loadAdjustments();
  }, [loadAdjustments]);

  const handleToggleStatus = async (item: AdjustmentItem) => {
    if (updatingUserId) return;
    const isCurrentlySuspended = item.playerStatus === 'suspended' || item.playerStatus === 'banned';
    const nextStatus = isCurrentlySuspended ? 'active' : 'suspended';
    const confirmMsg = isCurrentlySuspended
      ? `Reactivate player ${item.playerName} (${item.playerPhone})?`
      : `Suspend player ${item.playerName} (${item.playerPhone}) due to adjustment audit?`;
    if (!window.confirm(confirmMsg)) return;

    try {
      setUpdatingUserId(item.userId);
      await apiClient.admin.updatePlayerStatus(
        item.userId,
        nextStatus,
        nextStatus === 'suspended' ? 'Suspended during manual balance adjustment audit' : 'Reactivated by Admin'
      );
      showToast(
        nextStatus === 'suspended'
          ? `🔒 Suspended ${item.playerName}`
          : `✅ Reactivated ${item.playerName}`
      );
      await loadAdjustments();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update player status');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleExportCsv = () => {
    if (items.length === 0) {
      showToast('No adjustments to export');
      return;
    }
    const headers = [
      'EAT Time',
      'Player Name',
      'Phone',
      'Username',
      'Status',
      'Type',
      'Wallet',
      'Amount (ETB)',
      'Reason',
      'Note',
      'Balance After',
      'Current Balance',
      'Total Deposited',
      'Approved Withdrawn',
      'Reference',
      'Performed By'
    ];
    const escapeCsv = (val: string | number) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = items.map(r => [
      r.eatTime,
      r.playerName,
      r.playerPhone,
      r.telegramUsername ? `@${r.telegramUsername}` : '',
      r.playerStatus,
      r.actionType,
      r.walletType,
      r.signedAmount.toFixed(2),
      r.reason,
      r.note,
      r.balanceAfter.toFixed(2),
      r.currentBalance.toFixed(2),
      r.totalDeposited.toFixed(2),
      r.totalApprovedWithdrawn.toFixed(2),
      r.referenceCode,
      r.performedBy
    ].map(escapeCsv).join(','));

    const csv = [headers.map(escapeCsv).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `manual-account-adjustments-${period}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const isPositiveNet = Number(kpis.netAdjustment) >= 0;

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
        <h1>Account Adjustments</h1>
        <span className="pillbox">Manual Balance Credits & Debits Only (Reason + Note)</span>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div className="tabs" style={{ margin: 0 }}>
            {(
              [
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['7d', '7D'],
                ['30d', '30D'],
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

      {/* KPI Strip */}
      <div className="grid g4">
        <div className="card d">
          <div className="lab">Total Manual Credits</div>
          <div className="val" style={{ color: '#4ade80' }}>
            +ETB {fmtETB(kpis.totalCreditsAmount)}
          </div>
          <div className="tr">
            <span className="up">{fmtInt(kpis.totalCreditsCount)} manual credit(s)</span>
          </div>
        </div>

        <div className="card">
          <div className="lab">Total Manual Debits</div>
          <div className="val" style={{ color: '#dc2626' }}>
            -ETB {fmtETB(kpis.totalDebitsAmount)}
          </div>
          <div className="tr">{fmtInt(kpis.totalDebitsCount)} manual debit(s)</div>
        </div>

        <div className="card">
          <div className="lab">Net Manual Adjustment</div>
          <div className="val" style={{ color: isPositiveNet ? '#15803d' : '#b91c1c' }}>
            {isPositiveNet ? '+' : '-'}ETB {fmtETB(Math.abs(kpis.netAdjustment))}
          </div>
          <div className="tr">
            Today credits: +ETB {fmtETB(kpis.todayCreditsAmount)} ({fmtInt(kpis.todayCreditsCount)})
          </div>
        </div>

        <div className="card">
          <div className="lab">Adjusted Players</div>
          <div className="val">{fmtInt(kpis.distinctPlayersCount)}</div>
          <div className="tr">{fmtInt(totalCount)} total logged adjustments</div>
        </div>
      </div>

      {/* Filter Bar & Table */}
      <div className="card" style={{ marginTop: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <div className="tabs" style={{ margin: 0 }}>
            {(
              [
                ['all', 'All Adjustments'],
                ['credit', '+ Credits Only'],
                ['debit', '- Debits Only']
              ] as Array<[DirectionFilter, string]>
            ).map(([dKey, dLabel]) => (
              <button
                key={dKey}
                type="button"
                className={direction === dKey ? 'on' : ''}
                onClick={() => {
                  setDirection(dKey);
                  setPage(1);
                }}
              >
                {dLabel}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              className="enqu-panel-input"
              style={{ width: '250px', padding: '6px 10px', fontSize: '12.5px' }}
              placeholder="Search phone, name, @user, ADJ-..., reason..."
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
            />
            <button type="button" className="enqu-btn-secondary" onClick={loadAdjustments}>
              <i className="fa-solid fa-rotate"></i> Refresh
            </button>
            <button type="button" className="enqu-btn-secondary" onClick={handleExportCsv}>
              <i className="fa-solid fa-download"></i> CSV
            </button>
          </div>
        </div>

        <div className="wrap">
          <table>
            <thead>
              <tr>
                <th>Date & Time (EAT)</th>
                <th>Player</th>
                <th>Type & Amount</th>
                <th>Reason & Note</th>
                <th>Bal After / Now</th>
                <th>Dep / Withdrawn</th>
                <th>Reference & Actor</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '22px' }}>
                    Loading manual account adjustments...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '22px', color: 'var(--mute)' }}>
                    No manual balance adjustments match these filters.
                  </td>
                </tr>
              ) : (
                items.map(item => {
                  const isCredit = item.actionType === 'Credit';
                  const isSuspended = item.playerStatus === 'suspended' || item.playerStatus === 'banned';
                  const isLowDepHighCredit = isCredit && item.amount >= 200 && item.totalDeposited < 100;

                  return (
                    <tr key={item.id}>
                      <td style={{ fontSize: '12px', whiteSpace: 'nowrap', color: 'var(--mute)' }}>
                        <b>{item.eatTime}</b>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <b>{item.playerName}</b>
                          <span
                            className="pillbox"
                            style={{
                              fontSize: '10px',
                              padding: '1px 6px',
                              background: isSuspended ? '#fee2e2' : '#dcfce7',
                              color: isSuspended ? '#991b1b' : '#166534'
                            }}
                          >
                            {isSuspended ? 'SUSPENDED' : 'ACTIVE'}
                          </span>
                        </div>
                        <div className="tr" style={{ fontSize: '11.5px' }}>
                          {item.playerPhone}
                          {item.telegramUsername ? ` · @${item.telegramUsername}` : ''}
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span
                          className="pillbox"
                          style={{
                            fontSize: '11.5px',
                            fontWeight: 700,
                            background: isCredit ? '#dcfce7' : '#fee2e2',
                            color: isCredit ? '#15803d' : '#b91c1c'
                          }}
                        >
                          {isCredit ? '+' : '-'}ETB {fmtETB(item.amount)}
                        </span>
                        <div className="tr" style={{ fontSize: '11px', marginTop: '2px' }}>
                          {item.walletType} Wallet
                        </div>
                      </td>
                      <td style={{ maxWidth: '240px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span
                            className="pillbox"
                            style={{
                              fontSize: '11px',
                              background: '#fef3c7',
                              color: '#92400e'
                            }}
                          >
                            {item.reason}
                          </span>
                          {isLowDepHighCredit && (
                            <span
                              className="pillbox"
                              title="Large credit on low/zero-deposit player"
                              style={{
                                fontSize: '10px',
                                background: '#fee2e2',
                                color: '#991b1b'
                              }}
                            >
                              Low Dep Alert
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--ink)', marginTop: '3px', wordBreak: 'break-word' }}>
                          {item.note || '—'}
                        </div>
                      </td>
                      <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>
                        <div>After: <b>ETB {fmtETB(item.balanceAfter)}</b></div>
                        <div className="tr">Now: ETB {fmtETB(item.currentBalance)}</div>
                      </td>
                      <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>
                        <div>Dep: <b>ETB {fmtETB(item.totalDeposited)}</b></div>
                        <div className="tr">WD: ETB {fmtETB(item.totalApprovedWithdrawn)}</div>
                      </td>
                      <td style={{ fontSize: '11.5px' }}>
                        <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>{item.referenceCode}</div>
                        <div className="tr" style={{ fontSize: '11px' }}>{item.performedBy}</div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="enqu-btn-secondary"
                          disabled={updatingUserId === item.userId}
                          onClick={() => handleToggleStatus(item)}
                          style={{
                            fontSize: '11.5px',
                            padding: '5px 9px',
                            color: isSuspended ? '#15803d' : '#b91c1c',
                            borderColor: isSuspended ? '#bbf7d0' : '#fecaca'
                          }}
                        >
                          {updatingUserId === item.userId
                            ? '...'
                            : isSuspended
                              ? 'Reactivate'
                              : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', fontSize: '12.5px', color: 'var(--mute)' }}>
          <span>Page <b>{page}</b> of <b>{totalPages}</b> ({fmtInt(totalCount)} records)</span>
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
