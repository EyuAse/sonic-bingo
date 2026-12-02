import React, { useEffect, useState } from 'react';
import { apiClient } from '../../services/apiClient.ts';

export type AviatorModalType =
  | null
  | 'avatar'
  | 'free_bets'
  | 'history'
  | 'limits'
  | 'how_to_play'
  | 'rules'
  | 'provably_fair';

export const AVATAR_OPTIONS: [string, string][] = [
  ['🐶', '#3b3b3b'],
  ['🍕', '#555555'],
  ['🪙', '#d99a1b'],
  ['🥇', '#c9a227'],
  ['👟', '#e9e9e9'],
  ['🐧', '#7a8a94'],
  ['🍺', '#444444'],
  ['🦊', '#e8782a'],
  ['🦁', '#b45309'],
  ['🚀', '#6d3ad0'],
  ['✈️', '#d0071e'],
  ['👑', '#eab308']
];

const fmt = (n: number) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const multCls = (m: number) => (m >= 10 ? 'k' : m >= 2 ? 'p' : 'b');

interface MenuProps {
  open: boolean;
  displayName: string;
  avatar: [string, string];
  soundEnabled: boolean;
  musicEnabled: boolean;
  animEnabled: boolean;
  onToggleSound: () => void;
  onToggleMusic: () => void;
  onToggleAnim: () => void;
  onOpenModal: (m: AviatorModalType) => void;
  onClose: () => void;
  onBackToLobby: () => void;
}

export const AviatorMenuDrawer: React.FC<MenuProps> = ({
  open,
  displayName,
  avatar,
  soundEnabled,
  musicEnabled,
  animEnabled,
  onToggleSound,
  onToggleMusic,
  onToggleAnim,
  onOpenModal,
  onClose,
  onBackToLobby
}) => {
  if (!open) return null;

  return (
    <div className="av-menu-backdrop" onClick={onClose}>
      <div className="av-menu-drop" onClick={(e) => e.stopPropagation()}>
        <div className="av-menu-prof">
          <div className="av-menu-av" style={{ background: avatar[1] }}>
            {avatar[0]}
          </div>
          <div className="av-menu-name">{displayName}</div>
          <button
            type="button"
            className="av-menu-chg"
            onClick={() => {
              onClose();
              onOpenModal('avatar');
            }}
          >
            <span>Change Avatar</span>
          </button>
        </div>

        <div className="av-menu-row" onClick={onToggleSound}>
          <span className="av-menu-lbl">🔊 Sound</span>
          <i className={`sw${soundEnabled ? ' on' : ''}`} />
        </div>
        <div className="av-menu-row" onClick={onToggleMusic}>
          <span className="av-menu-lbl">🎵 Music</span>
          <i className={`sw${musicEnabled ? ' on' : ''}`} />
        </div>
        <div className="av-menu-row" onClick={onToggleAnim}>
          <span className="av-menu-lbl">🌀 Animation</span>
          <i className={`sw${animEnabled ? ' on' : ''}`} />
        </div>

        <div className="av-menu-sep" />

        <button type="button" className="av-menu-item" onClick={() => { onClose(); onOpenModal('free_bets'); }}>
          <span>☆</span> Free Bets
        </button>
        <button type="button" className="av-menu-item" onClick={() => { onClose(); onOpenModal('history'); }}>
          <span>↺</span> My Bet History
        </button>
        <button type="button" className="av-menu-item" onClick={() => { onClose(); onOpenModal('limits'); }}>
          <span>💵</span> Game Limits
        </button>
        <button type="button" className="av-menu-item" onClick={() => { onClose(); onOpenModal('how_to_play'); }}>
          <span>?</span> How To Play
        </button>
        <button type="button" className="av-menu-item" onClick={() => { onClose(); onOpenModal('rules'); }}>
          <span>📜</span> Game Rules
        </button>
        <button type="button" className="av-menu-item" onClick={() => { onClose(); onOpenModal('provably_fair'); }}>
          <span>🛡️</span> Provably Fair Settings
        </button>

        <button
          type="button"
          className="av-menu-home"
          onClick={() => {
            onClose();
            onBackToLobby();
          }}
        >
          🏠 Home
        </button>
      </div>
    </div>
  );
};

interface ModalRouterProps {
  modal: AviatorModalType;
  onClose: () => void;
  onSwitchModal: (m: AviatorModalType) => void;
  avatar: [string, string];
  onSelectAvatar: (av: [string, string]) => void;
  bonusBalance: number;
  serverSeedHash: string;
  clientSeed: string;
  onShowToast: (msg: string) => void;
}

export const AviatorModalRouter: React.FC<ModalRouterProps> = ({
  modal,
  onClose,
  onSwitchModal,
  avatar,
  onSelectAvatar,
  bonusBalance,
  serverSeedHash,
  clientSeed,
  onShowToast
}) => {
  const [histRows, setHistRows] = useState<any[]>([]);
  const [histOffset, setHistOffset] = useState<number>(0);
  const [histHasMore, setHistHasMore] = useState<boolean>(false);
  const [histLoading, setHistLoading] = useState<boolean>(false);
  const [expandedFairId, setExpandedFairId] = useState<string | null>(null);

  const [limits, setLimits] = useState<{ minBet: number; maxBet: number; maxPayout: number }>({
    minBet: 1,
    maxBet: 500,
    maxPayout: 20000
  });

  const [seedMode, setSeedMode] = useState<'random' | 'manual'>('random');
  const [manualSeed, setManualSeed] = useState<string>(clientSeed || 'sonic-aviator-public');
  const [showFreeArchive, setShowFreeArchive] = useState<boolean>(false);

  useEffect(() => {
    if (modal === 'history') {
      setHistLoading(true);
      apiClient.aviator
        .getMyBets(10, 0)
        .then((res) => {
          setHistRows(Array.isArray(res.bets) ? res.bets : []);
          setHistHasMore(Boolean(res.hasMore));
          setHistOffset(10);
        })
        .catch(() => {})
        .finally(() => setHistLoading(false));
    } else if (modal === 'limits') {
      apiClient.aviator
        .getFeatureFlag()
        .then((res) => {
          setLimits({
            minBet: Number(res.minBet ?? 1),
            maxBet: Number(res.maxBet ?? 500),
            maxPayout: Number(res.maxPayoutPerTicket ?? 20000)
          });
        })
        .catch(() => {});
    }
  }, [modal]);

  const loadMoreHistory = () => {
    if (histLoading) return;
    setHistLoading(true);
    apiClient.aviator
      .getMyBets(10, histOffset)
      .then((res) => {
        const next = Array.isArray(res.bets) ? res.bets : [];
        setHistRows((prev) => [...prev, ...next]);
        setHistHasMore(Boolean(res.hasMore));
        setHistOffset((o) => o + 10);
      })
      .catch(() => {})
      .finally(() => setHistLoading(false));
  };

  if (!modal) return null;

  return (
    <div className="av-modal-backdrop" onClick={onClose}>
      <div
        className={`av-modal${modal === 'how_to_play' ? ' av-modal-orange' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="av-modal-hd">
          <span>
            {modal === 'avatar' && 'CHANGE AVATAR'}
            {modal === 'free_bets' && 'FREE BETS MANAGEMENT'}
            {modal === 'history' && 'MY BET HISTORY'}
            {modal === 'limits' && 'GAME LIMITS'}
            {modal === 'how_to_play' && 'HOW TO PLAY?'}
            {modal === 'rules' && 'GAME RULES'}
            {modal === 'provably_fair' && 'PROVABLY FAIR SETTINGS'}
          </span>
          <button type="button" className="av-modal-x" onClick={onClose}>
            ✕
          </button>
        </div>

        {/* 1. CHANGE AVATAR */}
        {modal === 'avatar' && (
          <div className="av-modal-bd">
            <div className="av-avatar-grid">
              {AVATAR_OPTIONS.map((opt, idx) => {
                const selected = opt[0] === avatar[0] && opt[1] === avatar[1];
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`av-avatar-opt${selected ? ' on' : ''}`}
                    style={{ background: opt[1] }}
                    onClick={() => {
                      onSelectAvatar(opt);
                      onClose();
                    }}
                  >
                    {opt[0]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 2. FREE BETS MANAGEMENT */}
        {modal === 'free_bets' && (
          <div className="av-modal-bd">
            <div className="av-fb-cash">
              <span className="av-radio-on" />
              <span>Play with Real Cash</span>
            </div>
            <div className="av-fb-sub">
              <span>ACTIVE FREE BETS</span>
              <button
                type="button"
                className="av-fb-arch"
                onClick={() => setShowFreeArchive((v) => !v)}
              >
                ↺ {showFreeArchive ? 'Active' : 'Archive'}
              </button>
            </div>
            <div className="av-fb-empty">
              <div style={{ fontSize: 38, opacity: 0.55 }}>🎟️</div>
              {bonusBalance > 0 && !showFreeArchive ? (
                <div style={{ color: '#9ca3af', fontWeight: 600, fontSize: 13 }}>
                  Bingo Signup Bonus ({fmt(bonusBalance)} ETB) is for Bingo rooms only. Aviator plays with Real Cash balance.
                </div>
              ) : (
                <div>No Active Free Bets. Yet!</div>
              )}
            </div>
          </div>
        )}

        {/* 3. MY BET HISTORY */}
        {modal === 'history' && (
          <div className="av-modal-bd">
            <div className="av-mh-head">
              <span>Date</span>
              <span>Bet ETB</span>
              <span>X</span>
              <span>Cash out ETB</span>
              <span />
            </div>
            {histRows.length === 0 && !histLoading && (
              <div style={{ textAlign: 'center', color: '#777', padding: '24px 0', fontSize: 13 }}>
                No Aviator bets recorded yet.
              </div>
            )}
            {histRows.map((row) => {
              const dt = new Date(row.created_at);
              const hhmm = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
              const ddmmyy = `${String(dt.getDate()).padStart(2, '0')}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getFullYear()).slice(-2)}`;
              const won = row.status === 'cashed_out' && parseFloat(row.payout_amount) > 0;
              const multVal = parseFloat(row.cashout_multiplier || row.crash_point || 0);
              return (
                <React.Fragment key={row.id}>
                  <div className={`av-mh-row${won ? ' wn' : ''}`}>
                    <div className="av-mh-dt">
                      <span>{hhmm}</span>
                      <small>{ddmmyy}</small>
                    </div>
                    <div className="av-mh-num">{fmt(parseFloat(row.bet_amount))}</div>
                    <div className="av-mh-x">
                      {multVal > 0 && <em className={multCls(multVal)}>{multVal.toFixed(2)}x</em>}
                    </div>
                    <div className="av-mh-win">{won ? fmt(parseFloat(row.payout_amount)) : ''}</div>
                    <button
                      type="button"
                      className="av-mh-shield"
                      title="Verify Provably Fair"
                      onClick={() => setExpandedFairId((cur) => (cur === row.id ? null : row.id))}
                    >
                      🛡️
                    </button>
                  </div>
                  {expandedFairId === row.id && (
                    <div className="av-mh-fair">
                      <div>Round #{row.round_number} · Crash: {row.crash_point || '-'}x</div>
                      <div>Hash: {row.server_seed_hash || 'N/A'}</div>
                      {row.server_seed && <div>Seed: {row.server_seed}</div>}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
            {histHasMore && (
              <div style={{ textAlign: 'center', marginTop: 12 }}>
                <button type="button" className="av-load-more" onClick={loadMoreHistory} disabled={histLoading}>
                  {histLoading ? 'Loading...' : 'Load more'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* 4. GAME LIMITS */}
        {modal === 'limits' && (
          <div className="av-modal-bd">
            <div className="av-limits-box">
              <div className="av-limit-row">
                <span>Minimum bet ETB:</span>
                <em>{fmt(limits.minBet)}</em>
              </div>
              <div className="av-limit-row">
                <span>Maximum bet ETB:</span>
                <em>{fmt(limits.maxBet)}</em>
              </div>
              <div className="av-limit-row">
                <span>Maximum win for one bet ETB:</span>
                <em>{fmt(limits.maxPayout)}</em>
              </div>
            </div>
          </div>
        )}

        {/* 5. HOW TO PLAY? (Exact Orange Modal) */}
        {modal === 'how_to_play' && (
          <>
            <div className="av-htp-body">
              <div className="av-htp-step">
                <b>01</b>
                <span className="av-htp-ico">💵</span>
                <p>Make a bet, or even two at same time and wait for the round to start.</p>
              </div>
              <div className="av-htp-step">
                <b>02</b>
                <span className="av-htp-ico">🌀</span>
                <p>Look after the lucky plane. Your win is bet multiplied by a coefficient of lucky plane.</p>
              </div>
              <div className="av-htp-step">
                <b>03</b>
                <span className="av-htp-ico">💵</span>
                <p>Cash Out before plane flies away and money is yours!</p>
              </div>
            </div>
            <button
              type="button"
              className="av-htp-foot"
              onClick={() => onSwitchModal('rules')}
            >
              detailed rules
            </button>
          </>
        )}

        {/* 6. GAME RULES */}
        {modal === 'rules' && (
          <div className="av-modal-bd av-rules-body">
            <p>
              Aviator is a new generation of iGaming entertainment. You can win many times more, in seconds!
              Aviator is built on a provably fair system, which is currently the only real guarantee of honesty in the gaming industry.
            </p>
            <button type="button" className="av-rules-link" onClick={() => onSwitchModal('provably_fair')}>
              Read more about provably fair system
            </button>

            <h4 className="av-rules-h">HOW TO PLAY</h4>
            <div className="av-rules-cards">
              <div className="av-rc">
                <span>01</span>
                <strong>BET</strong> before take-off
              </div>
              <div className="av-rc">
                <span>02</span>
                <strong>WATCH</strong> as your Lucky Plane takes off and your winnings increase.
              </div>
              <div className="av-rc">
                <span>03</span>
                <strong>CASH OUT</strong> before the plane disappears and win X times more!
              </div>
            </div>

            <h4 className="av-rules-h">GAME FUNCTIONS</h4>
            <ul className="av-rules-list">
              <li>Select an amount and press &quot;Bet&quot; to make a bet.</li>
              <li>You can cancel the bet by pressing &quot;Cancel&quot; before the round starts.</li>
              <li>You can place two bets simultaneously using the second bet panel.</li>
              <li>Press &quot;Cash out&quot; before the plane flies away to lock in your winnings.</li>
              <li>Auto Play &amp; Auto Cash Out are available inside the &quot;Auto&quot; tab.</li>
            </ul>
          </div>
        )}

        {/* 7. PROVABLY FAIR SETTINGS */}
        {modal === 'provably_fair' && (
          <div className="av-modal-bd av-pf-body">
            <p className="av-pf-desc">
              This game uses Provably Fair technology to determine game result. This tool gives you ability to check fairness of the game.
            </p>

            <div className="av-pf-sec">
              <div className="av-pf-title">💻 Client (your) seed:</div>
              <label className="av-pf-card" onClick={() => setSeedMode('random')}>
                <span className={seedMode === 'random' ? 'av-radio-on' : 'av-radio-off'} />
                <span>Random on every new game</span>
                <div className="av-pf-pill">
                  Current: <b>{clientSeed}</b>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigator.clipboard?.writeText(clientSeed);
                      onShowToast('Client seed copied');
                    }}
                  >
                    📋
                  </button>
                </div>
              </label>

              <label className="av-pf-card" onClick={() => setSeedMode('manual')}>
                <span className={seedMode === 'manual' ? 'av-radio-on' : 'av-radio-off'} />
                <span>Enter manually</span>
                <div className="av-pf-pill">
                  <input
                    value={manualSeed}
                    disabled={seedMode !== 'manual'}
                    onChange={(e) => setManualSeed(e.target.value)}
                  />
                  <button
                    type="button"
                    className="av-pf-chg"
                    onClick={(e) => {
                      e.stopPropagation();
                      onShowToast('Client seed active for verification');
                    }}
                  >
                    CHANGE
                  </button>
                </div>
              </label>
            </div>

            <div className="av-pf-sec">
              <div className="av-pf-title">🖥️ Server seed SHA256:</div>
              <div className="av-pf-hash">{serverSeedHash || 'Generating...'}</div>
            </div>

            <div className="av-pf-foot">You can check fairness of each bet from bets history</div>
          </div>
        )}
      </div>
    </div>
  );
};
