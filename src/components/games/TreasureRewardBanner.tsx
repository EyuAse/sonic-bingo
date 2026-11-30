import React from 'react';
import { useLanguage } from '../../context/LanguageContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { telegramService } from '../../services/telegramService.ts';

export const TreasureRewardBanner: React.FC = () => {
  const { lang } = useLanguage();
  const { switchPage } = useApp();

  const handleOpenRewards = () => {
    telegramService.triggerHaptic('light');
    switchPage('affiliate');
  };

  return (
    <div
      className="lobby-v2-rewards-strip"
      onClick={handleOpenRewards}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpenRewards();
        }
      }}
      title={lang === 'am' ? 'ሽልማቶች እና ቦነሶች' : 'Rewards & Bonuses'}
    >
      <div className="lobby-v2-rewards-icon-wrap">
        <img
          src="/assets/images/lobby-trophy-coins.jpg"
          alt="Rewards Trophy"
          className="lobby-v2-rewards-trophy"
          loading="lazy"
        />
      </div>

      <div className="lobby-v2-rewards-copy">
        <h3>{lang === 'am' ? 'ተጨማሪ ደስታ፣ ተጨማሪ ሽልማት!' : 'More Fun, More Rewards!'}</h3>
        <p>
          {lang === 'am'
            ? 'ተልዕኮዎችን ያጠናቅቁ እና አስደሳች ሽልማቶችን ያግኙ!'
            : 'Complete challenges & earn exciting rewards!'}
        </p>
      </div>

      <button
        type="button"
        className="lobby-v2-rewards-btn"
        onClick={(e) => {
          e.stopPropagation();
          handleOpenRewards();
        }}
      >
        <span>{lang === 'am' ? 'ሽልማቶች' : 'View Rewards'}</span>
        <span aria-hidden="true">→</span>
      </button>
    </div>
  );
};
