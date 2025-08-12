/**
 * TokenService - Сервіс для управління токенами
 * 
 * Основний сервіс для створення, управління та отримання інформації про токени.
 * Інтегрований з Prisma ORM для зберігання метаданих та BlockchainManager для blockchain операцій.
 */

import { 
  prisma, 
  Token, 
  CreateTokenInput, 
  TokenType, 
  User 
} from '@/database/prisma';
import { BlockchainManager } from '@/core/interfaces/BlockchainAdapter';
import Logger from '@/utils/logger';
import { validateCreateToken } from '@/utils/validation';

export interface CreateTokenParams {
  name: string;
  symbol: string;
  decimals: number;
  initialSupply: number; // Changed to number to match BlockchainAdapter
  description?: string;
  imageUrl?: string;
  externalUrl?: string;
  tokenType?: TokenType;
  blockchain?: string;
}

export interface TokenMetadata {
  name: string;
  symbol: string;
  description?: string;
  image?: string;
  external_url?: string;
  attributes?: Array<{
    trait_type: string;
    value: string | number;
  }>;
}

export interface TokenServiceResponse {
  success: boolean;
  token?: Token;
  mintAddress?: string;
  transactionHash?: string;
  error?: string;
}

export class TokenService {
  constructor(
    private blockchainManager: BlockchainManager
  ) {}

  /**
   * Створення нового токену
   */
  async createToken(
    creatorWalletAddress: string, 
    params: CreateTokenParams
  ): Promise<TokenServiceResponse> {
    try {
      // 1. Валідація параметрів
      let validatedParams: CreateTokenParams;
      try {
        validatedParams = validateCreateToken(params);
      } catch (validationError) {
        return {
          success: false,
          error: `Validation failed: ${validationError instanceof Error ? validationError.message : 'Unknown validation error'}`
        };
      }

      // 2. Знаходження або створення користувача
      let user = await this.findOrCreateUser(creatorWalletAddress);

      // 3. Підготовка blockchain операції
      const blockchain = params.blockchain || 'solana';
      const adapter = await this.blockchainManager.getAdapter(blockchain);
      
      if (!adapter) {
        return {
          success: false,
          error: `Blockchain adapter for ${blockchain} not available`
        };
      }

      // 4. Створення токену в blockchain
      Logger.info('Creating token in blockchain', {
        user: user.id,
        name: validatedParams.name,
        symbol: validatedParams.symbol,
        blockchain
      });

      const blockchainParams = {
        name: validatedParams.name,
        symbol: validatedParams.symbol,
        decimals: validatedParams.decimals,
        initialSupply: validatedParams.initialSupply,
        metadata: this.buildTokenMetadata(validatedParams)
      };

      const transactionResult = await adapter.createToken(blockchainParams);
      
      // Extract mint address from transaction result
      // Note: For Solana, the mint address is usually returned as the signature
      const mintAddress = typeof transactionResult === 'string' 
        ? transactionResult 
        : transactionResult.signature;

      // 5. Збереження токену в базі даних
      const tokenData: CreateTokenInput = {
        mintAddress,
        creatorId: user.id,
        blockchain,
        name: validatedParams.name,
        symbol: validatedParams.symbol,
        decimals: validatedParams.decimals,
        supply: validatedParams.initialSupply.toString(),
        tokenType: validatedParams.tokenType || TokenType.FUNGIBLE,
        metadata: this.buildTokenMetadata(validatedParams) as any, // Cast to any due to JSON type complexity
        isVerified: false,
        isFrozen: false,
      };

      const token = await prisma.token.create({
        data: tokenData,
        include: {
          creator: {
            select: {
              id: true,
              walletAddress: true,
              username: true,
            }
          }
        }
      });

      Logger.info('Token created successfully', {
        tokenId: token.id,
        mintAddress: token.mintAddress,
        creator: user.walletAddress
      });

      return {
        success: true,
        token,
        mintAddress,
        transactionHash: typeof transactionResult === 'string' 
          ? transactionResult 
          : transactionResult.signature
      };

    } catch (error) {
      Logger.error('Failed to create token', {
        error: error instanceof Error ? error.message : error,
        creatorWalletAddress,
        params
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }

  /**
   * Отримання токенів за wallet address
   */
  async getTokensByCreator(walletAddress: string): Promise<Token[]> {
    try {
      const tokens = await prisma.token.findMany({
        where: {
          creator: {
            walletAddress: walletAddress
          }
        },
        include: {
          creator: {
            select: {
              id: true,
              walletAddress: true,
              username: true,
            }
          }
        },
        orderBy: {
          createdAt: 'desc'
        }
      });

      return tokens;
    } catch (error) {
      Logger.error('Failed to get tokens by creator', {
        error: error instanceof Error ? error.message : error,
        walletAddress
      });
      return [];
    }
  }

  /**
   * Отримання токену за mint address
   */
  async getTokenByMintAddress(mintAddress: string): Promise<Token | null> {
    try {
      return await prisma.token.findUnique({
        where: {
          mintAddress: mintAddress
        },
        include: {
          creator: {
            select: {
              id: true,
              walletAddress: true,
              username: true,
            }
          }
        }
      });
    } catch (error) {
      Logger.error('Failed to get token by mint address', {
        error: error instanceof Error ? error.message : error,
        mintAddress
      });
      return null;
    }
  }

  /**
   * Отримання всіх токенів з пагінацією
   */
  async getAllTokens(
    page: number = 1, 
    limit: number = 20, 
    filters?: {
      blockchain?: string;
      tokenType?: TokenType;
      verified?: boolean;
    }
  ): Promise<{
    tokens: Token[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    try {
      const offset = (page - 1) * limit;
      
      const where: any = {};
      if (filters?.blockchain) {
        where.blockchain = filters.blockchain;
      }
      if (filters?.tokenType) {
        where.tokenType = filters.tokenType;
      }
      if (filters?.verified !== undefined) {
        where.isVerified = filters.verified;
      }

      const [tokens, total] = await Promise.all([
        prisma.token.findMany({
          where,
          include: {
            creator: {
              select: {
                id: true,
                walletAddress: true,
                username: true,
              }
            }
          },
          orderBy: {
            createdAt: 'desc'
          },
          skip: offset,
          take: limit
        }),
        prisma.token.count({ where })
      ]);

      return {
        tokens,
        total,
        page,
        totalPages: Math.ceil(total / limit)
      };
    } catch (error) {
      Logger.error('Failed to get all tokens', {
        error: error instanceof Error ? error.message : error,
        page,
        limit,
        filters
      });
      
      return {
        tokens: [],
        total: 0,
        page,
        totalPages: 0
      };
    }
  }

  /**
   * Оновлення метаданих токену
   */
  async updateTokenMetadata(
    mintAddress: string, 
    metadata: Partial<TokenMetadata>
  ): Promise<TokenServiceResponse> {
    try {
      const token = await prisma.token.update({
        where: {
          mintAddress: mintAddress
        },
        data: {
          metadata: {
            ...metadata
          },
          updatedAt: new Date()
        },
        include: {
          creator: {
            select: {
              id: true,
              walletAddress: true,
              username: true,
            }
          }
        }
      });

      Logger.info('Token metadata updated', {
        tokenId: token.id,
        mintAddress
      });

      return {
        success: true,
        token
      };
    } catch (error) {
      Logger.error('Failed to update token metadata', {
        error: error instanceof Error ? error.message : error,
        mintAddress,
        metadata
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to update metadata'
      };
    }
  }

  /**
   * Приватні helper методи
   */

  private async findOrCreateUser(walletAddress: string): Promise<User> {
    // Спочатку спробуємо знайти користувача
    let user = await prisma.user.findUnique({
      where: {
        walletAddress: walletAddress
      }
    });

    // Якщо користувача немає, створимо нового
    if (!user) {
      user = await prisma.user.create({
        data: {
          walletAddress: walletAddress,
          isActive: true,
          isVerified: false
        }
      });

      Logger.info('New user created', {
        userId: user.id,
        walletAddress: user.walletAddress
      });
    }

    return user;
  }

  private buildTokenMetadata(params: CreateTokenParams): TokenMetadata {
    return {
      name: params.name,
      symbol: params.symbol,
      description: params.description,
      image: params.imageUrl,
      external_url: params.externalUrl,
      attributes: [
        {
          trait_type: 'Token Type',
          value: params.tokenType || TokenType.FUNGIBLE
        },
        {
          trait_type: 'Blockchain',
          value: params.blockchain || 'solana'
        },
        {
          trait_type: 'Decimals',
          value: params.decimals
        },
        {
          trait_type: 'Initial Supply',
          value: params.initialSupply.toString()
        }
      ]
    };
  }
}