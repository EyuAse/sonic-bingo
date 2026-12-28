import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { User, RegisterPayload, LoginPayload, OtpChallengeResponse, OtpVerificationResult } from '../types/auth';
import { TelegramUser } from '../types/telegram';
import { authService } from '../services/authService';
import { telegramService } from '../services/telegramService';
import { apiClient } from '../services/apiClient';
import { socketService } from '../services/socketService';
import { useLanguage } from './LanguageContext';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isInsideTelegram: boolean;
  telegramUser: TelegramUser | null;
  isFirstTimeTelegramUser: boolean;
  dismissFirstTimeModal: () => void;
  concurrentSessionNotice: { reason: string; message: string } | null;
  dismissConcurrentSessionNotice: () => void;
  suspensionNotice: { reason: string } | null;
  dismissSuspensionNotice: () => void;
  checkSuspensionStatus: () => Promise<boolean>;
  reclaimSessionOnThisDevice: () => Promise<void>;
  sendOtp: (phone: string) => Promise<OtpChallengeResponse>;
  verifyOtp: (phone: string, code: string) => OtpVerificationResult;
  register: (payload: RegisterPayload) => Promise<User>;
  login: (payload: LoginPayload) => Promise<User>;
  loginWithPhone: (phone: string, pin: string) => Promise<User>;
  loginWithTelegram: (tgUser?: TelegramUser, customPhone?: string, referralCode?: string) => Promise<{ user: User; isNewUser: boolean }>;
  loginOrRegisterWithPhone?: (phone: string, fullName?: string, referralCode?: string) => Promise<{ user: User; isNewUser: boolean }>;
  logout: () => void;
  resetPin: (phone: string, otpCode: string, newPin: string) => Promise<boolean>;
  updateProfile: (data: Partial<User>) => Promise<User | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { lang } = useLanguage();
  const clearExplicitLogoutFlags = (tgId?: number | string | null) => {
    if (typeof window === 'undefined') return;
    localStorage.removeItem('sonic_explicit_logout');
    if (tgId !== undefined && tgId !== null && String(tgId).trim() !== '') {
      localStorage.removeItem(`sonic_explicit_logout_${tgId}`);
    }
  };

  const [user, setUser] = useState<User | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const stored = localStorage.getItem('sonic_user');
      if (!stored) return null;
      const parsed = JSON.parse(stored);
      if (!parsed || !parsed.id) return null;

      // Inside Telegram Mini App: isolate multi-account changes, never discard cached session on stale logout flag
      const tgUser = (window as any)?.Telegram?.WebApp?.initDataUnsafe?.user;
      if (tgUser && tgUser.id && parsed.telegramId) {
        if (String(parsed.telegramId) !== String(tgUser.id)) {
          return null; // Different Telegram account on same phone
        }
        return parsed;
      }

      // Check explicit logout only for plain web sessions
      if (parsed.telegramId && localStorage.getItem(`sonic_explicit_logout_${parsed.telegramId}`) === 'true') {
        return null;
      }
      if (localStorage.getItem('sonic_explicit_logout') === 'true') {
        return null;
      }

      return parsed;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const stored = localStorage.getItem('sonic_user');
      if (!stored) return null;
      const parsed = JSON.parse(stored);
      const tgUser = (window as any)?.Telegram?.WebApp?.initDataUnsafe?.user;
      if (tgUser && tgUser.id && parsed?.telegramId) {
        if (String(parsed.telegramId) !== String(tgUser.id)) {
          return null;
        }
        return localStorage.getItem('sonic_auth_token');
      }
      if (parsed?.telegramId && localStorage.getItem(`sonic_explicit_logout_${parsed.telegramId}`) === 'true') {
        return null;
      }
      if (localStorage.getItem('sonic_explicit_logout') === 'true') {
        return null;
      }
      return localStorage.getItem('sonic_auth_token');
    } catch {
      return null;
    }
  });

  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const stored = localStorage.getItem('sonic_user');
      const storedToken = localStorage.getItem('sonic_auth_token');
      if (stored && storedToken) {
        const parsed = JSON.parse(stored);
        const tgUser = (window as any)?.Telegram?.WebApp?.initDataUnsafe?.user;
        if (tgUser && tgUser.id && parsed?.telegramId) {
          if (String(parsed.telegramId) !== String(tgUser.id)) {
            return true;
          }
          return false; // Valid Telegram session exists — instant frame-1 auth
        }
        if (parsed?.telegramId && localStorage.getItem(`sonic_explicit_logout_${parsed.telegramId}`) === 'true') {
          return true;
        }
        if (localStorage.getItem('sonic_explicit_logout') === 'true') {
          return true;
        }
        return false; // Valid cached session exists — instant frame-1 auth
      }
    } catch {}
    return true;
  });
  const [isInsideTelegram, setIsInsideTelegram] = useState<boolean>(false);
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);
  const [isFirstTimeTelegramUser, setIsFirstTimeTelegramUser] = useState<boolean>(false);
  const [concurrentSessionNotice, setConcurrentSessionNotice] = useState<{ reason: string; message: string } | null>(null);
  const [suspensionNotice, setSuspensionNotice] = useState<{ reason: string } | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const stored = localStorage.getItem('sonic_user');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.status === 'suspended') {
          return { reason: parsed.suspendReason || 'Account suspended by compliance.' };
        }
      }
    } catch {}
    return null;
  });

  const dismissConcurrentSessionNotice = () => {
    setConcurrentSessionNotice(null);
  };

  const dismissSuspensionNotice = () => {
    setSuspensionNotice(null);
  };

  const checkSuspensionStatus = async (): Promise<boolean> => {
    try {
      const storedToken = localStorage.getItem('sonic_auth_token');
      const storedUser = localStorage.getItem('sonic_user');
      let targetUserId: string | undefined = user?.id || (user as any)?.telegramId;

      if (!targetUserId && storedUser) {
        try {
          const parsed = JSON.parse(storedUser);
          targetUserId = parsed?.id || parsed?.telegramId;
        } catch {}
      }

      // 1. Direct unblocked status check from DB
      const statusRes = await apiClient.auth.checkStatus(targetUserId);
      if (statusRes && statusRes.success) {
        if (statusRes.isSuspended || statusRes.status === 'suspended') {
          const reason = statusRes.suspendReason || 'Account suspended by compliance.';
          setSuspensionNotice({ reason });
          setUser(prev => prev ? { ...prev, status: 'suspended', suspendReason: reason } : null);
          return false;
        } else {
          // Account is ACTIVE!
          setSuspensionNotice(null);
          setUser(prev => {
            if (!prev) return null;
            const updated = { ...prev, status: 'active' as const, suspendReason: undefined };
            try {
              localStorage.setItem('sonic_user', JSON.stringify(updated));
            } catch {}
            return updated;
          });
          return true;
        }
      }

      // 2. Fallback check via /auth/me if status endpoint is unavailable
      if (storedToken) {
        const meRes = await apiClient.auth.getMe();
        if (meRes && meRes.user) {
          if (meRes.user.status === 'suspended') {
            const reason = meRes.user.suspendReason || 'Account suspended by compliance.';
            setSuspensionNotice({ reason });
            setUser(prev => prev ? { ...prev, status: 'suspended', suspendReason: reason } : null);
            return false;
          } else {
            setSuspensionNotice(null);
            setUser(prev => {
              if (!prev) return null;
              const updated = { ...prev, status: 'active' as const, suspendReason: undefined };
              try {
                localStorage.setItem('sonic_user', JSON.stringify(updated));
              } catch {}
              return updated;
            });
            return true;
          }
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('ACCOUNT_SUSPENDED')) {
        return false;
      }
      console.warn('Silent suspension re-check notice:', err);
    }
    return false;
  };

  // Instant re-verification on app resume / foreground switch
  useEffect(() => {
    const unsubResume = socketService.onForegroundResume(() => {
      checkSuspensionStatus();
    });
    return () => {
      unsubResume();
    };
  }, []);

  // Real-time Account Suspension & Socket User Binding
  useEffect(() => {
    if (user?.id) {
      socketService.setAuthenticatedUser(user.id, user.fullName);
      socketService.connect();
    }

    const handleSuspended = (data: any) => {
      console.warn('🚫 [AuthContext] Real-time Account Suspension received:', data);
      const reason = data?.reason || 'Account under compliance review';
      setSuspensionNotice({ reason });
      setUser(prev => {
        if (!prev) return null;
        const updated = { ...prev, status: 'suspended' as const, suspendReason: reason };
        localStorage.setItem('sonic_user', JSON.stringify(updated));
        return updated;
      });
    };

    const handleActivated = () => {
      console.log('✅ [AuthContext] Account Reactivated received');
      setSuspensionNotice(null);
      setUser(prev => {
        if (!prev) return null;
        const updated = { ...prev, status: 'active' as const, suspendReason: undefined };
        localStorage.setItem('sonic_user', JSON.stringify(updated));
        return updated;
      });
    };

    const unsubGeneric = socketService.on('user_account_suspended', handleSuspended);
    const unsubActivated = socketService.on('user_account_activated', handleActivated);
    const unsubStatusChanged = socketService.on('user_account_status_changed', (data: any) => {
      const isMatch = (data?.userId && user?.id && String(data.userId) === String(user.id)) ||
                      (data?.telegramId && user?.telegramId && String(data.telegramId) === String(user.telegramId)) ||
                      (data?.userId && user?.telegramId && String(data.userId) === String(user.telegramId)) ||
                      (data?.phone && user?.phone && String(data.phone) === String(user.phone));
      if (isMatch) {
        if (data.status === 'suspended') {
          handleSuspended(data);
        } else if (data.status === 'active') {
          handleActivated();
        }
      }
    });

    const unsubDirect = user?.id ? socketService.on(`user_${user.id}_suspended`, (data: any) => {
      if (data?.suspended === false) {
        handleActivated();
      } else {
        handleSuspended(data);
      }
    }) : null;

    const unsubDirectTg = user?.telegramId ? socketService.on(`user_${user.telegramId}_suspended`, (data: any) => {
      if (data?.suspended === false) {
        handleActivated();
      } else {
        handleSuspended(data);
      }
    }) : null;

    const unsubDirectPhone = user?.phone ? socketService.on(`user_${user.phone}_suspended`, (data: any) => {
      if (data?.suspended === false) {
        handleActivated();
      } else {
        handleSuspended(data);
      }
    }) : null;

    return () => {
      unsubGeneric();
      unsubActivated();
      unsubStatusChanged();
      if (unsubDirect) unsubDirect();
      if (unsubDirectTg) unsubDirectTg();
      if (unsubDirectPhone) unsubDirectPhone();
    };
  }, [user?.id, user?.telegramId, user?.fullName]);

  const reclaimSessionOnThisDevice = async () => {
    setConcurrentSessionNotice(null);
    const tgUser = telegramUser || telegramService.getTelegramUser();
    if (tgUser && tgUser.id) {
      localStorage.removeItem(`sonic_explicit_logout_${tgUser.id}`);
      localStorage.removeItem('sonic_explicit_logout');
      try {
        await loginWithTelegram(tgUser);
      } catch (e) {
        console.warn('Reclaim session via Telegram failed:', e);
        if (typeof window !== 'undefined') {
          window.location.reload();
        }
      }
    } else {
      localStorage.removeItem('sonic_explicit_logout');
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    }
  };

  // Listen for Single-Device Enforcement events: if account logged in on another device, terminate session here
  useEffect(() => {
    const unsub = socketService.onSessionTerminated((data) => {
      console.warn('⚠️ [AuthContext] Single Active Device Policy triggered: logged in elsewhere:', data);
      socketService.terminateSession();
      setConcurrentSessionNotice(data);
      authService.clearSession();
      localStorage.removeItem('sonic_auth_token');
      localStorage.removeItem('sonic_user');
      localStorage.removeItem('sonic_live_balance');
      localStorage.removeItem('sonic_live_bonus');
      const tgId = telegramUser?.id || telegramService.getTelegramUser()?.id;
      if (tgId) {
        localStorage.setItem(`sonic_explicit_logout_${tgId}`, 'true');
      }
      localStorage.setItem('sonic_explicit_logout', 'true');
      setUser(null);
      setToken(null);
    });

    return () => {
      unsub();
    };
  }, [telegramUser]);

  // Initialize Telegram WebApp, Purge Legacy Test Data & Auto-Authenticate with Neon DB
  useEffect(() => {
    const initAuth = async () => {
      try {
        // Purge all legacy storage keys from previous client apps
    if (typeof window !== 'undefined') {
      try {
        Object.keys(localStorage).forEach(k => {
          if (k.startsWith('lomi_') || k.startsWith('betika_') || k.startsWith('lb_')) {
            localStorage.removeItem(k);
          }
        });
      } catch {}
    }
    // Legacy storage keys
        if (typeof window !== 'undefined') {
          const legacyKeys = [
            'betika_user_balance',
            'betika_user_bonus',
            'lb_admin_users',
            'lb_admin_transactions',
            'sonic_registered_users',
            'sonic_registered_users_v2',
            'sonic_registered_users_v3',
            'sonic_registered_users_v4'
          ];
          legacyKeys.forEach(k => localStorage.removeItem(k));
        }

        // 1. Initialize Telegram WebApp SDK & resiliently await Telegram User
        telegramService.initWebApp();
        const startParam = telegramService.getStartParam();
        if (startParam && typeof window !== 'undefined') {
          sessionStorage.setItem('sonic_pending_referral', startParam);
        }

        const tgUser = await telegramService.waitForTelegramUser(800);

        // Check if phone or tg_id is passed via query params from bot launcher
        let phoneFromUrl: string | undefined = undefined;
        let tgIdFromUrl: number | undefined = undefined;
        if (typeof window !== 'undefined') {
          const urlParams = new URLSearchParams(window.location.search);
          const p = urlParams.get('phone');
          if (p) phoneFromUrl = p;
          const tid = urlParams.get('tg_id');
          if (tid && !isNaN(Number(tid))) tgIdFromUrl = Number(tid);
        }

        const effectiveTgUser = tgUser || (tgIdFromUrl ? {
          id: tgIdFromUrl,
          first_name: 'Telegram Player',
          username: undefined
        } : null);

        const isTg = telegramService.isTelegram() || !!effectiveTgUser;
        setIsInsideTelegram(isTg);
        if (effectiveTgUser) setTelegramUser(effectiveTgUser);

        // 2. Multi-Account Isolation: If inside Telegram, clear previous user's cached data if account switched
        if (effectiveTgUser && effectiveTgUser.id) {
          const storedUserJson = localStorage.getItem('sonic_user');
          if (storedUserJson) {
            try {
              const parsed = JSON.parse(storedUserJson);
              if (parsed.telegramId && String(parsed.telegramId) !== String(effectiveTgUser.id)) {
                // Switched to a different Telegram account on the same phone!
                localStorage.removeItem('sonic_auth_token');
                localStorage.removeItem('sonic_user');
                localStorage.removeItem('sonic_live_balance');
                localStorage.removeItem('sonic_live_bonus');
              }
            } catch {}
          }
        }

        // Auto-authenticate on Telegram Mini App launch (clears any stale explicit-logout flags so returning users enter directly)
        if (effectiveTgUser || phoneFromUrl) {
          clearExplicitLogoutFlags(effectiveTgUser?.id);
          const pendingRef = (typeof window !== 'undefined' ? sessionStorage.getItem('sonic_pending_referral') : null) || startParam || undefined;
          let apiResult: any = null;
          let lastAuthErr: any = null;

          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              apiResult = await apiClient.auth.loginWithTelegram(effectiveTgUser || undefined, phoneFromUrl, pendingRef);
              break;
            } catch (err) {
              lastAuthErr = err;
              if (attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, 500));
              }
            }
          }

          if (apiResult) {
            const rawPhone = apiResult.user.phone || phoneFromUrl || '';
            const isRealServerPhone =
              rawPhone &&
              rawPhone.length >= 9 &&
              !rawPhone.startsWith('+25198888') &&
              rawPhone !== '0911234567';

            const mappedUser: User = {
              id: apiResult.user.id,
              publicId: apiResult.user.publicId,
              telegramId: apiResult.user.telegramId || effectiveTgUser?.id,
              telegramUsername: apiResult.user.telegramUsername || effectiveTgUser?.username,
              fullName: apiResult.user.fullName || effectiveTgUser?.first_name || (rawPhone ? `Player ${rawPhone.slice(-4)}` : 'Sonic Player'),
              phone: isRealServerPhone ? rawPhone : '',
              nationalPhone: isRealServerPhone ? `0${rawPhone.slice(-9)}` : '',
              formattedPhone: isRealServerPhone ? rawPhone : '',
              carrier: isRealServerPhone ? (apiResult.user.carrier || 'ethiotelecom') : undefined,
              isPhoneVerified: !!isRealServerPhone,
              role: apiResult.user.role || 'player',
              status: (apiResult.user.status as any) || 'active',
              suspendReason: apiResult.user.suspendReason || undefined,
              referralCode: apiResult.user.referralCode,
              attachedAccounts: apiResult.user.attachedAccounts || [],
              pin: '1234',
              createdAt: apiResult.user.createdAt || new Date().toISOString(),
              lastLogin: new Date().toISOString()
            };

            // Enforce or clear suspension state authoritatively from DB
            if (apiResult.user.status === 'suspended') {
              const reason = apiResult.user.suspendReason || 'Account suspended by compliance.';
              setSuspensionNotice({ reason });
              mappedUser.status = 'suspended';
              mappedUser.suspendReason = reason;
            } else {
              setSuspensionNotice(null);
              mappedUser.status = 'active';
              mappedUser.suspendReason = undefined;
            }

            setUser(mappedUser);
            setToken(apiResult.token);
            setIsFirstTimeTelegramUser(!!apiResult.isNewUser);
            localStorage.setItem('sonic_user', JSON.stringify(mappedUser));
            localStorage.setItem('sonic_auth_token', apiResult.token);
            if (apiResult.wallet) {
              localStorage.setItem('sonic_live_balance', apiResult.wallet.balance.toFixed(2));
              localStorage.setItem('sonic_live_bonus', apiResult.wallet.bonus.toFixed(2));
              window.dispatchEvent(new CustomEvent('lb_wallet_updated', { detail: apiResult.wallet }));
            }
            return;
          }

          console.warn('⚠️ Server auth check notice:', lastAuthErr?.message || lastAuthErr);
          // Fall back to existing cached session on any network/server glitch so existing user is never kicked to sign-up
          const cachedUser = localStorage.getItem('sonic_user');
          const cachedToken = localStorage.getItem('sonic_auth_token');
          if (cachedUser && cachedToken) {
            try {
              const parsed = JSON.parse(cachedUser);
              if (parsed && parsed.id) {
                setUser(parsed);
                setToken(cachedToken);
                return; // Silently use cached session — user sees their real balance & game
              }
            } catch {}
          }
        }

        // 3. Fallback to existing verified session (Web browser)
        const isWebExplicitLogout =
          typeof window !== 'undefined' && localStorage.getItem('sonic_explicit_logout') === 'true';

        if (!isWebExplicitLogout && !isTg) {
          const storedToken = localStorage.getItem('sonic_auth_token');
          if (storedToken) {
            try {
              const meRes = await apiClient.auth.getMe();
              const u = meRes.user;
              const isRealWebPhone =
                u.phone &&
                u.phone.length >= 9 &&
                !u.phone.startsWith('+25198888') &&
                u.phone !== '0911234567';

              const mappedUser: User = {
                id: u.id,
                publicId: u.publicId,
                telegramId: u.telegramId,
                telegramUsername: u.telegramUsername,
                fullName: u.fullName,
                phone: isRealWebPhone ? u.phone : '',
                nationalPhone: isRealWebPhone ? `0${u.phone.slice(-9)}` : '',
                formattedPhone: isRealWebPhone ? u.phone : '',
                carrier: isRealWebPhone ? (u.carrier || 'ethiotelecom') : undefined,
                isPhoneVerified: !!isRealWebPhone,
                role: u.role || 'player',
                status: (u.status as any) || 'active',
                suspendReason: u.suspendReason || undefined,
                referralCode: u.referralCode,
                attachedAccounts: u.attachedAccounts || [],
                pin: '1234',
                createdAt: u.createdAt || new Date().toISOString(),
                lastLogin: new Date().toISOString()
              };

              if (u.status === 'suspended') {
                const reason = u.suspendReason || 'Account suspended by compliance.';
                setSuspensionNotice({ reason });
                mappedUser.status = 'suspended';
                mappedUser.suspendReason = reason;
              } else {
                setSuspensionNotice(null);
                mappedUser.status = 'active';
                mappedUser.suspendReason = undefined;
              }

              setUser(mappedUser);
              setToken(storedToken);
              if (meRes.wallet) {
                localStorage.setItem('sonic_live_balance', meRes.wallet.balance.toFixed(2));
                localStorage.setItem('sonic_live_bonus', meRes.wallet.bonus.toFixed(2));
              }
              return;
            } catch {
              // Token expired
            }
          }
        }
      } catch (err) {
        console.error('Error initializing Telegram WebApp auth:', err);
      } finally {
        setIsLoading(false);
      }
    };

    initAuth();
  }, []);

  const dismissFirstTimeModal = () => {
    setIsFirstTimeTelegramUser(false);
  };

  const sendOtp = async (phone: string): Promise<OtpChallengeResponse> => {
    return await authService.requestOtp(phone, lang as 'en' | 'am');
  };

  const verifyOtp = (phone: string, code: string): OtpVerificationResult => {
    return authService.verifyOtp(phone, code);
  };

  const register = async (payload: RegisterPayload): Promise<User> => {
    setIsLoading(true);
    try {
      try {
        const apiRes = await apiClient.auth.register({
          phone: payload.phone,
          pin: payload.pin,
          fullName: payload.fullName,
          referralCode: payload.referralCode || (typeof window !== 'undefined' ? sessionStorage.getItem('sonic_pending_referral') || undefined : undefined)
        });
        clearExplicitLogoutFlags(apiRes.user?.telegramId);
        const u = apiRes.user;
        const mappedUser: User = {
          id: u.id,
          phone: u.phone || payload.phone,
          nationalPhone: payload.phone,
          formattedPhone: payload.phone,
          carrier: 'ethiotelecom',
          fullName: u.fullName,
          isPhoneVerified: true,
          role: u.role || 'player',
          referralCode: u.referralCode,
          pin: payload.pin,
          createdAt: u.createdAt || new Date().toISOString(),
          lastLogin: new Date().toISOString()
        };
        setUser(mappedUser);
        setToken(apiRes.token);
        if (apiRes.wallet) {
          localStorage.setItem('sonic_live_balance', apiRes.wallet.balance.toFixed(2));
          localStorage.setItem('sonic_live_bonus', apiRes.wallet.bonus.toFixed(2));
          window.dispatchEvent(new CustomEvent('lb_wallet_updated', { detail: apiRes.wallet }));
        }
        return mappedUser;
      } catch (backendErr) {
        console.warn('Backend register notice, using local service:', backendErr);
        const result = await authService.register(payload);
        clearExplicitLogoutFlags(result.user?.telegramId);
        setUser(result.user);
        setToken(result.token);
        return result.user;
      }
    } finally {
      setIsLoading(false);
    }
  };

  const login = async (payload: LoginPayload): Promise<User> => {
    setIsLoading(true);
    try {
      const apiResult = await apiClient.auth.loginWithPin(payload.phone, payload.pin);
      clearExplicitLogoutFlags(apiResult.user?.telegramId);
      const u = apiResult.user;
      const mappedUser: User = {
        id: u.id,
        publicId: u.publicId,
        telegramId: u.telegramId,
        telegramUsername: u.telegramUsername,
        fullName: u.fullName,
        phone: u.phone || payload.phone,
        nationalPhone: payload.phone,
        formattedPhone: payload.phone,
        carrier: 'ethiotelecom',
        isPhoneVerified: true,
        role: u.role || 'player',
        pin: payload.pin,
        createdAt: new Date().toISOString(),
        lastLogin: new Date().toISOString()
      };
      setUser(mappedUser);
      setToken(apiResult.token);
      localStorage.setItem('sonic_user', JSON.stringify(mappedUser));
      localStorage.setItem('sonic_auth_token', apiResult.token);
      return mappedUser;
    } catch {
      const result = await authService.login(payload);
      localStorage.removeItem('sonic_explicit_logout');
      setUser(result.user);
      setToken(result.token);
      return result.user;
    } finally {
      setIsLoading(false);
    }
  };

  const loginWithTelegram = async (
    customTgUser?: TelegramUser,
    customPhone?: string,
    referralCode?: string
  ): Promise<{ user: User; isNewUser: boolean }> => {
    let tgUser = customTgUser || telegramUser || telegramService.getTelegramUser();
    if (!tgUser && typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const urlTgId = urlParams.get('tg_id');
      if (urlTgId && !isNaN(Number(urlTgId))) {
        tgUser = {
          id: Number(urlTgId),
          first_name: urlParams.get('first_name') || urlParams.get('name') || 'Telegram Player',
          username: urlParams.get('username') || undefined
        };
      }
    }

    if (!tgUser && !customPhone) {
      throw new Error(
        lang === 'am'
          ? 'እባክዎ ስልክ ቁጥርዎን ያስገቡ።'
          : 'Please enter your phone number to continue.'
      );
    }

    setIsLoading(true);
    try {
      const refCode = referralCode || (typeof window !== 'undefined' ? sessionStorage.getItem('sonic_pending_referral') || undefined : undefined);
      const apiResult = await apiClient.auth.loginWithTelegram(tgUser || undefined, customPhone, refCode);
      clearExplicitLogoutFlags(apiResult.user?.telegramId || tgUser?.id);

      const rawPhone = customPhone || apiResult.user.phone || '';
      const isRealPhoneProvided = !!rawPhone && rawPhone.length >= 9;
      const finalPhone = isRealPhoneProvided ? rawPhone : '';

      const mappedUser: User = {
        id: apiResult.user.id,
        publicId: apiResult.user.publicId,
        telegramId: apiResult.user.telegramId || tgUser?.id,
        telegramUsername: apiResult.user.telegramUsername || tgUser?.username,
        fullName: apiResult.user.fullName || (tgUser ? `${tgUser.first_name || ''} ${tgUser.last_name || ''}`.trim() : (finalPhone ? `Player ${finalPhone.slice(-4)}` : 'Sonic Player')),
        phone: finalPhone,
        nationalPhone: finalPhone ? `0${finalPhone.slice(-9)}` : '',
        formattedPhone: finalPhone,
        carrier: finalPhone ? (apiResult.user.carrier || 'ethiotelecom') : undefined,
        isPhoneVerified: !!finalPhone,
        role: apiResult.user.role || 'player',
        referralCode: apiResult.user.referralCode,
        attachedAccounts: apiResult.user.attachedAccounts || [],
        pin: '1234',
        createdAt: apiResult.user.createdAt || new Date().toISOString(),
        lastLogin: new Date().toISOString()
      };

      setUser(mappedUser);
      setToken(apiResult.token);
      localStorage.setItem('sonic_user', JSON.stringify(mappedUser));
      localStorage.setItem('sonic_auth_token', apiResult.token);
      if (apiResult.wallet) {
        localStorage.setItem('sonic_live_balance', apiResult.wallet.balance.toFixed(2));
        localStorage.setItem('sonic_live_bonus', apiResult.wallet.bonus.toFixed(2));
        window.dispatchEvent(new CustomEvent('lb_wallet_updated', { detail: apiResult.wallet }));
      }

      telegramService.triggerHaptic('success');
      return { user: mappedUser, isNewUser: apiResult.isNewUser };
    } catch (err: any) {
      console.error('❌ [Login Error]:', err);
      const msg = err?.message || '';
      // Show simple, user-friendly messages — no technical jargon
      if (msg.includes('Too many')) {
        throw new Error(
          lang === 'am'
            ? '⏳ በጣም ብዙ ሙከራዎች። እባክዎ ከ2 ደቂቃ በኋላ እንደገና ይሞክሩ።'
            : '⏳ Too many attempts. Please wait 2 minutes and try again.'
        );
      }
      throw new Error(
        lang === 'am'
          ? (err?.message || '⚠️ ግንኙነት አልተሳካም። እባክዎ እንደገና ይሞክሩ።')
          : (err?.message || '⚠️ Connection failed. Please try again.')
      );
    } finally {
      setIsLoading(false);
    }
  };

  const loginOrRegisterWithPhone = async (
    phone: string,
    _fullName?: string,
    referralCode?: string
  ): Promise<{ user: User; isNewUser: boolean }> => {
    return loginWithTelegram(undefined, phone, referralCode);
  };

  const logout = () => {
    authService.clearSession();
    localStorage.removeItem('sonic_auth_token');
    localStorage.removeItem('sonic_user');
    localStorage.removeItem('sonic_live_balance');
    localStorage.removeItem('sonic_live_bonus');
    if (telegramUser?.id) {
      localStorage.setItem(`sonic_explicit_logout_${telegramUser.id}`, 'true');
    }
    localStorage.setItem('sonic_explicit_logout', 'true');
    setUser(null);
    setToken(null);
  };

  const resetPin = async (phone: string, otpCode: string, newPin: string): Promise<boolean> => {
    return await authService.resetPin(phone, otpCode, newPin);
  };

  const updateProfile = async (data: Partial<User>): Promise<User | null> => {
    if (!user) return null;

    try {
      // 1. Send update to Neon DB
      const res = await apiClient.auth.updateProfile({
        phone: data.phone,
        fullName: data.fullName,
        telegramUsername: data.telegramUsername,
        attachedAccounts: data.attachedAccounts
      });

      if (res.success && res.user) {
        const u = res.user;
        const finalPhone = u.phone !== undefined ? u.phone : (data.phone !== undefined ? data.phone : user.phone);
        const updatedUser: User = {
          ...user,
          fullName: u.fullName || data.fullName || user.fullName,
          phone: finalPhone || '',
          nationalPhone: finalPhone ? (finalPhone.startsWith('+251') ? `0${finalPhone.slice(4)}` : (finalPhone.startsWith('0') ? finalPhone : `0${finalPhone}`)) : '',
          formattedPhone: finalPhone || '',
          telegramUsername: u.telegramUsername !== undefined ? u.telegramUsername : (data.telegramUsername || user.telegramUsername),
          attachedAccounts: u.attachedAccounts !== undefined ? u.attachedAccounts : (data.attachedAccounts || user.attachedAccounts || []),
          isPhoneVerified: !!finalPhone
        };
        setUser(updatedUser);
        localStorage.setItem('sonic_user', JSON.stringify(updatedUser));
        if (updatedUser.attachedAccounts) {
          localStorage.setItem('betika_attached_payout_accounts', JSON.stringify(updatedUser.attachedAccounts));
        }
        return updatedUser;
      }
    } catch (err) {
      console.warn('⚠️ Backend updateProfile error, applying optimistic local fallback:', err);
    }

    // Optimistic fallback
    const rawPhone = data.phone !== undefined ? data.phone : user.phone;
    const fallbackUser: User = {
      ...user,
      ...data,
      phone: rawPhone || '',
      nationalPhone: rawPhone ? (rawPhone.startsWith('+251') ? `0${rawPhone.slice(4)}` : (rawPhone.startsWith('0') ? rawPhone : `0${rawPhone}`)) : user.nationalPhone,
      formattedPhone: rawPhone || user.formattedPhone,
      isPhoneVerified: !!rawPhone
    };
    setUser(fallbackUser);
    localStorage.setItem('sonic_user', JSON.stringify(fallbackUser));
    if (fallbackUser.attachedAccounts) {
      localStorage.setItem('betika_attached_payout_accounts', JSON.stringify(fallbackUser.attachedAccounts));
    }
    return fallbackUser;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user,
        isLoading,
        isInsideTelegram,
        telegramUser,
        isFirstTimeTelegramUser,
        dismissFirstTimeModal,
        concurrentSessionNotice,
        dismissConcurrentSessionNotice,
        suspensionNotice,
        dismissSuspensionNotice,
        checkSuspensionStatus,
        reclaimSessionOnThisDevice,
        sendOtp,
        verifyOtp,
        register,
        login,
        loginWithPhone: (phone: string, pin: string) => login({ phone, pin }),
        loginWithTelegram,
        loginOrRegisterWithPhone,
        logout,
        resetPin,
        updateProfile
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
