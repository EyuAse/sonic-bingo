import React, { useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';
import { StakeRoomSelectorModal } from './StakeRoomSelectorModal.tsx';
import { LobbyGameMode } from './GameModeSwitcher.tsx';

interface PopularGameTile {
  id: Exclude<LobbyGameMode, 'all'>;
  title: string;
  titleAm: string;
  img: string;
  arrowBg: string;
  comingSoon?: boolean;
}

const POPULAR_GAMES: PopularGameTile[] = [
  {
    id: 'bingo',
    title: 'Bingo',
    titleAm: 'ቢንጎ',
    img: '/assets/images/lobby-bingo-75-tile.jpg',
    arrowBg: '#dc2626'
  },
  {
    id: 'keno',
    title: 'Keno',
    titleAm: 'ኬኖ',
    img: '/assets/images/lobby-keno-20-80-tile.jpg',
    arrowBg: '#16a34a'
  },
  {
    id: 'spin',
    title: 'Multi Hot 5',
    titleAm: 'መልቲ ሆት 5',
    img: '/assets/images/lobby-spin-wheel-tile.jpg',
    arrowBg: '#9333ea'
  },
  {
    id: 'crash',
    title: 'Crash',
    titleAm: 'ክራሽ',
    img: '/assets/images/lobby-crash-dice-tile.jpg',
    arrowBg: '#2563eb',
    comingSoon: true
  }
];

interface MoreGamesGridProps {
  onSelectMode?: (mode: LobbyGameMode) => void;
  canShowAviator?: boolean;
}

export const MoreGamesGrid: React.FC<MoreGamesGridProps> = ({ onSelectMode, canShowAviator = false }) => {
  const { switchPage, showToast } = useApp();
  const { lang } = useLanguage();
  const [showStakeModal, setShowStakeModal] = useState(false);

  const visibleGames = POPULAR_GAMES.map((game) =>
    game.id === 'crash' && canShowAviator
      ? {
          ...game,
          title: 'Aviator',
          titleAm: 'አቪዬተር',
          img: '/assets/images/aviator.png',
          comingSoon: false
        }
      : game
  );

  const handleTileClick = (tile: PopularGameTile) => {
    telegramService.triggerHaptic('medium');
    if (tile.id === 'bingo') {
      setShowStakeModal(true);
      return;
    }
    if (tile.id === 'keno') {
      switchPage('keno');
      return;
    }
    if (tile.id === 'spin') {
      switchPage('multi-hot-5');
      return;
    }
    if (tile.id === 'crash' && canShowAviator) {
      switchPage('aviator');
      return;
    }
    showToast(
      lang === 'am'
        ? `🚀 ${tile.titleAm} በቅርቡ ይመጣል!`
        : `🚀 ${tile.title} is coming soon!`
    );
  };

  return (
    <>
      <section className="lobby-v2-popular-section">
        <div className="lobby-v2-popular-header">
          <div className="lobby-v2-popular-title">
            <span className="popular-fire-dot" aria-hidden="true">🔥</span>
            <h2>{lang === 'am' ? 'ተወዳጅ ጨዋታዎች' : 'Popular Games'}</h2>
          </div>

          <button
            type="button"
            className="lobby-v2-view-all"
            onClick={() => {
              telegramService.triggerHaptic('light');
              if (onSelectMode) {
                onSelectMode('all');
              } else {
                setShowStakeModal(true);
              }
            }}
          >
            <span>{lang === 'am' ? 'ሁሉንም ይመልከቱ' : 'View All'}</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>

        <div className="lobby-v2-popular-grid">
          {visibleGames.map((game) => (
            <button
              key={game.id}
              type="button"
              className="lobby-v2-popular-card"
              onClick={() => handleTileClick(game)}
            >
              <img
                src={game.img}
                alt={game.title}
                className="lobby-v2-popular-img"
                loading="lazy"
              />
              <div className="lobby-v2-popular-scrim" aria-hidden="true" />
              <div className="lobby-v2-popular-footer">
                <span className="popular-name">{lang === 'am' ? game.titleAm : game.title}</span>
                <span
                  className="popular-arrow-circle"
                  style={{ background: game.arrowBg }}
                  aria-hidden="true"
                >
                  →
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      <StakeRoomSelectorModal
        isOpen={showStakeModal}
        onClose={() => setShowStakeModal(false)}
      />
    </>
  );
};
