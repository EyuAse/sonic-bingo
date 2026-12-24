import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query, withTransaction } from '../db.ts';
import { generateToken, requireAuth, AuthenticatedRequest, markUserSuspended, markUserActive } from '../middleware/auth.ts';
import { io } from '../io.ts';

const router = Router();

/**
 * Normalizes Ethiopian phone formats (+2519..., 2519..., 9..., 09..., +2517..., 2517..., 7..., 07...)
 * into canonical `09xxxxxxxx` / `07xxxxxxxx` plus `+251...` legacy variant for matching.
 */
function normalizeEthiopianPhone(rawPhone?: string | null): { canonical: string | null; alt: string | null } {
  if (!rawPhone || typeof rawPhone !== 'string' || !rawPhone.trim()) {
    return { canonical: null, alt: null };
  }
  const trimmed = rawPhone.trim();
  const digitsOnly = trimmed.replace(/\D+/g, '');
  if (digitsOnly.startsWith('251') && digitsOnly.length === 12) {
    const local9 = digitsOnly.slice(3);
    return { canonical: '0' + local9, alt: '+251' + local9 };
  }
  if ((digitsOnly.startsWith('09') || digitsOnly.startsWith('07')) && digitsOnly.length === 10) {
    return { canonical: digitsOnly, alt: '+251' + digitsOnly.slice(1) };
  }
  if ((digitsOnly.startsWith('9') || digitsOnly.startsWith('7')) && digitsOnly.length === 9) {
    return { canonical: '0' + digitsOnly, alt: '+251' + digitsOnly };
  }
  return { canonical: trimmed, alt: trimmed };
}

/**
 * Admin Cashier PIN Authentication
const adminLoginAttempts = new Map<string, { count: number; resetAt: number }>();

function safeEqualSecret(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Admin PIN Authentication Endpoint
 * Authenticates against process.env.ADMIN_PIN with rate limiting and returns an official Admin JWT token.
 */
router.post('/admin-login', async (req, res) => {
  try {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const attempt = adminLoginAttempts.get(clientIp);
    if (attempt && attempt.resetAt > now && attempt.count >= 5) {
      return res.status(429).json({
        success: false,
        error: 'Too many failed Admin login attempts. Please wait 15 minutes and try again.'
      });
    }
    if (attempt && attempt.resetAt <= now) {
      adminLoginAttempts.delete(clientIp);
    }

    const { pin } = req.body;
    const cleanPin = typeof pin === 'string' ? pin.trim() : '';
    if (!cleanPin) {
      return res.status(400).json({ success: false, error: 'Admin password is required' });
    }

    const expectedPin = (process.env.ADMIN_PIN || '').trim();
    if (!expectedPin || expectedPin === '1234') {
      return res.status(503).json({
        success: false,
        error: 'Admin password is not securely configured on the server.'
      });
    }

    if (!safeEqualSecret(cleanPin, expectedPin)) {
      const current = adminLoginAttempts.get(clientIp);
      const nextCount = (current && current.resetAt > now ? current.count : 0) + 1;
      adminLoginAttempts.set(clientIp, { count: nextCount, resetAt: now + 15 * 60 * 1000 });
      return res.status(401).json({ success: false, error: 'Invalid Admin password.' });
    }

    adminLoginAttempts.delete(clientIp);

    // Find or create the Admin Cashier account
    let adminRes = await query(`SELECT * FROM users WHERE role = 'admin' LIMIT 1`);
    let adminRow = adminRes.rows[0];

    if (!adminRow) {
      const hashedPin = await bcrypt.hash(expectedPin, 10);
      const newAdmin = await query(
        `INSERT INTO users (phone, full_name, pin_hash, role, status)
         VALUES ('0998983344', 'Mekonen Woldekidane (Cashier)', $1, 'admin', 'active')
         RETURNING *`,
        [hashedPin]
      );
      adminRow = newAdmin.rows[0];
    }

    const authUser = {
      id: adminRow.id,
      phone: adminRow.phone,
      fullName: adminRow.full_name,
      role: 'admin' as const
    };

    const token = generateToken(authUser);

    return res.json({
      success: true,
      token,
      user: {
        id: adminRow.id,
        phone: adminRow.phone,
        fullName: adminRow.full_name,
        role: 'admin'
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Login Error]:', error);
    return res.status(500).json({ success: false, error: 'Admin authentication failed' });
  }
});

/**
 * Check if Telegram User already exists in Neon DB
 */
router.get('/check-telegram/:telegramId', async (req, res) => {
  try {
    const tgId = Number(req.params.telegramId);
    if (!tgId || isNaN(tgId)) {
      return res.json({ success: true, exists: false });
    }
    const checkRes = await query('SELECT id FROM users WHERE telegram_id = $1 LIMIT 1', [tgId]);
    return res.json({ success: true, exists: checkRes.rows.length > 0 });
  } catch (err: any) {
    return res.json({ success: true, exists: false });
  }
});

/**
 * 1-Click Telegram Mini App Authentication & Phone Login/Registration
 * Seamlessly logs in or auto-registers the user with a live Neon DB wallet & 50 ETB welcome bonus.
 * Supports:
 * 1. Native Telegram WebApp session (telegramId)
 * 2. Contact-verified phone login (phone)
 * 3. Unified phone registration or login
 */
async function handleTelegramOrPhoneAuth(req: any, res: any) {
  try {
    const { telegramId, username, firstName, lastName, photoUrl, phone, referralCode } = req.body;

    let cleanPhone: string | null = null;
    let altPhone: string | null = null;
    if (phone && typeof phone === 'string' && phone.trim()) {
      const digitsOnly = phone.trim().replace(/\D+/g, '');
      if (digitsOnly.startsWith('251')) {
        cleanPhone = '0' + digitsOnly.slice(3);
        altPhone = '+251' + digitsOnly.slice(3);
      } else if (digitsOnly.startsWith('0')) {
        cleanPhone = digitsOnly;
        altPhone = '+251' + digitsOnly.slice(1);
      } else if (digitsOnly.startsWith('9') || digitsOnly.startsWith('7')) {
        cleanPhone = '0' + digitsOnly;
        altPhone = '+251' + digitsOnly;
      } else {
        cleanPhone = digitsOnly;
        altPhone = phone.trim();
      }
    }

    if (!telegramId && !cleanPhone) {
      return res.status(400).json({ success: false, error: 'telegramId or phone is required' });
    }

    const tgIdNum = (telegramId && !isNaN(Number(telegramId))) ? Number(telegramId) : null;
    const cleanUsername = username ? username.replace(/^@/, '') : (cleanPhone ? `user_${cleanPhone.slice(-4)}` : `user_${tgIdNum || Date.now().toString().slice(-6)}`);
    const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || (cleanPhone ? `Player ${cleanPhone.slice(-4)}` : cleanUsername);

    // Check if user exists by telegram_id OR phone (matching either 09.../07... or +251...)
    const existingUserRes = await query(
      `SELECT u.*, w.balance, w.bonus, w.locked_balance 
       FROM users u 
       LEFT JOIN wallets w ON u.id = w.user_id 
       WHERE (u.telegram_id IS NOT NULL AND $1::bigint IS NOT NULL AND u.telegram_id = $1::bigint) 
          OR (u.phone IS NOT NULL AND $2::text IS NOT NULL AND (u.phone = $2::text OR u.phone = $3::text))
       LIMIT 1`,
      [tgIdNum, cleanPhone, altPhone]
    );

    let userRow: any;
    let walletRow: any;
    let isNewUser = false;

    if (existingUserRes.rows.length > 0) {
      // Existing User: Update latest profile info and login time
      userRow = existingUserRes.rows[0];

      // Backfill referral_code if missing
      if (!userRow.referral_code) {
        const genCode = 'SONIC-' + Math.random().toString(36).substring(2, 8).toUpperCase();
        await query('UPDATE users SET referral_code = $1 WHERE id = $2', [genCode, userRow.id]);
        userRow.referral_code = genCode;
      }

      // Attribute agent or referrer if existing user does not have one yet
      if (!userRow.agent_id && referralCode && typeof referralCode === 'string') {
        const rawCode = referralCode.trim();
        let agentCandidate = rawCode.replace(/^ref_/, '');
        if (agentCandidate.toLowerCase().startsWith('agent_')) {
          agentCandidate = agentCandidate.substring(6);
        }

        try {
          const agentLookup = await query(
            `SELECT id, user_id FROM agent_profiles 
             WHERE UPPER(agent_code) = UPPER($1) 
                OR id::text = $1 
             LIMIT 1`,
            [agentCandidate]
          );

          if (agentLookup.rows.length > 0) {
            const matchedAgentId = agentLookup.rows[0].id;
            const matchedReferrerId = agentLookup.rows[0].user_id;
            await query(
              `UPDATE users 
               SET agent_id = $1, referred_by = COALESCE(referred_by, $2) 
               WHERE id = $3`,
              [matchedAgentId, matchedReferrerId, userRow.id]
            );
            userRow.agent_id = matchedAgentId;
            if (!userRow.referred_by) userRow.referred_by = matchedReferrerId;
            console.log(`💼 [Agent Referral] Existing player ${userRow.id} linked to Agent ${agentCandidate} (${matchedAgentId})`);
          }
        } catch (e) {
          console.warn('Could not attribute agent to existing user:', e);
        }
      }

      const finalPhone = cleanPhone || userRow.phone;

      await query(
        `UPDATE users 
         SET last_login_at = NOW(),
             telegram_id = COALESCE(telegram_id, $1),
             telegram_username = COALESCE($2, telegram_username),
             first_name = COALESCE($3, first_name),
             last_name = COALESCE($4, last_name),
             photo_url = COALESCE($5, photo_url),
             phone = COALESCE($6, phone),
             is_kyc_verified = CASE WHEN $6 IS NOT NULL THEN TRUE ELSE is_kyc_verified END,
             bot_started = TRUE
         WHERE id = $7`,
        [tgIdNum, cleanUsername, firstName || null, lastName || null, photoUrl || null, finalPhone || null, userRow.id]
      );
      if (finalPhone) {
        userRow.phone = finalPhone;
        userRow.is_kyc_verified = true;
      }
      if (tgIdNum && !userRow.telegram_id) {
        userRow.telegram_id = tgIdNum;
      }

      // Ensure user has a wallet
      if (!userRow.balance && userRow.balance !== 0) {
        const ensuredWallet = await query(
          `INSERT INTO wallets (user_id, balance, bonus, locked_balance)
           VALUES ($1, 0.00, 50.00, 0.00)
           ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
           RETURNING balance, bonus, locked_balance`,
          [userRow.id]
        );
        walletRow = {
          balance: parseFloat(ensuredWallet.rows[0]?.balance || '0'),
          bonus: parseFloat(ensuredWallet.rows[0]?.bonus || '50.00'),
          lockedBalance: parseFloat(ensuredWallet.rows[0]?.locked_balance || '0')
        };
      } else {
        walletRow = {
          balance: parseFloat(userRow.balance || '0'),
          bonus: parseFloat(userRow.bonus || '0'),
          lockedBalance: parseFloat(userRow.locked_balance || '0')
        };
      }
    } else {
      // New User: Create atomically with initial 50 ETB Welcome Bonus & Referral Attribution
      isNewUser = true;
      const myReferralCode = 'SONIC-' + Math.random().toString(36).substring(2, 8).toUpperCase();

      const result = await withTransaction(async (client) => {
        // Resolve referrer and agent attribution if valid code passed
        let referrerId: string | null = null;
        let agentId: string | null = null;

        if (referralCode && typeof referralCode === 'string') {
          const rawCode = referralCode.trim();
          let agentCandidate = rawCode.replace(/^ref_/, '');
          if (agentCandidate.toLowerCase().startsWith('agent_')) {
            agentCandidate = agentCandidate.substring(6);
          }

          // 1. Check if referral code belongs to an Agent Profile
          const agentLookup = await client.query(
            `SELECT id, user_id FROM agent_profiles 
             WHERE UPPER(agent_code) = UPPER($1) 
                OR id::text = $1 
             LIMIT 1`,
            [agentCandidate]
          );

          if (agentLookup.rows.length > 0) {
            agentId = agentLookup.rows[0].id;
            referrerId = agentLookup.rows[0].user_id;
            console.log(`💼 [Agent Referral] New Telegram player attributed to Agent ${agentCandidate} (Agent Profile: ${agentId})`);
          } else {
            // 2. Fallback to standard player referral lookup
            const cleanRef = rawCode.replace(/^ref_/, '').toUpperCase();
            const refLookup = await client.query(
              `SELECT id, agent_id FROM users 
               WHERE referral_code = $1 
                  OR UPPER(referral_code) = $1 
                  OR id::text = $1 
                  OR telegram_id::text = $1 
               LIMIT 1`,
              [cleanRef]
            );
            if (refLookup.rows.length > 0) {
              referrerId = refLookup.rows[0].id;
              if (refLookup.rows[0].agent_id) {
                agentId = refLookup.rows[0].agent_id;
              }
            }
          }
        }

        let cleanPhone = null;
        if (phone && typeof phone === 'string' && phone.trim()) {
          cleanPhone = phone.trim().replace(/^\+?251/, '0').replace(/\s+/g, '');
          if (!cleanPhone.startsWith('0')) cleanPhone = '0' + cleanPhone;
        }

        const newUserRes = await client.query(
          `INSERT INTO users (telegram_id, telegram_username, first_name, last_name, full_name, photo_url, phone, is_kyc_verified, role, status, referral_code, referred_by, agent_id, bot_started, bot_blocked)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'player', 'active', $9, $10, $11, TRUE, FALSE)
           RETURNING *`,
          [tgIdNum, cleanUsername, firstName || null, lastName || null, fullName, photoUrl || null, cleanPhone, !!cleanPhone, myReferralCode, referrerId, agentId]
        );
        const newUser = newUserRes.rows[0];

        // Link into referrals table with status 'pending_deposit'
        if (referrerId && referrerId !== newUser.id) {
          await client.query(
            `INSERT INTO referrals (referrer_id, referred_user_id, status, is_telegram_premium)
             VALUES ($1, $2, 'pending_deposit', false)
             ON CONFLICT (referred_user_id) DO NOTHING`,
            [referrerId, newUser.id]
          );
          console.log(`🎁 [Referral Link] User ${newUser.id} attributed to referrer ${referrerId}`);
        }

        // Query dynamic registration bonus settings from database
        const bonusSettingsRes = await client.query(
          `SELECT reg_bonus_enabled, reg_bonus_amount FROM bonus_reward_settings WHERE id = 1`
        );
        const bonusSettings = bonusSettingsRes.rows[0];
        const isRegBonusEnabled = bonusSettings ? bonusSettings.reg_bonus_enabled !== false : true;
        const dynamicRegBonus = isRegBonusEnabled ? parseFloat(bonusSettings?.reg_bonus_amount || '50.00') : 0.00;

        // Create Wallet with dynamic Welcome Bonus (Configured via Admin Bonus Settings)
        const newWalletRes = await client.query(
          `INSERT INTO wallets (user_id, balance, bonus, locked_balance)
           VALUES ($1, 0.00, $2, 0.00)
           RETURNING *`,
          [newUser.id, dynamicRegBonus]
        );
        const newWallet = newWalletRes.rows[0];

        // Record Welcome Bonus Ledger Transaction if bonus > 0
        if (dynamicRegBonus > 0) {
          await client.query(
            `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
             VALUES ($1, 'bonus', $2, $2, $3, 'completed', 'welcome_reward', $4)`,
            [
              newUser.id,
              dynamicRegBonus,
              `BONUS-TG-${tgIdNum}-${Date.now().toString().slice(-6)}`,
              `Sonic Bingo ${dynamicRegBonus.toFixed(2)} ETB Registration Bonus`
            ]
          );
        }

        // Initialize Coin Wallet (Loyalty System)
        await client.query(
          `INSERT INTO coin_wallets (user_id, balance, lifetime_earned, lifetime_redeemed)
           VALUES ($1, 0, 0, 0)
           ON CONFLICT (user_id) DO NOTHING`,
          [newUser.id]
        );


      return { user: newUser, wallet: newWallet };
      });

      userRow = result.user;
      walletRow = {
        balance: parseFloat(result.wallet.balance || '0'),
        bonus: parseFloat(result.wallet.bonus || '50.00'),
        lockedBalance: parseFloat(result.wallet.locked_balance || '0')
      };

      // Broadcast new player registration to Admin Dashboard
      io.emit('admin_new_user', {
        id: userRow.id,
        name: userRow.full_name,
        phone: userRow.phone,
        telegramUsername: userRow.telegram_username,
        role: userRow.role,
        balance: 0,
        bonus: 50,
        createdAt: userRow.created_at
      });
    }

    const authUser = {
      id: userRow.id,
      telegramId: userRow.telegram_id ? Number(userRow.telegram_id) : undefined,
      telegramUsername: userRow.telegram_username,
      phone: userRow.phone,
      fullName: userRow.full_name,
      role: userRow.role as 'player' | 'cashier' | 'admin'
    };

    const token = generateToken(authUser);

    return res.json({
      success: true,
      token,
      isNewUser,
      user: {
        id: userRow.id,
        publicId: userRow.public_id ? Number(userRow.public_id) : undefined,
        telegramId: userRow.telegram_id,
        telegramUsername: userRow.telegram_username,
        fullName: userRow.full_name,
        firstName: userRow.first_name,
        lastName: userRow.last_name,
        phone: userRow.phone,
        avatar: userRow.avatar || '👤',
        photoUrl: userRow.photo_url,
        role: userRow.role,
        status: userRow.status || 'active',
        suspendReason: userRow.suspend_reason || null,
        referralCode: userRow.referral_code,
        attachedAccounts: userRow.attached_accounts || [],
        createdAt: userRow.created_at
      },
      wallet: walletRow
    });
  } catch (error: any) {
    console.error('❌ [Auth Telegram/Phone Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Authentication failed' });
  }
}

router.post('/telegram', handleTelegramOrPhoneAuth);
router.post('/phone-register-or-login', handleTelegramOrPhoneAuth);

/**
 * Standard Phone & PIN Registration
 */
router.post('/register', async (req, res) => {
  try {
    const { phone, pin, fullName, referralCode } = req.body;
    if (!phone || !pin) {
      return res.status(400).json({ success: false, error: 'Phone and PIN are required' });
    }

    const { canonical: cleanPhone, alt: altPhone } = normalizeEthiopianPhone(phone);
    if (!cleanPhone) {
      return res.status(400).json({ success: false, error: 'Valid phone number is required' });
    }
    const existingUser = await query(
      'SELECT id FROM users WHERE phone = $1 OR phone = $2 LIMIT 1',
      [cleanPhone, altPhone || cleanPhone]
    );
    if (existingUser.rows.length > 0) {
      return res.status(400).json({ success: false, error: 'An account with this phone number already exists. Please log in.' });
    }

    const hashedPin = await bcrypt.hash(pin.trim(), 10);
    const name = (fullName || 'Sonic Player').trim();
    const myReferralCode = 'SONIC-' + Math.random().toString(36).substring(2, 8).toUpperCase();

    const result = await withTransaction(async (client) => {
      // Resolve referrer and agent attribution if code passed
      let referrerId: string | null = null;
      let agentId: string | null = null;

      if (referralCode && typeof referralCode === 'string') {
        const rawCode = referralCode.trim();
        let agentCandidate = rawCode.replace(/^ref_/, '');
        if (agentCandidate.toLowerCase().startsWith('agent_')) {
          agentCandidate = agentCandidate.substring(6);
        }

        // 1. Check if referral code belongs to an Agent Profile
        const agentLookup = await client.query(
          `SELECT id, user_id FROM agent_profiles 
           WHERE UPPER(agent_code) = UPPER($1) 
              OR id::text = $1 
           LIMIT 1`,
          [agentCandidate]
        );

        if (agentLookup.rows.length > 0) {
          agentId = agentLookup.rows[0].id;
          referrerId = agentLookup.rows[0].user_id;
          console.log(`💼 [Agent Referral Web] New Web player attributed to Agent ${agentCandidate} (Agent Profile: ${agentId})`);
        } else {
          // 2. Standard user referral lookup
          const cleanRef = rawCode.replace(/^ref_/, '').toUpperCase();
          const refLookup = await client.query(
            `SELECT id, agent_id FROM users 
             WHERE referral_code = $1 
                OR UPPER(referral_code) = $1 
                OR id::text = $1 
                OR phone = $1 
             LIMIT 1`,
            [cleanRef]
          );
          if (refLookup.rows.length > 0) {
            referrerId = refLookup.rows[0].id;
            if (refLookup.rows[0].agent_id) {
              agentId = refLookup.rows[0].agent_id;
            }
          }
        }
      }

      const newUserRes = await client.query(
        `INSERT INTO users (phone, full_name, pin_hash, role, status, referral_code, referred_by, agent_id)
         VALUES ($1, $2, $3, 'player', 'active', $4, $5, $6)
         RETURNING *`,
        [cleanPhone, name, hashedPin, myReferralCode, referrerId, agentId]
      );
      const newUser = newUserRes.rows[0];

      // Link in referrals table
      if (referrerId && referrerId !== newUser.id) {
        await client.query(
          `INSERT INTO referrals (referrer_id, referred_user_id, status, is_telegram_premium)
           VALUES ($1, $2, 'pending_deposit', false)
           ON CONFLICT (referred_user_id) DO NOTHING`,
          [referrerId, newUser.id]
        );
        console.log(`🎁 [Referral Link Web] User ${newUser.id} attributed to referrer ${referrerId}`);
      }

      // Query dynamic registration bonus settings from database
      const bonusSettingsRes = await client.query(
        `SELECT reg_bonus_enabled, reg_bonus_amount FROM bonus_reward_settings WHERE id = 1`
      );
      const bonusSettings = bonusSettingsRes.rows[0];
      const isRegBonusEnabled = bonusSettings ? bonusSettings.reg_bonus_enabled !== false : true;
      const dynamicRegBonus = isRegBonusEnabled ? parseFloat(bonusSettings?.reg_bonus_amount || '50.00') : 0.00;

      const newWalletRes = await client.query(
        `INSERT INTO wallets (user_id, balance, bonus, locked_balance)
         VALUES ($1, 0.00, $2, 0.00)
         RETURNING *`,
        [newUser.id, dynamicRegBonus]
      );
      const newWallet = newWalletRes.rows[0];

      if (dynamicRegBonus > 0) {
        await client.query(
          `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
           VALUES ($1, 'bonus', $2, $2, $3, 'completed', 'welcome_reward', $4)`,
          [
            newUser.id,
            dynamicRegBonus,
            `BONUS-WEB-${Date.now().toString().slice(-6)}`,
            `Sonic Bingo ${dynamicRegBonus.toFixed(2)} ETB Registration Bonus`
          ]
        );
      }

      // Initialize Coin Wallet (Loyalty System)
      await client.query(
        `INSERT INTO coin_wallets (user_id, balance, lifetime_earned, lifetime_redeemed)
         VALUES ($1, 0, 0, 0)
         ON CONFLICT (user_id) DO NOTHING`,
        [newUser.id]
      );

      return { user: newUser, wallet: newWallet };
    });

    const authUser = {
      id: result.user.id,
      phone: result.user.phone,
      fullName: result.user.full_name,
      role: result.user.role as 'player' | 'cashier' | 'admin'
    };

    const token = generateToken(authUser);

    io.emit('admin_new_user', {
      id: result.user.id,
      name: result.user.full_name,
      phone: result.user.phone,
      role: result.user.role,
      balance: 0,
      bonus: 50,
      createdAt: result.user.created_at
    });

    return res.json({
      success: true,
      token,
      user: {
        id: result.user.id,
        publicId: result.user.public_id ? Number(result.user.public_id) : undefined,
        phone: result.user.phone,
        fullName: result.user.full_name,
        role: result.user.role,
        createdAt: result.user.created_at
      },
      wallet: {
        balance: parseFloat(result.wallet.balance || '0'),
        bonus: parseFloat(result.wallet.bonus || '20.00'),
        lockedBalance: parseFloat(result.wallet.locked_balance || '0')
      }
    });
  } catch (error: any) {
    console.error('❌ [Auth Register Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Registration failed' });
  }
});

/**
 * Standard Phone & PIN Login (e.g. for Cashier/Admin Portal or Web)
 */
router.post('/login', async (req, res) => {
  try {
    const { phone, pin } = req.body;
    if (!phone || !pin) {
      return res.status(400).json({ success: false, error: 'Phone and PIN are required' });
    }

    const rawInput = phone.trim();
    const { canonical: normPhone, alt: altPhone } = normalizeEthiopianPhone(rawInput);

    const userRes = await query(
      `SELECT u.*, w.balance, w.bonus, w.locked_balance 
       FROM users u 
       LEFT JOIN wallets w ON u.id = w.user_id 
       WHERE u.phone = $1 OR u.phone = $2 OR u.telegram_username = $3
       LIMIT 1`,
      [normPhone || rawInput, altPhone || rawInput, rawInput]
    );

    if (userRes.rows.length === 0) {
      return res.status(401).json({ success: false, error: 'Invalid phone number or account not found.' });
    }

    const userRow = userRes.rows[0];
    if (userRow.pin_hash) {
      const match = await bcrypt.compare(pin, userRow.pin_hash);
      if (!match) {
        return res.status(401).json({ success: false, error: 'Invalid PIN. Please try again.' });
      }
    }

    const authUser = {
      id: userRow.id,
      telegramId: userRow.telegram_id ? Number(userRow.telegram_id) : undefined,
      telegramUsername: userRow.telegram_username,
      phone: userRow.phone,
      fullName: userRow.full_name,
      role: userRow.role as 'player' | 'cashier' | 'admin'
    };

    const token = generateToken(authUser);

    return res.json({
      success: true,
      token,
      user: {
        id: userRow.id,
        publicId: userRow.public_id ? Number(userRow.public_id) : undefined,
        telegramId: userRow.telegram_id,
        telegramUsername: userRow.telegram_username,
        fullName: userRow.full_name,
        phone: userRow.phone,
        avatar: userRow.avatar || '👤',
        photoUrl: userRow.photo_url,
        role: userRow.role,
        status: userRow.status || 'active',
        suspendReason: userRow.suspend_reason || null
      },
      wallet: {
        balance: parseFloat(userRow.balance || '0'),
        bonus: parseFloat(userRow.bonus || '0'),
        lockedBalance: parseFloat(userRow.locked_balance || '0')
      }
    });
  } catch (error: any) {
    console.error('❌ [Auth Login Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Login failed' });
  }
});

/**
 * Unblocked Account Status Check
 * Direct Neon DB read to verify if account is active or suspended without HTTP 403 blocking
 */
router.get('/status', async (req, res) => {
  try {
    let userId: string | null = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const decoded = jwt.decode(authHeader.split(' ')[1]) as any;
        if (decoded && decoded.id) {
          userId = String(decoded.id);
        }
      } catch {}
    }

    if (!userId && req.query.userId) {
      userId = String(req.query.userId);
    }

    if (!userId) {
      return res.status(400).json({ success: false, error: 'User identifier required' });
    }

    const userRes = await query(
      `SELECT id, status, suspend_reason, telegram_id, phone FROM users 
       WHERE id::text = $1 OR telegram_id::text = $1 OR phone = $1 
       LIMIT 1`,
      [userId]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const row = userRes.rows[0];
    const isSuspended = row.status === 'suspended' || row.status === 'banned';

    // Synchronize in-memory cache directly from DB source of truth
    if (isSuspended) {
      markUserSuspended(row.id, row.suspend_reason || 'Account suspended by compliance.', row.telegram_id, row.phone);
    } else {
      markUserActive(row.id, row.telegram_id, row.phone);
    }

    return res.json({
      success: true,
      userId: row.id,
      status: row.status || 'active',
      isSuspended,
      suspendReason: row.suspend_reason || null
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || 'Status check failed' });
  }
});

/**
 * Get Current Authenticated Session & Live Wallet from Neon DB
 */
router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user!.id;
    const userRes = await query(
      `SELECT u.*, w.balance, w.bonus, w.locked_balance 
       FROM users u 
       LEFT JOIN wallets w ON u.id = w.user_id 
       WHERE u.id = $1 
       LIMIT 1`,
      [userId]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const userRow = userRes.rows[0];
    return res.json({
      success: true,
      user: {
        id: userRow.id,
        publicId: userRow.public_id ? Number(userRow.public_id) : undefined,
        telegramId: userRow.telegram_id,
        telegramUsername: userRow.telegram_username,
        fullName: userRow.full_name,
        firstName: userRow.first_name,
        lastName: userRow.last_name,
        phone: userRow.phone,
        avatar: userRow.avatar || '👤',
        photoUrl: userRow.photo_url,
        role: userRow.role,
        status: userRow.status || 'active',
        suspendReason: userRow.suspend_reason || null,
        attachedAccounts: userRow.attached_accounts || [],
        createdAt: userRow.created_at
      },
      wallet: {
        balance: parseFloat(userRow.balance || '0'),
        bonus: parseFloat(userRow.bonus || '0'),
        lockedBalance: parseFloat(userRow.locked_balance || '0')
      }
    });
  } catch (error: any) {
    console.error('❌ [Auth Me Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve profile' });
  }
});

/**
 * Update Authenticated Player Profile & Attached Payout Accounts
 * Persists phone number, name, telegram handle, and attached accounts directly to Neon DB
 */
router.put('/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user!.id;
    const { phone, fullName, telegramUsername, attachedAccounts } = req.body;

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (phone !== undefined) {
      const { canonical: cleanPhone, alt: altPhone } = normalizeEthiopianPhone(phone);
      if (cleanPhone) {
        const dupPhoneRes = await query(
          `SELECT id FROM users WHERE (phone = $1 OR phone = $2) AND id <> $3 LIMIT 1`,
          [cleanPhone, altPhone || cleanPhone, userId]
        );
        if (dupPhoneRes.rows.length > 0) {
          return res.status(400).json({
            success: false,
            error: 'This phone number is already linked to another account.'
          });
        }
      }
      updates.push(`phone = $${idx++}`);
      values.push(cleanPhone);
      if (cleanPhone) {
        updates.push(`is_kyc_verified = TRUE`);
      }
    }
    if (fullName !== undefined && typeof fullName === 'string') {
      updates.push(`full_name = $${idx++}`);
      values.push(fullName.trim());
    }
    if (telegramUsername !== undefined && typeof telegramUsername === 'string') {
      updates.push(`telegram_username = $${idx++}`);
      values.push(telegramUsername.trim().replace(/^@/, ''));
    }
    if (attachedAccounts !== undefined && Array.isArray(attachedAccounts)) {
      updates.push(`attached_accounts = $${idx++}::jsonb`);
      values.push(JSON.stringify(attachedAccounts));
    }

    if (updates.length === 0) {
      return res.json({ success: true, message: 'No updates requested' });
    }

    values.push(userId);
    const updateRes = await query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const userRow = updateRes.rows[0];

    const walletRes = await query(`SELECT balance, bonus, locked_balance FROM wallets WHERE user_id = $1`, [userId]);
    const walletRow = walletRes.rows[0] || { balance: '0', bonus: '0', locked_balance: '0' };

    return res.json({
      success: true,
      message: 'Profile updated successfully',
      user: {
        id: userRow.id,
        publicId: userRow.public_id ? Number(userRow.public_id) : undefined,
        telegramId: userRow.telegram_id,
        telegramUsername: userRow.telegram_username,
        fullName: userRow.full_name,
        firstName: userRow.first_name,
        lastName: userRow.last_name,
        phone: userRow.phone,
        avatar: userRow.avatar || '👤',
        photoUrl: userRow.photo_url,
        role: userRow.role,
        status: userRow.status || 'active',
        suspendReason: userRow.suspend_reason || null,
        attachedAccounts: userRow.attached_accounts || [],
        createdAt: userRow.created_at
      },
      wallet: {
        balance: parseFloat(walletRow.balance || '0'),
        bonus: parseFloat(walletRow.bonus || '0'),
        lockedBalance: parseFloat(walletRow.locked_balance || '0')
      }
    });
  } catch (error: any) {
    console.error('❌ [Auth Update Profile Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to update profile' });
  }
});

export default router;

