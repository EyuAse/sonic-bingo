import React, { useState } from 'react';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';
import { StakeRoomSelectorModal } from './StakeRoomSelectorModal.tsx';

export const BigBingoCard: React.FC = () => {
  const { lang } = useLanguage();
  const [showStakeModal, setShowStakeModal] = useState<boolean>(false);

  const handlePlayNow = () => {
    telegramService.triggerHaptic('medium');
    setShowStakeModal(true);
  };

  return (
    <>
      <div
        className="lobby-v2-hero-card"
        onClick={handlePlayNow}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handlePlayNow();
          }
        }}
        aria-label={lang === 'am' ? 'ፈጣን ቢንጎ ይጫወቱ' : 'Play Fast Bingo'}
      >
        <div className="lobby-v2-hero-left">
          <span className="lobby-v2-hero-badge">
            {lang === 'am' ? 'ቀጥታ አሬና' : 'LIVE ARENA'}
          </span>

          <h2 className="lobby-v2-hero-title">
            {lang === 'am' ? 'ፈጣን ቢንጎ' : 'Fast Bingo'}
          </h2>

          <button
            type="button"
            className="lobby-v2-hero-cta"
            onClick={(e) => {
              e.stopPropagation();
              handlePlayNow();
            }}
          >
            <span>{lang === 'am' ? 'ቢንጎ ይጫወቱ' : 'Play Bingo Now'}</span>
            <span aria-hidden="true">→</span>
          </button>

          <div className="lobby-v2-hero-stakes">
            10 - 20 - 50 - 100 ETB
          </div>
        </div>

        <div className="lobby-v2-hero-art-wrap">
          <img
            src="/assets/images/lobby-bingo-75-tile.jpg"
            alt="Fast Bingo 75"
            className="lobby-v2-hero-art"
            loading="eager"
          />
        </div>
      </div>

      <StakeRoomSelectorModal
        isOpen={showStakeModal}
        onClose={() => setShowStakeModal(false)}
      />
    </>
  );
};
