import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useWallet } from '../context/WalletContext.tsx';
import { socketService } from '../services/socketService.ts';
import { apiClient } from '../services/apiClient.ts';
import {
  AVIATOR_LOGO_ANIM,
  AVIATOR_WORD_IMG,
  AVIATOR_PARTNERS_SVG,
  AVIATOR_OFFICIAL_SVG,
  AVIATOR_PLANE_BODY_SRC,
  AVIATOR_PLANE_SRC,
  AVIATOR_SND_BG_B64,
  AVIATOR_SND_CR_B64
} from '../assets/aviatorAssets.ts';
import {
  AviatorMenuDrawer,
  AviatorModalRouter,
  AVATAR_OPTIONS,
  type AviatorModalType
} from '../components/aviator/AviatorModals.tsx';
import '../styles/aviator.css';

interface AviatorPageProps {
  onBackToLobby: () => void;
}

type Phase = 'waiting' | 'flying' | 'crashed';
type SlotStatus = 'idle' | 'queued' | 'placed';
type TabType = 'all' | 'prev' | 'top';
type TopMetric = 'x' | 'win' | 'rounds';
type TopPeriod = 'day' | 'month' | 'year';

interface SlotState {
  st: SlotStatus;
  amt: number;
  bet: number;
  mode: 'Bet' | 'Auto';
  ap: boolean;
  ac: boolean;
  acv: number;
  acvInput: string;
  amtInput: string;
}

interface FeedRow {
  id: string;
  av: [string, string];
  nm: string;
  bet: number;
  x: number;
  win: number;
  isMine?: boolean;
}

const fmt = (n: number) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const multCls = (m: number) => (m >= 10 ? 'k' : m >= 2 ? 'p' : 'b');

const makeSlot = (amt: number): SlotState => ({
  st: 'idle',
  amt,
  bet: amt,
  mode: 'Bet',
  ap: false,
  ac: false,
  acv: 2.0,
  acvInput: '2.00x',
  amtInput: fmt(amt)
});

function b64ToUint8(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}

export const AviatorPage: React.FC<AviatorPageProps> = ({ onBackToLobby }) => {
  const { user, token } = useAuth();
  const { balance, bonus, refreshBalance } = useWallet();
  // Aviator plays strictly with Real Cash balance (signup bonus is reserved for Bingo)
  const cashBalance = Number((balance || 0).toFixed(2));

  const [phase, setPhase] = useState<Phase>('waiting');
  const [mult, setMult] = useState<number>(1.0);
  const [crashPoint, setCrashPoint] = useState<number>(1.0);
  const [isConnecting, setIsConnecting] = useState<boolean>(true);
  const barFillRef = useRef<HTMLElement | null>(null);
  const multNumRef = useRef<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [showHistModal, setShowHistModal] = useState<boolean>(false);
  const [panel2Collapsed, setPanel2Collapsed] = useState<boolean>(false);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [chatNoticeOpen, setChatNoticeOpen] = useState<boolean>(false);
  const [serverSeedHash, setServerSeedHash] = useState<string>('');
  const [clientSeed, setClientSeed] = useState<string>('sonic-aviator-public');

  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [allBets, setAllBets] = useState<FeedRow[]>([]);
  const [prevBets, setPrevBets] = useState<FeedRow[]>([]);
  const [prevRoundMeta, setPrevRoundMeta] = useState<{ roundNumber: number | null; crashPoint: number | null }>({
    roundNumber: null,
    crashPoint: null
  });
  const [prevLoading, setPrevLoading] = useState<boolean>(false);
  const [totalBetsCount, setTotalBetsCount] = useState<number>(0);
  const [prevTotalBetsCount, setPrevTotalBetsCount] = useState<number>(0);
  const [totalWin, setTotalWin] = useState<number>(0);
  const [prevTotalWin, setPrevTotalWin] = useState<number>(0);

  const [tab, setTab] = useState<TabType>('all');
  const [topM, setTopM] = useState<TopMetric>('x');
  const [topP, setTopP] = useState<TopPeriod>('day');
  const [topRows, setTopRows] = useState<any[]>([]);
  const [topLoading, setTopLoading] = useState<boolean>(false);
  const [topError, setTopError] = useState<string>('');

  const [slots, setSlots] = useState<[SlotState, SlotState]>([makeSlot(12), makeSlot(8)]);
  const slotsRef = useRef<[SlotState, SlotState]>(slots);
  slotsRef.current = slots;

  const [toastMsg, setToastMsg] = useState<string>('');
  const [muted, setMuted] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [musicEnabled, setMusicEnabled] = useState<boolean>(true);
  const [animEnabled, setAnimEnabled] = useState<boolean>(true);
  const [activeModal, setActiveModal] = useState<AviatorModalType>(null);
  const [aviatorLimits, setAviatorLimits] = useState<{ minBet: number; maxBet: number }>({
    minBet: 1,
    maxBet: 500
  });
  const [userAvatar, setUserAvatar] = useState<[string, string]>(() => {
    try {
      const saved = localStorage.getItem('aviator_user_avatar');
      if (saved) return JSON.parse(saved);
    } catch {}
    return AVATAR_OPTIONS[9];
  });
  const mutedRef = useRef<boolean>(false);
  mutedRef.current = muted;
  const soundEnabledRef = useRef<boolean>(true);
  soundEnabledRef.current = soundEnabled;
  const musicEnabledRef = useRef<boolean>(true);
  musicEnabledRef.current = musicEnabled;
  const animEnabledRef = useRef<boolean>(true);
  animEnabledRef.current = animEnabled;

  const phaseRef = useRef<Phase>('waiting');
  phaseRef.current = phase;
  const multRef = useRef<number>(1.0);
  multRef.current = mult;
  const waitEndsAtRef = useRef<number>(performance.now() + 6000);
  const waitDurationRef = useRef<number>(6000);
  const flyStartPerfRef = useRef<number>(performance.now());
  const flyAwayStartRef = useRef<number>(0);
  const lastFlightPosRef = useRef<{ x: number; y: number; angle: number }>({ x: 104, y: 180, angle: -0.22 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pbRef = useRef<HTMLImageElement | null>(null);
  const ppRef = useRef<HTMLImageElement | null>(null);

  // Audio refs
  const acRef = useRef<AudioContext | null>(null);
  const bgBufRef = useRef<AudioBuffer | null>(null);
  const crBufRef = useRef<AudioBuffer | null>(null);
  const bgSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const bgGainRef = useRef<GainNode | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(''), 2600);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Telegram native BackButton support
  useEffect(() => {
    const tg = (window as any).Telegram?.WebApp;
    try {
      tg?.BackButton?.onClick?.(onBackToLobby);
      tg?.BackButton?.show?.();
    } catch {}
    return () => {
      try {
        tg?.BackButton?.offClick?.(onBackToLobby);
        tg?.BackButton?.hide?.();
      } catch {}
    };
  }, [onBackToLobby]);

  // Audio init & helpers
  const initAudio = useCallback(() => {
    if (acRef.current) {
      acRef.current.resume?.().catch(() => {});
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ac = new AudioCtx();
      acRef.current = ac;
      ac.resume?.().catch(() => {});
      if (AVIATOR_SND_BG_B64) {
        ac.decodeAudioData(b64ToUint8(AVIATOR_SND_BG_B64), (buf) => {
          bgBufRef.current = buf;
        }, () => {});
      }
      if (AVIATOR_SND_CR_B64) {
        ac.decodeAudioData(b64ToUint8(AVIATOR_SND_CR_B64), (buf) => {
          crBufRef.current = buf;
        }, () => {});
      }
    } catch {
      acRef.current = null;
    }
  }, []);

  const startBgAudio = useCallback(() => {
    const ac = acRef.current;
    const buf = bgBufRef.current;
    if (!ac || !buf || bgSrcRef.current) return;
    try {
      const gain = ac.createGain();
      gain.gain.value = mutedRef.current || !musicEnabledRef.current ? 0 : 0.55;
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(gain).connect(ac.destination);
      src.start(0);
      bgSrcRef.current = src;
      bgGainRef.current = gain;
    } catch {}
  }, []);

  const stopBgAudio = useCallback(() => {
    const ac = acRef.current;
    const src = bgSrcRef.current;
    const gain = bgGainRef.current;
    bgSrcRef.current = null;
    if (!ac || !src || !gain) return;
    try {
      gain.gain.setTargetAtTime(0, ac.currentTime, 0.08);
      src.stop(ac.currentTime + 0.4);
    } catch {}
  }, []);

  const playSeg = useCallback((idx: 0 | 2) => {
    if (mutedRef.current || !soundEnabledRef.current) return;
    const ac = acRef.current;
    const buf = crBufRef.current;
    const SEG: Record<number, [number, number]> = { 0: [2.02, 2.63], 2: [9.0, 1.75] };
    if (!ac || !buf || !SEG[idx]) return;
    try {
      const [o, d] = SEG[idx];
      const src = ac.createBufferSource();
      const gain = ac.createGain();
      const t = ac.currentTime;
      src.buffer = buf;
      gain.gain.setValueAtTime(0.9, t);
      gain.gain.setValueAtTime(0.9, t + d - 0.12);
      gain.gain.linearRampToValueAtTime(0, t + d);
      src.connect(gain).connect(ac.destination);
      src.start(t, o, d);
    } catch {}
  }, []);

  useEffect(() => {
    const onInteract = () => initAudio();
    window.addEventListener('pointerdown', onInteract, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onInteract);
      stopBgAudio();
    };
  }, [initAudio, stopBgAudio]);

  // Load plane sprites
  useEffect(() => {
    const pb = new Image();
    pb.src = AVIATOR_PLANE_BODY_SRC;
    pbRef.current = pb;
    const pp = new Image();
    pp.src = AVIATOR_PLANE_SRC;
    ppRef.current = pp;
  }, []);

  // Place bet helper (talks to server)
  const submitPlaceBet = useCallback((idx: 0 | 1, amt: number, ac: boolean, acv: number) => {
    const socket = socketService.getSocket();
    if (!socket) {
      showToast('Connecting to Aviator server...');
      return;
    }
    socket.emit(
      'aviator:bet_place',
      {
        token,
        userId: user?.id,
        slotIndex: idx,
        betAmount: amt,
        autoCashout: ac ? acv : null
      },
      (res: any) => {
        if (res?.success) {
          setSlots((prev) => {
            const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
            next[idx] = { ...next[idx], st: 'placed', bet: amt };
            return next;
          });
          refreshBalance();
        } else {
          setSlots((prev) => {
            const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
            next[idx] = { ...next[idx], st: 'idle', ap: false };
            return next;
          });
          showToast(res?.error || 'Failed to place bet');
        }
      }
    );
  }, [token, user?.id, refreshBalance, showToast]);

  // Submit queued or auto-play bets when a new waiting round begins
  const handleWaitingStart = useCallback(() => {
    const cur = slotsRef.current;
    ([0, 1] as const).forEach((idx) => {
      const s = cur[idx];
      if (s.st === 'queued') {
        submitPlaceBet(idx, s.bet, s.ac, s.acv);
      } else if (s.st === 'idle' && s.ap) {
        submitPlaceBet(idx, s.amt, s.ac, s.acv);
      }
    });
  }, [submitPlaceBet]);

  // Socket.IO lifecycle
  useEffect(() => {
    const socket = socketService.getSocket();
    if (!socket) return;

    const applyState = (state: any) => {
      if (!state) return;
      setIsConnecting(false);
      const p: Phase = state.phase || 'waiting';
      setPhase(p);
      setMult(Number(state.multiplier || 1));
      if (state.crashPoint) setCrashPoint(Number(state.crashPoint));
      if (state.serverSeedHash) setServerSeedHash(String(state.serverSeedHash));
      if (state.clientSeed) setClientSeed(String(state.clientSeed));
      if (Array.isArray(state.history)) {
        setHistory(state.history.map((h: any) => Number(h.crashPoint ?? h)));
      }
      if (typeof state.waitRemainingMs === 'number') {
        waitDurationRef.current = state.waitDurationMs || 6000;
        waitEndsAtRef.current = performance.now() + state.waitRemainingMs;
      }
      if (p === 'flying' && typeof state.elapsedMs === 'number') {
        flyStartPerfRef.current = performance.now() - Math.max(0, state.elapsedMs);
      }
      if (Array.isArray(state.allBets)) setAllBets(state.allBets);
      if (Array.isArray(state.prevBets)) setPrevBets(state.prevBets);
      if (typeof state.totalBetsCount === 'number') setTotalBetsCount(state.totalBetsCount);
      if (typeof state.prevTotalBetsCount === 'number') setPrevTotalBetsCount(state.prevTotalBetsCount);
      if (typeof state.totalWin === 'number') setTotalWin(state.totalWin);
      if (typeof state.prevTotalWin === 'number') setPrevTotalWin(state.prevTotalWin);
      if (typeof state.onlineCount === 'number') setOnlineCount(state.onlineCount);

      if (Array.isArray(state.myBets)) {
        setSlots((prev) => {
          const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
          ([0, 1] as const).forEach((idx) => {
            const active = state.myBets.find((b: any) => b.slotIndex === idx && b.status === 'active');
            if (active) {
              next[idx] = { ...next[idx], st: 'placed', bet: Number(active.betAmount) };
            } else if (next[idx].st === 'placed') {
              next[idx] = { ...next[idx], st: 'idle' };
            }
          });
          return next;
        });
      }

      if (p === 'flying') {
        if (phaseRef.current !== 'flying' && typeof state.elapsedMs !== 'number') {
          flyStartPerfRef.current = performance.now();
        }
        startBgAudio();
      } else {
        stopBgAudio();
      }

      if (p === 'waiting') {
        handleWaitingStart();
      }
    };

    const onTick = (data: { multiplier: number; elapsedMs?: number }) => {
      setIsConnecting(false);
      if (typeof data.elapsedMs === 'number') {
        flyStartPerfRef.current = performance.now() - Math.max(0, data.elapsedMs);
      } else if (phaseRef.current !== 'flying') {
        flyStartPerfRef.current = performance.now();
      }
      setPhase('flying');
      setMult(Number(data.multiplier || 1));
    };

    const onCrash = (data: { crashPoint: number; history?: any[] }) => {
      flyAwayStartRef.current = performance.now();
      setPhase('crashed');
      setCrashPoint(Number(data.crashPoint || 1));
      setMult(Number(data.crashPoint || 1));
      stopBgAudio();
      playSeg(0);
      if (Array.isArray(data.history)) {
        setHistory(data.history.map((h: any) => Number(h.crashPoint ?? h)));
      }
      setSlots((prev) => {
        const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
        ([0, 1] as const).forEach((idx) => {
          if (next[idx].st === 'placed') next[idx] = { ...next[idx], st: 'idle' };
        });
        return next;
      });
    };

    const onBetsUpdate = (data: any) => {
      if (Array.isArray(data.allBets)) setAllBets(data.allBets);
      if (Array.isArray(data.prevBets)) setPrevBets(data.prevBets);
      if (typeof data.totalBetsCount === 'number') setTotalBetsCount(data.totalBetsCount);
      if (typeof data.prevTotalBetsCount === 'number') setPrevTotalBetsCount(data.prevTotalBetsCount);
      if (typeof data.totalWin === 'number') setTotalWin(data.totalWin);
      if (typeof data.prevTotalWin === 'number') setPrevTotalWin(data.prevTotalWin);
      if (typeof data.onlineCount === 'number') setOnlineCount(data.onlineCount);
    };

    const onPlayerCashout = (data: { slotIndex: 0 | 1; multiplier: number; payout: number }) => {
      playSeg(2);
      setSlots((prev) => {
        const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
        next[data.slotIndex] = { ...next[data.slotIndex], st: 'idle' };
        return next;
      });
      showToast(`You have cashed out! +${fmt(data.payout)} ETB`);
      refreshBalance();
    };

    const joinRoom = () => {
      socket.emit('aviator:join', { token, userId: user?.id }, (ack: any) => {
        if (ack?.state) applyState(ack.state);
      });
    };

    joinRoom();

    apiClient.aviator
      .getState()
      .then((res) => {
        if (res?.success && res.state) applyState(res.state);
      })
      .catch(() => {});
    apiClient.aviator
      .getFeatureFlag()
      .then((res) => {
        if (res?.success) {
          setAviatorLimits({
            minBet: Number(res.minBet ?? 1),
            maxBet: Number(res.maxBet ?? 500)
          });
        }
      })
      .catch(() => {});
    const connectFallbackTimer = setTimeout(() => setIsConnecting(false), 3500);

    socket.on('connect', joinRoom);
    socket.on('aviator:state', applyState);
    socket.on('aviator:tick', onTick);
    socket.on('aviator:crash', onCrash);
    socket.on('aviator:bets_update', onBetsUpdate);
    socket.on('aviator:player_cashed_out', onPlayerCashout);

    return () => {
      clearTimeout(connectFallbackTimer);
      socket.emit('aviator:leave');
      socket.off('connect', joinRoom);
      socket.off('aviator:state', applyState);
      socket.off('aviator:tick', onTick);
      socket.off('aviator:crash', onCrash);
      socket.off('aviator:bets_update', onBetsUpdate);
      socket.off('aviator:player_cashed_out', onPlayerCashout);
    };
  }, [token, user?.id, startBgAudio, stopBgAudio, playSeg, showToast, refreshBalance, handleWaitingStart]);

  // Load Previous Round real bets when switching to Previous tab
  useEffect(() => {
    if (tab !== 'prev') return;
    let active = true;
    setPrevLoading(true);
    apiClient.aviator
      .getPreviousBets()
      .then((res) => {
        if (!active || !res?.success) return;
        setPrevBets(Array.isArray(res.bets) ? res.bets : []);
        setPrevTotalBetsCount(Number(res.totalBetsCount || 0));
        setPrevTotalWin(Number(res.totalWin || 0));
        setPrevRoundMeta({
          roundNumber: res.roundNumber ?? null,
          crashPoint: res.crashPoint ?? null
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setPrevLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  // Load Top Bets when Top tab or filters change
  useEffect(() => {
    if (tab !== 'top') return;
    let active = true;
    setTopLoading(true);
    setTopError('');
    apiClient.aviator
      .getTopBets(topM, topP)
      .then((res) => {
        if (!active) return;
        if (res?.success && Array.isArray(res.rows)) {
          setTopRows(res.rows);
        } else {
          setTopRows([]);
        }
      })
      .catch((err: any) => {
        if (!active) return;
        setTopRows([]);
        setTopError(err?.message || 'Failed to load leaderboard');
      })
      .finally(() => {
        if (active) setTopLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, topM, topP]);

  // Canvas animation loop (60fps plane propeller, bezier curve & waiting bar)
  useEffect(() => {
    let rafId = 0;
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const r = cv.getBoundingClientRect();
      const d = window.devicePixelRatio || 1;
      cv.width = r.width * d;
      cv.height = r.height * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const drawPlane = (x: number, y: number, angle: number, w: number) => {
      const k = w / 150;
      const h = 74 * k;
      const cx = 138 * k;
      const cy = 36 * k;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.translate(-cx, -cy);
      if (pbRef.current?.complete) ctx.drawImage(pbRef.current, 0, 0, w, h);
      if (ppRef.current?.complete) {
        const q = 0.3 + 0.7 * Math.abs(Math.sin(performance.now() / 40));
        ctx.translate(cx, cy);
        ctx.scale(1, q);
        ctx.translate(-cx, -cy);
        ctx.drawImage(ppRef.current, 0, 0, w, h);
      }
      ctx.restore();
    };

    const renderFrame = (now: number) => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      ctx.clearRect(0, 0, w, h);

      const curPhase = phaseRef.current;
      const curMult = multRef.current;

      if (curPhase === 'waiting') {
        const left = Math.max(0, waitEndsAtRef.current - now);
        if (barFillRef.current) {
          barFillRef.current.style.width = `${Math.max(0, (left / waitDurationRef.current) * 100)}%`;
        }
        if (animEnabledRef.current) {
          lastFlightPosRef.current = { x: 104, y: h - 34, angle: -0.1 };
          drawPlane(104, h - 34, -0.1, 104);
        }
      } else if (curPhase === 'flying') {
        const flightElapsed = Math.max(0, (now - flyStartPerfRef.current) / 1000);
        const interpMult = Math.max(curMult, Math.exp(0.108 * flightElapsed) + 0.06 * flightElapsed);
        if (multNumRef.current) {
          multNumRef.current.textContent = `${interpMult.toFixed(2)}x`;
          multNumRef.current.style.color =
            interpMult >= 10 ? '#c017b4' : interpMult >= 2 ? '#913ef8' : '#fff';
        }
        if (animEnabledRef.current) {
          const t = now / 1000;
          const climbProgress = Math.min(1, Math.max((interpMult - 1) / 2.2, flightElapsed / 5.5));
          const easeClimb = 1 - Math.pow(1 - climbProgress, 2.2);

          const oscBlend = Math.min(1, Math.max(0, (climbProgress - 0.55) / 0.45));
          const oscX = oscBlend * (Math.sin(t * 1.35) * 10 + Math.cos(t * 0.75) * 4);
          const oscY = oscBlend * (Math.sin(t * 2.1) * 15 + Math.sin(t * 1.05) * 4);
          const angle = -0.22 + oscBlend * Math.cos(t * 2.1) * 0.055;

          const baseX = Math.min(82 + easeClimb * (w - 148), w - 58);
          const baseY = Math.max(54, h - 26 - Math.pow(climbProgress, 0.85) * (h - 98));
          const px = Math.min(w - 32, Math.max(60, baseX + oscX));
          const py = Math.min(h - 24, Math.max(40, baseY + oscY));

          lastFlightPosRef.current = { x: px, y: py, angle };

          const speedOffset = (now * 0.045) % 44;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
          for (let x = w - 20 - speedOffset; x > 18; x -= 44) {
            ctx.beginPath();
            ctx.arc(x, h - 7, 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = 'rgba(100, 190, 255, 0.55)';
          for (let y = 18 + (speedOffset % 36); y < h - 16; y += 36) {
            ctx.beginPath();
            ctx.arc(9, y, 1.5, 0, Math.PI * 2);
            ctx.fill();
          }

          const tailX = px - 14;
          const tailY = py + 8;
          ctx.beginPath();
          ctx.moveTo(0, h);
          ctx.quadraticCurveTo(tailX * 0.58, h - 4, tailX, tailY);
          ctx.lineTo(tailX, h);
          ctx.closePath();
          ctx.fillStyle = 'rgba(208, 7, 30, .35)';
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(0, h);
          ctx.quadraticCurveTo(tailX * 0.58, h - 4, tailX, tailY);
          ctx.strokeStyle = '#e50539';
          ctx.lineWidth = 3;
          ctx.stroke();

          drawPlane(px, py, angle, 92);
        }
      } else if (curPhase === 'crashed' && animEnabledRef.current) {
        const sinceCrash = now - flyAwayStartRef.current;
        if (sinceCrash >= 0 && sinceCrash < 550) {
          const p = Math.min(1, sinceCrash / 520);
          const ease = p * p;
          const start = lastFlightPosRef.current;
          const fx = start.x + ease * (w * 0.75 + 120);
          const fy = start.y - ease * 130;
          drawPlane(fx, fy, start.angle - ease * 0.14, 92);
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  // Panel Actions
  const handleMainButton = (idx: 0 | 1) => {
    initAudio();
    const s = slots[idx];
    if (s.st === 'queued') {
      setSlots((prev) => {
        const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
        next[idx] = { ...next[idx], st: 'idle', ap: false };
        return next;
      });
      return;
    }
    if (s.st === 'placed' && phase === 'waiting') {
      const socket = socketService.getSocket();
      socket?.emit('aviator:bet_cancel', { token, slotIndex: idx }, (res: any) => {
        if (res?.success) {
          setSlots((prev) => {
            const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
            next[idx] = { ...next[idx], st: 'idle', ap: false };
            return next;
          });
          refreshBalance();
        } else {
          showToast(res?.error || 'Could not cancel bet');
        }
      });
      return;
    }
    if (s.st === 'placed' && phase === 'flying') {
      const socket = socketService.getSocket();
      socket?.emit('aviator:cashout', { token, slotIndex: idx }, (res: any) => {
        if (!res?.success && res?.error) {
          showToast(res.error);
        }
      });
      return;
    }

    if (s.amt < aviatorLimits.minBet || s.amt > aviatorLimits.maxBet) {
      showToast(`Bet must be between ${aviatorLimits.minBet} and ${aviatorLimits.maxBet} ETB`);
      return;
    }
    if (s.amt > cashBalance) {
      showToast(
        (bonus || 0) > 0
          ? `Insufficient cash (${fmt(cashBalance)} ETB). Signup bonus is for Bingo only!`
          : 'Insufficient cash balance'
      );
      return;
    }
    if (phase === 'waiting') {
      submitPlaceBet(idx, s.amt, s.ac, s.acv);
    } else {
      setSlots((prev) => {
        const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
        next[idx] = { ...next[idx], st: 'queued', bet: s.amt };
        return next;
      });
    }
  };

  const updateSlotAmt = (idx: 0 | 1, newAmt: number) => {
    const clamped = Math.min(aviatorLimits.maxBet, Math.max(aviatorLimits.minBet, Number(newAmt.toFixed(2))));
    setSlots((prev) => {
      const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
      next[idx] = { ...next[idx], amt: clamped, amtInput: fmt(clamped) };
      return next;
    });
  };

  const toggleSound = () => {
    initAudio();
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (bgGainRef.current) {
      bgGainRef.current.gain.value = nextMuted || !musicEnabled ? 0 : 0.55;
    }
  };

  const handleToggleSfx = () => {
    initAudio();
    setSoundEnabled((v) => !v);
  };

  const handleToggleMusic = () => {
    initAudio();
    const next = !musicEnabled;
    setMusicEnabled(next);
    if (bgGainRef.current) {
      bgGainRef.current.gain.value = muted || !next ? 0 : 0.55;
    }
  };

  const handleSelectAvatar = (av: [string, string]) => {
    setUserAvatar(av);
    try {
      localStorage.setItem('aviator_user_avatar', JSON.stringify(av));
    } catch {}
  };

  const displayName = user?.telegramUsername || user?.fullName || 'Player';

  const activeFeed = tab === 'prev' ? prevBets : allBets;
  const activeCount = tab === 'prev' ? prevTotalBetsCount : totalBetsCount;
  const activeWin = tab === 'prev' ? prevTotalWin : totalWin;

  return (
    <div className="aviator-page">
      {isConnecting && (
        <div className="av-connecting-overlay">
          <img className="logo-anim" alt="" src={AVIATOR_LOGO_ANIM} style={{ width: 54, height: 54 }} />
          <div className="av-connecting-spin" />
          <div className="av-connecting-txt">Connecting to Aviator...</div>
        </div>
      )}
      <div className="av-app">
        {toastMsg && <div className="av-toast">{toastMsg}</div>}

        {/* Exact Header matching Aviator UI */}
        <header className="av-header">
          <img className="logo-anim" alt="" src={AVIATOR_LOGO_ANIM} />
          <img className="word-img" alt="Aviator" src={AVIATOR_WORD_IMG} />
          <div className="bal">
            <span>{fmt(cashBalance)}</span> <small>ETB</small>
          </div>
          <button
            type="button"
            className="av-ico-btn"
            onClick={() => {
              setChatNoticeOpen((v) => !v);
              setMenuOpen(false);
            }}
            aria-label="Live Round Info"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="#aaa">
              <path d="M4 4h16a2 2 0 012 2v9a2 2 0 01-2 2H9l-5 4v-4a2 2 0 01-2-2V6a2 2 0 012-2z" />
            </svg>
          </button>
          <button
            type="button"
            className="av-ico-btn"
            style={{ marginLeft: 14 }}
            onClick={() => {
              setMenuOpen((v) => !v);
              setChatNoticeOpen(false);
            }}
            aria-label="Game Menu"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="#aaa">
              <rect x="3" y="5" width="18" height="2.4" rx="1" />
              <rect x="3" y="11" width="18" height="2.4" rx="1" />
              <rect x="3" y="17" width="18" height="2.4" rx="1" />
            </svg>
          </button>
        </header>

        {chatNoticeOpen && (
          <div className="ov" style={{ top: 56 }}>
            <div className="oh">
              <span>Provably Fair · Live Round</span>
              <button type="button" className="cl" onClick={() => setChatNoticeOpen(false)}>
                &#10005;
              </button>
            </div>
            <div style={{ fontSize: 12, color: '#bbb', lineHeight: 1.5, wordBreak: 'break-all' }}>
              <div><strong>Online Players:</strong> {onlineCount}</div>
              <div><strong>Client Seed:</strong> {clientSeed}</div>
              <div><strong>Server Seed SHA256:</strong> {serverSeedHash || 'Pending next round...'}</div>
            </div>
          </div>
        )}

        {/* Recent Multipliers Strip */}
        <div className="hist">
          {history.slice(0, 7).map((m, i) => (
            <span key={i} className={multCls(m)}>
              {m.toFixed(2)}x
            </span>
          ))}
          <button
            type="button"
            className="more"
            onClick={() => setShowHistModal((v) => !v)}
            aria-label="Round History"
          >
            •••
          </button>
        </div>

        {/* 40-Round History Popover */}
        {showHistModal && (
          <div className="ov">
            <div className="oh">
              <span>Round History</span>
              <button type="button" className="cl" onClick={() => setShowHistModal(false)}>
                &#10005;
              </button>
            </div>
            <div className="og">
              {history.slice(0, 40).map((m, i) => (
                <span key={i} className={multCls(m)}>
                  {m.toFixed(2)}x
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Flight Canvas Stage */}
        <div className="stage">
          {animEnabled && <div className="rays" />}
          <canvas ref={canvasRef} />

          {phase === 'waiting' && (
            <div className="wait">
              <img className="partners" alt="Official Partners" src={AVIATOR_PARTNERS_SVG} />
              <div className="bar">
                <i ref={barFillRef} style={{ width: '100%' }} />
              </div>
              <img className="official-img" alt="Official Game, Since 2019" src={AVIATOR_OFFICIAL_SVG} />
            </div>
          )}

          {phase !== 'waiting' && (
            <div
              ref={phase === 'flying' ? multNumRef : null}
              className={`mult${phase === 'crashed' ? ' crash' : ''}`}
              style={{
                color:
                  phase === 'crashed'
                    ? '#d0071e'
                    : mult >= 10
                    ? '#c017b4'
                    : mult >= 2
                    ? '#913ef8'
                    : '#fff'
              }}
            >
              {phase === 'crashed' ? (
                <>
                  <div className="av-fa">FLEW AWAY!</div>
                  <div className="av-fx">{crashPoint.toFixed(2)}x</div>
                </>
              ) : (
                `${mult.toFixed(2)}x`
              )}
            </div>
          )}

          <button
            type="button"
            className={`snd${muted ? ' off' : ''}`}
            onClick={toggleSound}
            aria-label="Toggle Sound"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="#cfcfcf">
              <path d="M3 9v6h4l5 4V5L7 9H3z" />
              <path
                className="w"
                d="M15.5 8.5a5 5 0 010 7M18 6a8.5 8.5 0 010 12"
                stroke="#cfcfcf"
                strokeWidth="1.8"
                fill="none"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <div className="users">
            <div className="av">
              <i style={{ background: '#3a3a3a' }} />
              <i style={{ background: '#c9a227' }} />
              <i style={{ background: '#8a8a8a' }} />
            </div>
            <span>{onlineCount}</span>
          </div>
        </div>

        {/* Dual Bet Panels (Slot 0 & Slot 1) */}
        {([0, 1] as const).map((idx) => {
          if (idx === 1 && panel2Collapsed) return null;
          const s = slots[idx];
          const locked = s.st !== 'idle';
          return (
            <div className="panel" key={idx}>
              {idx === 0 && panel2Collapsed && (
                <button
                  type="button"
                  className="min"
                  onClick={() => setPanel2Collapsed(false)}
                  aria-label="Show second bet panel"
                  title="Add second bet panel"
                >
                  +
                </button>
              )}
              {idx === 1 && (
                <button
                  type="button"
                  className="min"
                  onClick={() => setPanel2Collapsed(true)}
                  aria-label="Hide second bet panel"
                  title="Hide second bet panel"
                >
                  <i />
                </button>
              )}
              <div className="tabs">
                <button
                  type="button"
                  className={s.mode === 'Bet' ? 'on' : ''}
                  onClick={() =>
                    setSlots((prev) => {
                      const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                      next[idx] = { ...next[idx], mode: 'Bet' };
                      return next;
                    })
                  }
                >
                  Bet
                </button>
                <button
                  type="button"
                  className={s.mode === 'Auto' ? 'on' : ''}
                  onClick={() =>
                    setSlots((prev) => {
                      const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                      next[idx] = { ...next[idx], mode: 'Auto' };
                      return next;
                    })
                  }
                >
                  Auto
                </button>
              </div>

              <div className="row">
                <div className="ctl" style={{ opacity: locked ? 0.5 : 1 }}>
                  <div className="amt">
                    <button
                      type="button"
                      className="rnd"
                      disabled={locked}
                      onClick={() => updateSlotAmt(idx, s.amt - 1)}
                    >
                      &minus;
                    </button>
                    <input
                      value={s.amtInput}
                      inputMode="decimal"
                      disabled={locked}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setSlots((prev) => {
                          const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                          next[idx] = { ...next[idx], amtInput: raw };
                          return next;
                        });
                      }}
                      onBlur={() => {
                        const v = parseFloat(s.amtInput.replace(/,/g, ''));
                        updateSlotAmt(idx, Number.isNaN(v) ? 10 : v);
                      }}
                    />
                    <button
                      type="button"
                      className="rnd"
                      disabled={locked}
                      onClick={() => updateSlotAmt(idx, s.amt + 1)}
                    >
                      +
                    </button>
                  </div>
                  <div className="q">
                    {[16, 40, 80, 400].map((v) => (
                      <button
                        key={v}
                        type="button"
                        disabled={locked}
                        onClick={() => updateSlotAmt(idx, v)}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>

                {s.st === 'queued' ? (
                  <div className="big" onClick={() => handleMainButton(idx)}>
                    <small>Waiting for next round</small>
                    <span>Cancel</span>
                  </div>
                ) : s.st === 'placed' && phase !== 'flying' ? (
                  <div className="big" onClick={() => handleMainButton(idx)}>
                    <span style={{ fontSize: 28 }}>Cancel</span>
                  </div>
                ) : s.st === 'placed' ? (
                  <div className="big cash" onClick={() => handleMainButton(idx)}>
                    <span>Cash out</span>
                    <b>
                      <span>{fmt(s.bet * mult)}</span> <i>ETB</i>
                    </b>
                  </div>
                ) : (
                  <div className="big bet" onClick={() => handleMainButton(idx)}>
                    <span style={{ fontSize: 30 }}>Bet</span>
                    <b>
                      {fmt(s.amt)} <i>ETB</i>
                    </b>
                  </div>
                )}
              </div>

              {s.mode === 'Auto' && (
                <div className="auto">
                  <label
                    onClick={() =>
                      setSlots((prev) => {
                        const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                        const newAp = !next[idx].ap;
                        next[idx] = { ...next[idx], ap: newAp };
                        return next;
                      })
                    }
                  >
                    Auto Play <i className={`sw${s.ap ? ' on' : ''}`} />
                  </label>
                  <label>
                    <span
                      onClick={() =>
                        setSlots((prev) => {
                          const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                          next[idx] = { ...next[idx], ac: !next[idx].ac };
                          return next;
                        })
                      }
                    >
                      Auto Cash Out
                    </span>
                    <i
                      className={`sw${s.ac ? ' on' : ''}`}
                      onClick={() =>
                        setSlots((prev) => {
                          const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                          next[idx] = { ...next[idx], ac: !next[idx].ac };
                          return next;
                        })
                      }
                    />
                    <input
                      className="acv"
                      value={s.acvInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setSlots((prev) => {
                          const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                          next[idx] = { ...next[idx], acvInput: raw };
                          return next;
                        });
                      }}
                      onBlur={() => {
                        const v = parseFloat(s.acvInput.replace(/[^0-9.]/g, ''));
                        const clamped = Number.isNaN(v) ? 2.0 : Math.max(1.01, Number(v.toFixed(2)));
                        setSlots((prev) => {
                          const next: [SlotState, SlotState] = [{ ...prev[0] }, { ...prev[1] }];
                          next[idx] = { ...next[idx], acv: clamped, acvInput: `${clamped.toFixed(2)}x` };
                          return next;
                        });
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })}

        {/* Live Bets / Previous / Top Feed */}
        <div className="bets">
          <div className="bt">
            {([
              ['all', 'All Bets'],
              ['prev', 'Previous'],
              ['top', 'Top']
            ] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={tab === k ? 'on' : ''}
                onClick={() => setTab(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'top' && (
            <div className="flt">
              {([
                ['x', 'X'],
                ['win', 'Win'],
                ['rounds', 'Rounds']
              ] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={topM === k ? 'on' : ''}
                  onClick={() => setTopM(k)}
                >
                  {label}
                </button>
              ))}
              {([
                ['day', 'Day'],
                ['month', 'Month'],
                ['year', 'Year']
              ] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={topP === k ? 'on' : ''}
                  onClick={() => setTopP(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {tab === 'prev' && prevRoundMeta.roundNumber !== null && (
            <div className="av-prev-meta">
              <span>Round #{prevRoundMeta.roundNumber} Result</span>
              <em className={multCls(prevRoundMeta.crashPoint || 1)}>
                {(prevRoundMeta.crashPoint || 1).toFixed(2)}x
              </em>
            </div>
          )}

          {tab !== 'top' && (
            <div className="sum">
              <div>
                <div className="av">
                  {activeFeed.slice(0, 3).map((b, i) => (
                    <i key={i} style={{ background: b.av[1] }}>
                      {b.av[0]}
                    </i>
                  ))}
                </div>
                <div className="c">
                  {activeCount}/{activeCount} Bets
                </div>
              </div>
              <div className="r2 r">
                <b>{fmt(activeWin)}</b>Total win ETB
              </div>
            </div>
          )}

          {tab === 'top' && topM === 'rounds' ? (
            <div>
              {topLoading ? (
                <div style={{ textAlign: 'center', color: '#888', fontSize: 13, padding: '18px 0' }}>
                  Loading top rounds...
                </div>
              ) : topError ? (
                <div style={{ textAlign: 'center', color: '#e50539', fontSize: 13, padding: '18px 0' }}>
                  {topError}
                </div>
              ) : topRows.length === 0 ? (
                <div style={{ textAlign: 'center', color: '#777', fontSize: 13, padding: '18px 0' }}>
                  No top rounds recorded yet
                </div>
              ) : (
                topRows.map((r, i) => (
                  <div className="r rd" key={i}>
                    <span>
                      Round #{r.round_number} ·{' '}
                      {r.crashed_at ? new Date(r.crashed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                    </span>
                    <em className={multCls(parseFloat(r.crash_point))}>
                      {parseFloat(r.crash_point).toFixed(2)}x
                    </em>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <div className="ch">
                <span>Player</span>
                <span>Bet ETB</span>
                <span>X</span>
                <span>Win ETB</span>
              </div>
              {tab === 'top' ? (
                topLoading ? (
                  <div style={{ textAlign: 'center', color: '#888', fontSize: 13, padding: '18px 0' }}>
                    Loading top wins...
                  </div>
                ) : topError ? (
                  <div style={{ textAlign: 'center', color: '#e50539', fontSize: 13, padding: '18px 0' }}>
                    {topError}
                  </div>
                ) : topRows.length === 0 ? (
                  <div style={{ textAlign: 'center', color: '#777', fontSize: 13, padding: '18px 0' }}>
                    No top wins recorded yet
                  </div>
                ) : (
                  topRows.map((r, i) => {
                    const m = parseFloat(r.cashout_multiplier || 0);
                    const w = parseFloat(r.payout_amount || 0);
                    return (
                      <div className="r wn" key={i}>
                        <i className="a" style={{ background: '#6d3ad0' }}>🙂</i>
                        <span>{r.player_name || 'Player'}</span>
                        <span className="bb">{fmt(parseFloat(r.bet_amount || 0))}</span>
                        <span className="xx">
                          {m > 0 && <em className={multCls(m)}>{m.toFixed(2)}x</em>}
                        </span>
                        <span className="ww">{w > 0 ? fmt(w) : ''}</span>
                      </div>
                    );
                  })
                )
              ) : tab === 'prev' && prevLoading ? (
                <div style={{ textAlign: 'center', color: '#888', fontSize: 13, padding: '18px 0' }}>
                  Loading previous round bets...
                </div>
              ) : activeFeed.length === 0 ? (
                <div style={{ textAlign: 'center', color: '#777', fontSize: 13, padding: '18px 0' }}>
                  {tab === 'prev' ? 'No bets recorded in previous rounds yet' : 'No bets placed in this round yet'}
                </div>
              ) : (
                activeFeed.slice(0, 40).map((b) => (
                  <div className={`r${b.win > 0 ? ' wn' : ''}`} key={b.id}>
                    <i className="a" style={{ background: b.av[1] }}>
                      {b.av[0]}
                    </i>
                    <span>{b.nm}</span>
                    <span className="bb">{fmt(b.bet)}</span>
                    <span className="xx">
                      {b.x > 0 && <em className={multCls(b.x)}>{b.x.toFixed(2)}x</em>}
                    </span>
                    <span className="ww">{b.win > 0 ? fmt(b.win) : ''}</span>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </div>

      <AviatorMenuDrawer
        open={menuOpen}
        displayName={displayName}
        avatar={userAvatar}
        soundEnabled={soundEnabled}
        musicEnabled={musicEnabled}
        animEnabled={animEnabled}
        onToggleSound={handleToggleSfx}
        onToggleMusic={handleToggleMusic}
        onToggleAnim={() => setAnimEnabled((v) => !v)}
        onOpenModal={(m) => setActiveModal(m)}
        onClose={() => setMenuOpen(false)}
        onBackToLobby={onBackToLobby}
      />

      <AviatorModalRouter
        modal={activeModal}
        onClose={() => setActiveModal(null)}
        onSwitchModal={(m) => setActiveModal(m)}
        avatar={userAvatar}
        onSelectAvatar={handleSelectAvatar}
        bonusBalance={bonus || 0}
        serverSeedHash={serverSeedHash}
        clientSeed={clientSeed}
        onShowToast={showToast}
      />
    </div>
  );
};

export default AviatorPage;
