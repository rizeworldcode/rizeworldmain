const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const JWT_ISSUER = 'rizeworld-backend';
const AUTH_AUDIENCE = 'rizeworld-app';
const RESET_AUDIENCE = 'rizeworld-password-reset';
const SALARY_AUDIENCE = 'rizeworld-salary-gate';

/**
 * Returns the configured JWT signing secret.
 * Never falls back to an insecure hardcoded string.
 */
function getJwtSecret() {
  const secret = process.env.SECRET_KEY;
  if (!secret || typeof secret !== 'string' || secret.trim().length < 16) {
    throw new Error(
      'Security configuration error: SECRET_KEY environment variable must be set and at least 16 characters long.'
    );
  }
  return secret;
}

/**
 * Validates required security configuration at startup without printing any secret values.
 */
function validateSecurityConfig() {
  getJwtSecret();
  if (!process.env.SALARY_SHEET_PASSWORD || String(process.env.SALARY_SHEET_PASSWORD).trim().length === 0) {
    console.warn('[Security Config Warning] SALARY_SHEET_PASSWORD is not configured; salary verification will reject requests.');
  }
}

/**
 * Computes a deterministic SHA-256 hex digest for storing OTPs or reset JTIs safely.
 */
function hashToken(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

/**
 * Constant-time comparison for UTF-8 strings (returns false on length mismatch).
 */
function timingSafeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Signs a general authentication session JWT.
 */
function signAuthToken(payload, expiresIn = '30d') {
  const secret = getJwtSecret();
  return jwt.sign(
    {
      ...payload,
      purpose: 'auth',
    },
    secret,
    {
      expiresIn,
      issuer: JWT_ISSUER,
      audience: AUTH_AUDIENCE,
    }
  );
}

/**
 * Verifies a general authentication JWT.
 * Rejects tokens issued for specialized purposes (e.g., password_reset, salary_verify).
 * Preserves compatibility with active legacy auth tokens that omit purpose/iss/aud.
 */
function verifyAuthToken(token) {
  const secret = getJwtSecret();
  const decoded = jwt.verify(token, secret);
  if (!decoded || typeof decoded !== 'object') {
    throw new Error('Invalid token payload');
  }
  if (decoded.purpose && decoded.purpose !== 'auth') {
    const err = new Error('Token purpose is not valid for general authentication');
    err.name = 'InvalidTokenPurposeError';
    throw err;
  }
  if (decoded.iss && decoded.iss !== JWT_ISSUER) {
    throw new Error('Invalid token issuer');
  }
  if (decoded.aud && decoded.aud !== AUTH_AUDIENCE) {
    throw new Error('Invalid token audience');
  }
  return decoded;
}

/**
 * Signs a short-lived, single-use password reset JWT bound to an admin account and JTI.
 */
function signPasswordResetToken({ id, email, jti }, expiresIn = '10m') {
  const secret = getJwtSecret();
  return jwt.sign(
    {
      id: String(id),
      email: String(email).toLowerCase().trim(),
      purpose: 'password_reset',
      jti,
    },
    secret,
    {
      expiresIn,
      issuer: JWT_ISSUER,
      audience: RESET_AUDIENCE,
    }
  );
}

/**
 * Verifies a password reset JWT with strict purpose, issuer, and audience checks.
 */
function verifyPasswordResetToken(token) {
  const secret = getJwtSecret();
  const decoded = jwt.verify(token, secret, {
    issuer: JWT_ISSUER,
    audience: RESET_AUDIENCE,
  });
  if (!decoded || decoded.purpose !== 'password_reset' || !decoded.id || !decoded.jti) {
    throw new Error('Invalid password reset token');
  }
  return decoded;
}

/**
 * Signs a short-lived salary gate verification token bound to the authenticated user.
 */
function signSalaryVerifyToken({ id, role }, expiresIn = '15m') {
  const secret = getJwtSecret();
  const jti = crypto.randomBytes(16).toString('hex');
  return jwt.sign(
    {
      id: String(id),
      role: String(role),
      purpose: 'salary_verify',
      jti,
    },
    secret,
    {
      expiresIn,
      issuer: JWT_ISSUER,
      audience: SALARY_AUDIENCE,
    }
  );
}

/**
 * Verifies a salary verification JWT against expected user identity, purpose, issuer, and audience.
 */
function verifySalaryToken(token, expectedUserId) {
  const secret = getJwtSecret();
  const decoded = jwt.verify(token, secret, {
    issuer: JWT_ISSUER,
    audience: SALARY_AUDIENCE,
  });
  if (!decoded || decoded.purpose !== 'salary_verify' || !decoded.id) {
    throw new Error('Invalid salary verification token');
  }
  if (expectedUserId && String(decoded.id) !== String(expectedUserId)) {
    throw new Error('Salary verification token does not match current user');
  }
  return decoded;
}

module.exports = {
  JWT_ISSUER,
  AUTH_AUDIENCE,
  RESET_AUDIENCE,
  SALARY_AUDIENCE,
  getJwtSecret,
  validateSecurityConfig,
  hashToken,
  timingSafeCompare,
  signAuthToken,
  verifyAuthToken,
  signPasswordResetToken,
  verifyPasswordResetToken,
  signSalaryVerifyToken,
  verifySalaryToken,
};
