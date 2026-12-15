import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { useWallet } from '../context/WalletContext.tsx';
import { apiClient } from '../services/apiClient.ts';

export const MultiHot5Page: React.FC = () => {
  const { switchPage, showToast } = useApp();
  const { balance, refreshBalance } = useWallet();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [liveBalance, setLiveBalance] = useState<number>(Number(balance ?? 0));

  useEffect(() => {
    setLiveBalance(Number(balance ?? 0));
  }, [balance]);

  useEffect(() => {
    const postToGame = (payload: any) => {
      try {
        iframeRef.current?.contentWindow?.postMessage(payload, window.location.origin);
      } catch {}
    };

    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      if (msg.type === 'mh5:ready') {
        try {
          const state = await apiClient.multiHot.getState();
          setLiveBalance(state.balance);
          postToGame({
            type: 'mh5:state',
            balance: state.balance,
            pendingSpin: state.pendingSpin,
            recentSpins: state.recentSpins || [],
            biggestWins: state.biggestWins || []
          });
        } catch (err: any) {
          showToast(err?.message || 'Failed to load Multi Hot 5 balance');
          postToGame({ type: 'mh5:error', requestId: msg.requestId, error: err?.message || 'Load failed' });
        }
        return;
      }

      if (msg.type === 'mh5:spin') {
        try {
          const res = await apiClient.multiHot.spin({
            stake: Number(msg.stake),
            clientSpinId: String(msg.clientSpinId || '')
          });
          setLiveBalance(res.balance);
          postToGame({ type: 'mh5:spin_result', requestId: msg.requestId, data: res });
        } catch (err: any) {
          postToGame({
            type: 'mh5:spin_result',
            requestId: msg.requestId,
            error: err?.message || 'Spin failed'
          });
        }
        return;
      }

      if (msg.type === 'mh5:collect') {
        try {
          const res = await apiClient.multiHot.collect({
            spinId: typeof msg.spinId === 'string' ? msg.spinId : undefined
          });
          setLiveBalance(res.balance);
          postToGame({ type: 'mh5:collect_result', requestId: msg.requestId, data: res });
          void refreshBalance().catch(() => {});
        } catch (err: any) {
          postToGame({
            type: 'mh5:collect_result',
            requestId: msg.requestId,
            error: err?.message || 'Collect failed'
          });
        }
        return;
      }

      if (msg.type === 'mh5:gamble') {
        try {
          const res = await apiClient.multiHot.gamble({
            spinId: String(msg.spinId || ''),
            color: msg.color === 'red' ? 'red' : 'black'
          });
          postToGame({ type: 'mh5:gamble_result', requestId: msg.requestId, data: res });
        } catch (err: any) {
          postToGame({
            type: 'mh5:gamble_result',
            requestId: msg.requestId,
            error: err?.message || 'Gamble failed'
          });
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [refreshBalance, showToast]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100dvh',
        background: '#022b1a',
        overflow: 'hidden'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px',
          background: '#051a11',
          borderBottom: '1px solid rgba(255, 215, 0, 0.22)',
          flexShrink: 0
        }}
      >
        <button
          type="button"
          onClick={() => {
            void refreshBalance().catch(() => {});
            switchPage('games');
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderRadius: '10px',
            border: '1px solid rgba(255,255,255,0.2)',
            background: 'rgba(255,255,255,0.08)',
            color: '#fff',
            fontWeight: 700,
            fontSize: '13px',
            cursor: 'pointer'
          }}
        >
          ← Back
        </button>

        <div style={{ color: '#ffd94d', fontWeight: 900, fontSize: '14px', letterSpacing: '0.5px' }}>
          MULTI HOT 5
        </div>

        <div
          style={{
            padding: '5px 10px',
            borderRadius: '10px',
            background: 'rgba(16, 185, 129, 0.16)',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            color: '#6ee7b7',
            fontWeight: 800,
            fontSize: '12px'
          }}
        >
          ETB {liveBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
      </div>

      <iframe
        ref={iframeRef}
        src="/games/multi-hot-5.html"
        title="Multi Hot 5"
        style={{
          flex: 1,
          width: '100%',
          height: '100%',
          border: 0,
          display: 'block',
          background: '#022b1a'
        }}
      />
    </div>
  );
};
