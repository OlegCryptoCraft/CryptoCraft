/**
 * JWT Authentication Middleware
 * 
 * Обробляє JWT токени, перевіряє авторизацію та встановлює контекст користувача.
 * Підтримує role-based permissions та protected routes.
 */

import * as jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { prisma, User } from '@/database/prisma';
import Logger from '@/utils/logger';

// Типи для JWT та користувача
export interface JWTPayload {
  userId: string;
  walletAddress: string;
  role: UserRole;
  exp: number;
  iat: number;
}

export interface AuthenticatedUser extends User {
  role: UserRole;
  walletAddress: string; // Гарантуємо що walletAddress завжди присутній в аутентифікованого користувача
}

export enum UserRole {
  USER = 'USER',
  ADMIN = 'ADMIN',
  MODERATOR = 'MODERATOR',
  DEVELOPER = 'DEVELOPER'
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

export class AuthError extends Error {
  constructor(message: string, public code: string, public statusCode: number = 401) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Генерація JWT токену
 */
export function generateJWT(user: User, role: UserRole = UserRole.USER): string {
  const payload: Omit<JWTPayload, 'exp' | 'iat'> = {
    userId: user.id,
    walletAddress: user.walletAddress,
    role: role
  };

  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is required');
  }

  const jwtSecret = process.env.JWT_SECRET;
  
  // Simplified JWT generation for development
  const token = jwt.sign(payload, jwtSecret, { expiresIn: '24h' });

  Logger.info('JWT token generated', {
    userId: user.id,
    walletAddress: user.walletAddress,
    role
  });

  return token;
}

/**
 * Верифікація JWT токену
 */
export function verifyJWT(token: string): JWTPayload {
  try {
    if (!process.env.JWT_SECRET) {
      throw new AuthError('JWT_SECRET not configured', 'JWT_SECRET_MISSING', 500);
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      issuer: 'cryptocraft-api',
      audience: 'cryptocraft-users'
    }) as JWTPayload;

    return payload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new AuthError('Token expired', 'TOKEN_EXPIRED', 401);
    } else if (error instanceof jwt.JsonWebTokenError) {
      throw new AuthError('Invalid token', 'INVALID_TOKEN', 401);
    } else {
      throw new AuthError('Token verification failed', 'TOKEN_VERIFICATION_FAILED', 401);
    }
  }
}

/**
 * Middleware для перевірки JWT токену
 */
export function authenticateJWT(optional: boolean = false) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      
      if (!authHeader) {
        if (optional) {
          return next();
        }
        return res.status(401).json({
          error: 'Authentication required',
          code: 'AUTH_REQUIRED'
        });
      }

      const token = authHeader.startsWith('Bearer ') 
        ? authHeader.substring(7) 
        : authHeader;

      if (!token) {
        if (optional) {
          return next();
        }
        return res.status(401).json({
          error: 'Authentication required',
          code: 'AUTH_REQUIRED'
        });
      }

      // Верифікація токену
      const payload = verifyJWT(token);

      // Отримання користувача з бази даних
      const user = await prisma.user.findUnique({
        where: { id: payload.userId }
      });

      if (!user) {
        return res.status(401).json({
          error: 'User not found',
          code: 'USER_NOT_FOUND'
        });
      }

      if (!user.isActive) {
        return res.status(401).json({
          error: 'User account is deactivated',
          code: 'USER_DEACTIVATED'
        });
      }

      // Додавання користувача до request object
      req.user = {
        ...user,
        role: payload.role
      };

      // Оновлення часу останнього входу
      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() }
      });

      Logger.debug('User authenticated successfully', {
        userId: user.id,
        walletAddress: user.walletAddress,
        role: payload.role
      });

      next();

    } catch (error) {
      if (error instanceof AuthError) {
        return res.status(error.statusCode).json({
          error: error.message,
          code: error.code
        });
      }

      Logger.error('Authentication error', { error });
      return res.status(500).json({
        error: 'Internal authentication error',
        code: 'AUTH_INTERNAL_ERROR'
      });
    }
  };
}

/**
 * Middleware для перевірки ролей користувача
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: 'Insufficient permissions',
        code: 'INSUFFICIENT_PERMISSIONS',
        requiredRoles: allowedRoles,
        userRole: req.user.role
      });
      return;
    }

    next();
  };
}

/**
 * Middleware для перевірки власності ресурсу
 */
export function requireOwnership(getResourceUserId: (req: AuthRequest) => string | Promise<string>) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }

    try {
      const resourceUserId = await getResourceUserId(req);
      
      // Адміни та модератори можуть працювати з будь-якими ресурсами
      if ([UserRole.ADMIN, UserRole.MODERATOR].includes(req.user.role)) {
        return next();
      }

      // Звичайні користувачі можуть працювати тільки зі своїми ресурсами
      if (req.user.id !== resourceUserId) {
        return res.status(403).json({
          error: 'Access denied: not resource owner',
          code: 'NOT_RESOURCE_OWNER'
        });
      }

      next();

    } catch (error) {
      Logger.error('Ownership check error', { error });
      return res.status(500).json({
        error: 'Ownership verification failed',
        code: 'OWNERSHIP_CHECK_FAILED'
      });
    }
  };
}

/**
 * Функція для створення сесії користувача
 */
export async function createUserSession(user: User, role: UserRole = UserRole.USER): Promise<{
  token: string;
  sessionId: string;
}> {
  // Генерація JWT токену
  const token = generateJWT(user, role);

  // Збереження сесії в базі даних
  const session = await prisma.userSession.create({
    data: {
      userId: user.id,
      token: token,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 години
    }
  });

  Logger.info('User session created', {
    userId: user.id,
    sessionId: session.id,
    expiresAt: session.expiresAt
  });

  return {
    token,
    sessionId: session.id
  };
}

/**
 * Функція для завершення сесії користувача
 */
export async function destroyUserSession(token: string): Promise<void> {
  try {
    await prisma.userSession.deleteMany({
      where: { token }
    });

    Logger.info('User session destroyed', { token: token.substring(0, 10) + '...' });
  } catch (error) {
    Logger.error('Failed to destroy session', { error });
  }
}

/**
 * Middleware для обробки logout
 */
export function handleLogout() {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (authHeader) {
        const token = authHeader.startsWith('Bearer ') 
          ? authHeader.substring(7) 
          : authHeader;
        
        await destroyUserSession(token);
      }

      res.status(200).json({
        success: true,
        message: 'Logged out successfully'
      });

    } catch (error) {
      Logger.error('Logout error', { error });
      res.status(500).json({
        error: 'Logout failed',
        code: 'LOGOUT_FAILED'
      });
    }
  };
}