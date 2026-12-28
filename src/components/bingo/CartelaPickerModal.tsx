import React, { useState, useMemo } from 'react';
import { useBingo } from '../../context/BingoContext.tsx';
import { useWallet } from '../../context/WalletContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { checkCartelaBudget } from '../../../shared/cartelaBudget.ts';

const ALL_CARTELA_NUMBERS = Array.from({ length: 600 }, (_, i) => i + 1);

export const CartelaPickerModal: React.FC = () => {
  const {
    isCartelaPickerOpen,
    closeCartelaPicker,
    clearDraftSelections,
    selectedCartelaIds,
    toggleCartelaSelection,
    occupiedCartelaIds,
    betAmount,
    buyTicket,
    hasTicket,
    lobbyCountdown,
    waitingForPlayers,
    autoPlay,
    isAutoModeLocked,
    toggleAutoPlay
  } = useBingo();
  const { switchPage } = useApp();
  const { balance, bonus } = useWallet();
  const { lang } = useLanguage();

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Direct click selection: 1 to 4 cartelas max
  const activeSelected = useMemo(() => {
    return selectedCartelaIds.slice(0, 4);
  }, [selectedCartelaIds]);

  // Filter 1 to 600 numbers only when searchTerm is entered
  const visibleNumbers = useMemo(() => {
    const query = searchTerm.trim();
    if (!query) return ALL_CARTELA_NUMBERS;
    return ALL_CARTELA_NUMBERS.filter(num => String(num).includes(query));
  }, [searchTerm]);

  if (!isCartelaPickerOpen) return null;

  const totalAvailableBalance = (balance || 0) + (bonus || 0);
  const { maxAffordableCards } = checkCartelaBudget(activeSelected.length, betAmount, totalAvailableBalance);
  const isLockedInCountdown = !waitingForPlayers;
  const boardsText = `${activeSelected.length}/4`;
  const roundDisplay = waitingForPlayers
    ? `${betAmount} ETB · ⏳`
    : `${betAmount} ETB · ⏱ ${lobbyCountdown}s`;

  const handleExitToGames = () => {
    closeCartelaPicker();
    clearDraftSelections();
    switchPage('games');
  };

  return (
    <div className="cartela-picker-overlay" onClick={handleExitToGames}>
      <div className="cartela-picker-modal-card brand-theme" onClick={e => e.stopPropagation()}>

        {/* ── Top Bar (Matches Screenshot: Boards: N/4 | Balance | 10 ETB · ⏱ | Close ✕) ── */}
        <div className="afro-picker-topbar">
          <div className="afro-boards-counter-wrap">
            <span className="afro-boards-label">
              {lang === 'am' ? 'ካርቴላ' : 'Boards'}:
            </span>
            <span className="afro-boards-count">{boardsText}</span>
          </div>

          <div
            className="afro-boards-counter-wrap afro-balance-badge"
            style={{ background: '#ecfdf5', borderColor: '#86efac' }}
            title={lang === 'am' ? 'ያለዎት ቀሪ ሂሳብ' : 'Available Balance'}
          >
            <span className="afro-boards-label" style={{ color: '#15803d' }}>
              💰 {totalAvailableBalance.toFixed(2)}
            </span>
          </div>

          <div className="afro-stake-round-badge">
            <span className="stake-coin">🪙</span>
            <span className="stake-txt">{roundDisplay}</span>
          </div>

          <button
            type="button"
            className="btn-afro-modal-close"
            onClick={handleExitToGames}
            aria-label="Exit to Games"
            title={lang === 'am' ? 'ውጣ (ወደ ጨዋታዎች)' : 'Exit to Games'}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* ── Subtitle / Instructions + Auto/Manual Mode Toggle ── */}
        <div className="afro-picker-hint-bar" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
            <span>
              {maxAffordableCards === 0
                ? (lang === 'am'
                  ? `ቀሪ ሂሳብ በቂ አይደለም (1 ካርቴላ ${betAmount} ETB)`
                  : `Insufficient balance for ${betAmount} ETB card`)
                : maxAffordableCards < 4
                  ? (lang === 'am'
                    ? `በቀሪ ሂሳብዎ እስከ ${maxAffordableCards} ካርቴላ መምረጥ ይችላሉ`
                    : `Pick 1 to ${maxAffordableCards} cards (by balance)`)
                  : (lang === 'am'
                    ? `ከ 1 እስከ 4 ካርቴላ ቁጥሮችን በቀጥታ ይምረጡ`
                    : `Tap 1 to 4 cartela numbers directly`)}
            </span>
            <button
              type="button"
              className={`btn-compact-auto ${autoPlay ? 'on' : 'off'} ${isAutoModeLocked ? 'locked' : ''}`}
              onClick={toggleAutoPlay}
              disabled={isAutoModeLocked}
              style={{ flexShrink: 0 }}
              title={
                isAutoModeLocked
                  ? (lang === 'am' ? '🔒 ጨዋታው እየተካሄደ ስለሆነ ሞድ መቀየር አይቻልም' : '🔒 Mode is locked while game is in progress')
                  : (autoPlay ? 'Auto Daub ON — Tap to switch to Manual' : 'Manual Mode — Tap to switch to Auto')
              }
            >
              <span className="auto-lbl">
                {isAutoModeLocked && <i className="fa-solid fa-lock auto-lock-icon"></i>}
                Auto
              </span>
              <span className={`auto-switch-pill ${autoPlay ? 'on' : 'off'} ${isAutoModeLocked ? 'locked' : ''}`}>
                {autoPlay ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>
          {activeSelected.length > 0 && (
            <div className="afro-active-chips">
              {activeSelected.map((id, idx) => (
                <span key={id} className="afro-chip-pill">
                  #{id} {idx === 0 ? '(Card 1)' : idx === 1 ? '(Card 2)' : idx === 2 ? '(Card 3)' : '(Card 4)'}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* ── Scrollable Modal Body (Search bar + full 1–600 9-col grid) ── */}
        <div className="afro-picker-modal-scrollable-body">
          {/* ── Search Row (All 1–600 shown below) ── */}
          <div className="afro-picker-controls-row">
            <div className="afro-search-wrap afro-search-wrap-full">
              <i className="fa-solid fa-magnifying-glass search-ico"></i>
              <input
                type="number"
                min="1"
                max="600"
                placeholder="Search # (1–600)..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="afro-search-input"
              />
              {searchTerm && (
                <button
                  type="button"
                  className="btn-clear-search"
                  onClick={() => setSearchTerm('')}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* ── 9-Column Number Pill Grid (All 1 to 600 scrollable) ── */}
          <div className="afro-9col-scroll-area">
            <div className="afro-9col-grid">
              {visibleNumbers.map(num => {
                const isSelected = activeSelected.includes(num);
                const isTaken = occupiedCartelaIds.includes(num);

                let cellClass = 'afro-num-pill';
                if (isTaken) cellClass += ' taken';
                else if (isSelected) cellClass += ' selected';

                return (
                  <button
                    key={num}
                    type="button"
                    className={cellClass}
                    onClick={() => {
                      if (!isTaken) {
                        toggleCartelaSelection(num);
                      }
                    }}
                    disabled={isTaken}
                    title={isTaken ? `Cartela #${num} is already taken in this arena` : `Click to select Cartela #${num}`}
                  >
                    <span className="pill-num">{num}</span>
                    {isSelected && <span className="pill-check">✓</span>}
                    {isTaken && <span className="pill-lock">🔒</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── Footer Bar: Locked Countdown Auto-Bet / Spectator Status ── */}
        <div className="afro-picker-footer">
          <div className="afro-footer-info">
            <span className="footer-playing-lbl">
              {activeSelected.length > 0
                ? (lang === 'am' ? 'የተመረጡ:' : 'Picked:')
                : (lang === 'am' ? 'እስከ 4 ይምረጡ' : 'Tap 1–4 cards')}
            </span>
            <strong className="footer-playing-nums">
              {activeSelected.length > 0
                ? `#${activeSelected.join(' · #')} (${activeSelected.length * betAmount} ETB)`
                : '—'}
            </strong>
          </div>

          {isLockedInCountdown ? (
            <div
              className="btn-afro-confirm-action"
              style={{ cursor: 'default' }}
              aria-live="polite"
            >
              <i className={`fa-solid ${hasTicket || activeSelected.length > 0 ? 'fa-circle-check' : 'fa-eye'}`}></i>
              <span>
                {hasTicket
                  ? (lang === 'am' ? `ዝግጁ (${boardsText}) · ${lobbyCountdown}s` : `Ready (${boardsText}) · ${lobbyCountdown}s`)
                  : activeSelected.length > 0
                    ? (lang === 'am'
                      ? `በ ${lobbyCountdown}s በራስ ይገባል`
                      : `Auto-betting in ${lobbyCountdown}s`)
                    : (lang === 'am'
                      ? `ጨዋታው በ ${lobbyCountdown}s ይጀምራል`
                      : `Watch game in ${lobbyCountdown}s`)}
              </span>
            </div>
          ) : (
            <button
              type="button"
              className="btn-afro-confirm-action"
              onClick={async () => {
                if (activeSelected.length > 0 && !hasTicket) {
                  closeCartelaPicker();
                  setIsSubmitting(true);
                  try {
                    await buyTicket();
                  } finally {
                    setIsSubmitting(false);
                  }
                  return;
                }
                closeCartelaPicker();
                switchPage('games');
              }}
              disabled={isSubmitting}
            >
              <i className="fa-solid fa-circle-check"></i>
              <span>
                {activeSelected.length > 0 && !hasTicket
                  ? (lang === 'am'
                    ? `ግባ · ${activeSelected.length * betAmount} ብር`
                    : `Join Room · ${activeSelected.length * betAmount} ETB`)
                  : (lang === 'am' ? 'ወደ ጨዋታዎች ተመለስ' : 'Back to Games')}
              </span>
            </button>
          )}
        </div>

      </div>
    </div>
  );
};
