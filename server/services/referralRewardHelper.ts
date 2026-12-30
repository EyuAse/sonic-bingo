import { PoolClient } from 'pg';

export interface FirstDepositReferralParams {
  playerId: string;
  depositAmount: number;
  hasDeposited: boolean;
  agentRecruiterId?: string | null;
  referrerId?: string | null;
  affiliateId?: string | null;
  agentSourceId: string;
}

export interface FirstDepositReferralResult {
  rewardedType: 'none' | 'agent' | 'player';
  amount: number;
  referrerId?: string;
  newReferrerBonus?: number;
}

/**
 * Atomically awards a one-time first-deposit referral reward inside an active DB transaction:
 * - Recruited by an Agent (`agent_id`): credits `agent_profiles.commission_balance` and inserts
 *   `agent_commissions` using canonical `source_type = 'referral_first_deposit'`.
 * - Referred by a Peer Player (`referred_by`): obeys live `bonus_reward_settings` (enabled, min deposit,
 *   max cap), blocks self-referrals, credits gameplay-only `wallets.bonus`, writes canonical
 *   `wallet_transactions` (`type = 'bonus'`, `payment_method = 'referral_reward'`), and marks
 *   `referrals.status = 'rewarded'`.
 */
export async function creditFirstDepositReferralReward(
  client: PoolClient,
  params: FirstDepositReferralParams
): Promise<FirstDepositReferralResult> {
  const {
    playerId,
    depositAmount,
    hasDeposited,
    agentRecruiterId,
    referrerId,
    affiliateId,
    agentSourceId
  } = params;

  if (!playerId || !Number.isFinite(depositAmount) || depositAmount <= 0) {
    return { rewardedType: 'none', amount: 0 };
  }

  if (hasDeposited) {
    return { rewardedType: 'none', amount: 0 };
  }

  // Authoritative double-check: never fire if player already has any prior completed deposit
  const priorDepRes = await client.query(
    `SELECT 1 FROM wallet_transactions
     WHERE user_id = $1 AND type = 'deposit' AND status = 'completed'
     LIMIT 1`,
    [playerId]
  );
  if (priorDepRes.rows.length > 0) {
    return { rewardedType: 'none', amount: 0 };
  }

  // 1. Agent-Recruited Player -> 10% one-time agent commission
  if (agentRecruiterId) {
    const existingCommRes = await client.query(
      `SELECT 1 FROM agent_commissions
       WHERE agent_id = $1 AND source_type = 'referral_first_deposit' AND source_id = $2
       LIMIT 1`,
      [agentRecruiterId, agentSourceId]
    );
    if (existingCommRes.rows.length > 0) {
      return { rewardedType: 'none', amount: 0 };
    }

    const commissionEarned = Math.round(depositAmount * 0.10 * 100) / 100;
    if (commissionEarned <= 0) {
      return { rewardedType: 'none', amount: 0 };
    }

    await client.query(
      `UPDATE agent_profiles
       SET commission_balance = COALESCE(commission_balance, 0.00) + $1,
           updated_at = NOW()
       WHERE id = $2`,
      [commissionEarned, agentRecruiterId]
    );
    await client.query(
      `INSERT INTO agent_commissions
         (agent_id, source_type, source_id, amount, commission_rate, commission_earned)
       VALUES ($1, 'referral_first_deposit', $2, $3, 10.0, $4)`,
      [agentRecruiterId, agentSourceId, depositAmount, commissionEarned]
    );

    return { rewardedType: 'agent', amount: commissionEarned };
  }

  // 2. Peer Player Referral -> Gameplay Bonus Wallet (only when not attributed to an affiliate & not self-referred)
  if (referrerId && referrerId !== playerId && !affiliateId) {
    // Check if referral row exists and wasn't already rewarded
    const refRes = await client.query(
      `SELECT id, status FROM referrals
       WHERE referred_user_id = $1 AND referrer_id = $2
       FOR UPDATE`,
      [playerId, referrerId]
    );
    if (refRes.rows.length > 0 && refRes.rows[0].status === 'rewarded') {
      return { rewardedType: 'none', amount: 0 };
    }

    // Read live admin bonus_reward_settings
    const settingsRes = await client.query(
      `SELECT ref_bonus_enabled, ref_bonus_percent, ref_min_deposit, ref_max_cap
       FROM bonus_reward_settings WHERE id = 1`
    );
    const s = settingsRes.rows[0];
    const isRefEnabled = s ? s.ref_bonus_enabled !== false : true;
    const refPercent = s ? parseFloat(s.ref_bonus_percent || '10') : 10;
    const refMinDeposit = s ? parseFloat(s.ref_min_deposit || '50') : 50;
    const refMaxCap = s ? parseFloat(s.ref_max_cap || '500') : 500;

    if (!isRefEnabled || depositAmount < refMinDeposit || refPercent <= 0) {
      return { rewardedType: 'none', amount: 0 };
    }

    const referralBonusEarned = Math.min(
      refMaxCap,
      Math.round(depositAmount * (refPercent / 100) * 100) / 100
    );
    if (referralBonusEarned <= 0) {
      return { rewardedType: 'none', amount: 0 };
    }

    // Atomically upsert referrer's bonus wallet (non-withdrawable gameplay bonus)
    const walRes = await client.query(
      `INSERT INTO wallets (user_id, balance, bonus, currency, updated_at)
       VALUES ($1, 0.00, $2, 'ETB', NOW())
       ON CONFLICT (user_id) DO UPDATE
       SET bonus = wallets.bonus + $2, updated_at = NOW()
       RETURNING bonus`,
      [referrerId, referralBonusEarned]
    );
    const newReferrerBonus = parseFloat(walRes.rows[0]?.bonus || '0');

    const refBonusCode = `REF-BONUS-${Date.now().toString().slice(-6)}`;
    await client.query(
      `INSERT INTO wallet_transactions
         (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
       VALUES ($1, 'bonus', $2, $3, $4, 'completed', 'referral_reward', $5)`,
      [
        referrerId,
        referralBonusEarned,
        newReferrerBonus,
        refBonusCode,
        `Referral Bonus (${refPercent}% of friend's 1st deposit of ${depositAmount.toFixed(2)} ETB) - Game Play Bonus`
      ]
    );

    if (refRes.rows.length > 0) {
      await client.query(
        `UPDATE referrals
         SET status = 'rewarded',
             deposit_amount = $1,
             reward_amount = $2,
             rewarded_at = NOW()
         WHERE id = $3 AND status <> 'rewarded'`,
        [depositAmount, referralBonusEarned, refRes.rows[0].id]
      );
    }

    return {
      rewardedType: 'player',
      amount: referralBonusEarned,
      referrerId,
      newReferrerBonus
    };
  }

  return { rewardedType: 'none', amount: 0 };
}
