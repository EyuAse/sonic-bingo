import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';

interface AgentOption {
  id: string;
  userId: string;
  agentCode: string;
  fullName: string;
}

interface FundTransferRow {
  id: string;
  amount: number;
  creditedWallet: string;
  status: string;
  createdAt: string;
  agentProfileId: string;
  agentCode: string;
  agentName: string;
  agentPhone: string;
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

export const AdminAgentFundsDesk: React.FC = () => {
  const [period, setPeriod] = useState<string>('today');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [periodLabel, setPeriodLabel] = useState<string>('Today (EAT)');
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [summary, setSummary] = useState({
    totalAmount: 0,
    transferCount: 0,
    activeAgentsCount: 0,
    uniqueRecipientsCount: 0,
    todayTotal: 0,
    weekTotal: 0,
    monthTotal: 0
  });
  const [rows, setRows] = useState<FundTransferRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchFunds = useCallback(async () => {
    if (period === 'custom' && (!customFrom || !customTo)) {
      return;
    }
    try {
      setIsLoading(true);
      setErrorMsg(null);
      const res = await apiClient.admin.getAgentsFunds({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        agentId: selectedAgentId,
        search: debouncedSearch,
        page,
        limit: 25
      });
      if (res.success) {
        setRows(res.transfers || []);
        setAgents(res.agents || []);
        setSummary(
          res.summary || {
            totalAmount: 0,
            transferCount: 0,
            activeAgentsCount: 0,
            uniqueRecipientsCount: 0,
            todayTotal: 0,
            weekTotal: 0,
            monthTotal: 0
          }
        );
        setPagination(res.pagination || { page: 1, limit: 25, total: 0, totalPages: 1 });
        setPeriodLabel(res.periodLabel || period);
      } else {
        setErrorMsg('Failed to load agent fund transfers');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load agent fund transfers');
    } finally {
      setIsLoading(false);
    }
  }, [period, customFrom, customTo, selectedAgentId, debouncedSearch, page]);

  useEffect(() => {
    fetchFunds();
  }, [fetchFunds]);

  return (
    <div style={{ padding: '24px', maxWidth: '1320px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '18px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: '#0f172a' }}>
            Agents Funds
          </h2>
          <div style={{ fontSize: '13px', color: '#64748b', marginTop: '2px' }}>
            Track every Agent → Player bonus wallet transfer across all agents (Ethiopia Time · EAT)
          </div>
        </div>
        <button
          type="button"
          onClick={fetchFunds}
          style={{
            padding: '8px 14px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            background: '#fff',
            color: '#0f172a',
            fontWeight: 700,
            fontSize: '13px',
            cursor: 'pointer'
          }}
        >
          ↻ Refresh
        </button>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '18px' }}>
        <div style={{ background: '#0f172a', color: '#fff', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '12px', opacity: 0.75, fontWeight: 600 }}>Total Sent ({periodLabel})</div>
          <div style={{ fontSize: '24px', fontWeight: 800, marginTop: '4px' }}>ETB {formatMoney(summary.totalAmount)}</div>
          <div style={{ fontSize: '11px', opacity: 0.75, marginTop: '3px' }}>
            Today: ETB {formatMoney(summary.todayTotal)} · 7D: ETB {formatMoney(summary.weekTotal)}
          </div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 700 }}>Transfers Count</div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{summary.transferCount}</div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px' }}>
            30D Volume: ETB {formatMoney(summary.monthTotal)}
          </div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 700 }}>Active Sending Agents</div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{summary.activeAgentsCount}</div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px' }}>
            Of {agents.length} registered agents
          </div>
        </div>
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '12px', color: '#92400e', fontWeight: 700 }}>Unique Players Credited</div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{summary.uniqueRecipientsCount}</div>
          <div style={{ fontSize: '11px', color: '#92400e', marginTop: '3px', fontWeight: 600 }}>
            Play-only Bonus Wallet
          </div>
        </div>
      </div>

      {/* Filters */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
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
                  border: period === tab.id ? '1px solid #0f172a' : '1px solid #e2e8f0',
                  background: period === tab.id ? '#0f172a' : '#f8fafc',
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

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <select
              value={selectedAgentId}
              onChange={e => {
                setSelectedAgentId(e.target.value);
                setPage(1);
              }}
              style={{
                padding: '8px 10px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                fontSize: '13px',
                background: '#fff'
              }}
            >
              <option value="all">All Agents ({agents.length})</option>
              {agents.map(a => (
                <option key={a.id} value={a.id}>
                  {a.agentCode} — {a.fullName}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search agent, player, @user, +251 / 09..."
              style={{
                minWidth: '240px',
                padding: '8px 12px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                fontSize: '13px',
                outline: 'none'
              }}
            />
          </div>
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

      {/* Table */}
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
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Agent</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Recipient Player</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Amount</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Wallet</th>
                <th style={{ padding: '12px 14px', fontWeight: 700 }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} style={{ padding: '30px', textAlign: 'center', color: '#64748b' }}>
                    Loading agent fund transfers...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '30px', textAlign: 'center', color: '#64748b' }}>
                    No agent fund transfers found for the selected filters.
                  </td>
                </tr>
              ) : (
                rows.map(r => (
                  <tr key={r.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: '#334155' }}>
                      {formatEatDateTime(r.createdAt)}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{r.agentName}</div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>
                        {r.agentCode}{r.agentPhone ? ` · ${r.agentPhone}` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{r.recipientName}</div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>
                        {r.recipientUsername ? `@${r.recipientUsername.replace(/^@+/, '')}` : ''}
                        {r.recipientUsername && r.recipientPhone ? ' · ' : ''}
                        {r.recipientPhone || (!r.recipientUsername ? '—' : '')}
                      </div>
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
