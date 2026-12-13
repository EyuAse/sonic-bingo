/**
 * Shared SQL predicates for Admin financial reporting & analytics.
 *
 * Ensures developer/QA test accounts (`is_test_account = TRUE`) and virtual/bot
 * accounts (`is_bot = TRUE`, `Synthetic%`) are excluded from real-money P&L,
 * deposits, withdrawals, and GGR calculations without affecting live gameplay
 * or wallet transactions.
 */

/**
 * Matches real human, non-test players in queries joined to `users`.
 */
export function realPlayerSql(alias = 'u'): string {
  return `(${alias}.is_bot IS NULL OR ${alias}.is_bot = FALSE) AND (${alias}.is_test_account IS NULL OR ${alias}.is_test_account = FALSE) AND COALESCE(${alias}.full_name, '') NOT LIKE 'Synthetic%'`;
}

/**
 * Matches non-test users (used for deposits, withdrawals, and cashier ledger).
 */
export function nonTestUserSql(alias = 'u'): string {
  return `(${alias}.is_test_account IS NULL OR ${alias}.is_test_account = FALSE)`;
}

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Computes exact ISO-8601 UTC bounds aligned to Ethiopia Time (Africa/Addis_Ababa, UTC+3).
 * Ensures Today, Yesterday, 7D (Week), 30D (Month), Custom, and All Time match Ethiopian
 * calendar days regardless of server OS timezone (e.g. Render UTC vs local Windows).
 */
export function resolveEatPeriodBounds(
  period: string,
  from?: string,
  to?: string
): { startIso: string; endIso: string; label: string } {
  const now = new Date();
  const eatNow = new Date(now.getTime() + EAT_OFFSET_MS);
  const eatTodayStartUtcMs =
    Date.UTC(eatNow.getUTCFullYear(), eatNow.getUTCMonth(), eatNow.getUTCDate(), 0, 0, 0, 0) -
    EAT_OFFSET_MS;

  if (period === 'today') {
    return {
      startIso: new Date(eatTodayStartUtcMs).toISOString(),
      endIso: now.toISOString(),
      label: 'Today (EAT)'
    };
  }

  if (period === 'yesterday') {
    return {
      startIso: new Date(eatTodayStartUtcMs - DAY_MS).toISOString(),
      endIso: new Date(eatTodayStartUtcMs - 1).toISOString(),
      label: 'Yesterday (EAT)'
    };
  }

  if (period === 'week' || period === '7d') {
    return {
      startIso: new Date(eatTodayStartUtcMs - 6 * DAY_MS).toISOString(),
      endIso: now.toISOString(),
      label: 'Last 7 Days (EAT)'
    };
  }

  if (period === 'month' || period === '30d') {
    return {
      startIso: new Date(eatTodayStartUtcMs - 29 * DAY_MS).toISOString(),
      endIso: now.toISOString(),
      label: 'Last 30 Days (EAT)'
    };
  }

  if (period === 'custom' && from && to) {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    if (fy && fm && fd && ty && tm && td) {
      const startMs = Date.UTC(fy, fm - 1, fd, 0, 0, 0, 0) - EAT_OFFSET_MS;
      const endMs = Date.UTC(ty, tm - 1, td, 23, 59, 59, 999) - EAT_OFFSET_MS;
      return {
        startIso: new Date(startMs).toISOString(),
        endIso: new Date(endMs).toISOString(),
        label: `Custom (${from} - ${to} EAT)`
      };
    }
  }

  return {
    startIso: new Date(Date.UTC(2024, 0, 1, 0, 0, 0, 0) - EAT_OFFSET_MS).toISOString(),
    endIso: now.toISOString(),
    label: 'All Time'
  };
}

/**
 * Builds an ILIKE SQL condition matching player name, @username (with/without leading '@'),
 * telegram_id, user id, and Ethiopian phone numbers in any format (09..., 07..., +251..., 251...).
 */
export function buildPlayerSearchCondition(
  rawSearch: string,
  params: any[],
  alias = 'u',
  includeId = true
): string {
  const trimmed = rawSearch.trim();
  const cleanSearch = trimmed.replace(/^@+/, '');
  params.push(`%${cleanSearch}%`);
  const rawIdx = params.length;

  const clauses = [
    `${alias}.full_name ILIKE $${rawIdx}`,
    `${alias}.phone ILIKE $${rawIdx}`,
    `${alias}.telegram_username ILIKE $${rawIdx}`,
    `CAST(${alias}.telegram_id AS TEXT) ILIKE $${rawIdx}`
  ];
  if (includeId) {
    clauses.push(`CAST(${alias}.id AS TEXT) ILIKE $${rawIdx}`);
  }

  const digits = trimmed.replace(/[^\d]/g, '');
  let coreDigits = '';
  if (/^251[79]\d{4,}$/.test(digits)) {
    coreDigits = digits.slice(3);
  } else if (/^0[79]\d{4,}$/.test(digits)) {
    coreDigits = digits.slice(1);
  } else if (/^[79]\d{4,}$/.test(digits)) {
    coreDigits = digits;
  }

  if (coreDigits) {
    params.push(`%0${coreDigits}%`, `%+251${coreDigits}%`, `%251${coreDigits}%`);
    const p1 = params.length - 2;
    const p2 = params.length - 1;
    const p3 = params.length;
    clauses.push(
      `${alias}.phone ILIKE $${p1}`,
      `${alias}.phone ILIKE $${p2}`,
      `${alias}.phone ILIKE $${p3}`
    );
  }

  return `(${clauses.join(' OR ')})`;
}
