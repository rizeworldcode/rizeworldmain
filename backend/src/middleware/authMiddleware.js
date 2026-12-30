const AppError = require('../utils/AppError');
const catchAsync = require('../utils/catchAsync');
const Admin = require('../models/adminModel');
const Student = require('../models/Staff'); // Student model maps to Staff collection
const cache = require('../utils/cache');
const { verifyAuthToken, verifySalaryToken } = require('../utils/jwtConfig');

function computeAdminAuthMeta(currentUser) {
  const isSuperAdmin =
    currentUser.role === 'superadmin' ||
    (!currentUser.role && (!currentUser.permissions || currentUser.permissions.length === 0));
  return {
    adminRole: isSuperAdmin ? 'superadmin' : 'subadmin',
    permissions: isSuperAdmin
      ? ['all']
      : (Array.isArray(currentUser.permissions) ? currentUser.permissions : []),
  };
}

exports.protect = catchAsync(async (req, res, next) => {
  // 1) Getting token and check if it's there
  let token;
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.jwt) {
    token = req.cookies.jwt;
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return next(
      new AppError('You are not logged in! Please log in to get access.', 401)
    );
  }

  // 2) Verify token signature, expiration, and purpose
  let decoded;
  try {
    decoded = verifyAuthToken(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(
        new AppError('Your session has expired! Please log in again.', 401)
      );
    }
    if (err.name === 'InvalidTokenPurposeError') {
      return next(
        new AppError('Invalid token purpose for this endpoint.', 401)
      );
    }
    return next(
      new AppError('Invalid session token! Please log in again.', 401)
    );
  }

  // 3) High-speed user lookup with 30s cache and DB-backed roles/permissions
  const cacheKey = `auth:user:${decoded.id}`;

  const userAuthData = await cache.fetchOrCompute(cacheKey, async () => {
    let currentUser = null;
    let userRole = decoded.role;

    if (!userRole) {
      currentUser = await Admin.findById(decoded.id)
        .select('name email role permissions isActive passwordChangedAt')
        .lean();
      if (currentUser) {
        userRole = 'admin';
      } else {
        currentUser = await Student.findById(decoded.id)
          .select('name employeeId email role permissions isRemoved department reportingPerson')
          .lean();
        if (currentUser) {
          userRole = 'student';
        }
      }
    } else if (userRole === 'admin') {
      currentUser = await Admin.findById(decoded.id)
        .select('name email role permissions isActive passwordChangedAt')
        .lean();
    } else if (userRole === 'student' || userRole === 'staff') {
      currentUser = await Student.findById(decoded.id)
        .select('name employeeId email role permissions isRemoved department reportingPerson')
        .lean();
      userRole = 'student'; // Normalize staff/student to 'student'
    }

    if (!currentUser) return null;
    return { currentUser, userRole };
  }, 30);

  if (!userAuthData || !userAuthData.currentUser) {
    cache.del(cacheKey);
    return next(
      new AppError(
        'The user belonging to this token does no longer exist.',
        401
      )
    );
  }

  const { currentUser, userRole } = userAuthData;

  if (userRole === 'admin' && currentUser.isActive === false) {
    cache.del(cacheKey);
    return next(
      new AppError(
        'This administrator account has been deactivated. Please contact Super Admin.',
        401
      )
    );
  }

  if (userRole === 'student' && currentUser.isRemoved) {
    cache.del(cacheKey);
    return next(
      new AppError(
        'This account has been removed. Please contact admin.',
        401
      )
    );
  }

  // Check if password was changed after this token was issued
  if (currentUser.passwordChangedAt && decoded.iat) {
    const changedTimestamp = parseInt(
      new Date(currentUser.passwordChangedAt).getTime() / 1000,
      10
    );
    if (decoded.iat < changedTimestamp - 1) {
      cache.del(cacheKey);
      return next(
        new AppError(
          'Password was recently changed! Please log in again.',
          401
        )
      );
    }
  }

  // Populate verified identity, DB-backed role, and DB-backed permissions
  req.user = currentUser;
  req.role = userRole;
  if (userRole === 'admin') {
    const meta = computeAdminAuthMeta(currentUser);
    req.adminRole = meta.adminRole;
    req.permissions = meta.permissions;
  } else {
    req.adminRole = null;
    req.permissions = Array.isArray(currentUser.permissions) ? currentUser.permissions : [];
  }

  next();
});

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401));
    }
    if (!roles.includes(req.role)) {
      return next(
        new AppError('You do not have permission to perform this action', 403)
      );
    }
    next();
  };
};

/**
 * Requires an active authenticated Admin collection account (superadmin or subadmin).
 */
exports.requireAdmin = (req, res, next) => {
  if (!req.user) {
    return next(new AppError('Authentication required.', 401));
  }
  if (req.role !== 'admin' || req.user.isActive === false) {
    return next(
      new AppError('Access denied: Administrator privileges required.', 403)
    );
  }
  next();
};

/**
 * Requires an active authenticated Super Admin account.
 */
exports.requireSuperAdmin = (req, res, next) => {
  if (!req.user) {
    return next(new AppError('Authentication required.', 401));
  }
  if (req.role !== 'admin' || req.user.isActive === false || req.adminRole !== 'superadmin') {
    return next(
      new AppError('Access denied: Super Admin privileges required.', 403)
    );
  }
  next();
};

/**
 * Requires either:
 * - An active Super Admin, OR
 * - An active Sub-Admin whose DB permissions include at least one key in requiredPermissions, OR
 * - (When explicitly configured) an active Staff member matching allowStaffRoles / allowAnyStaff.
 */
exports.requirePermission = (requiredPermissions, options = {}) => {
  const keys = Array.isArray(requiredPermissions)
    ? requiredPermissions
    : [requiredPermissions];
  const allowStaffRoles = Array.isArray(options.allowStaffRoles)
    ? options.allowStaffRoles.map((r) => String(r).toLowerCase())
    : [];
  const allowAnyStaff = Boolean(options.allowAnyStaff);

  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401));
    }

    if (req.role === 'admin') {
      if (req.user.isActive === false) {
        return next(new AppError('Administrator account is inactive.', 403));
      }
      if (req.adminRole === 'superadmin') {
        return next();
      }
      const perms = Array.isArray(req.permissions) ? req.permissions : [];
      if (perms.includes('all') || keys.some((k) => perms.includes(k))) {
        return next();
      }
      return next(
        new AppError('Access denied: Missing required module permission.', 403)
      );
    }

    if (req.role === 'student') {
      if (req.user.isRemoved) {
        return next(new AppError('Staff account has been removed.', 401));
      }
      if (allowAnyStaff) {
        return next();
      }
      const staffRole = String(req.user.role || '').trim().toLowerCase();
      if (allowStaffRoles.length > 0 && allowStaffRoles.includes(staffRole)) {
        return next();
      }
      return next(
        new AppError('Access denied: Insufficient permissions for this resource.', 403)
      );
    }

    return next(
      new AppError('Access denied: Invalid account role.', 403)
    );
  };
};

/**
 * Verifies a short-lived salary gate token issued by POST /api/staff/salary-sheet/verify.
 */
exports.requireSalaryVerification = (req, res, next) => {
  if (!req.user) {
    return next(new AppError('Authentication required.', 401));
  }
  const token =
    req.headers['x-salary-token'] ||
    req.body?.verificationToken ||
    req.cookies?.salaryVerifyToken;

  if (!token) {
    return next(new AppError('Salary verification token is required.', 403));
  }

  try {
    verifySalaryToken(String(token), req.user._id);
    return next();
  } catch (err) {
    return next(
      new AppError('Invalid or expired salary verification token.', 403)
    );
  }
};
