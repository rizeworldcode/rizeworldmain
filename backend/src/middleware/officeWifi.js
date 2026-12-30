/**
 * Middleware to restrict clock-in/clock-out to office WiFi IPs (IPv4 & IPv6).
 *
 * Set environment variables (supports any combination):
 *   OFFICE_WIFI_IPS   — comma-separated exact IPs or CIDR/prefix ranges
 *                       Example: "49.36.240.207,2409:4090:a032:1c11::/64"
 *   OFFICE_WIFI_IP    — single or comma-separated IPs/CIDRs
 *   OFFICE_WIFI_IPV4  — optional IPv4 address(es)/CIDR(s)
 *   OFFICE_WIFI_IPV6  — optional IPv6 address(es)/prefix(es)
 *   NODE_ENV          — set to "development" to skip the check locally
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalize a raw IP string:
 *  - Takes the first IP in an x-forwarded-for chain
 *  - Strips surrounding quotes
 *  - Strips IPv6 zone IDs (%eth0)
 *  - Unwraps bracket notation ([::1] -> ::1)
 *  - Strips IPv4-mapped prefix (::ffff:1.2.3.4 -> 1.2.3.4)
 *  - Lowercases for consistent comparison
 */
const normalizeIp = (ip) => {
  if (!ip) return '';
  let clean = String(ip).split(',')[0].trim().replace(/^["']|["']$/g, '').trim();
  if (clean.startsWith('[') && clean.endsWith(']')) clean = clean.slice(1, -1);
  clean = clean.split('%')[0].trim().toLowerCase();
  if (clean.startsWith('::ffff:')) {
    const mapped = clean.slice(7);
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(mapped)) {
      clean = mapped;
    }
  }
  return clean;
};

const isIpv4 = (ip) => {
  if (typeof ip !== 'string') return false;
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
};

const isIpv6 = (ip) => typeof ip === 'string' && ip.includes(':');

/**
 * Convert an IPv4 address string to a 32-bit unsigned integer.
 */
const ipv4ToInt = (ip) =>
  ip.split('.').reduce((acc, octet) => (acc << 8) + parseInt(octet, 10), 0) >>> 0;

/**
 * Check whether an IPv4 address falls inside a CIDR block (e.g. 192.168.1.0/24).
 */
const ipv4InCidr = (ip, cidr) => {
  if (!isIpv4(ip)) return false;
  const [rawBase, bitsStr] = cidr.split('/');
  const base = normalizeIp(rawBase);
  if (!isIpv4(base)) return false;
  const prefixLen = bitsStr !== undefined ? parseInt(bitsStr, 10) : 32;
  if (Number.isNaN(prefixLen) || prefixLen < 0 || prefixLen > 32) return false;
  if (prefixLen === 0) return true;
  const mask = (~0 << (32 - prefixLen)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
};

/**
 * Expand a (possibly compressed) IPv6 address to 32 hex characters.
 * Handles '::' compression.
 */
const expandIpv6 = (ip) => {
  const halves = ip.split('::');
  if (halves.length > 2) return '';
  const left  = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return '';
  const middle = Array(missing).fill('0000');
  return [...left, ...middle, ...right].map((g) => g.padStart(4, '0')).join('');
};

/**
 * Convert an expanded 32-hex-char IPv6 address into a 128-bit BigInt.
 */
const ipv6ToBigInt = (ip) => {
  const expanded = expandIpv6(ip);
  if (expanded.length !== 32 || !/^[0-9a-f]{32}$/.test(expanded)) return null;
  return BigInt('0x' + expanded);
};

/**
 * Check whether an IPv6 address falls inside a prefix (e.g. 2409:4090:a032:1c11::/64).
 */
const ipv6InPrefix = (ip, prefix) => {
  if (!isIpv6(ip)) return false;
  const [rawBase, bitsStr] = prefix.split('/');
  const base = normalizeIp(rawBase);
  if (!isIpv6(base)) return false;
  const prefixLen = bitsStr !== undefined ? parseInt(bitsStr, 10) : 128;
  if (Number.isNaN(prefixLen) || prefixLen < 0 || prefixLen > 128) return false;
  if (prefixLen === 0) return true;

  const ipVal = ipv6ToBigInt(ip);
  const baseVal = ipv6ToBigInt(base);
  if (ipVal === null || baseVal === null) return false;

  const shift = BigInt(128 - prefixLen);
  return (ipVal >> shift) === (baseVal >> shift);
};

/**
 * Return true if `ip` matches `rule`, where rule may be:
 *   - An exact IPv4          "49.36.240.207"
 *   - An exact IPv6          "2409:4090:a032:1c11:944e:5076:de25:bdb9"
 *   - An IPv4 CIDR           "49.36.240.0/24"
 *   - An IPv6 prefix         "2409:4090:a032:1c11::/64"
 */
const ipMatchesRule = (ip, rule) => {
  const normIp = normalizeIp(ip);
  const cleanRule = String(rule || '').trim().replace(/^["']|["']$/g, '').trim().toLowerCase();
  if (!normIp || !cleanRule) return false;

  if (cleanRule.includes('/')) {
    return cleanRule.includes(':') ? ipv6InPrefix(normIp, cleanRule) : ipv4InCidr(normIp, cleanRule);
  }

  const normRule = normalizeIp(cleanRule);
  if (isIpv6(normIp) && isIpv6(normRule)) {
    const ipExpanded = expandIpv6(normIp);
    const ruleExpanded = expandIpv6(normRule);
    return Boolean(ipExpanded) && ipExpanded === ruleExpanded;
  }

  if (isIpv4(normIp) && isIpv4(normRule)) {
    return normIp === normRule;
  }

  return false;
};

// ---------------------------------------------------------------------------
// Allowed-rule list (built from environment variables)
// ---------------------------------------------------------------------------

/**
 * Returns the list of allowed IP rules (IPv4 & IPv6).
 * Localhost entries are always included for dev/admin tooling.
 *
 * Add your office WiFi IPs/ranges to .env or hosting Environment Variables:
 *   OFFICE_WIFI_IPS=49.36.240.207,2409:4090:a032:1c11::/64
 */
const getAllowedRules = () => {
  const envValues = [
    process.env.OFFICE_WIFI_IPS,
    process.env.OFFICE_WIFI_IP,
    process.env.OFFICE_WIFI_IPV4,
    process.env.OFFICE_WIFI_IPV6,
  ].filter(Boolean);

  const envRules = envValues
    .join(',')
    .split(/[,\s;]+/)
    .map((r) => r.trim().replace(/^["']|["']$/g, '').trim().toLowerCase())
    .filter(Boolean);

  const localhostRules = ['::1', '127.0.0.1'];

  return [...new Set([...localhostRules, ...envRules])];
};

// ---------------------------------------------------------------------------
// Core check
// ---------------------------------------------------------------------------

/**
 * Extract the real client IP from a request, checking common proxy headers.
 */
const extractClientIp = (req) => {
  const raw =
    req.headers['cf-connecting-ip'] ||
    req.headers['x-forwarded-for']  ||
    req.headers['x-real-ip']        ||
    req.headers['x-client-ip']      ||
    req.socket?.remoteAddress       ||
    req.connection?.remoteAddress   ||
    req.ip                          ||
    '';
  return normalizeIp(raw);
};

/**
 * Returns true when the request comes from an allowed office IP or range.
 */
const isOfficeWifi = (req) => {
  const clientIp = extractClientIp(req);
  const rules    = getAllowedRules();
  const allowed  = rules.some((rule) => ipMatchesRule(clientIp, rule));

  console.log('[officeWifi]', { clientIp, rules, allowed });

  return allowed;
};

// ---------------------------------------------------------------------------
// Express middleware
// ---------------------------------------------------------------------------

const requireOfficeWifi = (req, res, next) => {
  // Bypass wifi check for admin role
  if (req.role === 'admin' || req.user?.role === 'admin' || (req.user?.role && req.user.role.toLowerCase() === 'admin')) {
    return next();
  }

  // Skip check in local development so engineers can test without the office network
  if (process.env.NODE_ENV === 'development') {
    console.log('[officeWifi] development mode — WiFi check skipped');
    return next();
  }

  if (!isOfficeWifi(req)) {
    return res.status(403).json({
      success: false,
      message: 'You must be connected to the company WiFi to clock in or clock out.',
    });
  }

  next();
};

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  requireOfficeWifi,
  isOfficeWifi,
  normalizeIp,
  getAllowedRules,
  // Exposed for unit tests
  ipMatchesRule,
  ipv4InCidr,
  ipv6InPrefix,
};
