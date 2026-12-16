import React, { useState, useEffect, useRef } from 'react';
import { useApp } from './context/AppContext.tsx';
import { useAuth } from './context/AuthContext.tsx';
import { useAdmin } from './context/AdminContext.tsx';
import { useWallet } from './context/WalletContext.tsx';
import { BalanceBar } from './components/common/BalanceBar.tsx';
import { LanguageDropdown } from './components/common/LanguageDropdown.tsx';
import { BottomNav } from './components/common/BottomNav.tsx';
import { Toast } from './components/common/Toast.tsx';
import { NewPlayerWelcomeModal } from './components/auth/NewPlayerWelcomeModal.tsx';
import { ConcurrentSessionModal } from './components/auth/ConcurrentSessionModal.tsx';
import { AccountSuspendedModal } from './components/common/AccountSuspendedModal.tsx';
import { MandatoryPhoneVerificationModal } from './components/auth/MandatoryPhoneVerificationModal.tsx';

// Pages
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { SignupPage } from './pages/SignupPage.tsx';
import { GamesPage } from './pages/GamesPage.tsx';
import { WalletPage } from './pages/WalletPage.tsx';
import { DepositPage } from './pages/DepositPage.tsx';
import { WithdrawPage } from './pages/WithdrawPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { BingoPage } from './pages/BingoPage.tsx';
import { KenoPage } from './pages/KenoPage.tsx';
import { MultiHot5Page } from './pages/MultiHot5Page.tsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.tsx';

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  chunkKey: string
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    const reloadFlag = `sonic_lazy_reload_${chunkKey}`;
    try {
      const mod = await factory();
      if (typeof window !== 'undefined') sessionStorage.removeItem(reloadFlag);
      return mod;
    } catch (err) {
      if (typeof window !== 'undefined' && !sessionStorage.getItem(reloadFlag)) {
        sessionStorage.setItem(reloadFlag, '1');
        window.location.reload();
      }
      throw err;
    }
  });
}

const AviatorPage = lazyWithRetry(() => import('./pages/AviatorPage.tsx'), 'aviator');
import { AffiliatePage } from './pages/AffiliatePage.tsx';
import { telegramService } from './services/telegramService.ts';
import { AccountInfoPage } from './pages/AccountInfoPage.tsx';
import { HelpCenterPage } from './pages/HelpCenterPage.tsx';
import { AboutSonicPage } from './pages/AboutSonicPage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { AgentPortalPage } from './pages/AgentPortalPage.tsx';
import { WithdrawalsAdminPage } from './pages/WithdrawalsAdminPage.tsx';
import { AffiliateRegisterPage } from './pages/AffiliateRegisterPage.tsx';
import './styles/affiliate-register.css';
import { AffiliatePortalPage } from './pages/AffiliatePortalPage.tsx';
import './styles/affiliate-portal.css';
import { apiClient } from './services/apiClient.ts';
import { AppSplashScreen } from './components/common/AppSplashScreen.tsx';

export const App: React.FC = () => {
  const { currentPage, switchPage } = useApp();
  const { user, isAuthenticated, isLoading, isFirstTimeTelegramUser, dismissFirstTimeModal, concurrentSessionNotice } = useAuth();
  const { addUser, registerBonus } = useAdmin();
  const { addBonus } = useWallet();

  // Seamless routing: If user is authenticated in Telegram, jump straight into games!
  useEffect(() => {
    if (isAuthenticated && (currentPage === 'landing' || currentPage === 'login' || currentPage === 'signup')) {
      const rawHash = typeof window !== 'undefined' ? (window.location.hash || '').toLowerCase() : '';
      const routeHash = rawHash.startsWith('#tgwebappdata') ? '' : rawHash;
      const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search || '') : null;
      const linkTypeParam = (searchParams?.get('link_type') || '').trim().toLowerCase();
      const portalParam = (searchParams?.get('portal') || '').trim().toLowerCase();
      const tgStartParam = ((window as any)?.Telegram?.WebApp?.initDataUnsafe?.start_param || '').trim();
      const refCandidate = (
        searchParams?.get('ref') ||
        searchParams?.get('startapp') ||
        searchParams?.get('tgWebAppStartParam') ||
        tgStartParam ||
        ''
      ).trim();
      const hasAffiliateOrPlayerLinkParam =
        linkTypeParam === 'affiliate' ||
        linkTypeParam === 'referral' ||
        linkTypeParam === 'player' ||
        /^(aff[_-]?|AFF-|ref_)/i.test(refCandidate) ||
        Boolean(searchParams?.get('startapp') || searchParams?.get('tgWebAppStartParam') || searchParams?.get('game'));

      const isAgentRoute = typeof window !== 'undefined' && !hasAffiliateOrPlayerLinkParam && (
        portalParam === 'agent' ||
        routeHash.startsWith('#/agent') ||
        window.location.pathname.toLowerCase().startsWith('/agent') ||
        (!window.location.search && localStorage.getItem('sonic_active_portal') === 'agent' && !rawHash.startsWith('#tgwebappdata'))
      );
      if (isAgentRoute) {
        switchPage('agent');
        return;
      }
      const gameParam = (searchParams?.get('game') || '').trim().toLowerCase();
      if (gameParam === 'keno' || refCandidate.toLowerCase() === 'keno') {
        switchPage('keno');
        return;
      }
      if (gameParam === 'aviator' || refCandidate.toLowerCase() === 'aviator') {
        apiClient.aviator
          .getFeatureFlag()
          .then((res) => {
            if (res?.playable) {
              switchPage('aviator');
            }
          })
          .catch(() => {});
      }
      switchPage('games');
    }
  }, [isAuthenticated, currentPage, switchPage]);

  // Telegram Safety Guard: Never trap Telegram players on the Admin PIN Modal
  useEffect(() => {
    const isTg = typeof window !== 'undefined' && (
      window.location.search.includes('tg_id') ||
      window.location.search.includes('tgWebAppData') ||
      (window.location.hash || '').includes('tgWebAppData') ||
      !!(window as any)?.Telegram?.WebApp?.initData
    );

    if (isTg && currentPage === 'admin') {
      switchPage('games');
    }
  }, [currentPage, switchPage]);

  // Evict to landing page immediately if concurrent session alert is triggered or unauthenticated on protected page
  useEffect(() => {
    if (concurrentSessionNotice && currentPage !== 'landing' && currentPage !== 'login') {
      switchPage('landing');
    } else if (!isAuthenticated && (currentPage === 'bingo' || currentPage === 'keno' || currentPage === 'aviator' || currentPage === 'multi-hot-5' || currentPage === 'wallet' || currentPage === 'deposit' || currentPage === 'withdraw')) {
      switchPage('landing');
    }
  }, [concurrentSessionNotice, isAuthenticated, currentPage, switchPage]);

  // Handle first-time Telegram registration notification
  useEffect(() => {
    if (isFirstTimeTelegramUser && user) {
      addUser({
        name: user.fullName,
        phone: user.formattedPhone,
        balance: 0,
        bonus: registerBonus,
        referralCount: 0,
        totalDeposited: 0,
        totalWithdrawn: 0,
        status: 'active'
      });
    }
  }, [isFirstTimeTelegramUser, user, addUser, registerBonus]);

  // Standalone Affiliate Referral Capture & Signup-Only Attribution (Zero Auth Edits)
  const sawUnauthenticatedRef = useRef<boolean>(false);
  const visitedLoginPageRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      sawUnauthenticatedRef.current = true;
    }
    if (currentPage === 'login') {
      visitedLoginPageRef.current = true;
    } else if (currentPage === 'signup') {
      visitedLoginPageRef.current = false;
    }
  }, [isLoading, isAuthenticated, currentPage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawParam = (telegramService.getStartParam() || '').trim();
    if (/^(aff[_-]?|AFF-)/i.test(rawParam)) {
      sessionStorage.setItem('sonic_aff_ref', rawParam);
    }
  }, []);

  useEffect(() => {
    if (isLoading || !isAuthenticated || !user?.id) return;
    const pendingAff = typeof window !== 'undefined' ? sessionStorage.getItem('sonic_aff_ref') : null;
    if (!pendingAff) return;

    sessionStorage.removeItem('sonic_aff_ref');

    // Never attribute existing sessions (already signed in on arrival) or existing-account Login flows
    if (visitedLoginPageRef.current || (!sawUnauthenticatedRef.current && !isFirstTimeTelegramUser)) {
      return;
    }

    apiClient.affiliatesPublic.attributePlayer(pendingAff).catch(() => {});
  }, [isLoading, isAuthenticated, user?.id, isFirstTimeTelegramUser]);

  // If on Admin portal route, render full-screen bypassing 480px app-container
  if (currentPage === 'admin') {
    return (
      <div className="admin-fullscreen-root">
        <AdminPage />
        <Toast />
      </div>
    );
  }

  // If on Dedicated Player Withdrawals Admin portal route, render full-screen
  if (currentPage === 'withdrawals') {
    return (
      <div className="admin-fullscreen-root">
        <WithdrawalsAdminPage />
        <Toast />
      </div>
    );
  }

  // If on Public Affiliate Registration Portal, render full-screen bypassing 480px app-container
  if (currentPage === 'affiliate-register') {
    return (
      <>
        <AffiliateRegisterPage />
        <Toast />
      </>
    );
  }

  // If on Affiliate User Portal, render full-screen bypassing 480px app-container
  if (currentPage === 'affiliate-portal') {
    return (
      <>
        <AffiliatePortalPage />
        <Toast />
      </>
    );
  }

  // If on Agent portal route, render full-screen bypassing 480px app-container
  if (currentPage === 'agent') {
    return (
      <div className="agent-fullscreen-root" style={{ backgroundColor: '#f4f6f8', minHeight: '100vh', width: '100%', color: '#0f172a' }}>
        <AgentPortalPage />
        <Toast />
      </div>
    );
  }

  // Phase 2: Show sleek splash screen while initial auth resolves (prevents flash of onboarding)
  if (isLoading && !user) {
    return <AppSplashScreen />;
  }

  const isStandalonePage =
    currentPage === 'landing' ||
    currentPage === 'login' ||
    currentPage === 'signup';

  const isSubpageWithoutHeader =
    currentPage === 'account-info' ||
    currentPage === 'help' ||
    currentPage === 'about';

  const isSubpage =
    isSubpageWithoutHeader ||
    currentPage === 'deposit' ||
    currentPage === 'withdraw';

  const isDedicatedGamePage = currentPage === 'bingo' || currentPage === 'keno' || currentPage === 'aviator' || currentPage === 'multi-hot-5';
  const isDesktop = telegramService.isDesktopPlatform();

  return (
    <div className={`app-container${isDedicatedGamePage ? ' dedicated-game-view' : ''}${currentPage === 'keno' ? ' is-keno-view' : ''}${currentPage === 'aviator' ? ' is-aviator-view' : ''}${isDesktop ? ' is-desktop-platform' : ''}`}>
      {/* Balance Bar for all main game & user views (Hidden on Wallet, Deposit, Withdraw to avoid duplicate balance card) */}
      {!isStandalonePage && !isSubpage && !isDedicatedGamePage && currentPage !== 'wallet' && <BalanceBar />}
      {(currentPage === 'wallet' || currentPage === 'deposit' || currentPage === 'withdraw') && (
        <div className="page-language-selector"><LanguageDropdown /></div>
      )}

      {/* Active Page View */}
      {currentPage === 'landing' && <LandingPage />}
      {currentPage === 'login' && <LoginPage />}
      {currentPage === 'signup' && <SignupPage />}
      {currentPage === 'games' && <GamesPage />}
      {currentPage === 'wallet' && <WalletPage />}
      {currentPage === 'deposit' && <DepositPage />}
      {currentPage === 'withdraw' && <WithdrawPage />}
      {currentPage === 'history' && <HistoryPage />}
      {currentPage === 'profile' && <ProfilePage />}
      {currentPage === 'bingo' && <BingoPage />}
      {currentPage === 'keno' && <KenoPage onBackToLobby={() => switchPage('games')} />}
      {currentPage === 'multi-hot-5' && (
        <ErrorBoundary componentName="MultiHot5Page">
          <MultiHot5Page />
        </ErrorBoundary>
      )}
      {currentPage === 'aviator' && (
        <ErrorBoundary componentName="AviatorPage">
          <React.Suspense
            fallback={
              <div
                style={{
                  minHeight: '100dvh',
                  background: '#000000',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 14,
                  fontWeight: 600
                }}
              >
                Loading Aviator...
              </div>
            }
          >
            <AviatorPage onBackToLobby={() => switchPage('games')} />
          </React.Suspense>
        </ErrorBoundary>
      )}
      {currentPage === 'affiliate' && <AffiliatePage />}
      {currentPage === 'account-info' && <AccountInfoPage />}
      {currentPage === 'help' && <HelpCenterPage />}
      {currentPage === 'about' && <AboutSonicPage />}

      {/* Bottom Navigation */}
      {!isStandalonePage && !isDedicatedGamePage && <BottomNav />}

      {/* Phase 1: First-time registration celebration modal */}
      <NewPlayerWelcomeModal
        isOpen={isFirstTimeTelegramUser}
        user={user}
        bonusAmount={registerBonus}
        onClose={dismissFirstTimeModal}
      />

      {/* Single-device enforcement notice */}
      <ConcurrentSessionModal />

      {/* Phase 1: Mandatory Phone Verification Gate */}
      <MandatoryPhoneVerificationModal />

      {/* Real-time Account Suspension Notice */}
      <AccountSuspendedModal />

      {/* Global Toast */}
      <Toast />
    </div>
  );
};
