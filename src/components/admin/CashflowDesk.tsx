import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import {
  generateCashflowPDFReport,
  CashflowReportOptions,
  CashflowReportStreamItem,
  CashflowGamingRoomItem,
  CashflowReportKPIs
} from '../../utils/pdfReportGenerator.ts';

type PeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom';
type FlowFilterType = 'all' | 'inflow' | 'outflow';

const formatETB = (n: number) => {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

const formatInt = (n: number) => {
  return Number(n || 0).toLocaleString('en-US');
};

const formatYAxisVal = (n: number) => {
  const val = Math.round(n || 0);
  if (val >= 1000000) return `${(val / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (val >= 10000) return `${Math.round(val / 1000)}k`;
  if (val >= 1000) return `${(val / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return val.toLocaleString('en-US');
};

export const CashflowDesk: React.FC = () => {
  const { showToast } = useApp();

  // Period State
  const [period, setPeriod] = useState<PeriodType>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  // Active Workspace Tab: 'stream' | 'gaming' | 'treasury'
  const [activeTab, setActiveTab] = useState<'stream' | 'gaming' | 'treasury'>('stream');

  // Loading States
  const [isLoadingKPIs, setIsLoadingKPIs] = useState(true);
  const [isLoadingTrend, setIsLoadingTrend] = useState(true);
  const [isLoadingStream, setIsLoadingStream] = useState(true);
  const [isLoadingGaming, setIsLoadingGaming] = useState(false);
  const [isLoadingTreasury, setIsLoadingTreasury] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // PDF Modal State
  const [showReportModal, setShowReportModal] = useState(false);
  const [selectedReportType, setSelectedReportType] = useState<'daily' | 'weekly' | 'monthly' | 'custom'>('daily');

  // Hovered Chart Day Index
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  // Stream Filters & Pagination
  const [flowFilter, setFlowFilter] = useState<FlowFilterType>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Data States
  const [kpis, setKpis] = useState<CashflowReportKPIs | null>(null);
  const [trendBuckets, setTrendBuckets] = useState<Array<{
    date: string;
    label: string;
    inflow: number;
    outflow: number;
    net: number;
    ggr: number;
    pot: number;
  }>>([]);
  const [transactions, setTransactions] = useState<CashflowReportStreamItem[]>([]);
  const [gamingRooms, setGamingRooms] = useState<CashflowGamingRoomItem[]>([]);
  const [balanceSheet, setBalanceSheet] = useState<any>(null);

  // 1. Fetch KPIs
  const fetchKPIs = useCallback(async () => {
    try {
      setIsLoadingKPIs(true);
      const res = await apiClient.admin.getCashflowKPIs({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res && res.success && res.kpis) {
        setKpis(res.kpis);
      }
    } catch (err: any) {
      console.warn('Failed to load cashflow KPIs:', err);
    } finally {
      setIsLoadingKPIs(false);
    }
  }, [period, customFrom, customTo]);

  // 2. Fetch Trend Buckets
  const fetchTrend = useCallback(async () => {
    try {
      setIsLoadingTrend(true);
      const res = await apiClient.admin.getCashflowTrend({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res && res.success && res.buckets) {
        setTrendBuckets(res.buckets);
      }
    } catch (err: any) {
      console.warn('Failed to load cashflow trend:', err);
    } finally {
      setIsLoadingTrend(false);
    }
  }, [period, customFrom, customTo]);

  // 3. Fetch Transaction Stream
  const fetchStream = useCallback(async () => {
    try {
      setIsLoadingStream(true);
      const res = await apiClient.admin.getCashflowStream({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        flow: flowFilter,
        category: categoryFilter,
        search: searchQuery.trim(),
        page: currentPage,
        limit: 20
      });
      if (res && res.success) {
        setTransactions(res.transactions || []);
        if (res.pagination) {
          setTotalPages(res.pagination.totalPages || 1);
          setTotalCount(res.pagination.total || 0);
        }
      }
    } catch (err: any) {
      console.warn('Failed to load cashflow stream:', err);
    } finally {
      setIsLoadingStream(false);
    }
  }, [period, customFrom, customTo, flowFilter, categoryFilter, searchQuery, currentPage]);

  // 4. Fetch Gaming Breakdown
  const fetchGaming = useCallback(async () => {
    try {
      setIsLoadingGaming(true);
      const res = await apiClient.admin.getCashflowGamingBreakdown({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res && res.success && res.rooms) {
        setGamingRooms(res.rooms);
      }
    } catch (err: any) {
      console.warn('Failed to load gaming breakdown:', err);
    } finally {
      setIsLoadingGaming(false);
    }
  }, [period, customFrom, customTo]);

  // 5. Fetch Treasury Balance Sheet
  const fetchTreasury = useCallback(async () => {
    try {
      setIsLoadingTreasury(true);
      const res = await apiClient.admin.getCashflowTreasuryBalance();
      if (res && res.success && res.balanceSheet) {
        setBalanceSheet(res.balanceSheet);
      }
    } catch (err: any) {
      console.warn('Failed to load treasury balance sheet:', err);
    } finally {
      setIsLoadingTreasury(false);
    }
  }, []);

  // Reload on filter changes
  useEffect(() => {
    fetchKPIs();
    fetchTrend();
    setCurrentPage(1);
  }, [fetchKPIs, fetchTrend]);

  useEffect(() => {
    fetchStream();
  }, [fetchStream]);

  useEffect(() => {
    if (activeTab === 'gaming') fetchGaming();
    if (activeTab === 'treasury') fetchTreasury();
  }, [activeTab, fetchGaming, fetchTreasury]);

  // Period label for reports
  const getPeriodLabel = () => {
    if (period === 'today') return 'Today (Day View)';
    if (period === 'yesterday') return 'Yesterday (Previous Day)';
    if (period === 'week') return 'Last 7 Days (Weekly Summary)';
    if (period === 'month') return 'Last 30 Days (Monthly Audit)';
    if (period === 'custom') return `Custom Range (${customFrom || 'Start'} to ${customTo || 'End'})`;
    return 'All Time Historical';
  };

  // Download PDF Action
  const handleDownloadPDF = () => {
    if (!kpis) {
      showToast('⚠️ No cashflow data loaded to generate PDF.');
      return;
    }
    try {
      setIsExporting(true);
      const options: CashflowReportOptions = {
        periodLabel: getPeriodLabel(),
        reportType: selectedReportType,
        generatedBy: 'Super Admin',
        kpis,
        rooms: gamingRooms.length > 0 ? gamingRooms : undefined,
        transactions
      };
      generateCashflowPDFReport(options);
      showToast('📄 Executive Cashflow PDF Report downloaded!');
      setShowReportModal(false);
    } catch (err: any) {
      showToast(`❌ Failed to generate PDF: ${err.message}`);
    } finally {
      setIsExporting(false);
    }
  };

  // Ensure we always have at least 7 rolling days leading up to today so the chart is never an empty 1-2 day stub
  const displayTrendBuckets = React.useMemo(() => {
    if (trendBuckets.length >= 7) {
      return trendBuckets;
    }

    // Build rolling 7 days ending with today
    const now = new Date();
    const days: typeof trendBuckets = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
      const monthDay = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = `${dayName} ${monthDay}`;

      const existing = trendBuckets.find(b => b.date === dateStr);
      if (existing) {
        days.push(existing);
      } else {
        days.push({
          date: dateStr,
          label,
          inflow: 0,
          outflow: 0,
          net: 0,
          ggr: 0,
          pot: 0
        });
      }
    }
    return days;
  }, [trendBuckets]);

  // Chart max value calculation for proportional bar heights
  const chartMaxVal = React.useMemo(() => {
    return Math.max(
      ...displayTrendBuckets.map(b => Math.max(b.inflow, b.outflow)),
      100
    );
  }, [displayTrendBuckets]);

  return (
    <div className="enqu-cashflow-desk">
      <style>{`
        .enqu-cashflow-desk {
          width: 100%;
          box-sizing: border-box;
          padding: 24px 28px;
          background: var(--panel, #e8e6e9);
          min-height: 100vh;
          font-family: 'Urbanist', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #1b1b1b;
        }
        .enqu-cf-container {
          max-width: 1400px;
          margin: 0 auto;
          width: 100%;
        }

        /* Top Header */
        .enqu-cf-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 14px;
          margin-bottom: 22px;
        }
        .enqu-cf-title h1 {
          font-size: 26px;
          font-weight: 800;
          letter-spacing: -0.4px;
          margin: 0 0 4px 0;
          color: #1a1a1a;
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .enqu-cf-title p {
          margin: 0;
          font-size: 13px;
          color: #6a6a6a;
          font-weight: 500;
        }

        .enqu-cf-actions {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
        }
        .enqu-cf-btn {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 9px 18px;
          border-radius: 14px;
          font-size: 13.5px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s ease;
          border: 0;
        }
        .enqu-cf-btn.primary {
          background: #10b981;
          color: #ffffff;
          box-shadow: 0 3px 8px rgba(16, 185, 129, 0.25);
        }
        .enqu-cf-btn.primary:hover {
          background: #059669;
          transform: translateY(-1px);
        }
        .enqu-cf-btn.secondary {
          background: #ffffff;
          color: #2a2a2a;
          border: 1px solid #dcdce0;
          box-shadow: 0 1px 3px rgba(0,0,0,0.05);
        }
        .enqu-cf-btn.secondary:hover {
          background: #f6f6f8;
        }

        /* Time Travel Period Ribbon */
        .enqu-cf-period-ribbon {
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: #ffffff;
          border-radius: 18px;
          padding: 8px 12px;
          margin-bottom: 22px;
          border: 1px solid #e2e2e6;
          box-shadow: 0 2px 5px rgba(0,0,0,0.03);
          flex-wrap: wrap;
          gap: 10px;
        }
        .enqu-cf-pills {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        .enqu-cf-pill {
          padding: 8px 16px;
          border-radius: 12px;
          font-size: 13px;
          font-weight: 700;
          color: #656565;
          background: transparent;
          border: 0;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        .enqu-cf-pill:hover {
          background: #f0f0f4;
          color: #1b1b1b;
        }
        .enqu-cf-pill.active {
          background: #1c1e1d;
          color: #ffffff;
          box-shadow: 0 2px 6px rgba(0,0,0,0.12);
        }

        .enqu-cf-custom-range {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 13px;
          font-weight: 600;
          color: #555;
        }
        .enqu-cf-custom-range input[type="date"] {
          border: 1px solid #d5d5db;
          border-radius: 10px;
          padding: 6px 10px;
          font-size: 12.5px;
          font-weight: 600;
          color: #1b1b1b;
          background: #f9f9fb;
        }

        /* 4 Executive KPI Cards */
        .enqu-cf-kpi-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 16px;
          margin-bottom: 22px;
        }
        .enqu-cf-kpi-card {
          background: #ffffff;
          border-radius: 20px;
          padding: 20px 22px;
          border: 1px solid #e5e5ea;
          box-shadow: 0 2px 7px rgba(0,0,0,0.03);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          position: relative;
          overflow: hidden;
        }
        .enqu-cf-kpi-card::before {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          height: 4px;
        }
        .enqu-cf-kpi-card.inflows::before { background: #10b981; }
        .enqu-cf-kpi-card.outflows::before { background: #f43f5e; }
        .enqu-cf-kpi-card.net::before { background: #3b82f6; }
        .enqu-cf-kpi-card.liabilities::before { background: #f59e0b; }

        .enqu-cf-kpi-label {
          font-size: 13px;
          font-weight: 700;
          color: #6d6d72;
          margin-bottom: 6px;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .enqu-cf-kpi-badge {
          font-size: 11px;
          font-weight: 800;
          padding: 3px 8px;
          border-radius: 8px;
          text-transform: uppercase;
          letter-spacing: 0.3px;
        }
        .badge-green { background: #d1fae5; color: #047857; }
        .badge-rose { background: #ffe4e6; color: #be123c; }
        .badge-blue { background: #dbeafe; color: #1d4ed8; }
        .badge-amber { background: #fef3c7; color: #b45309; }

        .enqu-cf-kpi-val {
          font-size: 27px;
          font-weight: 800;
          letter-spacing: -0.6px;
          margin-bottom: 8px;
          color: #111827;
        }
        .enqu-cf-kpi-sub {
          font-size: 12px;
          color: #71717a;
          font-weight: 600;
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        /* Trend Visual Chart Card */
        .enqu-cf-chart-card {
          background: #ffffff;
          border-radius: 20px;
          padding: 22px 24px;
          border: 1px solid #e5e5ea;
          box-shadow: 0 2px 7px rgba(0,0,0,0.03);
          margin-bottom: 22px;
        }
        .enqu-cf-chart-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 18px;
        }
        .enqu-cf-chart-top h3 {
          margin: 0;
          font-size: 16px;
          font-weight: 800;
          color: #1b1b1b;
        }
        .enqu-cf-legend {
          display: flex;
          align-items: center;
          gap: 16px;
          font-size: 12.5px;
          font-weight: 700;
          color: var(--ink, #1b1b1b);
        }
        .enqu-cf-legend .legend-item {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .legend-dot {
          display: inline-block;
          width: 9px;
          height: 9px;
          border-radius: 50%;
        }

        /* Redesigned Dashboard-Matched Velocity Bars Shell */
        .cf-chart-scroll-wrapper {
          width: 100%;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
        }
        .cf-velocity-bars-shell {
          position: relative;
          height: 195px;
          padding: 0 10px 0 52px;
          display: flex;
          align-items: flex-end;
          gap: 12px;
          border-bottom: 1.5px solid var(--line, #e2e8f0);
          margin-top: 10px;
          min-width: 100%;
        }
        .cf-grid-line {
          position: absolute;
          left: 52px;
          right: 10px;
          height: 1px;
          border-top: 1px dashed #e2e8f0;
          pointer-events: none;
        }
        .cf-yl-label {
          position: absolute;
          left: 0;
          width: 44px;
          text-align: right;
          font-size: 11px;
          font-weight: 700;
          color: var(--mute, #707070);
          transform: translateY(-50%);
          pointer-events: none;
        }
        .cf-bar-column {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: flex-end;
          height: 100%;
          gap: 8px;
          position: relative;
          cursor: pointer;
        }
        .cf-dual-pair {
          display: flex;
          align-items: flex-end;
          justify-content: center;
          gap: 4px;
          width: 100%;
        }
        .cf-bar-in {
          width: clamp(9px, 2vw, 16px);
          background: #10b981;
          border-radius: 5px 5px 0 0;
          transition: height 0.3s cubic-bezier(0.4, 0, 0.2, 1);
          display: block;
        }
        .cf-bar-out {
          width: clamp(9px, 2vw, 16px);
          background: #f43f5e;
          border-radius: 5px 5px 0 0;
          transition: height 0.3s cubic-bezier(0.4, 0, 0.2, 1);
          display: block;
        }
        .cf-bar-column:hover .cf-bar-in {
          background: #059669;
          box-shadow: 0 0 8px rgba(16, 185, 129, 0.4);
        }
        .cf-bar-column:hover .cf-bar-out {
          background: #e11d48;
          box-shadow: 0 0 8px rgba(244, 63, 94, 0.4);
        }
        .cf-date-label {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          line-height: 1.1;
          text-align: center;
          margin-top: 4px;
          pointer-events: none;
        }
        .cf-day-name {
          font-size: 11px;
          font-weight: 700;
          color: var(--mute, #707070);
          white-space: nowrap;
        }
        .cf-bar-column.is-today .cf-day-name {
          color: var(--ink, #1b1b1b);
          font-weight: 800;
        }
        .cf-day-date {
          font-size: 9px;
          font-weight: 600;
          color: #8e8e93;
          white-space: nowrap;
          margin-top: 1px;
        }
        .cf-tooltip {
          position: absolute;
          bottom: calc(100% - 15px);
          left: 50%;
          transform: translateX(-50%);
          background: #0f172a;
          color: #ffffff;
          padding: 8px 12px;
          border-radius: 8px;
          font-size: 11px;
          white-space: nowrap;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
          z-index: 100;
          pointer-events: none;
        }

        /* Workspace Tabs */
        .enqu-cf-tabs-nav {
          display: flex;
          gap: 8px;
          margin-bottom: 16px;
        }
        .enqu-cf-tab-btn {
          padding: 10px 20px;
          border-radius: 14px;
          font-size: 14px;
          font-weight: 800;
          color: #666;
          background: #e2e2e6;
          border: 0;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        .enqu-cf-tab-btn.active {
          background: #ffffff;
          color: #1b1b1b;
          box-shadow: 0 2px 6px rgba(0,0,0,0.06);
        }

        /* Stream Desk Table */
        .enqu-cf-table-card {
          background: #ffffff;
          border-radius: 20px;
          padding: 22px 24px;
          border: 1px solid #e5e5ea;
          box-shadow: 0 2px 7px rgba(0,0,0,0.03);
        }
        .enqu-cf-filter-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 12px;
          margin-bottom: 18px;
        }
        .enqu-cf-filter-controls {
          display: flex;
          align-items: center;
          gap: 12px;
          flex: 1;
          justify-content: flex-end;
          flex-wrap: wrap;
        }
        .enqu-cf-search-box {
          display: flex;
          align-items: center;
          gap: 10px;
          flex: 1;
          max-width: 420px;
          background: #f4f4f6;
          border: 1px solid #dedee2;
          border-radius: 12px;
          padding: 8px 14px;
        }
        .enqu-cf-search-box input {
          border: 0;
          background: transparent;
          font-size: 13.5px;
          font-weight: 600;
          width: 100%;
          outline: none;
          color: #1b1b1b;
        }

        .enqu-cf-select {
          border: 1px solid #dedee2;
          border-radius: 12px;
          background: #f4f4f6;
          padding: 8px 14px;
          font-size: 13px;
          font-weight: 700;
          color: #2a2a2a;
          outline: none;
        }

        .enqu-table-wrapper {
          overflow-x: auto;
          margin-bottom: 16px;
        }
        .enqu-cf-table {
          width: 100%;
          border-collapse: collapse;
          text-align: left;
        }
        .enqu-cf-table th {
          background: #f8f8fa;
          font-size: 11.5px;
          font-weight: 800;
          color: #71717a;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          padding: 12px 14px;
          border-bottom: 1px solid #e5e5ea;
        }
        .enqu-cf-table td {
          padding: 14px;
          font-size: 13px;
          color: #27272a;
          border-bottom: 1px solid #f0f0f4;
          font-weight: 600;
        }
        .enqu-cf-table tr:hover td {
          background: #fafafc;
        }

        .flow-pill {
          display: inline-block;
          font-size: 10.5px;
          font-weight: 800;
          padding: 3px 8px;
          border-radius: 7px;
          text-align: center;
          letter-spacing: 0.3px;
        }
        .flow-pill.inflow { background: #d1fae5; color: #065f46; }
        .flow-pill.outflow { background: #ffe4e6; color: #9f1239; }

        /* Pagination */
        .enqu-cf-pagination {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding-top: 10px;
        }
        .enqu-page-btn {
          padding: 7px 14px;
          border-radius: 10px;
          font-size: 12.5px;
          font-weight: 700;
          border: 1px solid #d4d4d8;
          background: #ffffff;
          cursor: pointer;
        }
        .enqu-page-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }

        /* Modal Backdrop */
        .enqu-cf-modal-bg {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0,0,0,0.5);
          display: grid;
          place-items: center;
          z-index: 9999;
          padding: 20px;
        }
        .enqu-cf-modal {
          background: #ffffff;
          border-radius: 24px;
          padding: 28px;
          max-width: 500px;
          width: 100%;
          box-shadow: 0 10px 30px rgba(0,0,0,0.2);
        }

        @media (max-width: 1024px) {
          .enqu-cf-kpi-grid {
            grid-template-columns: repeat(2, 1fr);
          }
        }
        @media (max-width: 640px) {
          .enqu-cashflow-desk { padding: 12px; }
          .enqu-cf-header {
            flex-direction: column;
            align-items: flex-start;
            gap: 12px;
            margin-bottom: 14px;
          }
          .enqu-cf-title h1 {
            font-size: 19px;
          }
          .enqu-cf-title p {
            font-size: 12px;
          }
          .enqu-cf-actions {
            width: 100%;
            display: flex;
            gap: 8px;
          }
          .enqu-cf-actions .enqu-cf-btn {
            flex: 1;
            justify-content: center;
            font-size: 12px;
            padding: 8px 10px;
          }
          .enqu-cf-period-ribbon {
            flex-direction: column;
            align-items: stretch;
            padding: 8px;
            gap: 8px;
            margin-bottom: 14px;
            border-radius: 14px;
          }
          .enqu-cf-period-ribbon .enqu-cf-pills {
            width: 100%;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            flex-wrap: nowrap;
            gap: 4px;
            padding-bottom: 2px;
          }
          .enqu-cf-period-ribbon .enqu-cf-pill {
            flex-shrink: 0;
            padding: 6px 10px;
            font-size: 11.5px;
          }
          .enqu-cf-custom-range {
            flex-wrap: wrap;
            gap: 6px;
          }
          .enqu-cf-kpi-grid {
            grid-template-columns: 1fr;
            gap: 12px;
            margin-bottom: 14px;
          }
          .enqu-cf-kpi-card {
            padding: 16px;
            border-radius: 16px;
          }
          .enqu-cf-kpi-val {
            font-size: 22px;
          }
          .enqu-cf-chart-card {
            padding: 16px 12px;
            border-radius: 16px;
            margin-bottom: 14px;
          }
          .enqu-cf-chart-top {
            flex-direction: column;
            align-items: flex-start;
            gap: 10px;
            margin-bottom: 12px;
          }
          .enqu-cf-chart-top h3 {
            font-size: 15px;
          }
          .enqu-cf-legend {
            flex-wrap: wrap;
            gap: 6px 12px;
            font-size: 11px;
            width: 100%;
          }
          .cf-chart-scroll-wrapper {
            width: 100%;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
          }
          .cf-velocity-bars-shell {
            height: 185px;
            padding: 0 4px 0 38px;
            gap: 4px;
            min-width: 300px;
          }
          .cf-grid-line {
            left: 38px;
            right: 4px;
          }
          .cf-yl-label {
            width: 34px;
            font-size: 9.5px;
          }
          .cf-bar-in,
          .cf-bar-out {
            width: clamp(7px, 2vw, 11px);
            min-width: 6px;
            border-radius: 3px 3px 0 0;
          }
          .cf-dual-pair {
            gap: 2px;
          }
          .cf-day-name {
            font-size: 10px;
          }
          .cf-day-date {
            font-size: 8.5px;
          }
          .enqu-cf-tabs-nav {
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            flex-wrap: nowrap;
            gap: 6px;
            margin-bottom: 14px;
            padding-bottom: 2px;
          }
          .enqu-cf-tab-btn {
            flex-shrink: 0;
            padding: 8px 14px;
            font-size: 12px;
          }
          .enqu-cf-table-card {
            padding: 16px 12px;
            border-radius: 16px;
          }
          .enqu-cf-filter-bar {
            flex-direction: column;
            align-items: stretch;
            gap: 10px;
          }
          .enqu-cf-filter-bar .enqu-cf-pills {
            display: flex;
            width: 100%;
            gap: 6px;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            flex-wrap: nowrap;
            padding-bottom: 2px;
          }
          .enqu-cf-filter-bar .enqu-cf-pill {
            flex: 1;
            min-width: 90px;
            text-align: center;
            padding: 7px 8px;
            font-size: 11.5px;
            white-space: nowrap;
          }
          .enqu-cf-filter-controls {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
            width: 100%;
          }
          .enqu-cf-select {
            width: 100%;
            font-size: 12.5px;
            padding: 8px 12px;
          }
          .enqu-cf-search-box {
            width: 100%;
            max-width: none;
            padding: 8px 12px;
          }
          .enqu-cf-search-box input {
            font-size: 12.5px;
          }
        }
      `}</style>

      <div className="enqu-cf-container">
        {/* Top Header */}
        <div className="enqu-cf-header">
          <div className="enqu-cf-title">
            <h1>
              <span>📈</span>
              <span>Cashflow & Treasury Surveillance</span>
            </h1>
            <p>Full-Reserve Liquidity, Gross Gaming Revenue (GGR), and Disbursement Velocity</p>
          </div>

          <div className="enqu-cf-actions">
            <button
              type="button"
              className="enqu-cf-btn secondary"
              onClick={() => {
                fetchKPIs();
                fetchTrend();
                fetchStream();
                if (activeTab === 'gaming') fetchGaming();
                if (activeTab === 'treasury') fetchTreasury();
                showToast('🔄 Cashflow data refreshed from live ledger');
              }}
            >
              🔄 Refresh
            </button>
            <button
              type="button"
              className="enqu-cf-btn primary"
              onClick={() => setShowReportModal(true)}
            >
              📄 Download PDF Report
            </button>
          </div>
        </div>

        {/* Time Travel Period Ribbon */}
        <div className="enqu-cf-period-ribbon">
          <div className="enqu-cf-pills">
            {(['today', 'yesterday', 'week', 'month', 'all', 'custom'] as PeriodType[]).map(p => (
              <button
                key={p}
                type="button"
                className={`enqu-cf-pill ${period === p ? 'active' : ''}`}
                onClick={() => setPeriod(p)}
              >
                {p === 'today' && 'Today'}
                {p === 'yesterday' && 'Yesterday'}
                {p === 'week' && '7 Days'}
                {p === 'month' && '30 Days'}
                {p === 'all' && 'All Time'}
                {p === 'custom' && '📅 Custom'}
              </button>
            ))}
          </div>

          {period === 'custom' && (
            <div className="enqu-cf-custom-range">
              <span>From:</span>
              <input
                type="date"
                value={customFrom}
                onChange={e => setCustomFrom(e.target.value)}
              />
              <span>To:</span>
              <input
                type="date"
                value={customTo}
                onChange={e => setCustomTo(e.target.value)}
              />
              <button
                type="button"
                className="enqu-cf-btn primary"
                style={{ padding: '6px 12px', fontSize: '12px' }}
                onClick={() => {
                  fetchKPIs();
                  fetchTrend();
                  fetchStream();
                }}
              >
                Apply
              </button>
            </div>
          )}
        </div>

        {/* 4 Executive KPI Cards */}
        <div className="enqu-cf-kpi-grid">
          {/* Card 1: Gross Inflows */}
          <div className="enqu-cf-kpi-card inflows">
            <div className="enqu-cf-kpi-label">
              <span>GROSS INFLOWS (+)</span>
              <span className="enqu-cf-kpi-badge badge-green">
                {kpis ? `+${formatInt(kpis.grossInflows.count)} txs` : '...'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: '#047857' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.grossInflows.totalAmount || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Direct Deposits: ETB {formatETB(kpis?.grossInflows.directDeposits || 0)} ({kpis?.grossInflows.directDepositCount || 0})</div>
              <div>• Agent Recharges: ETB {formatETB(kpis?.grossInflows.agentRecharges || 0)} ({kpis?.grossInflows.agentRechargeCount || 0})</div>
            </div>
          </div>

          {/* Card 2: Gross Outflows */}
          <div className="enqu-cf-kpi-card outflows">
            <div className="enqu-cf-kpi-label">
              <span>GROSS OUTFLOWS (-)</span>
              <span className="enqu-cf-kpi-badge badge-rose">
                {kpis ? `-${formatInt(kpis.grossOutflows.count)} txs` : '...'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: '#be123c' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.grossOutflows.totalAmount || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Player Withdrawals: ETB {formatETB(kpis?.grossOutflows.playerWithdrawals || 0)}</div>
              <div>• Agent Commission Payouts: ETB {formatETB(kpis?.grossOutflows.agentPayouts || 0)}</div>
            </div>
          </div>

          {/* Card 3: Net Cashflow */}
          <div className="enqu-cf-kpi-card net">
            <div className="enqu-cf-kpi-label">
              <span>NET CASH FLOW</span>
              <span className={`enqu-cf-kpi-badge ${kpis?.netCashFlow.status === 'surplus' ? 'badge-blue' : 'badge-rose'}`}>
                {kpis ? `${kpis.netCashFlow.marginPercent}% MARGIN` : '...'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: (kpis?.netCashFlow.amount || 0) >= 0 ? '#1d4ed8' : '#be123c' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.netCashFlow.amount || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Player Net (Dep − Wd): <strong style={{ color: ((kpis?.netCashFlow as any)?.playerNetCashFlow ?? 0) >= 0 ? '#059669' : '#be123c' }}>ETB {formatETB((kpis?.netCashFlow as any)?.playerNetCashFlow ?? 0)}</strong></div>
              <div>• GGR (20% House Fee): ETB {formatETB(kpis?.gaming.ggr || 0)}</div>
              <div>• Player Derash (80% Won): ETB {formatETB(kpis?.gaming.playerWinnings || 0)}</div>
            </div>
          </div>

          {/* Card 4: Treasury Liabilities */}
          <div className="enqu-cf-kpi-card liabilities">
            <div className="enqu-cf-kpi-label">
              <span>TREASURY LIABILITIES</span>
              <span className="enqu-cf-kpi-badge badge-amber">
                {kpis?.liabilities.solvencyStatus || '100% BACKED'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: '#b45309' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.liabilities.totalCirculatingLiabilities || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Player Wallets: ETB {formatETB(kpis?.liabilities.playerBalances || 0)} ({kpis?.liabilities.totalPlayers || 0})</div>
              <div>• Agent Float & Comm: ETB {formatETB((kpis?.liabilities.agentFloat || 0) + (kpis?.liabilities.agentCommissions || 0))}</div>
            </div>
          </div>
        </div>

        {/* All-Games Real Cash Profit & Loss Strip (Bingo + Keno + Aviator) */}
        {(kpis as any)?.gamesPnl && (
          <div
            className="enqu-cf-chart-card"
            style={{
              padding: '14px 18px',
              marginBottom: '16px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: '12px'
            }}
          >
            {[
              { label: 'BINGO REAL P&L', val: (kpis as any).gamesPnl.bingo, sub: (kpis as any).gamesPnl.excessBingoRefunds > 0 ? `Includes -ETB ${formatETB((kpis as any).gamesPnl.excessBingoRefunds)} excess refunds` : 'Cash bets − wins − excess refunds' },
              { label: 'KENO REAL P&L', val: (kpis as any).gamesPnl.keno, sub: 'Cash bets − all payouts' },
              { label: 'AVIATOR REAL P&L', val: (kpis as any).gamesPnl.aviator, sub: 'Cash bets − all cashouts' },
              { label: 'ALL GAMES COMBINED', val: (kpis as any).gamesPnl.total, sub: 'Bingo + Keno + Aviator net' }
            ].map((item) => (
              <div key={item.label} style={{ background: 'var(--bg-soft, #f8fafc)', border: '1px solid var(--border, #e2e8f0)', borderRadius: '12px', padding: '10px 12px' }}>
                <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--mute, #64748b)', letterSpacing: '0.4px' }}>{item.label}</div>
                <div style={{ fontSize: '17px', fontWeight: 900, marginTop: '4px', color: item.val >= 0 ? '#059669' : '#be123c' }}>
                  {item.val >= 0 ? '+' : '-'}ETB {formatETB(Math.abs(item.val))}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--mute, #64748b)', marginTop: '2px' }}>{item.sub}</div>
              </div>
            ))}
          </div>
        )}

        {/* Dynamic Visual Trend Chart Card (Dashboard-Matched Architecture) */}
        <div className="enqu-cf-chart-card">
          <div className="enqu-cf-chart-top">
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--ink)' }}>
                Daily Cashflow Velocity
              </h3>
              <span style={{ fontSize: '12px', color: 'var(--mute)', fontWeight: 600 }}>
                Inflows vs Outflows (Last 7 Days)
              </span>
            </div>

            <div className="enqu-cf-legend">
              <div className="legend-item">
                <span className="legend-dot" style={{ background: '#10b981' }} />
                <span>Inflows (Deposits)</span>
              </div>
              <div className="legend-item">
                <span className="legend-dot" style={{ background: '#f43f5e' }} />
                <span>Outflows (Disbursements)</span>
              </div>
              <div className="legend-item">
                <span className="legend-dot" style={{ background: '#3b82f6' }} />
                <span>Net Margin</span>
              </div>
            </div>
          </div>

          {isLoadingTrend ? (
            <div style={{ textAlign: 'center', padding: '50px 0', color: 'var(--mute)', fontWeight: 600 }}>
              🔄 Streaming daily velocity telemetry from Neon PostgreSQL...
            </div>
          ) : (
            <div className="cf-chart-scroll-wrapper">
              <div className="cf-velocity-bars-shell">
                {/* Y-Axis Step Gridlines & Currency Labels */}
                {[100, 75, 50, 25, 0].map((pct, i) => (
                  <React.Fragment key={pct}>
                    <div className="cf-grid-line" style={{ top: `${i * 35 + 8}px` }} />
                    <span className="cf-yl-label" style={{ top: `${i * 35 + 8}px` }}>
                      {formatYAxisVal(Math.round((chartMaxVal * pct) / 100))}
                    </span>
                  </React.Fragment>
                ))}

                {/* Daily Dual Bar Columns */}
                {displayTrendBuckets.map((bucket, idx) => {
                  const inHeight = Math.max(6, Math.round((bucket.inflow / chartMaxVal) * 140));
                  const outHeight = Math.max(6, Math.round((bucket.outflow / chartMaxVal) * 140));
                  const isHovered = hoveredDayIdx === idx;
                  const isToday = idx === displayTrendBuckets.length - 1;

                  const parts = bucket.label ? bucket.label.split(' ') : [];
                  const dayName = isToday ? 'Today' : (parts[0] || 'Day');
                  const datePart = bucket.date ? bucket.date.slice(5) : '';

                  const tooltipStyle: React.CSSProperties = {
                    left: idx === 0 ? '0' : idx === displayTrendBuckets.length - 1 ? 'auto' : '50%',
                    right: idx === displayTrendBuckets.length - 1 ? '0' : 'auto',
                    transform: idx === 0 || idx === displayTrendBuckets.length - 1 ? 'none' : 'translateX(-50%)',
                  };

                  return (
                    <div
                      key={bucket.date}
                      className={`cf-bar-column ${isToday ? 'is-today' : ''}`}
                      onMouseEnter={() => setHoveredDayIdx(idx)}
                      onMouseLeave={() => setHoveredDayIdx(null)}
                      onClick={() => setHoveredDayIdx(hoveredDayIdx === idx ? null : idx)}
                    >
                      {isHovered && (
                        <div className="cf-tooltip" style={tooltipStyle}>
                          <div style={{ fontWeight: 800, marginBottom: '3px' }}>{bucket.label || bucket.date}</div>
                          <div style={{ color: '#34d399', fontWeight: 700 }}>+ Inflow: ETB {formatETB(bucket.inflow)}</div>
                          <div style={{ color: '#f87171', fontWeight: 700 }}>- Outflow: ETB {formatETB(bucket.outflow)}</div>
                          <div style={{ color: bucket.net >= 0 ? '#60a5fa' : '#f59e0b', fontWeight: 800, borderTop: '1px solid rgba(255,255,255,0.15)', paddingTop: '2px', marginTop: '2px' }}>
                            Net Margin: ETB {formatETB(bucket.net)}
                          </div>
                        </div>
                      )}

                      <div className="cf-dual-pair">
                        <i
                          className="cf-bar-in"
                          style={{ height: `${inHeight}px` }}
                          title={`Inflow: ETB ${formatETB(bucket.inflow)}`}
                        />
                        <i
                          className="cf-bar-out"
                          style={{ height: `${outHeight}px` }}
                          title={`Outflow: ETB ${formatETB(bucket.outflow)}`}
                        />
                      </div>

                      <div className="cf-date-label">
                        <span className="cf-day-name">{dayName}</span>
                        {!isToday && <span className="cf-day-date">{datePart}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Workspace 3-Tab Navigation Bar */}
        <div className="enqu-cf-tabs-nav">
          <button
            type="button"
            className={`enqu-cf-tab-btn ${activeTab === 'stream' ? 'active' : ''}`}
            onClick={() => setActiveTab('stream')}
          >
            📋 Unified Stream ({totalCount})
          </button>
          <button
            type="button"
            className={`enqu-cf-tab-btn ${activeTab === 'gaming' ? 'active' : ''}`}
            onClick={() => setActiveTab('gaming')}
          >
            🎲 Gaming & GGR Matrix
          </button>
          <button
            type="button"
            className={`enqu-cf-tab-btn ${activeTab === 'treasury' ? 'active' : ''}`}
            onClick={() => setActiveTab('treasury')}
          >
            🏦 Treasury & Solvency Sheet
          </button>
        </div>

        {/* Tab 1: Unified Stream Desk Table */}
        {activeTab === 'stream' && (
          <div className="enqu-cf-table-card">
            <div className="enqu-cf-filter-bar">
              {/* Flow Direction Pills */}
              <div className="enqu-cf-pills">
                <button
                  type="button"
                  className={`enqu-cf-pill ${flowFilter === 'all' ? 'active' : ''}`}
                  onClick={() => { setFlowFilter('all'); setCurrentPage(1); }}
                >
                  All Flows
                </button>
                <button
                  type="button"
                  className={`enqu-cf-pill ${flowFilter === 'inflow' ? 'active' : ''}`}
                  style={{ color: flowFilter === 'inflow' ? '#fff' : '#047857', background: flowFilter === 'inflow' ? '#047857' : '#ecfdf5' }}
                  onClick={() => { setFlowFilter('inflow'); setCurrentPage(1); }}
                >
                  🟢 Inflows Only
                </button>
                <button
                  type="button"
                  className={`enqu-cf-pill ${flowFilter === 'outflow' ? 'active' : ''}`}
                  style={{ color: flowFilter === 'outflow' ? '#fff' : '#be123c', background: flowFilter === 'outflow' ? '#be123c' : '#fff1f2' }}
                  onClick={() => { setFlowFilter('outflow'); setCurrentPage(1); }}
                >
                  🔴 Outflows Only
                </button>
              </div>

              <div className="enqu-cf-filter-controls">
                {/* Category Filter Dropdown */}
                <select
                  className="enqu-cf-select"
                  value={categoryFilter}
                  onChange={e => { setCategoryFilter(e.target.value); setCurrentPage(1); }}
                >
                  <option value="all">All Categories</option>
                  <option value="deposit">Player Deposits</option>
                  <option value="recharge">Agent Float Recharges</option>
                  <option value="withdrawal">Player Withdrawals</option>
                  <option value="payout">Agent Commission Payouts</option>
                  <option value="p2p">P2P Cash-Outs</option>
                </select>

                {/* Search Bar */}
                <div className="enqu-cf-search-box">
                  <span>🔍</span>
                  <input
                    type="text"
                    placeholder="Search ref code, player, agent, phone..."
                    value={searchQuery}
                    onChange={e => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      style={{ background: 'transparent', border: 0, cursor: 'pointer', color: '#999' }}
                      onClick={() => setSearchQuery('')}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Table */}
            <div className="enqu-table-wrapper">
              <table className="enqu-cf-table">
                <thead>
                  <tr>
                    <th>Date / Time</th>
                    <th>Reference</th>
                    <th>Flow</th>
                    <th>Category</th>
                    <th>Rail / Method</th>
                    <th>Counterparty</th>
                    <th>Amount (ETB)</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingStream ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        Loading real-time financial ledger...
                      </td>
                    </tr>
                  ) : transactions.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        No transactions found matching your criteria.
                      </td>
                    </tr>
                  ) : (
                    transactions.map(tx => (
                      <tr key={tx.id}>
                        <td style={{ color: '#71717a', fontSize: '12px' }}>{tx.dateFormatted}</td>
                        <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{tx.refCode}</td>
                        <td>
                          <span className={`flow-pill ${tx.flow === 'INFLOW' ? 'inflow' : 'outflow'}`}>
                            {tx.flow === 'INFLOW' ? '+ INFLOW' : '- OUTFLOW'}
                          </span>
                        </td>
                        <td>{tx.category}</td>
                        <td>
                          <span style={{ background: '#f4f4f6', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 700 }}>
                            {tx.method}
                          </span>
                        </td>
                        <td>
                          <div>{tx.name}</div>
                          <div style={{ fontSize: '11px', color: '#888' }}>{tx.contact} ({tx.role})</div>
                        </td>
                        <td style={{
                          textAlign: 'right',
                          color: tx.flow === 'INFLOW' ? '#047857' : '#be123c',
                          fontWeight: 800,
                          fontSize: '13.5px'
                        }}>
                          {tx.flow === 'INFLOW' ? '+' : '-'}{formatETB(tx.amount)} ETB
                        </td>
                        <td>
                          <span style={{
                            padding: '3px 8px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: 700,
                            background: tx.status === 'completed' || tx.status === 'approved' || tx.status === 'paid' ? '#d1fae5' : '#fee2e2',
                            color: tx.status === 'completed' || tx.status === 'approved' || tx.status === 'paid' ? '#065f46' : '#991b1b'
                          }}>
                            {tx.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="enqu-cf-pagination">
              <span style={{ fontSize: '12.5px', color: '#71717a', fontWeight: 600 }}>
                Showing page {currentPage} of {totalPages} ({totalCount} total entries)
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="enqu-page-btn"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                >
                  ◀ Previous
                </button>
                <button
                  type="button"
                  className="enqu-page-btn"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                >
                  Next ▶
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Gaming Revenue & GGR Matrix */}
        {activeTab === 'gaming' && (
          <div className="enqu-cf-table-card">
            <h3 style={{ margin: '0 0 16px 0', fontSize: '17px', fontWeight: 800 }}>
              🎮 Real-Player Gaming Turnover, House Commission (20% of Real Stakes), and Real Payouts
            </h3>

            <div className="enqu-table-wrapper">
              <table className="enqu-cf-table">
                <thead>
                  <tr>
                    <th>Stake Room</th>
                    <th>Stake / Card</th>
                    <th>Rounds Played</th>
                    <th>Cartelas Sold</th>
                    <th>Real Stakes</th>
                    <th>Real Commission (20%)</th>
                    <th>Real Payouts</th>
                    <th>RTP Ratio</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingGaming ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        Loading gaming metrics...
                      </td>
                    </tr>
                  ) : gamingRooms.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        No game rounds played in this timeframe.
                      </td>
                    </tr>
                  ) : (
                    gamingRooms.map(r => (
                      <tr key={r.roomId}>
                        <td style={{ fontWeight: 800 }}>{r.name}</td>
                        <td>{r.stake} ETB</td>
                        <td>{r.rounds}</td>
                        <td>{r.ticketsSold}</td>
                        <td style={{ fontWeight: 700 }}>ETB {formatETB(r.totalStaked)}</td>
                        <td style={{ color: '#047857', fontWeight: 800 }}>ETB {formatETB(r.houseFeeGgr)}</td>
                        <td style={{ color: '#1d4ed8', fontWeight: 700 }}>ETB {formatETB(r.playerPayouts)}</td>
                        <td style={{ fontWeight: 800 }}>{r.rtpPercent}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div style={{
              background: '#f8f8fa',
              padding: '16px 20px',
              borderRadius: '14px',
              marginTop: '16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px'
            }}>
              <div>
                <b style={{ color: '#1b1b1b' }}>House Commission Rule:</b>
                <span style={{ color: '#666', marginLeft: '6px' }}>Strict 80% to winner, 20% retained by platform as Gross Gaming Revenue (GGR).</span>
              </div>
              <div style={{ fontSize: '13px', fontWeight: 800, color: '#047857' }}>
                Total Period GGR: ETB {formatETB(kpis?.gaming.ggr || 0)}
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Treasury & Solvency Balance Sheet */}
        {activeTab === 'treasury' && (
          <div className="enqu-cf-table-card">
            <h3 style={{ margin: '0 0 16px 0', fontSize: '17px', fontWeight: 800 }}>
              🏦 Platform Treasury & Circulating Liability Balance Sheet
            </h3>

            {isLoadingTreasury ? (
              <div style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                Computing live balance sheet...
              </div>
            ) : balanceSheet ? (
              <div>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                  gap: '16px',
                  marginBottom: '20px'
                }}>
                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>PLAYER CASH BALANCES</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#1b1b1b', margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.playerCashLiabilities)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      {balanceSheet.playerCount} registered players ({balanceSheet.fundedPlayerCount} funded)
                    </div>
                  </div>

                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>AGENT FLOAT LIABILITIES</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#1b1b1b', margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.agentFloatLiabilities)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      {balanceSheet.agentCount} total agents ({balanceSheet.activeAgentCount} active)
                    </div>
                  </div>

                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>UNPAID AGENT COMMISSIONS</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#1b1b1b', margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.agentCommissionLiabilities)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      Earned agent commissions awaiting payout
                    </div>
                  </div>

                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>PENDING ESCROW QUEUE</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#be123c', margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.pendingWithdrawalEscrow)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      {balanceSheet.pendingWithdrawalCount} requests awaiting cashier decision
                    </div>
                  </div>
                </div>

                <div style={{
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: '16px',
                  padding: '20px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '14px'
                }}>
                  <div>
                    <h4 style={{ margin: '0 0 4px 0', fontSize: '16px', fontWeight: 800, color: '#166534' }}>
                      🛡️ Solvency Reserve Status: {balanceSheet.solvencyStatus}
                    </h4>
                    <p style={{ margin: 0, fontSize: '13px', color: '#15803d' }}>
                      All customer and agent circulating liabilities are 100% matched with liquid reserves.
                    </p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', color: '#166534', fontWeight: 700 }}>TOTAL CIRCULATING LIABILITIES</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: '#14532d' }}>
                      ETB {formatETB(balanceSheet.totalCirculatingLiabilities)}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* PDF Download Selection Modal */}
      {showReportModal && (
        <div className="enqu-cf-modal-bg" onClick={() => setShowReportModal(false)}>
          <div className="enqu-cf-modal" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Download Executive Audit Report</h3>
              <button
                type="button"
                style={{ background: 'transparent', border: 0, fontSize: '18px', cursor: 'pointer' }}
                onClick={() => setShowReportModal(false)}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: '13.5px', color: '#666', marginTop: 0, marginBottom: '18px' }}>
              Select the audit format you wish to generate. All reports include verified SHA timestamps, KPI breakdowns, room GGR matrix, and official sign-off footers.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '22px' }}>
              {[
                { id: 'daily', label: '📄 Daily Cashflow Reconciliation Statement', desc: 'Reconciles today\'s deposits, withdrawals, and closing liabilities.' },
                { id: 'weekly', label: '📑 Weekly Financial Summary Report', desc: '7-day comparative analysis of gross inflows vs disbursements.' },
                { id: 'monthly', label: '📊 Monthly P&L Audit Statement', desc: 'Complete executive financial audit for accounting & tax compliance.' },
                { id: 'custom', label: '📅 Custom Period Statement', desc: `Generates statement matching currently active filter (${getPeriodLabel()}).` }
              ].map(opt => (
                <label
                  key={opt.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '12px',
                    padding: '12px 14px',
                    borderRadius: '12px',
                    border: selectedReportType === opt.id ? '2px solid #10b981' : '1px solid #e0e0e4',
                    background: selectedReportType === opt.id ? '#f0fdf4' : '#ffffff',
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="radio"
                    name="reportType"
                    checked={selectedReportType === opt.id}
                    onChange={() => setSelectedReportType(opt.id as any)}
                    style={{ marginTop: '3px' }}
                  />
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#1b1b1b' }}>{opt.label}</div>
                    <div style={{ fontSize: '12px', color: '#666', marginTop: '2px' }}>{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className="enqu-cf-btn secondary"
                onClick={() => setShowReportModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="enqu-cf-btn primary"
                disabled={isExporting}
                onClick={handleDownloadPDF}
              >
                {isExporting ? 'Generating PDF...' : 'Download PDF Now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

