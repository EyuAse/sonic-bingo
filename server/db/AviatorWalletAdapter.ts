/**
 * server/db/AviatorWalletAdapter.ts
 * Isolated, atomic Neon PostgreSQL wallet adapter for Aviator in Sonic Bingo.
 * Touches ZERO Bingo or Fast Keno code paths and uses AVIATOR_BET_ / AVIATOR_WIN_ / AVIATOR_REFUND_
 * reference codes so wallet_transactions audits stay cleanly separated.
 *
 * Strictly enforces Real Cash balance ONLY (signup bonus is strictly for Bingo).
 */

import { query, withTransaction } from '../db.ts';
import type { WalletBalance, DebitResult, CreditResult } from './PostgresWalletAdapter.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AviatorWalletAdapter {
  public async resolveUserId(userId: string): Promise<string> {
    const clean = String(userId).trim();
    if (UUID_REGEX.test(clean)) {
      return clean;
    }

    if (/^\d+$/.test(clean)) {
      const res = await query<{ id: string }>(
        `SELECT id FROM users WHERE telegram_id = $1 LIMIT 1`,
        [Number(clean)]
      );
      if (res.rows.length > 0) return res.rows[0].id;
    }

    const res = await query<{ id: string }>(
      `SELECT id FROM users WHERE telegram_id::text = $1 OR telegram_username = $1 OR phone = $1 LIMIT 1`,
      [clean]
    );
    if (res.rows.length > 0) return res.rows[0].id;

    throw new Error(`Unable to resolve user ID: ${userId}`);
  }

  async getBalance(userId: string): Promise<WalletBalance> {
    const resolvedId = await this.resolveUserId(userId);
    const res = await query<{ balance: string; bonus: string; currency: string }>(
      `SELECT balance, bonus, currency FROM wallets WHERE user_id = $1 LIMIT 1`,
      [resolvedId]
    );

    if (res.rows.length === 0) {
      return { balance: 0, bonus: 0, currency: 'ETB' };
    }

    return {
      balance: parseFloat(res.rows[0].balance || '0.00'),
      bonus: parseFloat(res.rows[0].bonus || '0.00'),
      currency: res.rows[0].currency || 'ETB'
    };
  }

  async deductBet(
    userId: string,
    amount: number,
    roundId: string,
    roundNumber: number = 0,
    idempotencyKey?: string
  ): Promise<DebitResult> {
    const resolvedId = await this.resolveUserId(userId);
    const parsedAmount = Number(amount.toFixed(2));
    const safeKey = idempotencyKey ? idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60) : '';

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return {
        success: false,
        error: 'Bet amount must be greater than 0',
        balanceAfter: 0,
        bonusAfter: 0,
        referenceCode: ''
      };
    }

    return await withTransaction(async (client) => {
      const walletRes = await client.query(
        `SELECT balance, bonus FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [resolvedId]
      );

      if (walletRes.rows.length === 0) {
        return {
          success: false,
          error: `Wallet not found for user ${userId}`,
          balanceAfter: 0,
          bonusAfter: 0,
          referenceCode: ''
        };
      }

      const currentBalance = parseFloat(walletRes.rows[0].balance || '0.00');
      const currentBonus = parseFloat(walletRes.rows[0].bonus || '0.00');

      const roundTag = roundNumber > 0 ? `R${roundNumber}` : roundId.slice(0, 8);
      const ref = safeKey
        ? `AVIATOR_BET_${safeKey}`.slice(0, 95)
        : `AVIATOR_BET_${roundTag}_${Date.now()}_${Math.floor(Math.random() * 1000)}`.slice(0, 95);

      if (safeKey) {
        const existingTx = await client.query(
          `SELECT 1 FROM wallet_transactions WHERE reference_code = $1 LIMIT 1`,
          [ref]
        );
        if (existingTx.rows.length > 0) {
          return {
            success: false,
            alreadyProcessed: true,
            error: 'Duplicate bet reference; please retry',
            balanceAfter: currentBalance,
            bonusAfter: currentBonus,
            referenceCode: '',
            usedBonus: false,
            realDeducted: 0,
            bonusDeducted: 0
          };
        }
      }

      // Aviator accepts Real Cash balance ONLY (signup bonus is strictly for Bingo)
      if (currentBalance < parsedAmount) {
        return {
          success: false,
          error:
            currentBonus > 0
              ? `Insufficient cash balance (${currentBalance.toFixed(2)} ETB). Signup bonus is for Bingo only — deposit to play Aviator.`
              : `Insufficient cash balance (${currentBalance.toFixed(2)} < ${parsedAmount.toFixed(2)} ETB)`,
          balanceAfter: currentBalance,
          bonusAfter: currentBonus,
          referenceCode: '',
          usedBonus: false
        };
      }

      const deductFromBonus = 0;
      const deductFromReal = parsedAmount;
      const newBalance = Number((currentBalance - deductFromReal).toFixed(2));
      const newBonus = currentBonus;

      await client.query(
        `UPDATE wallets SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`,
        [newBalance, resolvedId]
      );

      const desc = roundNumber > 0
        ? `Aviator Round #${roundNumber} Bet`
        : `Aviator Bet (${roundTag})`;

      await client.query(
        `INSERT INTO wallet_transactions (
          user_id, type, amount, balance_after, reference_code, status, description
        ) VALUES ($1, 'bet', $2, $3, $4, 'completed', $5)`,
        [resolvedId, parsedAmount, newBalance, ref, desc]
      );

      return {
        success: true,
        balanceAfter: newBalance,
        bonusAfter: newBonus,
        referenceCode: ref,
        usedBonus: false,
        realDeducted: deductFromReal,
        bonusDeducted: deductFromBonus
      };
    });
  }

  async refundBet(
    userId: string,
    realAmount: number,
    bonusAmount: number,
    roundId: string,
    referenceCode: string,
    roundNumber: number = 0,
    reason: string = 'Cancelled'
  ): Promise<CreditResult> {
    const resolvedId = await this.resolveUserId(userId);
    const parsedReal = Math.max(0, Number((realAmount || 0).toFixed(2)));
    const parsedBonus = Math.max(0, Number((bonusAmount || 0).toFixed(2)));
    const totalRefund = Number((parsedReal + parsedBonus).toFixed(2));

    if (totalRefund <= 0) {
      return {
        success: true,
        balanceAfter: (await this.getBalance(userId)).balance,
        referenceCode
      };
    }

    const roundTag = roundNumber > 0 ? `R${roundNumber}` : roundId.slice(0, 8);
    const cleanRef = String(referenceCode || `${roundTag}_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const refundRef = (cleanRef.startsWith('AVIATOR_REFUND_') ? cleanRef : `AVIATOR_REFUND_${cleanRef}`).slice(0, 95);

    return await withTransaction(async (client) => {
      const walletRes = await client.query(
        `SELECT balance, bonus FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [resolvedId]
      );

      if (walletRes.rows.length === 0) {
        return {
          success: false,
          error: `Wallet not found for user ${userId}`,
          balanceAfter: 0,
          referenceCode: ''
        };
      }

      const currentBalance = parseFloat(walletRes.rows[0].balance || '0.00');
      const currentBonus = parseFloat(walletRes.rows[0].bonus || '0.00');

      const existingRefund = await client.query(
        `SELECT balance_after FROM wallet_transactions WHERE reference_code = $1 LIMIT 1`,
        [refundRef]
      );
      if (existingRefund.rows.length > 0) {
        return {
          success: true,
          balanceAfter: currentBalance,
          referenceCode: refundRef
        };
      }

      const newBalance = Number((currentBalance + parsedReal).toFixed(2));
      const newBonus = Number((currentBonus + parsedBonus).toFixed(2));

      await client.query(
        `UPDATE wallets SET balance = $1, bonus = $2, updated_at = CURRENT_TIMESTAMP WHERE user_id = $3`,
        [newBalance, newBonus, resolvedId]
      );

      const desc = roundNumber > 0
        ? `Aviator Round #${roundNumber} Refund (${reason})`
        : `Aviator Refund (${roundTag} - ${reason})`;

      await client.query(
        `INSERT INTO wallet_transactions (
          user_id, type, amount, balance_after, reference_code, status, description
        ) VALUES ($1, 'refund', $2, $3, $4, 'completed', $5)`,
        [resolvedId, totalRefund, newBalance, refundRef, desc]
      );

      return {
        success: true,
        balanceAfter: newBalance,
        referenceCode: refundRef
      };
    });
  }

  async creditWin(
    userId: string,
    amount: number,
    roundId: string,
    referenceCode: string,
    roundNumber: number = 0
  ): Promise<CreditResult> {
    const resolvedId = await this.resolveUserId(userId);
    const parsedAmount = Number(amount.toFixed(2));

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return {
        success: true,
        balanceAfter: (await this.getBalance(userId)).balance,
        referenceCode
      };
    }

    const roundTag = roundNumber > 0 ? `R${roundNumber}` : roundId.slice(0, 8);
    const cleanRef = referenceCode ? referenceCode.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const winRef = cleanRef
      ? (cleanRef.startsWith('AVIATOR_WIN_') ? cleanRef : `AVIATOR_WIN_${cleanRef}`).slice(0, 95)
      : `AVIATOR_WIN_${roundTag}_${Date.now()}`.slice(0, 95);

    return await withTransaction(async (client) => {
      const walletRes = await client.query(
        `SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [resolvedId]
      );

      if (walletRes.rows.length === 0) {
        return {
          success: false,
          error: `Wallet not found for user ${userId}`,
          balanceAfter: 0,
          referenceCode: ''
        };
      }

      const currentBalance = parseFloat(walletRes.rows[0].balance || '0.00');

      const existingWin = await client.query(
        `SELECT balance_after FROM wallet_transactions WHERE reference_code = $1 LIMIT 1`,
        [winRef]
      );
      if (existingWin.rows.length > 0) {
        return {
          success: true,
          balanceAfter: currentBalance,
          referenceCode: winRef
        };
      }

      const newBalance = Number((currentBalance + parsedAmount).toFixed(2));

      await client.query(
        `UPDATE wallets SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`,
        [newBalance, resolvedId]
      );

      const desc = roundNumber > 0
        ? `Aviator Round #${roundNumber} Cashout Win`
        : `Aviator Cashout Win (${roundTag})`;

      await client.query(
        `INSERT INTO wallet_transactions (
          user_id, type, amount, balance_after, reference_code, status, description
        ) VALUES ($1, 'win', $2, $3, $4, 'completed', $5)`,
        [resolvedId, parsedAmount, newBalance, winRef, desc]
      );

      return {
        success: true,
        balanceAfter: newBalance,
        referenceCode: winRef
      };
    });
  }
}

export const aviatorWalletAdapter = new AviatorWalletAdapter();
