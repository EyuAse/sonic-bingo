export interface NormalizedPhoneVariants {
  canonical: string | null;
  alt: string | null;
}

export interface ParsedPhoneTransferQuery {
  isValidPhoneQuery: boolean;
  canonical: string | null;
  alt: string | null;
  intlNoPlus: string | null;
  likePatterns: string[];
  isCompletePhone: boolean;
}

/**
 * Normalizes Ethiopian phone formats (+2519..., 2519..., 9..., 09..., +2517..., 2517..., 7..., 07...)
 * into canonical `09xxxxxxxx` / `07xxxxxxxx` plus `+251...` variant for matching.
 */
export function normalizeEthiopianPhone(rawPhone?: string | null): NormalizedPhoneVariants {
  if (!rawPhone || typeof rawPhone !== 'string' || !rawPhone.trim()) {
    return { canonical: null, alt: null };
  }
  const trimmed = rawPhone.trim();
  const digitsOnly = trimmed.replace(/\D+/g, '');
  if (digitsOnly.startsWith('251') && digitsOnly.length === 12) {
    const local9 = digitsOnly.slice(3);
    return { canonical: `0${local9}`, alt: `+251${local9}` };
  }
  if ((digitsOnly.startsWith('09') || digitsOnly.startsWith('07')) && digitsOnly.length === 10) {
    return { canonical: digitsOnly, alt: `+251${digitsOnly.slice(1)}` };
  }
  if ((digitsOnly.startsWith('9') || digitsOnly.startsWith('7')) && digitsOnly.length === 9) {
    return { canonical: `0${digitsOnly}`, alt: `+251${digitsOnly}` };
  }
  return { canonical: trimmed, alt: trimmed };
}

/**
 * Parses a fund-transfer lookup query strictly as an Ethiopian phone number.
 * Rejects @usernames, names, or strings containing letters/symbols other than leading '+' and separators.
 */
export function parsePhoneTransferQuery(rawQuery: string): ParsedPhoneTransferQuery {
  const compact = String(rawQuery || '').trim().replace(/[\s\-()]/g, '');
  if (!compact || !/^\+?\d+$/.test(compact)) {
    return {
      isValidPhoneQuery: false,
      canonical: null,
      alt: null,
      intlNoPlus: null,
      likePatterns: [],
      isCompletePhone: false,
    };
  }

  const digits = compact.startsWith('+') ? compact.slice(1) : compact;
  if (digits.length < 4) {
    return {
      isValidPhoneQuery: false,
      canonical: null,
      alt: null,
      intlNoPlus: null,
      likePatterns: [],
      isCompletePhone: false,
    };
  }

  // Complete 12-digit format: 2519xxxxxxxx or 2517xxxxxxxx
  if ((digits.startsWith('2519') || digits.startsWith('2517')) && digits.length === 12) {
    const local9 = digits.slice(3);
    return {
      isValidPhoneQuery: true,
      canonical: `0${local9}`,
      alt: `+251${local9}`,
      intlNoPlus: `251${local9}`,
      likePatterns: [],
      isCompletePhone: true,
    };
  }

  // Complete 10-digit format: 09xxxxxxxx or 07xxxxxxxx
  if ((digits.startsWith('09') || digits.startsWith('07')) && digits.length === 10) {
    const local9 = digits.slice(1);
    return {
      isValidPhoneQuery: true,
      canonical: digits,
      alt: `+251${local9}`,
      intlNoPlus: `251${local9}`,
      likePatterns: [],
      isCompletePhone: true,
    };
  }

  // Complete 9-digit local format: 9xxxxxxxx or 7xxxxxxxx
  if ((digits.startsWith('9') || digits.startsWith('7')) && digits.length === 9) {
    return {
      isValidPhoneQuery: true,
      canonical: `0${digits}`,
      alt: `+251${digits}`,
      intlNoPlus: `251${digits}`,
      likePatterns: [],
      isCompletePhone: true,
    };
  }

  // Partial prefix (at least 4 digits total; rejects invalid non-Ethiopian prefixes)
  let core: string | null = null;
  if (digits.startsWith('251')) {
    const rest = digits.slice(3);
    if ((rest.startsWith('9') || rest.startsWith('7')) && rest.length >= 1 && rest.length < 9) {
      core = rest;
    }
  } else if ((digits.startsWith('09') || digits.startsWith('07')) && digits.length < 10) {
    core = digits.slice(1);
  } else if ((digits.startsWith('9') || digits.startsWith('7')) && digits.length < 9) {
    core = digits;
  }

  if (!core) {
    return {
      isValidPhoneQuery: false,
      canonical: null,
      alt: null,
      intlNoPlus: null,
      likePatterns: [],
      isCompletePhone: false,
    };
  }

  return {
    isValidPhoneQuery: true,
    canonical: null,
    alt: null,
    intlNoPlus: null,
    likePatterns: [`0${core}%`, `+251${core}%`, `251${core}%`],
    isCompletePhone: false,
  };
}

/**
 * Appends parameterized SQL placeholders matching registered phone numbers only.
 */
export function buildStrictPhoneSearchSql(
  rawQuery: string,
  params: any[],
  alias = ''
): { isValid: boolean; sql: string; canonicalExact: string | null } {
  const parsed = parsePhoneTransferQuery(rawQuery);
  if (!parsed.isValidPhoneQuery) {
    return { isValid: false, sql: 'FALSE', canonicalExact: null };
  }

  const col = alias ? `TRIM(${alias}.phone)` : 'TRIM(phone)';
  if (parsed.isCompletePhone && parsed.canonical && parsed.alt && parsed.intlNoPlus) {
    const p1 = params.push(parsed.canonical);
    const p2 = params.push(parsed.alt);
    const p3 = params.push(parsed.intlNoPlus);
    return {
      isValid: true,
      sql: `(COALESCE(NULLIF(${col}, ''), '') <> '' AND ${col} IN ($${p1}, $${p2}, $${p3}))`,
      canonicalExact: parsed.canonical,
    };
  }

  const [pat0, patPlus, pat251] = parsed.likePatterns;
  const p1 = params.push(pat0);
  const p2 = params.push(patPlus);
  const p3 = params.push(pat251);
  return {
    isValid: true,
    sql: `(COALESCE(NULLIF(${col}, ''), '') <> '' AND (${col} LIKE $${p1} OR ${col} LIKE $${p2} OR ${col} LIKE $${p3}))`,
    canonicalExact: null,
  };
}
