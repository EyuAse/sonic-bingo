import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';
import { StakeRoomSelectorModal } from './StakeRoomSelectorModal.tsx';

export const LobbyAdvertBanner: React.FC = () => {
  const { lang } = useLanguage();
  const { switchPage } = useApp();
  const [activeSlide, setActiveSlide] = useState(0);
  const [showStakeModal, setShowStakeModal] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (focused || showStakeModal) return;
    const timer = window.setInterval(() => setActiveSlide((slide) => (slide + 1) % 2), 3000);
    return () => window.clearInterval(timer);
  }, [focused, showStakeModal]);

  const openGame = () => {
    telegramService.triggerHaptic('medium');
    if (activeSlide === 0) setShowStakeModal(true);
    else switchPage('keno');
  };

  return (
    <>
      <button
        type="button"
        className="lobby-v2-advert-banner"
        onClick={openGame}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        aria-label={lang === 'am'
          ? `${activeSlide === 0 ? 'ቢንጎ' : 'ኬኖ'} ጨዋታ - አሁን ይጫወቱ`
          : `${activeSlide === 0 ? 'Bingo' : 'Keno'} Game - Play Now`}
      >
        <span className="lobby-v2-advert-track" style={{ transform: `translateX(-${activeSlide * 100}%)` }}>
          {['bingo', 'keno'].map((game) => (
            <span className="lobby-v2-advert-slide" key={game} aria-hidden="true">
              <span className="lobby-v2-advert-glow" />
              <span className="lobby-v2-advert-left">
                <span className="lobby-v2-advert-headline">
                  <span className="advert-word-top">{lang === 'am' ? (game === 'bingo' ? 'ቢንጎ' : 'ኬኖ') : game.toUpperCase()}</span>
                  <span className="advert-word-bottom">{lang === 'am' ? 'ጨዋታ' : 'GAME'}</span>
                </span>
                <span className="lobby-v2-advert-sub">{lang === 'am' ? 'ይጫወቱ • ያሸንፉ • ይደሰቱ' : 'Play • Win • Enjoy'}</span>
                <span className="lobby-v2-advert-cta">
                  <span>{lang === 'am' ? 'አሁን ይጫወቱ' : 'Play Now'}</span>
                  <span>▶</span>
                </span>
              </span>
              <span className="lobby-v2-advert-right">
                <span>{lang === 'am' ? 'ማስታወቂያ' : 'Advert'}</span>
                <span>{lang === 'am' ? 'እዚህ' : 'Here'}</span>
              </span>
            </span>
          ))}
        </span>
      </button>
      <StakeRoomSelectorModal isOpen={showStakeModal} onClose={() => setShowStakeModal(false)} />
    </>
  );
};
