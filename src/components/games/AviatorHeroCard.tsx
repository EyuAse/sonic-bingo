import React from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';

export const AviatorHeroCard: React.FC = () => {
  const { switchPage } = useApp();
  const { lang } = useLanguage();

  const handleOpenAviator = () => {
    telegramService.triggerHaptic('medium');
    switchPage('aviator');
  };

  return (
    <div
      className="lobby-v2-hero-card keno-theme"
      style={{ background: 'linear-gradient(135deg, #1a060a 0%, #4b0714 55%, #8f0a1d 100%)' }}
      onClick={handleOpenAviator}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpenAviator();
        }
      }}
      aria-label={lang === 'am' ? 'አቪዬተር ይጫወቱ' : 'Play Aviator'}
    >
      <div className="lobby-v2-hero-left">
        <span className="lobby-v2-hero-badge">
          {lang === 'am' ? 'ቀጥታ ክራሽ' : 'LIVE CRASH'}
        </span>

        <h2 className="lobby-v2-hero-title">
          {lang === 'am' ? 'አቪዬተር' : 'Aviator'}
        </h2>

        <button
          type="button"
          className="lobby-v2-hero-cta"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenAviator();
          }}
        >
          <span>{lang === 'am' ? 'አሁኑኑ ይብረሩ' : 'Fly Aviator Now'}</span>
          <span aria-hidden="true">→</span>
        </button>

        <div className="lobby-v2-hero-stakes">
          1 - 500 ETB • Up to 1,000x
        </div>
      </div>

      <div className="lobby-v2-hero-art-wrap">
        <img
          src="/assets/images/aviator.png"
          alt="Aviator Crash Game"
          className="lobby-v2-hero-art"
          loading="eager"
        />
      </div>
    </div>
  );
};
