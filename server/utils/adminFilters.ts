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
