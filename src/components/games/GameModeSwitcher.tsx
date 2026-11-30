import React from 'react';
import { telegramService } from '../../services/telegramService.ts';

export type LobbyGameMode = 'all' | 'bingo' | 'keno' | 'spin' | 'crash';

interface GameModeSwitcherProps {
  activeMode: LobbyGameMode;
  onSelectMode: (mode: LobbyGameMode) => void;
  allLabel?: string;
  bingoLabel?: string;
  kenoLabel?: string;
  spinLabel?: string;
  crashLabel?: string;
}

const MiniChipIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="lobby-v2-cat-icon">
    <circle cx="12" cy="12" r="10.5" fill="#d91220" stroke="#ffffff" strokeWidth="1.6" strokeDasharray="3 2" />
    <circle cx="12" cy="12" r="6.2" fill="#8f0b14" />
    <text x="12" y="14.5" textAnchor="middle" fill="#ffffff" fontSize="6.8" fontWeight="900">
      75
    </text>
  </svg>
);

const MiniDiceIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="lobby-v2-cat-icon">
    <rect x="3" y="3" width="18" height="18" rx="4" fill="#ffffff" />
    <circle cx="8.2" cy="8.2" r="1.7" fill="#b91c1c" />
    <circle cx="12" cy="12" r="1.7" fill="#b91c1c" />
    <circle cx="15.8" cy="15.8" r="1.7" fill="#b91c1c" />
    <circle cx="15.8" cy="8.2" r="1.7" fill="#b91c1c" />
    <circle cx="8.2" cy="15.8" r="1.7" fill="#b91c1c" />
  </svg>
);

export const GameModeSwitcher: React.FC<GameModeSwitcherProps> = ({
  activeMode,
  onSelectMode,
  allLabel = 'All Games',
  bingoLabel = 'Bingo',
  kenoLabel = 'Keno',
  spinLabel = 'Spin',
  crashLabel = 'Crash'
}) => {
  const handleSelect = (mode: LobbyGameMode) => {
    if (mode !== activeMode) {
      telegramService.triggerHaptic('light');
      onSelectMode(mode);
    }
  };

  return (
    <div className="lobby-v2-category-bar" role="tablist" aria-label="Game Categories">
      <button
        type="button"
        role="tab"
        aria-selected={activeMode === 'all'}
        className={`lobby-v2-cat-btn ${activeMode === 'all' ? 'active' : ''}`}
        onClick={() => handleSelect('all')}
      >
        <span>{allLabel}</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeMode === 'bingo'}
        className={`lobby-v2-cat-btn ${activeMode === 'bingo' ? 'active' : ''}`}
        onClick={() => handleSelect('bingo')}
      >
        <MiniChipIcon />
        <span>{bingoLabel}</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeMode === 'keno'}
        className={`lobby-v2-cat-btn ${activeMode === 'keno' ? 'active' : ''}`}
        onClick={() => handleSelect('keno')}
      >
        <MiniChipIcon />
        <span>{kenoLabel}</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeMode === 'spin'}
        className={`lobby-v2-cat-btn ${activeMode === 'spin' ? 'active' : ''}`}
        onClick={() => handleSelect('spin')}
      >
        <span>{spinLabel}</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeMode === 'crash'}
        className={`lobby-v2-cat-btn ${activeMode === 'crash' ? 'active' : ''}`}
        onClick={() => handleSelect('crash')}
      >
        <MiniDiceIcon />
        <span>{crashLabel}</span>
      </button>
    </div>
  );
};
