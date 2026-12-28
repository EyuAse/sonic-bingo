import React, { useState, useEffect } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { parsePhoneTransferQuery } from '../../../shared/phoneUtils.ts';

interface AgentTransferFundDeskProps {
  agentProfile: any;
  onTransferCompleted: () => void;
  showToast: (msg: string) => void;
  openMobile: () => void;
}

interface PlayerResult {
  id: string;
  fullName: string;
  phone: string;
  telegramUsername: string | null;
}

export const AgentTransferFundDesk: React.FC<AgentTransferFundDeskProps> = ({
  agentProfile,
  onTransferCompleted,
  showToast,
  openMobile
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<PlayerResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerResult | null>(null);
  const [amount, setAmount] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const walletBalance = Number(agentProfile?.walletBalance ?? 0);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!parsePhoneTransferQuery(q).isValidPhoneQuery) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setIsSearching(true);
        const res = await apiClient.agent.searchTransferUsers(q);
        if (res.success) setResults(res.users || []);
      } catch (err: any) {
        showToast(err?.message || 'Failed to search players');
      } finally {
        setIsSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, showToast]);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayer) {
      showToast('⚠️ Please select a recipient player first');
      return;
    }
    const numAmt = Number(amount);
    if (!Number.isFinite(numAmt) || numAmt < 10 || numAmt > 1000) {
      showToast('⚠️ Transfer amount must be between 10 and 1,000 ETB');
      return;
    }
    if (numAmt > walletBalance) {
      showToast(`⚠️ Insufficient agent wallet balance (${walletBalance.toFixed(2)} ETB)`);
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await apiClient.agent.transferFunds({
        recipientId: selectedPlayer.id,
        amount: numAmt
      });
      if (res.success) {
        showToast(res.message || `✅ Transferred ${numAmt.toFixed(2)} ETB successfully!`);
        setAmount('');
        setSelectedPlayer(null);
        setSearchQuery('');
        setResults([]);
        onTransferCompleted();
      }
    } catch (err: any) {
      showToast(`❌ ${err?.message || 'Transfer failed'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={{ padding: '20px', maxWidth: '640px', margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px' }}>
        <button
          type="button"
          onClick={openMobile}
          className="sonic-mobile-menu-btn"
          style={{ border: '1px solid #e2e8f0', background: '#fff', borderRadius: '10px', padding: '8px 12px', cursor: 'pointer' }}
        >
          <i className="fa-solid fa-bars" />
        </button>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800 }}>Transfer Fund (Share Wallet)</h2>
          <div style={{ fontSize: '13px', color: '#64748b' }}>
            Send 10 – 1,000 ETB from your Agent Wallet to a player&apos;s Bonus Wallet
          </div>
        </div>
      </div>

      {/* Agent Wallet Balance Card */}
      <div
        style={{
          background: '#111827',
          color: '#fff',
          borderRadius: '16px',
          padding: '18px 20px',
          marginBottom: '18px'
        }}
      >
        <div style={{ fontSize: '12px', opacity: 0.75, fontWeight: 600 }}>Available Agent Wallet Float</div>
        <div style={{ fontSize: '28px', fontWeight: 800, marginTop: '4px' }}>
          ETB {walletBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
        <div style={{ fontSize: '12px', opacity: 0.75, marginTop: '6px' }}>
          Transfer Limit: <b>10 – 1,000 ETB</b> per transfer · Credits recipient&apos;s play-only Bonus Wallet
        </div>
      </div>

      {/* Search & Transfer Form */}
      <form
        onSubmit={handleTransfer}
        style={{
          background: '#fff',
          border: '1px solid #e2e8f0',
          borderRadius: '16px',
          padding: '20px'
        }}
      >
        <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, marginBottom: '6px' }}>
          1. Find Player by Registered Phone Number (09... / 07... / +251...)
        </label>
        <input
          type="tel"
          inputMode="tel"
          value={searchQuery}
          onChange={e => {
            setSearchQuery(e.target.value);
            if (selectedPlayer) setSelectedPlayer(null);
          }}
          placeholder="Enter registered phone (e.g. 0918518514 or +2519...)"
          style={{
            width: '100%',
            padding: '11px 14px',
            borderRadius: '12px',
            border: searchQuery.trim().length > 0 && !/^[\d\s+\-()]*$/.test(searchQuery.trim())
              ? '1px solid #f87171'
              : '1px solid #cbd5e1',
            fontSize: '14px',
            boxSizing: 'border-box'
          }}
        />

        {searchQuery.trim().length > 0 && !/^[\d\s+\-()]*$/.test(searchQuery.trim()) && !selectedPlayer && (
          <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: 600, marginTop: '8px' }}>
            Fund transfers only support registered phone numbers (e.g. 09XXXXXXXX or +2519XXXXXXXX).
          </div>
        )}

        {isSearching && (
          <div style={{ fontSize: '12.5px', color: '#64748b', marginTop: '8px' }}>Searching players...</div>
        )}

        {results.length > 0 && !selectedPlayer && (
          <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {results.map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedPlayer(p);
                  setResults([]);
                }}
                style={{
                  textAlign: 'left',
                  padding: '10px 14px',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  cursor: 'pointer'
                }}
              >
                <div style={{ fontWeight: 700, fontSize: '14px' }}>{p.fullName}</div>
                <div style={{ fontSize: '12px', color: '#64748b' }}>
                  {p.telegramUsername ? `@${p.telegramUsername} · ` : ''}{p.phone}
                </div>
              </button>
            ))}
          </div>
        )}

        {selectedPlayer && (
          <div
            style={{
              marginTop: '12px',
              padding: '12px 14px',
              borderRadius: '12px',
              background: 'rgba(22, 163, 74, 0.08)',
              border: '1px solid rgba(22, 163, 74, 0.3)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}
          >
            <div>
              <div style={{ fontWeight: 800, fontSize: '14px', color: '#15803d' }}>
                ✅ {selectedPlayer.fullName}
              </div>
              <div style={{ fontSize: '12px', color: '#166534' }}>
                {selectedPlayer.telegramUsername ? `@${selectedPlayer.telegramUsername} · ` : ''}{selectedPlayer.phone}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedPlayer(null)}
              style={{
                border: 0,
                background: 'transparent',
                color: '#166534',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Change
            </button>
          </div>
        )}

        <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, marginTop: '18px', marginBottom: '6px' }}>
          2. Amount to Transfer (10 – 1,000 ETB)
        </label>
        <input
          type="number"
          min={10}
          max={1000}
          step="1"
          value={amount}
          onChange={e => setAmount(e.target.value)}
          placeholder="10 - 1000"
          style={{
            width: '100%',
            padding: '11px 14px',
            borderRadius: '12px',
            border: '1px solid #cbd5e1',
            fontSize: '14px',
            fontWeight: 700,
            boxSizing: 'border-box'
          }}
        />

        <button
          type="submit"
          disabled={!selectedPlayer || isSubmitting || !amount || Number(amount) < 10 || Number(amount) > 1000}
          style={{
            width: '100%',
            marginTop: '18px',
            padding: '13px',
            borderRadius: '12px',
            border: 0,
            background: !selectedPlayer || isSubmitting || !amount || Number(amount) < 10 || Number(amount) > 1000 ? '#cbd5e1' : '#111827',
            color: '#fff',
            fontSize: '14.5px',
            fontWeight: 800,
            cursor: !selectedPlayer || isSubmitting ? 'not-allowed' : 'pointer'
          }}
        >
          {isSubmitting ? 'Transferring...' : 'Confirm Transfer'}
        </button>
      </form>
    </div>
  );
};
