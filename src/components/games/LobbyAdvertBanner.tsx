import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { telegramService } from '../../services/telegramService.ts';
import { StakeRoomSelectorModal } from './StakeRoomSelectorModal.tsx';

type AdvertGame = 'aviator' | 'bingo' | 'keno' | 'multi-hot-5';

interface AdvertSlide {
  id: AdvertGame;
  src: string;
  labelEn: string;
  labelAm: string;
}

const ADVERT_SLIDES: AdvertSlide[] = [
  {
    id: 'aviator',
    src: '/assets/images/advert-aviator.jpg',
    labelEn: 'Aviator - Play Now',
    labelAm: 'አቪዬተር - አሁን ይጫወቱ'
  },
  {
    id: 'bingo',
    src: '/assets/images/advert-bingo.jpg',
    labelEn: 'Bingo - Play Now',
    labelAm: 'ቢንጎ - አሁን ይጫወቱ'
  },
  {
    id: 'keno',
    src: '/assets/images/advert-keno.jpg',
    labelEn: 'Keno - Play Now',
    labelAm: 'ኬኖ - አሁን ይጫወቱ'
  },
  {
    id: 'multi-hot-5',
    src: '/assets/images/advert-multi-hot-5.jpg',
    labelEn: 'Multi Hot 5 - Play Now',
    labelAm: 'መልቲ ሆት 5 - አሁን ይጫወቱ'
  }
];

// Clone the first slide at the end so forward sliding wraps seamlessly.
const RENDERED_SLIDES = [...ADVERT_SLIDES, ADVERT_SLIDES[0]];

export const LobbyAdvertBanner: React.FC = () => {
  const { lang } = useLanguage();
  const { switchPage } = useApp();
  const [slideIndex, setSlideIndex] = useState(0);
  const [skipTransition, setSkipTransition] = useState(false);
  const [showStakeModal, setShowStakeModal] = useState(false);
  const [paused, setPaused] = useState(false);

  const activeSlide = slideIndex % ADVERT_SLIDES.length;
  const current = ADVERT_SLIDES[activeSlide];

  useEffect(() => {
    if (paused || showStakeModal) return;
    const timer = window.setInterval(() => {
      setSkipTransition(false);
      setSlideIndex((prev) => prev + 1);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [paused, showStakeModal]);

  useEffect(() => {
    if (slideIndex !== ADVERT_SLIDES.length) return;
    const reset = window.setTimeout(() => {
      setSkipTransition(true);
      setSlideIndex(0);
    }, 460);
    return () => window.clearTimeout(reset);
  }, [slideIndex]);

  const openGame = (gameId: AdvertGame = current.id) => {
    telegramService.triggerHaptic('medium');
    if (gameId === 'bingo') setShowStakeModal(true);
    else switchPage(gameId);
  };

  return (
    <>
      <div
        className="lobby-v2-advert-wrap"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <button
          type="button"
          className="lobby-v2-advert-banner"
          onClick={() => openGame(current.id)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          aria-label={lang === 'am' ? current.labelAm : current.labelEn}
        >
          <span
            className="lobby-v2-advert-track"
            style={{
              transform: `translateX(-${slideIndex * 100}%)`,
              transition: skipTransition ? 'none' : undefined
            }}
          >
            {RENDERED_SLIDES.map((slide, index) => (
              <span className="lobby-v2-advert-slide" key={`${slide.id}-${index}`} aria-hidden="true">
                <img
                  className="lobby-v2-advert-img"
                  src={slide.src}
                  alt={lang === 'am' ? slide.labelAm : slide.labelEn}
                  draggable={false}
                />
              </span>
            ))}
          </span>
        </button>

        <div className="lobby-v2-advert-dots" aria-label="Banner slides">
          {ADVERT_SLIDES.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              className={`lobby-v2-advert-dot ${activeSlide === idx ? 'active' : ''}`}
              aria-label={lang === 'am' ? slide.labelAm : slide.labelEn}
              onClick={(e) => {
                e.stopPropagation();
                setSkipTransition(false);
                setSlideIndex(idx);
              }}
            />
          ))}
        </div>
      </div>

      <StakeRoomSelectorModal isOpen={showStakeModal} onClose={() => setShowStakeModal(false)} />
    </>
  );
};
