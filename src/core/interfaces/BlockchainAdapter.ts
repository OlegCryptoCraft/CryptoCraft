/**
 * Unified interface for blockchain interactions
 * Supports multiple blockchains through Adapter Pattern
 */

export interface CreateTokenParams {
  name: string;
  symbol: string;
  decimals: number;
  initialSupply: number;
  mintAuthority?: string;
  freezeAuthority?: string;
  metadata?: TokenMetadata;
}

export interface CreateNFTParams {
  name: string;
  symbol: string;
  description: string;
  image: string;
  externalUrl?: string;
  attributes?: NFTAttribute[];
  collection?: string;
}

export interface AirdropParams {
  tokenAddress: string;
  recipients: AirdropRecipient[];
  batchSize?: number;
}

export interface PoolParams {
  tokenA: string;
  tokenB: string;
  initialLiquidityA: number;
  initialLiquidityB: number;
  feeRate?: number;
}

export interface TokenMetadata {
  name: string;
  symbol: string;
  description?: string;
  image?: string;
  externalUrl?: string;
  properties?: Record<string, any>;
}

export interface NFTAttribute {
  trait_type: string;
  value: string | number;
  display_type?: string;
}

export interface AirdropRecipient {
  address: string;
  amount: number;
}

export interface TransactionResult {
  signature: string;
  status: 'pending' | 'confirmed' | 'failed';
  blockNumber?: number;
  gasUsed?: number;
  error?: string;
}

export interface TransactionStatus {
  signature: string;
  status: 'pending' | 'confirmed' | 'failed';
  confirmations: number;
  blockNumber?: number;
  timestamp?: Date;
  error?: string;
}

export interface BlockchainNetwork {
  name: string;
  rpcUrl: string;
  chainId?: number;
  isTestnet: boolean;
}

export interface WalletBalance {
  address: string;
  balance: string;
  token?: string;
  decimals?: number;
}

/**
 * Main blockchain adapter interface
 * All blockchain implementations must implement this interface
 */
export interface BlockchainAdapter {
  // Connection management
  connect(network?: BlockchainNetwork): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  getNetwork(): BlockchainNetwork | null;

  // Token operations
  createToken(params: CreateTokenParams): Promise<TransactionResult>;
  createNFT(params: CreateNFTParams): Promise<TransactionResult>;
  createNFTCollection(params: CreateNFTParams): Promise<TransactionResult>;
  
  // Airdrop operations
  distributeAirdrop(params: AirdropParams): Promise<TransactionResult[]>;
  batchTransfer(
    tokenAddress: string, 
    recipients: AirdropRecipient[]
  ): Promise<TransactionResult[]>;

  // Liquidity operations
  createLiquidityPool(params: PoolParams): Promise<TransactionResult>;
  addLiquidity(poolAddress: string, amountA: number, amountB: number): Promise<TransactionResult>;
  removeLiquidity(poolAddress: string, percentage: number): Promise<TransactionResult>;

  // Query operations
  getBalance(address: string, tokenAddress?: string): Promise<WalletBalance>;
  getTransactionStatus(signature: string): Promise<TransactionStatus>;
  getTokenInfo(tokenAddress: string): Promise<TokenMetadata | null>;
  getNFTMetadata(nftAddress: string): Promise<TokenMetadata | null>;

  // Utility operations
  validateAddress(address: string): boolean;
  estimateGas(operation: string, params: any): Promise<number>;
  getCurrentBlockNumber(): Promise<number>;
  
  // Payment operations (Solana Pay integration)
  createPaymentRequest(
    amount: number, 
    token: string, 
    reference: string
  ): Promise<string>;
  verifyPayment(reference: string): Promise<boolean>;
}

/**
 * Adapter factory interface for creating blockchain adapters
 */
export interface AdapterFactory {
  createAdapter(blockchain: string): Promise<BlockchainAdapter>;
  getSupportedBlockchains(): string[];
  isSupported(blockchain: string): boolean;
}

/**
 * Blockchain manager interface for managing multiple adapters
 */
export interface BlockchainManager {
  getAdapter(blockchain: string): Promise<BlockchainAdapter>;
  addAdapter(blockchain: string, adapter: BlockchainAdapter): void;
  removeAdapter(blockchain: string): void;
  getDefaultAdapter(): BlockchainAdapter | null;
  setDefaultAdapter(blockchain: string): void;
  getSupportedBlockchains(): string[];
}