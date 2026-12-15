import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { useLanguage } from '../context/LanguageContext.tsx';
import { apiClient } from '../services/apiClient.ts';
import { LobbyAdvertBanner } from '../components/games/LobbyAdvertBanner.tsx';
import { BigBingoCard } from '../components/games/BigBingoCard.tsx';
import { FastKenoHeroCard } from '../components/games/FastKenoHeroCard.tsx';
import { AviatorHeroCard } from '../components/games/AviatorHeroCard.tsx';
import { GameModeSwitcher, LobbyGameMode } from '../components/games/GameModeSwitcher.tsx';
import { MoreGamesGrid } from '../components/games/MoreGamesGrid.tsx';
import { TreasureRewardBanner } from '../components/games/TreasureRewardBanner.tsx';

export const GamesPage: React.FC = () => {
  const { switchPage } = useApp();
  const { lang } = useLanguage();
  const [activeGameMode, setActiveGameMode] = useState<LobbyGameMode>('all');
  const [canShowAviator, setCanShowAviator] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    apiClient.aviator
      .getFeatureFlag()
      .then((res) => {
        if (active && res?.visible && res?.playable) {
          setCanShowAviator(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="page active page-lobby-fresh lobby-v2-page" id="page-games">
      <main className="lobby-content-scroll-container lobby-v2-container">
        {/* 1. Red Advert / Promo Banner */}
        <LobbyAdvertBanner />

        {/* 2. Dark Maroon Category Pill Switcher */}
        <GameModeSwitcher
          activeMode={activeGameMode}
          onSelectMode={setActiveGameMode}
          allLabel={lang === 'am' ? 'ሁሉም' : 'All Games'}
          bingoLabel={lang === 'am' ? 'ቢንጎ' : 'Bingo'}
          kenoLabel={lang === 'am' ? 'ኬኖ' : 'Keno'}
          spinLabel={lang === 'am' ? 'ስፒን' : 'Spin'}
          crashLabel={canShowAviator ? (lang === 'am' ? 'አቪዬተር' : 'Aviator') : (lang === 'am' ? 'ክራሽ' : 'Crash')}
        />

        {/* 3. Featured Arena Hero Card */}
        {activeGameMode === 'keno' ? (
          <FastKenoHeroCard />
        ) : activeGameMode === 'crash' && canShowAviator ? (
          <AviatorHeroCard />
        ) : activeGameMode === 'spin' ? (
          <button
            type="button"
            onClick={() => switchPage('multi-hot-5')}
            style={{
              width: '100%',
              border: '1px solid rgba(255, 215, 0, 0.35)',
              borderRadius: '18px',
              padding: '18px',
              background: 'linear-gradient(135deg, #043d27 0%, #0a7a4e 55%, #022b1a 100%)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '14px',
              cursor: 'pointer',
              textAlign: 'left'
            }}
          >
            <div>
              <div style={{ fontSize: '11px', fontWeight: 800, color: '#ffd94d', letterSpacing: '0.8px' }}>
                🔥 5 LINES FIXED · 1x–5x MULTIPLIER
              </div>
              <div style={{ fontSize: '22px', fontWeight: 900, marginTop: '4px' }}>
                {lang === 'am' ? 'መልቲ ሆት 5' : 'Multi Hot 5'}
              </div>
              <div style={{ fontSize: '12px', opacity: 0.85, marginTop: '2px' }}>
                {lang === 'am' ? 'እውነተኛ ETB • X2 ዕድል' : 'Real ETB Slot • 1–800 ETB • X2 Gamble'}
              </div>
              <span
                style={{
                  display: 'inline-block',
                  marginTop: '10px',
                  padding: '6px 14px',
                  borderRadius: '999px',
                  background: '#ffd94d',
                  color: '#1b1b1b',
                  fontWeight: 900,
                  fontSize: '12px'
                }}
              >
                {lang === 'am' ? 'አሁን ይጫወቱ ▶' : 'Play Now ▶'}
              </span>
            </div>
            <img
              src="/assets/images/lobby-spin-wheel-tile.jpg"
              alt="Multi Hot 5"
              style={{ width: '92px', height: '92px', borderRadius: '14px', objectFit: 'cover', flexShrink: 0 }}
            />
          </button>
        ) : (
          <BigBingoCard />
        )}

        {/* 4. Popular Games 4-Tile Row */}
        <MoreGamesGrid onSelectMode={setActiveGameMode} canShowAviator={canShowAviator} />

        {/* 5. Rewards Strip */}
        <TreasureRewardBanner />
      </main>
    </div>
  );
};
