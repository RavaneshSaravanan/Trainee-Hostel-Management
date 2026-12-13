import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Role } from '../models/Role.js';
import {
  SUPER_ROLE,
  DEFAULT_ROLES,
  normalizeRole,
  hasTraineesParent,
  hasTraineeSubPermission,
} from '../defaults.js';
import { getJwtSecret } from '../config/jwt.js';
import { isDbConnectivityError } from '../config/db.js';

export async function auth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace(/^Bearer\s+/i, '');
    if (!token) {
      return res.status(401).json({ error: 'Please sign in again.' });
    }

    let decoded;
    try {
      const secret = getJwtSecret();
      decoded = jwt.verify(token, secret);
    } catch {
      return res.status(401).json({ error: 'Please sign in again.' });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'Database service is temporarily unavailable. Please retry in a moment.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }

    const user = await User.findOne({ id: decoded.id, active: true }).maxTimeMS(8000);
    if (!user) {
      return res.status(401).json({ error: 'Please sign in again.' });
    }

    req.user = user;
    next();
  } catch (err) {
    if (isDbConnectivityError(err)) {
      return res.status(503).json({
        error: 'Database service timed out or is temporarily unavailable. Please retry shortly.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }
    return res.status(401).json({ error: 'Please sign in again.' });
  }
}

export function requireSuper(req, res, next) {
  if (!req.user || req.user.roleId !== SUPER_ROLE) {
    return res.status(403).json({ error: 'Super Admin only.' });
  }
  next();
}

/**
 * Server-side authorization guard for Reports module:
 * - Super Admin: granted full access.
 * - Warden: strictly blocked (HTTP 403 Forbidden).
 * - Custom roles: verified dynamically against role.pages permissions matrix in MongoDB.
 */
export async function requireReports(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please sign in again.' });
  }

  // Super Admin always has full access
  if (req.user.roleId === SUPER_ROLE) {
    return next();
  }

  // Explicitly deny Warden role from accessing Reports on the backend
  if (req.user.roleId === 'warden') {
    return res.status(403).json({
      error: 'Access denied: Warden role is not authorized to access Reports.',
    });
  }

  // For other roles, inspect the role's permitted pages in DB
  try {
    let role = await Role.findOne({ id: req.user.roleId }).maxTimeMS(8000).lean();
    if (!role) {
      role = DEFAULT_ROLES.find((r) => r.id === req.user.roleId);
    }
    if (!role || !Array.isArray(role.pages) || !role.pages.includes('reports')) {
      return res.status(403).json({
        error: `Access denied: Your role (${role ? role.name : req.user.roleId}) is not authorized to access Reports.`,
      });
    }
    next();
  } catch (err) {
    if (isDbConnectivityError(err)) {
      return res.status(503).json({
        error: 'Database service is temporarily unavailable while checking permissions.',
        code: 'DATABASE_UNAVAILABLE',
        retryable: true,
      });
    }
    return res.status(500).json({ error: 'Authorization error checking role permissions.' });
  }
}

export async function loadUserRole(user) {
  if (!user) return null;
  let role = await Role.findOne({ id: user.roleId }).maxTimeMS(8000).lean();
  if (!role) {
    role = DEFAULT_ROLES.find((r) => r.id === user.roleId) || null;
  }
  return role ? normalizeRole(role) : null;
}

/**
 * Granular authorization guard for the Trainees parent permission and its four child pages
 * ('all', 'incomplete', 'pending', 'rooms').
 */
export function requireTraineePermission(...allowedSubKeys) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Please sign in again.' });
    }
    if (req.user.roleId === SUPER_ROLE) {
      return next();
    }

    try {
      const role = await loadUserRole(req.user);
      if (!role || !hasTraineesParent(role)) {
        return res.status(403).json({
          error: `Access denied: Your role (${role ? role.name : req.user.roleId}) does not have access to the Trainees module.`,
          code: 'FORBIDDEN_TRAINEES_PARENT',
        });
      }

      if (allowedSubKeys.length > 0 && !allowedSubKeys.some((k) => hasTraineeSubPermission(role, k))) {
        return res.status(403).json({
          error: `Access denied: Your role (${role.name}) does not have permission for this Trainee section.`,
          code: 'FORBIDDEN_TRAINEE_SUBPAGE',
        });
      }

      return next();
    } catch (err) {
      if (isDbConnectivityError(err)) {
        return res.status(503).json({
          error: 'Database service is temporarily unavailable while checking permissions.',
          code: 'DATABASE_UNAVAILABLE',
          retryable: true,
        });
      }
      return res.status(500).json({ error: 'Authorization error checking role permissions.' });
    }
  };
}

/**
 * Authorization guard for standard assignable page permissions (e.g. 'attendance-report').
 * Super Admin always has full access; all other roles must explicitly include pageId in role.pages.
 */
export function requirePagePermission(pageId) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Please sign in again.' });
    }
    if (req.user.roleId === SUPER_ROLE) {
      return next();
    }

    try {
      const role = await loadUserRole(req.user);
      if (!role || !Array.isArray(role.pages) || !role.pages.includes(pageId)) {
        return res.status(403).json({
          error: `Access denied: Your role (${role ? role.name : req.user.roleId}) is not authorized to access ${pageId}.`,
          code: 'FORBIDDEN_PAGE',
        });
      }
      return next();
    } catch (err) {
      if (isDbConnectivityError(err)) {
        return res.status(503).json({
          error: 'Database service is temporarily unavailable while checking permissions.',
          code: 'DATABASE_UNAVAILABLE',
          retryable: true,
        });
      }
      return res.status(500).json({ error: 'Authorization error checking role permissions.' });
    }
  };
}
