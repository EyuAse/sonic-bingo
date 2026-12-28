import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useWallet } from '../context/WalletContext.tsx';
import { useLanguage } from '../context/LanguageContext.tsx';
import { useAdmin } from '../context/AdminContext.tsx';
import { useBingo } from '../context/BingoContext.tsx';
import { telegramService } from '../services/telegramService.ts';
import { apiClient } from '../services/apiClient.ts';
import { GrandJackpotContent } from '../components/jackpot/GrandJackpotModal.tsx';
import { parsePhoneTransferQuery } from '../../shared/phoneUtils.ts';

interface ReferredFriend {
  id: string;
  name: string;
  avatar: string;
  isPremium?: boolean;
  joinedAt: string;
  depositAmount: number;
  bonusEarned: number;
  status: 'paid' | 'pending_deposit';
}

export const AffiliatePage: React.FC = () => {
  const { switchPage, showToast } = useApp();
  const { user } = useAuth();
  const { balance, bonus, coins, redeemCoins, refreshBalance } = useWallet();
  const { lang } = useLanguage();
  const { registerBonus, referralBonusRate } = useAdmin();
  const { jackpotPool, refreshJackpotPool } = useBingo();

  useEffect(() => {
    refreshJackpotPool?.();
  }, [refreshJackpotPool]);

  const effectiveJackpot = (typeof jackpotPool === 'number' && jackpotPool > 0) ? jackpotPool : 480;

  const [isRedeemingCoins, setIsRedeemingCoins] = useState(false);
  const [activeRewardTab, setActiveRewardTab] = useState<'reward' | 'jackpot' | 'invite' | 'transfer'>('reward');

  // Transfer Fund State
  const [transferSearchQuery, setTransferSearchQuery] = useState('');
  const [transferResults, setTransferResults] = useState<Array<{ id: string; fullName: string; phone: string; telegramUsername: string | null }>>([]);
  const [isSearchingTransfer, setIsSearchingTransfer] = useState(false);
  const [selectedRecipient, setSelectedRecipient] = useState<{ id: string; fullName: string; phone: string; telegramUsername: string | null } | null>(null);
  const [transferAmount, setTransferAmount] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);

  const parsedPhoneQuery = parsePhoneTransferQuery(transferSearchQuery);
  const hasNonPhoneInput = transferSearchQuery.trim().length > 0 && !/^[\d\s+\-()]*$/.test(transferSearchQuery.trim());

  useEffect(() => {
    const q = transferSearchQuery.trim();
    if (activeRewardTab !== 'transfer' || !parsePhoneTransferQuery(q).isValidPhoneQuery) {
      setTransferResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        setIsSearchingTransfer(true);
        const res = await apiClient.wallet.searchTransferRecipients(q);
        if (!cancelled && res.success) {
          setTransferResults(res.users || []);
        }
      } catch (err) {
        if (!cancelled) setTransferResults([]);
      } finally {
        if (!cancelled) setIsSearchingTransfer(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [transferSearchQuery, activeRewardTab]);

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecipient) {
      showToast(lang === 'am' ? '⚠️ እባክዎ ተቀባይ ይምረጡ' : '⚠️ Please select a recipient player');
      return;
    }
    const amt = Number(transferAmount);
    if (!Number.isFinite(amt) || amt < 10 || amt > 1000) {
      showToast(lang === 'am' ? '⚠️ የማስተላለፊያ መጠን ከ 10 እስከ 1,000 ብር መሆን አለበት' : '⚠️ Transfer amount must be between 10 and 1,000 ETB');
      return;
    }
    if (amt > balance) {
      showToast(lang === 'am' ? '⚠️ በቂ የጥሬ ገንዘብ ቀሪ ሂሳብ የለም' : '⚠️ Insufficient cash balance for transfer');
      return;
    }
    try {
      setIsTransferring(true);
      const res = await apiClient.wallet.transferFunds({
        recipientId: selectedRecipient.id,
        amount: amt
      });
      if (res.success) {
        telegramService.triggerHaptic('medium');
        showToast(`✅ ${res.message || 'Transfer completed!'}`);
        setTransferAmount('');
        setSelectedRecipient(null);
        setTransferSearchQuery('');
        setTransferResults([]);
        await refreshBalance?.();
      } else {
        showToast(`❌ ${res.error || 'Transfer failed'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err?.message || 'Transfer failed'}`);
    } finally {
      setIsTransferring(false);
    }
  };

  const [referralData, setReferralData] = useState<{
    referralCode: string;
    referralLink: string;
    totalInvited: number;
    totalEarned: number;
    friends: ReferredFriend[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const fetchReferralStats = async () => {
      if (!user) return;
      try {
        setLoading(true);
        const res = await apiClient.wallet.getReferrals();
        if (isMounted && res.success) {
          setReferralData({
            referralCode: res.referralCode,
            referralLink: res.referralLink,
            totalInvited: res.totalInvited,
            totalEarned: res.totalEarned,
            friends: res.friends.map(f => ({
              id: f.id,
              name: f.name,
              avatar: f.avatar,
              isPremium: f.isPremium,
              joinedAt: f.joinedAt,
              depositAmount: f.depositAmount,
              bonusEarned: f.bonusEarned,
              status: f.status
            }))
          });
        }
      } catch (err) {
        console.warn('Could not load live referral stats:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchReferralStats();
    return () => { isMounted = false; };
  }, [user]);

  const referralCode =
    referralData?.referralCode ||
    user?.referralCode ||
    (user?.id ? user.id.replace(/^UID-TG-/, 'SONIC-') : 'SONIC-7842');
  const referralLink =
    referralData?.referralLink ||
    `https://t.me/sonicbingobot/play?startapp=ref_${referralCode}`;

  const totalInvited = referralData ? referralData.totalInvited : 0;
  const totalEarned = referralData ? referralData.totalEarned : 0;
  const friendsList = referralData ? referralData.friends : [];

  const handleCopyLink = () => {
    telegramService.triggerHaptic('light');
    navigator.clipboard.writeText(referralLink);
    setCopiedLink(true);
    showToast(
      lang === 'am'
        ? '📋 የግብዣ ሊንክ ተቀድቷል! ለጓደኞችዎ ያጋሩ።'
        : '📋 Referral link copied to clipboard!'
    );
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleRedeemCoins = async () => {
    if (coins < 1000) {
      showToast(lang === 'am' ? '⚠️ ኮይኖችን ለመቀየር ቢያንስ 1,000 ኮይኖች ያስፈልጋሉ።' : '⚠️ At least 1,000 coins are required to redeem for 20 ETB bonus.');
      return;
    }
    setIsRedeemingCoins(true);
    try {
      const res = await redeemCoins();
      if (res.success) {
        showToast(`🎉 ${res.message}`);
      } else {
        showToast(`❌ ${res.message}`);
      }
    } finally {
      setIsRedeemingCoins(false);
    }
  };

  const handleInviteTelegramFriends = () => {
    telegramService.triggerHaptic('medium');
    const shareText = encodeURIComponent(
      `⚡ Join me on Sonic Bingo! Get ${registerBonus} ETB Free Welcome Bonus to play live 75-Ball Express Bingo with instant Telebirr payouts! 🎁💰\n\nPlay here:`
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${shareText}`;
    telegramService.openTelegramLink(shareUrl);
  };

  return (
    <div className="page active page-affiliate-fresh" id="page-affiliate" style={{ background: '#fffdf8', minHeight: '100dvh', padding: 0 }}>
      {/* 1. Dedicated 3-Tab Navigation Bar: Reward | Jackpot | Invite friends */}
      <nav className="rewards-subnav-bar" aria-label="Rewards Sections">
        <button
          type="button"
          className={`rewards-subnav-tab ${activeRewardTab === 'reward' ? 'active' : ''}`}
          onClick={() => {
            telegramService.triggerHaptic('light');
            setActiveRewardTab('reward');
          }}
        >
          {lang === 'am' ? 'ሽልማት' : 'Reward'}
        </button>

        <button
          type="button"
          className={`rewards-subnav-tab ${activeRewardTab === 'jackpot' ? 'active' : ''}`}
          onClick={() => {
            telegramService.triggerHaptic('light');
            setActiveRewardTab('jackpot');
          }}
        >
          {lang === 'am' ? 'ጃክፖት' : 'Jackpot'}
        </button>

        <button
          type="button"
          className={`rewards-subnav-tab ${activeRewardTab === 'invite' ? 'active' : ''}`}
          onClick={() => {
            telegramService.triggerHaptic('light');
            setActiveRewardTab('invite');
          }}
        >
          {lang === 'am' ? 'ጓደኞችን ይጋብዙ' : 'Invite friends'}
        </button>

        <button
          type="button"
          className={`rewards-subnav-tab ${activeRewardTab === 'transfer' ? 'active' : ''}`}
          onClick={() => {
            telegramService.triggerHaptic('light');
            setActiveRewardTab('transfer');
          }}
        >
          {lang === 'am' ? 'ገንዘብ ያስተላልፉ' : 'Transfer Fund'}
        </button>
      </nav>

      {/* Main Content Scroll */}
      <div
        className="affiliate-content-scroll"
        style={{
          padding: '14px 14px 100px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          maxWidth: '430px',
          width: '100%',
          margin: '0 auto',
          boxSizing: 'border-box'
        }}
      >
        {/* PAGE 1: REWARD TAB (Upgraded Spacious Rewards Hub) */}
        {activeRewardTab === 'reward' && (
        <div className="rewards-hub-stack">
          {/* 1. Hero Balance & Quick Top-Up Card */}
          <div className="rewards-hub-hero-card">
            <div className="rewards-hub-hero-top">
              <span className="rewards-hub-badge">
                <i className="fa-solid fa-gift"></i>
                {lang === 'am' ? 'የሽልማት እና የቦርሳ ማዕከል' : 'REWARDS & WALLET HUB'}
              </span>
              <button
                type="button"
                className="rewards-hub-link-btn"
                onClick={() => switchPage('wallet')}
              >
                {lang === 'am' ? 'ቦርሳ ክፈት →' : 'Wallet Hub →'}
              </button>
            </div>

            <div className="rewards-hub-total-lbl">
              {lang === 'am' ? 'ጠቅላላ መጫወቻ ሂሳብ' : 'Total Playable Balance'}
            </div>
            <div className="rewards-hub-total-val">
              {(balance + bonus).toFixed(0)} <span>ETB</span>
            </div>

            <div className="rewards-hub-action-row">
              <button
                type="button"
                className="rewards-hub-btn-deposit"
                onClick={() => {
                  telegramService.triggerHaptic('light');
                  switchPage('deposit');
                }}
              >
                <i className="fa-solid fa-circle-plus"></i>
                <span>{lang === 'am' ? 'ሂሳብ አስገባ' : '+ Add Balance'}</span>
              </button>
              <button
                type="button"
                className="rewards-hub-btn-play"
                onClick={() => {
                  telegramService.triggerHaptic('light');
                  switchPage('games');
                }}
              >
                <i className="fa-solid fa-play"></i>
                <span>{lang === 'am' ? 'አሁን ተጫወት' : 'Play Bingo'}</span>
              </button>
            </div>
          </div>

          {/* 2. Prominent 2-Column Cash & Bonus Wallets */}
          <div className="rewards-hub-wallet-grid">
            <div className="rewards-hub-wallet-card cash">
              <div className="rh-wallet-hdr">
                <span className="rh-wallet-icon cash">💵</span>
                <span className="rh-wallet-label">{lang === 'am' ? 'ዋና ሂሳብ' : 'Withdrawable Cash'}</span>
              </div>
              <div className="rh-wallet-amount">{balance.toFixed(0)} <small>ETB</small></div>
              <div className="rh-wallet-sub">{lang === 'am' ? 'ወዲያውኑ ማውጣት የሚቻል' : 'Instant Telebirr payout ready'}</div>
            </div>

            <div className="rewards-hub-wallet-card bonus">
              <div className="rh-wallet-hdr">
                <span className="rh-wallet-icon bonus">🎁</span>
                <span className="rh-wallet-label">{lang === 'am' ? 'የጨዋታ ቦነስ' : 'Game Bonus'}</span>
              </div>
              <div className="rh-wallet-amount bonus">{bonus.toFixed(0)} <small>ETB</small></div>
              <div className="rh-wallet-sub">{lang === 'am' ? 'ለቢንጎ ጨዋታ የሚውል' : 'Use for tickets, win real cash'}</div>
            </div>
          </div>

          {/* 3. Large Loyalty Coins & Milestone Redemption Card */}
          <div className="rewards-hub-coins-card">
            <div className="rh-coins-top-row">
              <div>
                <div className="rh-coins-kicker">
                  {lang === 'am' ? 'የታማኝነት ሳንቲሞች' : 'LOYALTY COINS VAULT'}
                </div>
                <div className="rh-coins-balance">
                  {coins.toLocaleString()} <span>🪙</span>
                </div>
              </div>
              <div className="rh-coins-rate-pill">
                1,000 🪙 = 20 ETB
              </div>
            </div>

            <div className="rh-coins-progress-meta">
              <span>
                {coins >= 1000
                  ? (lang === 'am' ? '✅ ለመቀየር ዝግጁ ነው!' : '✅ Milestone reached — ready to claim!')
                  : (lang === 'am'
                      ? `ለቀጣይ 20 ብር ቦነስ ${1000 - (coins % 1000)} ሳንቲሞች ቀርተዋል`
                      : `${1000 - (coins % 1000)} coins left to next 20 ETB bonus`)}
              </span>
              <strong>{coins >= 1000 ? '1,000+ / 1,000' : `${coins % 1000} / 1,000`}</strong>
            </div>

            <div className="rh-coins-progress-track">
              <div
                className="rh-coins-progress-fill"
                style={{ width: `${coins >= 1000 ? 100 : Math.min(100, ((coins % 1000) / 1000) * 100)}%` }}
              ></div>
            </div>

            <button
              type="button"
              className={`rh-coins-redeem-btn ${coins >= 1000 ? 'ready' : ''}`}
              disabled={coins < 1000 || isRedeemingCoins}
              onClick={handleRedeemCoins}
            >
              <i className={isRedeemingCoins ? 'fa-solid fa-spinner fa-spin' : 'fa-solid fa-coins'}></i>
              <span>
                {isRedeemingCoins
                  ? (lang === 'am' ? 'በመቀየር ላይ...' : 'Redeeming Bonus...')
                  : coins >= 1000
                    ? (lang === 'am' ? '1,000 ሳንቲም ወደ 20 ብር ቀይር' : 'Redeem 1,000 Coins → 20 ETB Bonus')
                    : (lang === 'am' ? `${1000 - coins} ሳንቲም ሲሞላ 20 ብር ይውሰዱ` : `Play Bingo to Earn ${1000 - coins} More Coins`)}
              </span>
            </button>
          </div>

          {/* 4. Quick Reward Pathways (Jump to Full Jackpot Page or Invite Friends) */}
          <div className="rewards-hub-shortcuts">
            <button
              type="button"
              className="rewards-shortcut-card jackpot"
              onClick={() => {
                telegramService.triggerHaptic('light');
                setActiveRewardTab('jackpot');
              }}
            >
              <div className="shortcut-left">
                <div className="shortcut-icon jackpot">👑</div>
                <div>
                  <div className="shortcut-title">{lang === 'am' ? '500 ብር ግራንድ ጃክፖት' : '500 ETB Grand Jackpot'}</div>
                  <div className="shortcut-sub">
                    {lang === 'am'
                      ? `ካዝና: ${Math.floor(effectiveJackpot)} / 500 ብር · ሙሉ ገጹን ይክፈቱ`
                      : `Vault: ${Math.floor(effectiveJackpot)} / 500 ETB · Open full Jackpot page`}
                  </div>
                </div>
              </div>
              <i className="fa-solid fa-chevron-right shortcut-arrow"></i>
            </button>

            <button
              type="button"
              className="rewards-shortcut-card invite"
              onClick={() => {
                telegramService.triggerHaptic('light');
                setActiveRewardTab('invite');
              }}
            >
              <div className="shortcut-left">
                <div className="shortcut-icon invite">🎁</div>
                <div>
                  <div className="shortcut-title">
                    {lang === 'am' ? `ጓደኞችን ይጋብዙ (${referralBonusRate}% ቦነስ)` : `Invite Friends & Earn ${referralBonusRate}% Bonus`}
                  </div>
                  <div className="shortcut-sub">
                    {lang === 'am'
                      ? `${totalInvited} ተጋብዘዋል · ${totalEarned.toFixed(0)} ብር አግኝተዋል`
                      : `${totalInvited} friends joined · ${totalEarned.toFixed(0)} ETB earned`}
                  </div>
                </div>
              </div>
              <i className="fa-solid fa-chevron-right shortcut-arrow"></i>
            </button>
          </div>
        </div>
        )}

        {/* PAGE 2: FULL JACKPOT PAGE VIEW (Rendered directly inline without popup step) */}
        {activeRewardTab === 'jackpot' && (
          <div className="grand-jackpot-page-container">
            <GrandJackpotContent active={activeRewardTab === 'jackpot'} mode="page" />
          </div>
        )}

        {/* PAGE 4: TRANSFER FUND SUB-PAGE (Search by Registered Phone Number -> Send to Bonus Balance) */}
        {activeRewardTab === 'transfer' && (
          <div
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              border: '1px solid #e2e8f0',
              padding: '18px 16px',
              boxShadow: '0 6px 20px rgba(15, 23, 42, 0.06)',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: '#0f172a' }}>
                  {lang === 'am' ? 'ገንዘብ ማስተላለፊያ' : 'Transfer Fund'}
                </h2>
                <p style={{ margin: '3px 0 0', fontSize: '12px', color: '#64748b' }}>
                  {lang === 'am'
                    ? 'ተጫዋቹ የተመዘገበበትን ስልክ ቁጥር (09... / 07...) በመፈለግ ወደ ቦነስ ሂሳባቸው ያስተላልፉ።'
                    : 'Search a player strictly by their registered phone number and send funds to their Bonus Balance.'}
                </p>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>
                  {lang === 'am' ? 'ያለዎት ካሽ' : 'CASH BALANCE'}
                </div>
                <div style={{ fontSize: '14px', fontWeight: 900, color: '#059669' }}>
                  {balance.toFixed(2)} ETB
                </div>
              </div>
            </div>

            <div
              style={{
                background: '#fffbeb',
                border: '1px solid #fde68a',
                borderRadius: '12px',
                padding: '10px 12px',
                fontSize: '12px',
                fontWeight: 600,
                color: '#92400e',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <i className="fa-solid fa-circle-info"></i>
              <span>
                {lang === 'am'
                  ? 'የሚላከው ገንዘብ ወደ ተቀባዩ ቦነስ ሂሳብ (መጫወቻ ብቻ፣ የማይወጣ) ይገባል።'
                  : 'Transferred funds go to the recipient’s Bonus Balance (playable only, non-withdrawable).'}
              </span>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                {lang === 'am' ? '1. የተመዘገበ ስልክ ቁጥር ያስገቡ (09... / 07...)' : '1. Registered Phone Number (09XXXXXXXX / 07XXXXXXXX)'}
              </label>
              <div style={{ position: 'relative' }}>
                <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#64748b', fontSize: '13px' }}>
                  <i className="fa-solid fa-phone"></i>
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={transferSearchQuery}
                  onChange={(e) => {
                    setTransferSearchQuery(e.target.value);
                    if (selectedRecipient) setSelectedRecipient(null);
                  }}
                  placeholder={lang === 'am' ? 'ስልክ ቁጥር ያስገቡ (ለምሳሌ 0918518514)' : 'Enter phone number (e.g. 0918518514 or +2519...)'}
                  style={{
                    width: '100%',
                    padding: '10px 12px 10px 34px',
                    borderRadius: '12px',
                    border: hasNonPhoneInput ? '1px solid #f87171' : '1px solid #cbd5e1',
                    fontSize: '14px',
                    fontWeight: 600,
                    color: '#0f172a',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {hasNonPhoneInput && !selectedRecipient && (
                <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: 600, marginTop: '8px' }}>
                  {lang === 'am'
                    ? 'ማስተላለፍ የሚቻለው በተመዘገበ ስልክ ቁጥር ብቻ ነው (ለምሳሌ 09XXXXXXXX ወይም 07XXXXXXXX)።'
                    : 'Transfers only support registered phone numbers (e.g. 09XXXXXXXX or +2519XXXXXXXX).'}
                </div>
              )}

              {isSearchingTransfer && (
                <div style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
                  <i className="fa-solid fa-spinner fa-spin" style={{ marginRight: '6px' }}></i>
                  {lang === 'am' ? 'በመፈለግ ላይ...' : 'Searching players...'}
                </div>
              )}

              {!isSearchingTransfer && transferResults.length > 0 && !selectedRecipient && (
                <div style={{ marginTop: '8px', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                  {transferResults.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setSelectedRecipient(u);
                        setTransferSearchQuery(u.phone);
                      }}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        background: '#f8fafc',
                        border: 'none',
                        borderBottom: '1px solid #e2e8f0',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>
                          {u.phone}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          {u.fullName}
                        </div>
                      </div>
                      <span style={{ fontSize: '11px', fontWeight: 800, color: '#0284c7' }}>
                        {lang === 'am' ? 'ምረጥ' : 'Select'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {!isSearchingTransfer && !hasNonPhoneInput && parsedPhoneQuery.isValidPhoneQuery && transferResults.length === 0 && !selectedRecipient && (
                <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: 600, marginTop: '8px' }}>
                  {lang === 'am' ? 'በዚህ ስልክ ቁጥር የተመዘገበ ተጫዋች አልተገኘም።' : 'No registered player found with that phone number.'}
                </div>
              )}

              {selectedRecipient && (
                <div
                  style={{
                    marginTop: '8px',
                    padding: '10px 12px',
                    borderRadius: '12px',
                    background: '#ecfdf5',
                    border: '1px solid #a7f3d0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 800, color: '#065f46' }}>
                      ✓ {selectedRecipient.phone}
                    </div>
                    <div style={{ fontSize: '11px', color: '#047857' }}>{selectedRecipient.fullName}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRecipient(null);
                      setTransferSearchQuery('');
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#065f46',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {lang === 'am' ? 'ቀይር' : 'Change'}
                  </button>
                </div>
              )}
            </div>

            <form onSubmit={handleConfirmTransfer} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                  {lang === 'am' ? '2. የሚላከው መጠን (ETB)' : '2. Amount to Transfer (ETB)'}
                </label>
                <input
                  type="number"
                  min="10"
                  max="1000"
                  step="1"
                  value={transferAmount}
                  onChange={(e) => setTransferAmount(e.target.value)}
                  placeholder="10 - 1000"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '12px',
                    border: '1px solid #cbd5e1',
                    fontSize: '15px',
                    fontWeight: 700,
                    color: '#0f172a',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={!selectedRecipient || isTransferring || !transferAmount || Number(transferAmount) < 10}
                style={{
                  width: '100%',
                  padding: '12px',
                  borderRadius: '14px',
                  border: 'none',
                  background: (!selectedRecipient || isTransferring || !transferAmount || Number(transferAmount) < 10)
                    ? '#cbd5e1'
                    : 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                  color: '#ffffff',
                  fontSize: '14px',
                  fontWeight: 900,
                  cursor: (!selectedRecipient || isTransferring || !transferAmount || Number(transferAmount) < 10)
                    ? 'not-allowed'
                    : 'pointer'
                }}
              >
                {isTransferring
                  ? (lang === 'am' ? 'በመላክ ላይ...' : 'Transferring...')
                  : (lang === 'am' ? 'ማስተላለፍን አረጋግጥ' : 'Confirm Transfer')}
              </button>
            </form>
          </div>
        )}

        {/* PAGE 3: INVITE FRIENDS TAB (Existing Referral Suite UI untouched) */}
        {activeRewardTab === 'invite' && (
        <>
        {/* 2. Top Hero Card: Warm Creamy Lemon Background with 3D Treasure Chest */}
        <div
          style={{
            background: 'linear-gradient(135deg, #fefce8 0%, #fef08a 60%, #fde047 100%)',
            border: '1.5px solid #facc15',
            borderRadius: '24px',
            padding: '18px 16px',
            position: 'relative',
            overflow: 'hidden',
            boxShadow: '0 8px 24px rgba(234, 179, 8, 0.18)'
          }}
        >
          {/* Top Tag: TELEGRAM VIRAL REWARDS */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: '#ffffff',
              border: '1px solid #ca8a04',
              borderRadius: '999px',
              padding: '3px 12px',
              fontSize: '10.5px',
              fontWeight: '800',
              color: '#854d0e',
              letterSpacing: '0.8px',
              textTransform: 'uppercase',
              marginBottom: '10px',
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)'
            }}
          >
            <i className="fa-solid fa-users"></i>
            <span>TELEGRAM VIRAL REWARDS</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            {/* Left Texts */}
            <div style={{ flex: 1, zIndex: 2 }}>
              <h1
                style={{
                  fontSize: '22px',
                  fontWeight: '900',
                  color: '#0f172a',
                  margin: '0 0 6px 0',
                  lineHeight: '1.2',
                  letterSpacing: '-0.3px'
                }}
              >
                {lang === 'am' ? 'ጓደኞችን ይጋብዙና ' : 'Invite Friends & '}
                <span style={{ color: '#16a34a' }}>{lang === 'am' ? `${referralBonusRate}% ቦነስ ያግኙ!` : `Earn ${referralBonusRate}% Bonus!`}</span>
              </h1>

              <p style={{ fontSize: '12px', color: '#475569', margin: 0, lineHeight: '1.4', fontWeight: '500' }}>
                {lang === 'am'
                  ? `የሚጋብዙት ሰው ለመጀመሪያ ጊዜ ካስገባው ገንዘብ ${referralBonusRate}% የአንድ ጊዜ ቦነስ ያግኙ! ቦነሱ ለቢንጎ ጨዋታ የሚውል ሲሆን ያሸነፉትን ማውጣት ይችላሉ።`
                  : `Earn a ${referralBonusRate}% bonus on your friend's first deposit! Credited strictly for gameplay — all winnings are 100% withdrawable cash.`}
              </p>
            </div>

            {/* Right: 3D Royal Treasure Chest Graphic */}
            <div
              style={{
                width: '100px',
                height: '100px',
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                filter: 'drop-shadow(0 8px 16px rgba(202, 138, 4, 0.35))'
              }}
            >
              <img
                src="/assets/images/sonic-rewards-chest-coins.png"
                alt="3D ETB Royal Treasure Chest"
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
          </div>
        </div>

        {/* 3. Big Glowing 1-Click Telegram Invite Button */}
        <button
          type="button"
          onClick={handleInviteTelegramFriends}
          style={{
            width: '100%',
            background: 'linear-gradient(135deg, #2AABEE 0%, #229ED9 50%, #0284c7 100%)',
            color: '#ffffff',
            fontSize: '15px',
            fontWeight: '900',
            border: 'none',
            borderRadius: '999px',
            padding: '14px 18px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 8px 25px rgba(34, 158, 217, 0.4)',
            letterSpacing: '0.2px',
            transition: 'all 0.15s ease'
          }}
        >
          {/* Left Telegram Plane Icon in White Circle */}
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              background: '#ffffff',
              color: '#2AABEE',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '17px',
              flexShrink: 0
            }}
          >
            <i className="fa-brands fa-telegram"></i>
          </div>

          {/* Center Text */}
          <span style={{ fontSize: '15.5px', fontWeight: '900' }}>
            👥 {lang === 'am' ? 'ጓደኞችን በቴሌግራም ይጋብዙ' : 'Invite Telegram Friends'}
          </span>

          {/* Right Bonus Pill Badge */}
          <span
            style={{
              background: 'rgba(255, 255, 255, 0.25)',
              color: '#ffffff',
              padding: '3px 10px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: '900',
              flexShrink: 0
            }}
          >
            {referralBonusRate}% BONUS
          </span>
        </button>

        {/* 4. Exact "YOUR INVITE LINK" Box with Copy Button */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '18px',
            padding: '12px 14px',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.03)'
          }}
        >
          <div
            style={{
              fontSize: '10.5px',
              fontWeight: '800',
              color: '#64748b',
              letterSpacing: '0.8px',
              textTransform: 'uppercase',
              marginBottom: '8px',
              textAlign: 'left'
            }}
          >
            {lang === 'am' ? 'የእርስዎ የግብዣ ሊንክ' : 'YOUR INVITE LINK'}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '4px 6px 4px 12px',
              gap: '8px'
            }}
          >
            <i className="fa-solid fa-link" style={{ color: '#0284c7', fontSize: '13px' }}></i>
            <span
              style={{
                flex: 1,
                fontSize: '12px',
                color: '#0f172a',
                fontWeight: '600',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                textAlign: 'left',
                fontFamily: 'monospace'
              }}
            >
              {referralLink}
            </span>

            <button
              type="button"
              onClick={handleCopyLink}
              style={{
                background: copiedLink ? '#22c55e' : '#facc15',
                color: '#0f172a',
                border: 'none',
                borderRadius: '10px',
                padding: '8px 16px',
                fontSize: '12.5px',
                fontWeight: '900',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                flexShrink: 0,
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.05)'
              }}
            >
              <i className={`fa-solid ${copiedLink ? 'fa-check' : 'fa-copy'}`}></i>
              <span>{copiedLink ? (lang === 'am' ? 'ተቀድቷል' : 'Copied') : (lang === 'am' ? 'ቅዳ' : 'Copy')}</span>
            </button>
          </div>
        </div>

        {/* 5. Bonus Policy Cards (10% 1st Deposit Bonus & Gameplay Wallet rules) */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          {/* Card 1: 10% 1st Deposit Bonus */}
          <div
            style={{
              background: '#ffffff',
              border: '1.5px solid #e2e8f0',
              borderRadius: '20px',
              padding: '16px 12px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.03)'
            }}
          >
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                background: '#ecfdf5',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#16a34a',
                fontSize: '18px',
                marginBottom: '2px'
              }}
            >
              <i className="fa-solid fa-coins"></i>
            </div>

            <strong style={{ fontSize: '13px', color: '#0f172a', fontWeight: '800' }}>
              {lang === 'am' ? '1ኛ ተቀማጭ ቦነስ' : '1st Deposit Bonus'}
            </strong>

            <div style={{ fontSize: '22px', fontWeight: '900', color: '#16a34a', letterSpacing: '-0.3px' }}>
              {referralBonusRate}% BONUS
            </div>

            <span style={{ fontSize: '11px', color: '#64748b' }}>
              {lang === 'am' ? 'ከተጋባዡ 1ኛ ገቢ ብቻ' : "1-Time on friend's 1st deposit"}
            </span>

            <span style={{ fontSize: '10px', color: '#059669', background: '#ecfdf5', padding: '2px 8px', borderRadius: '999px', fontWeight: '700' }}>
              {lang === 'am' ? 'የአንድ ጊዜ ቦነስ' : '1-Time Reward'}
            </span>
          </div>

          {/* Card 2: Gameplay Only Rule (Withdrawable Winnings) */}
          <div
            style={{
              background: 'linear-gradient(180deg, #fefce8 0%, #fef9c3 100%)',
              border: '1.5px solid #facc15',
              borderRadius: '20px',
              padding: '16px 12px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px',
              position: 'relative',
              overflow: 'hidden',
              boxShadow: '0 4px 12px rgba(234, 179, 8, 0.15)'
            }}
          >
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #facc15 0%, #eab308 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#713f12',
                fontSize: '18px',
                marginBottom: '2px',
                boxShadow: '0 2px 8px rgba(234, 179, 8, 0.35)'
              }}
            >
              <i className="fa-solid fa-gamepad"></i>
            </div>

            <strong style={{ fontSize: '13px', color: '#713f12', fontWeight: '800' }}>
              {lang === 'am' ? 'ጨዋታ ብቻ' : 'Game Play Only'}
            </strong>

            <div style={{ fontSize: '20px', fontWeight: '900', color: '#ca8a04', letterSpacing: '-0.3px' }}>
              PLAY & WIN
            </div>

            <span style={{ fontSize: '11px', color: '#854d0e', fontWeight: '600' }}>
              {lang === 'am' ? 'ለቢንጎ ጨዋታ የሚውል' : 'Used directly to play'}
            </span>

            <span style={{ fontSize: '10px', color: '#854d0e', background: 'rgba(250, 204, 21, 0.3)', padding: '2px 8px', borderRadius: '999px', fontWeight: '700' }}>
              {lang === 'am' ? 'አሸናፊው ይወጣል' : 'Winnings 100% Cash'}
            </span>
          </div>
        </div>

        {/* 6. Analytics KPI Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          {/* Friends Invited */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '12px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.02)'
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: '#fef9c3',
                color: '#ca8a04',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '16px',
                flexShrink: 0
              }}
            >
              <i className="fa-solid fa-users"></i>
            </div>
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: '18px', fontWeight: '900', color: '#0f172a' }}>
                {totalInvited}
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>
                {lang === 'am' ? 'የተጋበዙ ጓደኞች' : 'Friends Invited'}
              </div>
            </div>
          </div>

          {/* Bonus Earned */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '12px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.02)'
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: '#ecfdf5',
                color: '#16a34a',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '16px',
                flexShrink: 0
              }}
            >
              <i className="fa-solid fa-gift"></i>
            </div>
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: '18px', fontWeight: '900', color: '#16a34a' }}>
                {totalEarned.toFixed(2)} ETB
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>
                {lang === 'am' ? 'የተገኘ የጨዋታ ቦነስ' : 'Game Bonus Earned'}
              </div>
            </div>
          </div>
        </div>

        {/* 7. Client Specified Rule Strip */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            fontSize: '11.5px',
            color: '#475569',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.02)',
            textAlign: 'center',
            lineHeight: '1.4'
          }}
        >
          <span style={{ color: '#16a34a', fontSize: '14px' }}>
            <i className="fa-solid fa-circle-info"></i>
          </span>
          <span>
            {lang === 'am'
              ? 'ቦነሱ ለጨዋታ መጫወቻ የሚውል ሲሆን (ወዲያውኑ አይወጣም)፣ በጨዋታ ያሸነፉትን ግን 100% ሙሉ በሙሉ ማውጣት ይችላሉ!'
              : `Referral bonus (${referralBonusRate}%) is strictly for gameplay and cannot be withdrawn directly. All winnings from playing are 100% withdrawable cash!`}
          </span>
        </div>

        {/* 8. Live Referred Friends List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 2px'
            }}
          >
            <span style={{ fontSize: '12px', fontWeight: '800', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
              {lang === 'am' ? `የተጋበዙ ጓደኞች (${friendsList.length})` : `Referred Friends (${friendsList.length})`}
            </span>
            {loading && (
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                <i className="fa-solid fa-spinner fa-spin"></i>
              </span>
            )}
          </div>

          {friendsList.length === 0 ? (
            <div
              style={{
                background: '#ffffff',
                border: '1.5px dashed #cbd5e1',
                borderRadius: '16px',
                padding: '24px 16px',
                textAlign: 'center',
                color: '#64748b'
              }}
            >
              <div style={{ fontSize: '28px', marginBottom: '8px' }}>🎁</div>
              <div style={{ fontSize: '13px', fontWeight: '800', color: '#1e293b', marginBottom: '4px' }}>
                {lang === 'am' ? 'እስካሁን ምንም ጓደኛ አልተጋበዘም' : 'No Friends Invited Yet'}
              </div>
              <div style={{ fontSize: '11.5px', color: '#64748b', maxWidth: '280px', margin: '0 auto' }}>
                {lang === 'am'
                  ? `የእርስዎን ሊንክ ለጓደኞችዎ ያጋሩ፤ ለመጀመሪያ ጊዜ ሲያስገቡ ${referralBonusRate}% ቦነስ ያግኙ!`
                  : `Share your invite link above. When friends register and make their first deposit, you instantly receive ${referralBonusRate}% in your game bonus!`}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {friendsList.map((friend) => (
                <div
                  key={friend.id}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '14px',
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.02)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '50%',
                        background: '#f1f5f9',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '18px',
                        flexShrink: 0
                      }}
                    >
                      {friend.avatar || '👤'}
                    </div>
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontSize: '13px', fontWeight: '800', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {friend.name}
                        {friend.isPremium && (
                          <span style={{ fontSize: '11px', color: '#ca8a04' }}>★</span>
                        )}
                      </div>
                      <div style={{ fontSize: '11px', color: '#94a3b8' }}>
                        {new Date(friend.joinedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </div>
                    </div>
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    {friend.status === 'paid' ? (
                      <>
                        <div style={{ fontSize: '13.5px', fontWeight: '900', color: '#16a34a' }}>
                          +{friend.bonusEarned.toFixed(2)} ETB
                        </div>
                        <span style={{ fontSize: '10px', color: '#15803d', background: '#dcfce7', padding: '2px 8px', borderRadius: '999px', fontWeight: '700' }}>
                          {lang === 'am' ? `ተከፍሏል (${referralBonusRate}%)` : `Rewarded (${referralBonusRate}%)`}
                        </span>
                      </>
                    ) : (
                      <>
                        <div style={{ fontSize: '12px', fontWeight: '700', color: '#64748b' }}>
                          {lang === 'am' ? 'ተቀማጭ ይጠበቃል' : 'Waiting 1st Deposit'}
                        </div>
                        <span style={{ fontSize: '10px', color: '#b45309', background: '#fef3c7', padding: '2px 8px', borderRadius: '999px', fontWeight: '700' }}>
                          {lang === 'am' ? `${referralBonusRate}% ቦነስ` : `${referralBonusRate}% Pending`}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
};
