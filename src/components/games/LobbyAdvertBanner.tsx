import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';
import { StakeRoomSelectorModal } from './StakeRoomSelectorModal.tsx';

export const LobbyAdvertBanner: React.FC = () => {
  const { lang } = useLanguage();
  const [showStakeModal, setShowStakeModal] = useState(false);

  const handleOpenBingo = () => {
    telegramService.triggerHaptic('medium');
    setShowStakeModal(true);
  };

  return (
    <>
      <div
        className="lobby-v2-advert-banner"
        onClick={handleOpenBingo}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleOpenBingo();
          }
        }}
        aria-label={lang === 'am' ? 'ቢንጎ ጨዋታ - አሁን ይጫወቱ' : 'Bingo Game - Play Now'}
      >
        <div className="lobby-v2-advert-glow" aria-hidden="true" />
        <div className="lobby-v2-advert-left">
          <div className="lobby-v2-advert-headline">
            <span className="advert-word-top">{lang === 'am' ? 'ቢንጎ' : 'BINGO'}</span>
            <span className="advert-word-bottom">{lang === 'am' ? 'ጨዋታ' : 'GAME'}</span>
          </div>
          <p className="lobby-v2-advert-sub">
            {lang === 'am' ? 'ይጫወቱ • ያሸንፉ • ይደሰቱ' : 'Play • Win • Enjoy'}
          </p>
          <button
            type="button"
            className="lobby-v2-advert-cta"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenBingo();
            }}
          >
            <span>{lang === 'am' ? 'አሁን ይጫወቱ' : 'Play Now'}</span>
            <span aria-hidden="true">▶</span>
          </button>
        </div>

        <div className="lobby-v2-advert-right" aria-hidden="true">
          <span>{lang === 'am' ? 'ማስታወቂያ' : 'Advert'}</span>
          <span>{lang === 'am' ? 'እዚህ' : 'Here'}</span>
        </div>
      </div>

      <StakeRoomSelectorModal
        isOpen={showStakeModal}
        onClose={() => setShowStakeModal(false)}
      />
    </>
  );
};
