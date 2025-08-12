/**
 * AuthService - Сервіс для авторизації та управління користувачами
 * 
 * Реалізує реєстрацію, вхід, управління ролями та Solana wallet підключення.
 */

import { prisma, User, CreateUserInput } from '@/database/prisma';
import { generateJWT, createUserSession, UserRole, JWTPayload, verifyJWT } from '@/middleware/auth';
import Logger from '@/utils/logger';
import { PublicKey } from '@solana/web3.js';
import crypto from 'crypto';

export interface AuthResponse {
  success: boolean;
  user?: User;
  token?: string;
  sessionId?: string;
  error?: string;
}

export interface LoginRequest {
  walletAddress: string;
  signature: string;
  message: string;
  timestamp: number;
}

export interface RegisterRequest {
  walletAddress: string;
  signature: string;
  message: string;
  timestamp: number;
  username?: string;
  email?: string;
}

export class AuthService {
  private readonly MESSAGE_VALIDITY_WINDOW = 5 * 60 * 1000; // 5 хвилин

  /**
   * Генерація повідомлення для підпису wallet
   */
  generateAuthMessage(walletAddress: string, action: 'login' | 'register' = 'login'): {
    message: string;
    timestamp: number;
  } {
    const timestamp = Date.now();
    const nonce = crypto.randomBytes(16).toString('hex');
    
    const message = [
      `CryptoCraft API - ${action.toUpperCase()}`,
      `Wallet: ${walletAddress}`,
      `Timestamp: ${timestamp}`,
      `Nonce: ${nonce}`,
      '',
      'This message is used to authenticate your wallet.',
      'Only sign this message if you trust this application.'
    ].join('\n');

    Logger.info('Auth message generated', {
      walletAddress,
      action,
      timestamp,
      nonce
    });

    return { message, timestamp };
  }

  /**
   * Перевірка підпису Solana wallet
   */
  async verifyWalletSignature(
    walletAddress: string,
    signature: string,
    message: string,
    timestamp: number
  ): Promise<boolean> {
    try {
      // Test-mode shortcut (integration): приймаємо мок-підписи тільки коли явно дозволено
      if (process.env.AUTH_TEST_MODE === 'true' && signature?.startsWith('mock_')) {
        return true;
      }
      // Перевірка часу дійсності повідомлення
      const now = Date.now();
      if (now - timestamp > this.MESSAGE_VALIDITY_WINDOW) {
        Logger.warn('Message timestamp expired', {
          walletAddress,
          timestamp,
          now,
          maxAge: this.MESSAGE_VALIDITY_WINDOW
        });
        return false;
      }

      // Перевірка формату wallet address
      try {
        new PublicKey(walletAddress);
      } catch (error) {
        Logger.warn('Invalid wallet address format', { walletAddress });
        return false;
      }

      // У реальному проекті тут буде перевірка криптографічного підпису
      // Для розробки використаємо базову перевірку
      const expectedMessage = message.includes(walletAddress) && 
                             message.includes(timestamp.toString());

      if (!expectedMessage) {
        Logger.warn('Message format validation failed', {
          walletAddress,
          messageIncludes: {
            walletAddress: message.includes(walletAddress),
            timestamp: message.includes(timestamp.toString())
          }
        });
        return false;
      }

      // TODO: Додати реальну перевірку ED25519 підпису Solana
      // const publicKey = new PublicKey(walletAddress);
      // const messageBytes = new TextEncoder().encode(message);
      // const signatureBytes = Buffer.from(signature, 'base64');
      // return nacl.sign.detached.verify(messageBytes, signatureBytes, publicKey.toBytes());

      Logger.info('Wallet signature verified (development mode)', {
        walletAddress,
        signatureLength: signature.length
      });

      return true;

    } catch (error) {
      Logger.error('Signature verification failed', {
        error,
        walletAddress,
        signatureLength: signature?.length
      });
      return false;
    }
  }

  /**
   * Реєстрація нового користувача
   */
  async register(request: RegisterRequest): Promise<AuthResponse> {
    try {
      // Перевірка підпису
      const isValidSignature = await this.verifyWalletSignature(
        request.walletAddress,
        request.signature,
        request.message,
        request.timestamp
      );

      if (!isValidSignature) {
        return {
          success: false,
          error: 'Invalid wallet signature'
        };
      }

      // Перевірка чи користувач вже існує
      const existingUser = await prisma.user.findUnique({
        where: { walletAddress: request.walletAddress }
      });

      if (existingUser) {
        return {
          success: false,
          error: 'User already exists. Use login instead.'
        };
      }

      // Створення нового користувача
      const userData: CreateUserInput = {
        walletAddress: request.walletAddress,
        username: request.username,
        email: request.email,
        isActive: true,
        isVerified: false
      };

      const user = await prisma.user.create({
        data: userData
      });

      // Створення сесії
      const session = await createUserSession(user, UserRole.USER);

      Logger.info('User registered successfully', {
        userId: user.id,
        walletAddress: user.walletAddress,
        username: user.username
      });

      return {
        success: true,
        user,
        token: session.token,
        sessionId: session.sessionId
      };

    } catch (error) {
      Logger.error('Registration failed', {
        error,
        walletAddress: request.walletAddress
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Registration failed'
      };
    }
  }

  /**
   * Вхід користувача
   */
  async login(request: LoginRequest): Promise<AuthResponse> {
    try {
      // Перевірка підпису
      const isValidSignature = await this.verifyWalletSignature(
        request.walletAddress,
        request.signature,
        request.message,
        request.timestamp
      );

      if (!isValidSignature) {
        return {
          success: false,
          error: 'Invalid wallet signature'
        };
      }

      // Пошук користувача
      const user = await prisma.user.findUnique({
        where: { walletAddress: request.walletAddress }
      });

      if (!user) {
        return {
          success: false,
          error: 'User not found. Please register first.'
        };
      }

      if (!user.isActive) {
        return {
          success: false,
          error: 'User account is deactivated'
        };
      }

      // Створення сесії
      const session = await createUserSession(user, UserRole.USER);

      Logger.info('User logged in successfully', {
        userId: user.id,
        walletAddress: user.walletAddress
      });

      return {
        success: true,
        user,
        token: session.token,
        sessionId: session.sessionId
      };

    } catch (error) {
      Logger.error('Login failed', {
        error,
        walletAddress: request.walletAddress
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Login failed'
      };
    }
  }

  /**
   * Оновлення профілю користувача
   */
  async updateProfile(
    userId: string,
    updates: {
      username?: string;
      email?: string;
      bio?: string;
      avatarUrl?: string;
    }
  ): Promise<{ success: boolean; user?: User; error?: string }> {
    try {
      const user = await prisma.user.update({
        where: { id: userId },
        data: {
          ...updates,
          updatedAt: new Date()
        }
      });

      Logger.info('User profile updated', {
        userId,
        updates: Object.keys(updates)
      });

      return {
        success: true,
        user
      };

    } catch (error) {
      Logger.error('Profile update failed', { error, userId, updates });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Profile update failed'
      };
    }
  }

  /**
   * Отримання користувача за ID
   */
  async getUserById(userId: string): Promise<User | null> {
    try {
      return await prisma.user.findUnique({
        where: { id: userId }
      });
    } catch (error) {
      Logger.error('Failed to get user by ID', { error, userId });
      return null;
    }
  }

  /**
   * Отримання користувача за wallet address
   */
  async getUserByWallet(walletAddress: string): Promise<User | null> {
    try {
      return await prisma.user.findUnique({
        where: { walletAddress }
      });
    } catch (error) {
      Logger.error('Failed to get user by wallet', { error, walletAddress });
      return null;
    }
  }

  /**
   * Перевірка валідності токену
   */
  async validateToken(token: string): Promise<{
    valid: boolean;
    user?: User;
    payload?: JWTPayload;
    error?: string;
  }> {
    try {
      const payload = verifyJWT(token);
      
      const user = await this.getUserById(payload.userId);
      if (!user || !user.isActive) {
        return {
          valid: false,
          error: 'User not found or deactivated'
        };
      }

      return {
        valid: true,
        user,
        payload
      };

    } catch (error) {
      return {
        valid: false,
        error: error instanceof Error ? error.message : 'Token validation failed'
      };
    }
  }

  /**
   * Деактивація користувача (адмін функція)
   */
  async deactivateUser(userId: string, adminId: string): Promise<{
    success: boolean;
    error?: string;
  }> {
    try {
      await prisma.user.update({
        where: { id: userId },
        data: { 
          isActive: false,
          updatedAt: new Date()
        }
      });

      // Видалення всіх активних сесій користувача
      await prisma.userSession.deleteMany({
        where: { userId }
      });

      Logger.info('User deactivated', { userId, adminId });

      return { success: true };

    } catch (error) {
      Logger.error('User deactivation failed', { error, userId, adminId });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Deactivation failed'
      };
    }
  }

  /**
   * Отримання статистики користувачів
   */
  async getUserStats(): Promise<{
    totalUsers: number;
    activeUsers: number;
    verifiedUsers: number;
    newUsersToday: number;
  }> {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const [totalUsers, activeUsers, verifiedUsers, newUsersToday] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { isActive: true } }),
        prisma.user.count({ where: { isVerified: true } }),
        prisma.user.count({
          where: {
            createdAt: {
              gte: today
            }
          }
        })
      ]);

      return {
        totalUsers,
        activeUsers,
        verifiedUsers,
        newUsersToday
      };

    } catch (error) {
      Logger.error('Failed to get user stats', { error });
      return {
        totalUsers: 0,
        activeUsers: 0,
        verifiedUsers: 0,
        newUsersToday: 0
      };
    }
  }
}