/**
 * server/sockets/aviatorSocket.ts
 * Room-scoped Socket.IO handlers for Aviator ('aviator:room').
 * Only sockets that emit 'aviator:join' receive flight ticks, preserving Render bandwidth.
 */

import type { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import type { AviatorGameEngine, AviatorSlotIndex } from '../game/AviatorGameEngine.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { checkIfUserSuspended, type AuthUser } from '../middleware/auth.ts';

const JWT_SECRET = process.env.JWT_SECRET || 'lomi_bingo_super_secret_production_key_2026_et';
const AVIATOR_ROOM = 'aviator:room';

function resolveAviatorDisplayName(user: AuthUser): string {
  const candidates = [
    user.fullName,
    user.telegramUsername,
    user.phone,
    user.telegramId ? String(user.telegramId) : '',
    user.id
  ];
  for (const raw of candidates) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (lower === 'player' || lower === 'telegram user' || lower === 'user') continue;
    return clean;
  }
  return 'Player';
}

function verifyJwtToken(token?: string | null): AuthUser | null {
  if (!token || typeof token !== 'string') return null;
  const cleaned = token.startsWith('Bearer ') ? token.slice(7).trim() : token.trim();
  if (!cleaned) return null;
  try {
    return jwt.verify(cleaned, JWT_SECRET) as AuthUser;
  } catch {
    return null;
  }
}

export function setupAviatorSockets(io: SocketIOServer, engine: AviatorGameEngine): void {
  const syncRoomOnlineCount = () => {
    const roomSize = io.sockets.adapter.rooms.get(AVIATOR_ROOM)?.size || 0;
    engine.setOnlineCount(roomSize);
  };

  const emitUserBalance = async (userId: string) => {
    try {
      const wallet = await aviatorWalletAdapter.getBalance(userId);
      const total = Number((wallet.balance + wallet.bonus).toFixed(2));
      io.to(`user_${userId}`).emit(`user_${userId}_balance`, {
        userId,
        balance: wallet.balance,
        bonus: wallet.bonus,
        totalBalance: total
      });
      io.to(`user:${userId}`).emit(`user_${userId}_balance`, {
        userId,
        balance: wallet.balance,
        bonus: wallet.bonus,
        totalBalance: total
      });
    } catch {
      // Non-fatal
    }
  };

  // Room-scoped broadcasts: only clients inside AVIATOR_ROOM receive flight ticks
  engine.on('state', (state) => {
    io.to(AVIATOR_ROOM).emit('aviator:state', state);
  });

  engine.on('tick', (tick) => {
    io.to(AVIATOR_ROOM).emit('aviator:tick', tick);
  });

  engine.on('crash', (crashPayload) => {
    io.to(AVIATOR_ROOM).emit('aviator:crash', crashPayload);
  });

  engine.on('bets_update', (betsPayload) => {
    io.to(AVIATOR_ROOM).emit('aviator:bets_update', betsPayload);
  });

  engine.on('player_cashed_out', (data) => {
    io.to(`user:${data.userId}`).emit('aviator:player_cashed_out', data);
    emitUserBalance(data.userId);
  });

  io.on('connection', (socket: Socket) => {
    let verifiedUser: AuthUser | null = verifyJwtToken(socket.handshake.auth?.token as string | undefined);
    let currentUserId: string | null = verifiedUser?.id || (socket.handshake.auth?.userId as string) || null;

    const bindUser = (token?: string, fallbackUserId?: string) => {
      const decoded = verifyJwtToken(token);
      if (decoded?.id) {
        verifiedUser = decoded;
        currentUserId = decoded.id;
        socket.join(`user:${decoded.id}`);
        socket.join(`user_${decoded.id}`);
      } else if (!verifiedUser && fallbackUserId) {
        currentUserId = fallbackUserId;
        socket.join(`user:${fallbackUserId}`);
        socket.join(`user_${fallbackUserId}`);
      }
    };

    if (currentUserId) {
      socket.join(`user:${currentUserId}`);
      socket.join(`user_${currentUserId}`);
    }

    const actionCooldowns = new Map<string, number>();
    const checkCooldown = (action: string, slotIndex: number, minGapMs: number = 250): boolean => {
      const key = `${action}:${slotIndex}`;
      const now = Date.now();
      const prev = actionCooldowns.get(key) || 0;
      if (now - prev < minGapMs) return false;
      actionCooldowns.set(key, now);
      return true;
    };

    socket.on('aviator:join', async (data?: { token?: string; userId?: string }, callback?: Function) => {
      bindUser(data?.token, data?.userId);
      socket.join(AVIATOR_ROOM);
      syncRoomOnlineCount();

      // Security: only return personal myBets for JWT-verified user (block unverified userId spoofing)
      let resolvedId: string | undefined;
      if (verifiedUser?.id) {
        resolvedId = await aviatorWalletAdapter.resolveUserId(verifiedUser.id).catch(() => verifiedUser!.id);
      }
      const state = engine.getPublicState(resolvedId);
      socket.emit('aviator:state', state);
      if (typeof callback === 'function') callback({ success: true, state });
    });

    socket.on('aviator:leave', () => {
      socket.leave(AVIATOR_ROOM);
      syncRoomOnlineCount();
    });

    socket.on('disconnect', () => {
      setTimeout(syncRoomOnlineCount, 50);
    });

    socket.on(
      'aviator:bet_place',
      async (
        payload: {
          token?: string;
          userId?: string;
          slotIndex: AviatorSlotIndex;
          betAmount: number;
          autoCashout?: number | null;
        },
        callback?: Function
      ) => {
        const reply = (res: any) => {
          if (typeof callback === 'function') callback(res);
        };
        try {
          if (!checkCooldown('bet_place', payload?.slotIndex ?? 0)) {
            return reply({ success: false, error: 'Too fast, please wait a moment' });
          }
          if (payload?.token) bindUser(payload.token, payload.userId);
          if (!verifiedUser?.id) {
            return reply({ success: false, error: 'Authentication required to place Aviator bet' });
          }
          const susp = await checkIfUserSuspended(verifiedUser.id);
          if (susp.isSuspended) {
            return reply({ success: false, error: 'Account suspended' });
          }

          const displayName = resolveAviatorDisplayName(verifiedUser);
          const result = await engine.placeBet(
            verifiedUser.id,
            verifiedUser.telegramId || null,
            displayName,
            payload.slotIndex,
            payload.betAmount,
            payload.autoCashout
          );

          if (result.success && result.bet) {
            await emitUserBalance(result.bet.userId);
          }
          return reply(result);
        } catch (err: any) {
          return reply({ success: false, error: err?.message || 'Failed to place bet' });
        }
      }
    );

    socket.on(
      'aviator:bet_cancel',
      async (payload: { token?: string; slotIndex: AviatorSlotIndex }, callback?: Function) => {
        const reply = (res: any) => {
          if (typeof callback === 'function') callback(res);
        };
        try {
          if (!checkCooldown('bet_cancel', payload?.slotIndex ?? 0)) {
            return reply({ success: false, error: 'Too fast, please wait a moment' });
          }
          if (payload?.token) bindUser(payload.token);
          if (!verifiedUser?.id) {
            return reply({ success: false, error: 'Authentication required' });
          }
          const result = await engine.cancelBet(verifiedUser.id, payload.slotIndex);
          if (result.success) {
            const resolved = await aviatorWalletAdapter.resolveUserId(verifiedUser.id);
            await emitUserBalance(resolved);
          }
          return reply(result);
        } catch (err: any) {
          return reply({ success: false, error: err?.message || 'Failed to cancel bet' });
        }
      }
    );

    socket.on(
      'aviator:cashout',
      async (payload: { token?: string; slotIndex: AviatorSlotIndex }, callback?: Function) => {
        const reply = (res: any) => {
          if (typeof callback === 'function') callback(res);
        };
        try {
          if (!checkCooldown('cashout', payload?.slotIndex ?? 0)) {
            return reply({ success: false, error: 'Cashout already processing' });
          }
          if (payload?.token) bindUser(payload.token);
          if (!verifiedUser?.id) {
            return reply({ success: false, error: 'Authentication required' });
          }
          const result = await engine.cashoutBet(verifiedUser.id, payload.slotIndex);
          return reply(result);
        } catch (err: any) {
          return reply({ success: false, error: err?.message || 'Cashout failed' });
        }
      }
    );
  });
}
