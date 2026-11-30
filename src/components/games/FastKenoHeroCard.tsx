import React from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';

export const FastKenoHeroCard: React.FC = () => {
  const { switchPage } = useApp();
  const { lang } = useLanguage();

  const handleOpenKeno = () => {
    telegramService.triggerHaptic('medium');
    switchPage('keno');
  };

  return (
    <div
      className="lobby-v2-hero-card keno-theme"
      onClick={handleOpenKeno}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpenKeno();
        }
      }}
      aria-label={lang === 'am' ? 'ፈጣን ኬኖ ይጫወቱ' : 'Play Fast Keno'}
    >
      <div className="lobby-v2-hero-left">
        <span className="lobby-v2-hero-badge">
          {lang === 'am' ? '80-ኳስ ፈጣን' : 'LIVE KENO'}
        </span>

        <h2 className="lobby-v2-hero-title">
          {lang === 'am' ? 'ፈጣን ኬኖ' : 'Fast Keno'}
        </h2>

        <button
          type="button"
          className="lobby-v2-hero-cta"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenKeno();
          }}
        >
          <span>{lang === 'am' ? 'ኬኖ ይጫወቱ' : 'Play Keno Now'}</span>
          <span aria-hidden="true">→</span>
        </button>

        <div className="lobby-v2-hero-stakes">
          2 - 500 ETB • Up to 10,000x
        </div>
      </div>

      <div className="lobby-v2-hero-art-wrap">
        <img
          src="/assets/images/lobby-keno-20-80-tile.jpg"
          alt="Fast Keno 20 80"
          className="lobby-v2-hero-art"
          loading="eager"
        />
      </div>
    </div>
  );
};
