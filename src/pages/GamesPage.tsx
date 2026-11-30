import React, { useState } from 'react';
import { useLanguage } from '../context/LanguageContext.tsx';
import { LobbyAdvertBanner } from '../components/games/LobbyAdvertBanner.tsx';
import { BigBingoCard } from '../components/games/BigBingoCard.tsx';
import { FastKenoHeroCard } from '../components/games/FastKenoHeroCard.tsx';
import { GameModeSwitcher, LobbyGameMode } from '../components/games/GameModeSwitcher.tsx';
import { MoreGamesGrid } from '../components/games/MoreGamesGrid.tsx';
import { TreasureRewardBanner } from '../components/games/TreasureRewardBanner.tsx';

export const GamesPage: React.FC = () => {
  const { lang } = useLanguage();
  const [activeGameMode, setActiveGameMode] = useState<LobbyGameMode>('all');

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
          crashLabel={lang === 'am' ? 'ክራሽ' : 'Crash'}
        />

        {/* 3. Featured Arena Hero Card */}
        {activeGameMode === 'keno' ? <FastKenoHeroCard /> : <BigBingoCard />}

        {/* 4. Popular Games 4-Tile Row */}
        <MoreGamesGrid onSelectMode={setActiveGameMode} />

        {/* 5. Rewards Strip */}
        <TreasureRewardBanner />
      </main>
    </div>
  );
};
