import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';

interface AgentFundHistoryDeskProps {
  openMobile: () => void;
  showToast: (msg: string) => void;
}

interface TransferRow {
  id: string;
  amount: number;
  creditedWallet: string;
  status: string;
  createdAt: string;
  recipientId: string;
  recipientName: string;
  recipientUsername: string | null;
  recipientPhone: string;
}

const PERIOD_TABS: Array<{ id: string; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: '7D (Week)' },
  { id: 'month', label: '30D (Month)' },
  { id: 'all', label: 'All Time' },
  { id: 'custom', label: 'Custom' }
];

function formatMoney(val: number): string {
  return Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatEatDateTime(iso: string): string {
  try {
    const dt = new Date(iso);
    return (
      dt.toLocaleString('en-US', {
        timeZone: 'Africa/Addis_Ababa',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }) + ' EAT'
    );
  } catch {
    return iso;
  }
}

export const AgentFundHistoryDesk: React.FC<AgentFundHistoryDeskProps> = ({
  openMobile,
  showToast
}) => {
  const [period, setPeriod] = useState<string>('today');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [periodLabel, setPeriodLabel] = useState<string>('Today (EAT)');
  const [summary, setSummary] = useState({
    todayTotal: 0,
    weekTotal: 0,
    monthTotal: 0,
    periodTotal: 0,
    transferCount: 0,
    uniqueRecipients: 0
  });
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchHistory = useCallback(async () => {
    if (period === 'custom' && (!customFrom || !customTo)) {
      return;
    }
    try {
      setIsLoading(true);
      setErrorMsg(null);
      const res = await apiClient.agent.getTransferHistory({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        search: debouncedSearch,
        page,
        limit: 25
      });
      if (res.success) {
        setRows(res.transfers || []);
        setSummary(
          res.summary || {
            todayTotal: 0,
            weekTotal: 0,
            monthTotal: 0,
            periodTotal: 0,
            transferCount: 0,
            uniqueRecipients: 0
          }
        );
        setPagination(res.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 });
        setPeriodLabel(res.periodLabel || period);
      } else {
        setErrorMsg('Failed to load transfer history');
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to load transfer history';
      setErrorMsg(msg);
      showToast(`❌ ${msg}`);
    } finally {
      setIsLoading(false);
    }
  }, [period, customFrom, customTo, debouncedSearch, page, showToast]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  return (
    <div style={{ padding: '20px', maxWidth: '1100px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button
            type="button"
            onClick={openMobile}
            className="sonic-mobile-menu-btn"
            style={{ border: '1px solid #e2e8f0', background: '#fff', borderRadius: '10px', padding: '8px 12px', cursor: 'pointer' }}
          >
            <i className="fa-solid fa-bars" />
          </button>
          <div>
            <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#1b1b1b' }}>Fund Transfer History</h2>
            <div style={{ fontSize: '13px', color: '#64748b' }}>
              Track your daily, weekly, and monthly wallet transfers (Ethiopia Time · EAT)
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchHistory}
          style={{
            border: '1px solid #e2e8f0',
            background: '#fff',
            color: '#1b1b1b',
            borderRadius: '10px',
            padding: '8px 14px',
            fontWeight: 700,
            fontSize: '13px',
            cursor: 'pointer'
          }}
        >
          <i className="fa-solid fa-rotate-right" style={{ marginRight: '6px' }} />
          Refresh
        </button>
      </div>

      {/* KPI Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '18px' }}>
        <div style={{ background: '#111827', color: '#fff', borderRadius: '14px', padding: '16px' }}>
          <div style={{ fontSize: '12px', opacity: 0.75, fontWeight: 600 }}>Today&apos;s Sent (EAT)</div>
          <div style={{ fontSize: '22px', fontWeight: 800, marginTop: '4px' }}>ETB {formatMoney(summary.todayTotal)}</div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 700 }}>This Week (7D)</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#1b1b1b', marginTop: '4px' }}>ETB {formatMoney(summary.weekTotal)}</div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 700 }}>This Month (30D)</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#1b1b1b', marginTop: '4px' }}>ETB {formatMoney(summary.monthTotal)}</div>
        </div>
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '14px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: '#92400e', fontWeight: 700 }}>{periodLabel}</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#1b1b1b', marginTop: '4px' }}>ETB {formatMoney(summary.periodTotal)}</div>
          <div style={{ fontSize: '11px', color: '#92400e', marginTop: '2px', fontWeight: 600 }}>
            {summary.transferCount} transfers · {summary.uniqueRecipients} players
          </div>
        </div>
      </div>

      {/* Filters */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {PERIOD_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setPeriod(tab.id);
                  setPage(1);
                }}
                style={{
                  padding: '7px 12px',
                  borderRadius: '10px',
                  border: period === tab.id ? '1px solid #1b1b1b' : '1px solid #e2e8f0',
                  background: period === tab.id ? '#1b1b1b' : '#f8fafc',
                  color: period === tab.id ? '#fff' : '#334155',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Search player, @user, +251 / 09..."
            style={{
              minWidth: '220px',
              padding: '8px 12px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              fontSize: '13px',
              outline: 'none'
            }}
          />
        </div>

        {period === 'custom' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginTop: '12px' }}>
            <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>
              From:{' '}
              <input
                type="date"
                value={customFrom}
                onChange={e => {
                  setCustomFrom(e.target.value);
                  setPage(1);
                }}
                style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
              />
            </label>
            <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>
              To:{' '}
              <input
                type="date"
                value={customTo}
                onChange={e => {
                  setCustomTo(e.target.value);
                  setPage(1);
                }}
                style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
              />
            </label>
          </div>
        )}
      </div>

      {/* Table Card */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden' }}>
        {errorMsg && (
          <div style={{ padding: '14px 16px', background: '#fef2f2', color: '#b91c1c', fontSize: '13px', fontWeight: 600 }}>
            {errorMsg}
          </div>
        )}

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Date / Time (EAT)</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Recipient Player</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Phone</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Amount</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Wallet</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} style={{ padding: '28px', textAlign: 'center', color: '#64748b' }}>
                    Loading transfer history...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '28px', textAlign: 'center', color: '#64748b' }}>
                    No fund transfers found for the selected period.
                  </td>
                </tr>
              ) : (
                rows.map(r => (
                  <tr key={r.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: '#334155' }}>
                      {formatEatDateTime(r.createdAt)}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <div style={{ fontWeight: 700, color: '#1b1b1b' }}>{r.recipientName}</div>
                      {r.recipientUsername && (
                        <div style={{ fontSize: '11px', color: '#64748b' }}>@{r.recipientUsername.replace(/^@+/, '')}</div>
                      )}
                    </td>
                    <td style={{ padding: '12px 14px', color: '#334155', whiteSpace: 'nowrap' }}>
                      {r.recipientPhone || '—'}
                    </td>
                    <td style={{ padding: '12px 14px', fontWeight: 800, color: '#15803d', whiteSpace: 'nowrap' }}>
                      ETB {formatMoney(r.amount)}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{ background: '#fef3c7', color: '#92400e', fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '999px' }}>
                        Bonus Wallet
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{ background: '#dcfce7', color: '#166534', fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '999px', textTransform: 'capitalize' }}>
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', fontSize: '12px', color: '#475569' }}>
          <span>
            Showing page <b>{pagination.page}</b> of <b>{pagination.totalPages}</b> ({pagination.total} total)
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              disabled={pagination.page <= 1 || isLoading}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: pagination.page <= 1 ? '#f1f5f9' : '#fff',
                cursor: pagination.page <= 1 ? 'not-allowed' : 'pointer',
                fontWeight: 700
              }}
            >
              Prev
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages || isLoading}
              onClick={() => setPage(p => p + 1)}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: pagination.page >= pagination.totalPages ? '#f1f5f9' : '#fff',
                cursor: pagination.page >= pagination.totalPages ? 'not-allowed' : 'pointer',
                fontWeight: 700
              }}
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
