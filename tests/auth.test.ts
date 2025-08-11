/**
 * Тести для Auth endpoints
 * Перевіряють JWT авторизацію та wallet-based authentication
 */

import request from 'supertest';
import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import { CryptoCraftServer } from '../src/app';
import { AuthService } from '../src/services/AuthService';
import { prisma } from '../src/database/prisma';

describe('Auth Endpoints', () => {
  let app: any;
  let server: CryptoCraftServer;
  let authService: AuthService;
  let authToken: string = 'mock_token'; // Initialize with default value
  const testWalletAddress = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
  const invalidWalletAddress = 'invalid_wallet_address';

  beforeAll(async () => {
    server = new CryptoCraftServer();
    await server.initialize();
    app = server.getApp();
    authService = new AuthService();
  });

  afterAll(async () => {
    await server.stop();
    await prisma.$disconnect();
  });

  describe('POST /api/auth/message', () => {
    test('should generate auth message for valid wallet', async () => {
      const response = await request(app)
        .get('/api/auth/message')
        .query({ walletAddress: testWalletAddress })
        .expect(200);

      expect(response.body).toEqual({
        success: true,
        message: expect.stringContaining('CryptoCraft API - LOGIN'),
        timestamp: expect.any(Number),
        instructions: expect.arrayContaining([
          expect.stringContaining('Sign this message'),
          expect.stringContaining('Send the signature'),
          expect.stringContaining('expires in 5 minutes')
        ])
      });

      expect(response.body.message).toContain(testWalletAddress);
      expect(response.body.timestamp).toBeGreaterThan(Date.now() - 10000);
    });

    test('should generate register message', async () => {
      const response = await request(app)
        .get('/api/auth/message')
        .query({ 
          walletAddress: testWalletAddress,
          action: 'register' 
        })
        .expect(200);

      expect(response.body.message).toContain('REGISTER');
    });

    test('should reject invalid wallet address', async () => {
      const response = await request(app)
        .get('/api/auth/message')
        .query({ walletAddress: invalidWalletAddress })
        .expect(400);

      expect(response.body).toEqual({
        error: 'Wallet address is required',
        code: 'MISSING_WALLET_ADDRESS'
      });
    });

    test('should reject missing wallet address', async () => {
      const response = await request(app)
        .get('/api/auth/message')
        .expect(400);

      expect(response.body.error).toContain('Wallet address is required');
    });

    test('should reject invalid action', async () => {
      const response = await request(app)
        .get('/api/auth/message')
        .query({ 
          walletAddress: testWalletAddress,
          action: 'invalid_action' 
        })
        .expect(400);

      expect(response.body.error).toContain('Action must be either');
    });
  });

  describe('POST /api/auth/register', () => {
    test('should register new user with valid signature', async () => {
      // Генеруємо повідомлення
      const messageResponse = await authService.generateAuthMessage(testWalletAddress, 'register');
      
      // Симулюємо підписання (в реальності це робить клієнт)
      const mockSignature = 'mock_signature_base64_string';

      const response = await request(app)
        .post('/api/auth/register')
        .send({
          walletAddress: testWalletAddress,
          signature: mockSignature,
          message: messageResponse.message,
          timestamp: messageResponse.timestamp,
          username: 'testuser',
          email: 'test@example.com'
        })
        .expect(201);

      expect(response.body).toEqual({
        success: true,
        message: 'User registered successfully',
        user: {
          id: expect.any(String),
          walletAddress: testWalletAddress,
          username: 'testuser',
          email: 'test@example.com',
          isVerified: false,
          createdAt: expect.any(String)
        },
        token: expect.any(String),
        sessionId: expect.any(String)
      });
    });

    test('should reject registration with missing fields', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          walletAddress: testWalletAddress
          // Missing signature, message, timestamp
        })
        .expect(400);

      expect(response.body.error).toContain('Required fields');
    });

    test('should reject duplicate registration', async () => {
      // Спроба реєстрації того ж wallet знову
      const messageResponse = await authService.generateAuthMessage(testWalletAddress, 'register');
      
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          walletAddress: testWalletAddress,
          signature: 'mock_signature',
          message: messageResponse.message,
          timestamp: messageResponse.timestamp
        })
        .expect(400);

      expect(response.body.error).toContain('User already exists');
    });
  });

  describe('POST /api/auth/login', () => {
    test('should login existing user', async () => {
      const messageResponse = await authService.generateAuthMessage(testWalletAddress, 'login');

      const response = await request(app)
        .post('/api/auth/login')
        .send({
          walletAddress: testWalletAddress,
          signature: 'mock_signature',
          message: messageResponse.message,
          timestamp: messageResponse.timestamp
        })
        .expect(200);

      expect(response.body).toEqual({
        success: true,
        message: 'Login successful',
        user: expect.objectContaining({
          walletAddress: testWalletAddress
        }),
        token: expect.any(String),
        sessionId: expect.any(String)
      });
    });

    test('should reject login for non-existent user', async () => {
      const newWallet = 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8S9T0U1V2W3X4Y5Z6';
      const messageResponse = await authService.generateAuthMessage(newWallet, 'login');

      const response = await request(app)
        .post('/api/auth/login')
        .send({
          walletAddress: newWallet,
          signature: 'mock_signature',
          message: messageResponse.message,
          timestamp: messageResponse.timestamp
        })
        .expect(401);

      expect(response.body.error).toContain('User not found');
    });
  });

  describe('GET /api/auth/me', () => {
    let authToken: string;

    beforeAll(async () => {
      // Логін для отримання токену
      const messageResponse = await authService.generateAuthMessage(testWalletAddress, 'login');

      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          walletAddress: testWalletAddress,
          signature: 'mock_signature',
          message: messageResponse.message,
          timestamp: messageResponse.timestamp
        });

      authToken = loginResponse.body.token;
    });

    test('should return current user info with valid token', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body).toEqual({
        success: true,
        user: expect.objectContaining({
          walletAddress: testWalletAddress,
          role: expect.any(String)
        })
      });
    });

    test('should reject request without token', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .expect(401);

      expect(response.body.error).toContain('Authorization header missing');
    });

    test('should reject request with invalid token', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid_token')
        .expect(401);

      expect(response.body.error).toContain('Invalid token');
    });
  });

  describe('POST /api/auth/logout', () => {
    test('should logout user successfully', async () => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body).toEqual({
        success: true,
        message: 'Logged out successfully'
      });
    });
  });

  describe('GET /api/auth/validate', () => {
    test('should validate valid token', async () => {
      // Новий логін для свіжого токену
      const messageResponse = await authService.generateAuthMessage(testWalletAddress, 'login');
      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          walletAddress: testWalletAddress,
          signature: 'mock_signature',
          message: messageResponse.message,
          timestamp: messageResponse.timestamp
        });

      const token = loginResponse.body.token;

      const response = await request(app)
        .get('/api/auth/validate')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body).toEqual({
        valid: true,
        user: expect.objectContaining({
          walletAddress: testWalletAddress
        }),
        expiresAt: expect.any(String)
      });
    });

    test('should reject invalid token', async () => {
      const response = await request(app)
        .get('/api/auth/validate')
        .set('Authorization', 'Bearer invalid_token')
        .expect(401);

      expect(response.body.valid).toBe(false);
    });
  });
});

describe('Auth Service Unit Tests', () => {
  let authService: AuthService;
  const testWalletAddress = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

  beforeAll(() => {
    authService = new AuthService();
  });

  describe('generateAuthMessage', () => {
    test('should generate valid auth message', () => {
      const result = authService.generateAuthMessage(testWalletAddress, 'login');

      expect(result.message).toContain('CryptoCraft API - LOGIN');
      expect(result.message).toContain(testWalletAddress);
      expect(result.timestamp).toBeGreaterThan(Date.now() - 1000);
      expect(result.message).toContain('Nonce:');
    });

    test('should generate different messages for different actions', () => {
      const loginMessage = authService.generateAuthMessage(testWalletAddress, 'login');
      const registerMessage = authService.generateAuthMessage(testWalletAddress, 'register');

      expect(loginMessage.message).toContain('LOGIN');
      expect(registerMessage.message).toContain('REGISTER');
      expect(loginMessage.message).not.toEqual(registerMessage.message);
    });
  });

  describe('verifyWalletSignature', () => {
    test('should validate message timestamp', async () => {
      const oldTimestamp = Date.now() - (10 * 60 * 1000); // 10 хвилин тому
      const message = `Test message\nTimestamp: ${oldTimestamp}`;

      const isValid = await authService.verifyWalletSignature(
        testWalletAddress,
        'mock_signature',
        message,
        oldTimestamp
      );

      expect(isValid).toBe(false); // Має бути false через застарілий timestamp
    });

    test('should validate wallet address format', async () => {
      const message = `Test message\nTimestamp: ${Date.now()}`;

      const isValid = await authService.verifyWalletSignature(
        'invalid_address',
        'mock_signature',
        message,
        Date.now()
      );

      expect(isValid).toBe(false);
    });
  });
});