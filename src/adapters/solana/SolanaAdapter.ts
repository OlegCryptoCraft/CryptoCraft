/**
 * Solana Blockchain Adapter Implementation
 * Provides unified interface for Solana blockchain operations
 */

import {
  Connection,
  PublicKey,
  Keypair,
  Transaction,
  sendAndConfirmTransaction,
  LAMPORTS_PER_SOL,
  SystemProgram,
  TransactionSignature,
  ConfirmedSignatureInfo,
  ParsedAccountData,
  TokenAccountsFilter,
  GetTokenAccountsByOwnerConfig
} from '@solana/web3.js';

import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  transfer,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAccount
} from '@solana/spl-token';

import {
  BlockchainAdapter,
  BlockchainNetwork,
  CreateTokenParams,
  CreateNFTParams,
  AirdropParams,
  PoolParams,
  TransactionResult,
  TransactionStatus,
  WalletBalance,
  TokenMetadata,
  AirdropRecipient
} from '@/core/interfaces/BlockchainAdapter';

import Logger from '@/utils/logger';
import type { Logger as LoggerType } from 'winston';

export class SolanaAdapterError extends Error {
  constructor(message: string, public code: string) {
    super(message);
    this.name = 'SolanaAdapterError';
  }
}

export class SolanaAdapter implements BlockchainAdapter {
  private connection: Connection | null = null;
  private network: BlockchainNetwork | null = null;
  private keypair: Keypair | null = null;
  private logger: LoggerType;
  private readOnlyMode: boolean = false;
  
  // Configuration
  private readonly defaultCommitment = 'confirmed';
  private readonly defaultTimeout = 30000;
  private readonly maxRetries = 3;
  
  constructor(logger: LoggerType) {
    this.logger = logger;
  }

  // Connection Management
  async connect(network?: BlockchainNetwork): Promise<void> {
    try {
      const rpcUrl = network?.rpcUrl || process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
      
      this.connection = new Connection(rpcUrl, {
        commitment: this.defaultCommitment,
        confirmTransactionInitialTimeout: this.defaultTimeout
      });
      
      this.network = network || {
        name: process.env.NODE_ENV === 'production' ? 'mainnet-beta' : 'devnet',
        rpcUrl,
        isTestnet: process.env.NODE_ENV !== 'production'
      };
      
      // Initialize keypair if private key is provided
      if (process.env.SOLANA_PRIVATE_KEY) {
        try {
          const privateKeyArray = Uint8Array.from(
            Buffer.from(process.env.SOLANA_PRIVATE_KEY, 'base64')
          );
          this.keypair = Keypair.fromSecretKey(privateKeyArray);
          this.readOnlyMode = false;
          this.logger.info('Solana adapter initialized with write capabilities');
        } catch (error) {
          this.logger.warn('Invalid SOLANA_PRIVATE_KEY provided, falling back to read-only mode');
          this.readOnlyMode = true;
        }
      } else {
        this.readOnlyMode = true;
        this.logger.info('Solana adapter initialized in read-only mode (no private key provided)');
      }
      
      // Test connection
      await this.connection.getVersion();
      
      this.logger.info(`Connected to Solana ${this.network.name} network`);
    } catch (error) {
      this.logger.error('Failed to connect to Solana network:', error);
      throw new SolanaAdapterError(
        `Failed to connect to Solana network: ${(error as Error).message}`,
        'CONNECTION_FAILED'
      );
    }
  }

  async disconnect(): Promise<void> {
    this.connection = null;
    this.network = null;
    this.keypair = null;
    this.logger.info('Disconnected from Solana network');
  }

  isConnected(): boolean {
    return this.connection !== null;
  }

  getNetwork(): BlockchainNetwork | null {
    return this.network;
  }

  // Token Operations
  async createToken(params: CreateTokenParams): Promise<TransactionResult> {
    this.ensureConnected();
    this.ensureKeypair();

    try {
      const { name, symbol, decimals, initialSupply, mintAuthority, freezeAuthority } = params;
      
      const mintKeypair = Keypair.generate();
      const mintAuthPubkey = mintAuthority 
        ? new PublicKey(mintAuthority) 
        : this.keypair!.publicKey;
      const freezeAuthPubkey = freezeAuthority 
        ? new PublicKey(freezeAuthority) 
        : null;

      // Create mint account
      const mint = await createMint(
        this.connection!,
        this.keypair!,
        mintAuthPubkey,
        freezeAuthPubkey,
        decimals,
        mintKeypair
      );

      this.logger.info(`Created token mint: ${mint.toBase58()}`);

      // Create associated token account for initial supply
      if (initialSupply > 0) {
        const tokenAccount = await getOrCreateAssociatedTokenAccount(
          this.connection!,
          this.keypair!,
          mint,
          this.keypair!.publicKey
        );

        // Mint initial supply
        await mintTo(
          this.connection!,
          this.keypair!,
          mint,
          tokenAccount.address,
          mintAuthPubkey,
          initialSupply * Math.pow(10, decimals)
        );

        this.logger.info(`Minted ${initialSupply} tokens to ${tokenAccount.address.toBase58()}`);
      }

      return {
        signature: mint.toBase58(),
        status: 'confirmed'
      };
    } catch (error) {
      this.logger.error('Failed to create token:', error);
      throw new SolanaAdapterError(
        `Failed to create token: ${(error as Error).message}`,
        'TOKEN_CREATION_FAILED'
      );
    }
  }

  async createNFT(params: CreateNFTParams): Promise<TransactionResult> {
    this.ensureConnected();
    this.ensureKeypair();

    try {
      // NFT is essentially a token with supply of 1 and 0 decimals
      const tokenParams: CreateTokenParams = {
        name: params.name,
        symbol: params.symbol,
        decimals: 0,
        initialSupply: 1,
        metadata: {
          name: params.name,
          symbol: params.symbol,
          description: params.description,
          image: params.image,
          externalUrl: params.externalUrl,
          properties: {
            category: 'image',
            files: [{ uri: params.image, type: 'image/png' }],
            creators: [{ address: this.keypair!.publicKey.toBase58(), share: 100 }]
          }
        }
      };

      const result = await this.createToken(tokenParams);
      this.logger.info(`Created NFT: ${result.signature}`);
      
      return result;
    } catch (error) {
      this.logger.error('Failed to create NFT:', error);
      throw new SolanaAdapterError(
        `Failed to create NFT: ${(error as Error).message}`,
        'NFT_CREATION_FAILED'
      );
    }
  }

  async createNFTCollection(params: CreateNFTParams): Promise<TransactionResult> {
    // Collections are handled similarly to NFTs but with different metadata structure
    return this.createNFT(params);
  }

  // Airdrop Operations
  async distributeAirdrop(params: AirdropParams): Promise<TransactionResult[]> {
    this.ensureConnected();
    this.ensureKeypair();

    try {
      const { tokenAddress, recipients, batchSize = 20 } = params;
      const mint = new PublicKey(tokenAddress);
      const results: TransactionResult[] = [];

      // Process recipients in batches
      for (let i = 0; i < recipients.length; i += batchSize) {
        const batch = recipients.slice(i, i + batchSize);
        const batchResults = await this.processBatch(mint, batch);
        results.push(...batchResults);
        
        this.logger.info(`Processed batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(recipients.length / batchSize)}`);
      }

      return results;
    } catch (error) {
      this.logger.error('Failed to distribute airdrop:', error);
      throw new SolanaAdapterError(
        `Failed to distribute airdrop: ${(error as Error).message}`,
        'AIRDROP_FAILED'
      );
    }
  }

  async batchTransfer(tokenAddress: string, recipients: AirdropRecipient[]): Promise<TransactionResult[]> {
    return this.distributeAirdrop({ tokenAddress, recipients });
  }

  // Liquidity Operations (Placeholder for DEX integration)
  async createLiquidityPool(params: PoolParams): Promise<TransactionResult> {
    throw new SolanaAdapterError(
      'Liquidity pool creation not implemented yet - requires DEX integration',
      'NOT_IMPLEMENTED'
    );
  }

  async addLiquidity(poolAddress: string, amountA: number, amountB: number): Promise<TransactionResult> {
    throw new SolanaAdapterError(
      'Add liquidity not implemented yet - requires DEX integration',
      'NOT_IMPLEMENTED'
    );
  }

  async removeLiquidity(poolAddress: string, percentage: number): Promise<TransactionResult> {
    throw new SolanaAdapterError(
      'Remove liquidity not implemented yet - requires DEX integration',
      'NOT_IMPLEMENTED'
    );
  }

  // Query Operations
  async getBalance(address: string, tokenAddress?: string): Promise<WalletBalance> {
    this.ensureConnected();

    try {
      const publicKey = new PublicKey(address);

      if (!tokenAddress) {
        // Get SOL balance
        const balance = await this.connection!.getBalance(publicKey);
        return {
          address,
          balance: (balance / LAMPORTS_PER_SOL).toString(),
          decimals: 9
        };
      } else {
        // Get token balance
        const mint = new PublicKey(tokenAddress);
        const tokenAccounts = await this.connection!.getTokenAccountsByOwner(publicKey, { mint });
        
        if (tokenAccounts.value.length === 0) {
          return {
            address,
            balance: '0',
            token: tokenAddress,
            decimals: 0
          };
        }

        const firstTokenAccount = tokenAccounts.value[0];
        if (!firstTokenAccount) {
          throw new SolanaAdapterError('No token accounts found for this address', 'NO_TOKEN_ACCOUNTS');
        }
        
        const accountInfo = await getAccount(this.connection!, firstTokenAccount.pubkey);
        
        return {
          address,
          balance: accountInfo.amount.toString(),
          token: tokenAddress,
          decimals: 0 // Would need to get from mint info
        };
      }
    } catch (error) {
      this.logger.error('Failed to get balance:', error);
      throw new SolanaAdapterError(
        `Failed to get balance: ${(error as Error).message}`,
        'BALANCE_QUERY_FAILED'
      );
    }
  }

  async getTransactionStatus(signature: string): Promise<TransactionStatus> {
    this.ensureConnected();

    try {
      const status = await this.connection!.getSignatureStatus(signature);
      
      return {
        signature,
        status: status.value?.confirmationStatus === 'finalized' ? 'confirmed' : 'pending',
        confirmations: status.value?.confirmations || 0,
        timestamp: new Date()
      };
    } catch (error) {
      this.logger.error('Failed to get transaction status:', error);
      return {
        signature,
        status: 'failed',
        confirmations: 0,
        error: (error as Error).message,
        timestamp: new Date()
      };
    }
  }

  async getTokenInfo(tokenAddress: string): Promise<TokenMetadata | null> {
    this.ensureConnected();

    try {
      const mint = new PublicKey(tokenAddress);
      const mintInfo = await this.connection!.getParsedAccountInfo(mint);
      
      if (!mintInfo.value) {
        return null;
      }

      const data = mintInfo.value.data as ParsedAccountData;
      const parsed = data.parsed;

      return {
        name: `Token ${tokenAddress.slice(0, 8)}`,
        symbol: 'UNK',
        description: `Token at ${tokenAddress}`,
        properties: {
          decimals: parsed.info.decimals,
          supply: parsed.info.supply,
          mintAuthority: parsed.info.mintAuthority,
          freezeAuthority: parsed.info.freezeAuthority
        }
      };
    } catch (error) {
      this.logger.error('Failed to get token info:', error);
      return null;
    }
  }

  /**
   * Get token supply information (READ-ONLY)
   */
  async getTokenSupply(tokenAddress: string): Promise<{
    total: string;
    circulating: string;
    decimals: number;
  } | null> {
    this.ensureConnected();

    try {
      const mint = new PublicKey(tokenAddress);
      const mintInfo = await this.connection!.getParsedAccountInfo(mint);
      
      if (!mintInfo.value) {
        return null;
      }

      const data = mintInfo.value.data as ParsedAccountData;
      const parsed = data.parsed;

      return {
        total: parsed.info.supply,
        circulating: parsed.info.supply, // Assuming all tokens are circulating
        decimals: parsed.info.decimals
      };
    } catch (error) {
      this.logger.error('Failed to get token supply:', error);
      return null;
    }
  }

  /**
   * Get token holders count (READ-ONLY)
   */
  async getTokenHoldersCount(tokenAddress: string): Promise<number> {
    this.ensureConnected();

    try {
      const mint = new PublicKey(tokenAddress);
      const tokenAccounts = await this.connection!.getProgramAccounts(
        TOKEN_PROGRAM_ID,
        {
          filters: [
            {
              dataSize: 165, // Token account data size
            },
            {
              memcmp: {
                offset: 0,
                bytes: mint.toBase58(),
              },
            },
          ],
        }
      );

      // Filter out accounts with zero balance
      let holdersCount = 0;
      for (const account of tokenAccounts) {
        const data = account.account.data;
        // Parse token amount (8 bytes starting at offset 64)
        const amount = data.readBigUInt64LE(64);
        if (amount > 0n) {
          holdersCount++;
        }
      }

      return holdersCount;
    } catch (error) {
      this.logger.error('Failed to get token holders count:', error);
      return 0;
    }
  }

  /**
   * Check if a token exists (READ-ONLY)
   */
  async tokenExists(tokenAddress: string): Promise<boolean> {
    this.ensureConnected();

    try {
      const mint = new PublicKey(tokenAddress);
      const mintInfo = await this.connection!.getAccountInfo(mint);
      return mintInfo !== null;
    } catch (error) {
      return false;
    }
  }

  /**
   * Get multiple token balances for an address (READ-ONLY)
   */
  async getMultipleTokenBalances(
    address: string, 
    tokenAddresses: string[]
  ): Promise<WalletBalance[]> {
    this.ensureConnected();

    try {
      const publicKey = new PublicKey(address);
      const balances: WalletBalance[] = [];

      // Add SOL balance
      const solBalance = await this.connection!.getBalance(publicKey);
      balances.push({
        address,
        balance: (solBalance / LAMPORTS_PER_SOL).toString(),
        decimals: 9,
        token: 'SOL'
      });

      // Add token balances
      for (const tokenAddress of tokenAddresses) {
        try {
          const tokenBalance = await this.getBalance(address, tokenAddress);
          balances.push(tokenBalance);
        } catch (error) {
          // Skip failed token balances
          this.logger.debug(`Failed to get balance for token ${tokenAddress}:`, error);
        }
      }

      return balances;
    } catch (error) {
      this.logger.error('Failed to get multiple token balances:', error);
      return [];
    }
  }

  async getNFTMetadata(nftAddress: string): Promise<TokenMetadata | null> {
    return this.getTokenInfo(nftAddress);
  }

  // Utility Operations
  validateAddress(address: string): boolean {
    try {
      new PublicKey(address);
      return true;
    } catch {
      return false;
    }
  }

  async estimateGas(operation: string, params: any): Promise<number> {
    // Solana uses fixed transaction fees
    return 5000; // 0.000005 SOL
  }

  async getCurrentBlockNumber(): Promise<number> {
    this.ensureConnected();
    return await this.connection!.getSlot();
  }

  // Payment Operations (Solana Pay)
  async createPaymentRequest(amount: number, token: string, reference: string): Promise<string> {
    // This would integrate with Solana Pay
    throw new SolanaAdapterError(
      'Solana Pay integration not implemented yet',
      'NOT_IMPLEMENTED'
    );
  }

  async verifyPayment(reference: string): Promise<boolean> {
    // This would verify Solana Pay transactions
    throw new SolanaAdapterError(
      'Solana Pay verification not implemented yet',
      'NOT_IMPLEMENTED'
    );
  }

  // Private helper methods
  private ensureConnected(): void {
    if (!this.connection) {
      throw new SolanaAdapterError('Not connected to Solana network', 'NOT_CONNECTED');
    }
  }

  private ensureKeypair(): void {
    if (!this.keypair) {
      throw new SolanaAdapterError(
        this.readOnlyMode 
          ? 'Operation requires private key. Current mode: READ-ONLY. Available operations: getBalance, getTransactionStatus, getTokenInfo. To enable write operations, set SOLANA_PRIVATE_KEY environment variable.'
          : 'Private key not configured. Set SOLANA_PRIVATE_KEY environment variable to enable write operations.',
        'NO_PRIVATE_KEY'
      );
    }
  }

  /**
   * Check if adapter is in read-only mode
   */
  isReadOnlyMode(): boolean {
    return this.readOnlyMode;
  }

  /**
   * Get available operations based on current mode
   */
  getAvailableOperations(): {
    readOnly: string[];
    writeOperations: string[];
    currentMode: 'READ_ONLY' | 'READ_WRITE';
  } {
    return {
      readOnly: [
        'getBalance',
        'getTransactionStatus', 
        'getTokenInfo',
        'getTokenSupply',
        'getTokenHoldersCount',
        'tokenExists',
        'getMultipleTokenBalances',
        'getNFTMetadata'
      ],
      writeOperations: [
        'createToken',
        'createNFT', 
        'createNFTCollection',
        'distributeAirdrop',
        'batchTransfer',
        'createLiquidityPool'
      ],
      currentMode: this.readOnlyMode ? 'READ_ONLY' : 'READ_WRITE'
    };
  }

  private async processBatch(mint: PublicKey, recipients: AirdropRecipient[]): Promise<TransactionResult[]> {
    const results: TransactionResult[] = [];

    for (const recipient of recipients) {
      try {
        const recipientPubkey = new PublicKey(recipient.address);
        
        // Get or create associated token account
        const recipientTokenAccount = await getOrCreateAssociatedTokenAccount(
          this.connection!,
          this.keypair!,
          mint,
          recipientPubkey
        );

        // Transfer tokens
        const signature = await transfer(
          this.connection!,
          this.keypair!,
          this.keypair!.publicKey, // Assume we're transferring from our account
          recipientTokenAccount.address,
          this.keypair!,
          recipient.amount
        );

        results.push({
          signature,
          status: 'confirmed'
        });

        this.logger.debug(`Transferred ${recipient.amount} tokens to ${recipient.address}`);
      } catch (error) {
        this.logger.error(`Failed to transfer to ${recipient.address}:`, error);
        results.push({
          signature: '',
          status: 'failed',
          error: (error as Error).message
        });
      }
    }

    return results;
  }
}