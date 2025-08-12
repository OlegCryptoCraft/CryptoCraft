/**
 * TransactionBuilder Service
 * 
 * Безпечний підхід до Web3 взаємодії:
 * - НІКОЛИ не отримує приватні ключі
 * - Створює unsigned транзакції на сервері
 * - Клієнт підписує локально в браузері
 * - Сервер тільки відправляє підписані транзакції
 */

import { 
  Connection, 
  Transaction, 
  PublicKey, 
  SystemProgram,
  TransactionInstruction,
  Keypair
} from '@solana/web3.js';
import {
  createInitializeMintInstruction,
  createAssociatedTokenAccountInstruction,
  createMintToInstruction,
  getAssociatedTokenAddress,
  TOKEN_PROGRAM_ID,
  MINT_SIZE,
  createSetAuthorityInstruction,
  AuthorityType
} from '@solana/spl-token';
import Logger from '@/utils/logger';
import { validateCreateToken } from '@/utils/validation';

// Типи для безпечної взаємодії
export interface UnsignedTransactionRequest {
  userPublicKey: string;
  instructions: TransactionInstructionData[];
  recentBlockhash?: string;
  feePayer?: string;
}

export interface TransactionInstructionData {
  programId: string;
  keys: Array<{
    pubkey: string;
    isSigner: boolean;
    isWritable: boolean;
  }>;
  data: string; // base64
}

export interface CreateTokenTransactionParams {
  userPublicKey: string;
  name: string;
  symbol: string;
  decimals: number;
  initialSupply: number;
  description?: string;
  imageUrl?: string;
  externalUrl?: string;
}

// Додати типи для спрощеної metadata
interface TokenMetadata {
  name: string;
  symbol: string;
  description?: string;
  image?: string;
  external_url?: string;
}

export interface SubmitTransactionRequest {
  signedTransaction: string; // base64 serialized
  originalTxHash?: string; // для верифікації
}

export interface TransactionResponse {
  success: boolean;
  signature?: string;
  error?: string;
  explorerUrl?: string;
}

export interface UnsignedTransactionResponse {
  success: boolean;
  transaction?: string; // base64 serialized unsigned transaction
  metadata?: {
    mintAddress?: string;
    tokenAccountAddress?: string;
    metadataAddress?: string;
    estimatedFee: number;
    instructions: string[];
    nonce?: string;
    expiresAt?: string;
  };
  error?: string;
}

export class TransactionBuilderService {
  private connection: Connection;
  private network: string;

  constructor() {
    this.network = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
    this.connection = new Connection(this.network, 'confirmed');
  }

  /**
   * Створення unsigned SPL-token transfer транзакції
   * Якщо sourceTokenAccount та authorityPublicKey передані - додається інструкція transferChecked
   * У будь-якому випадку перевіряється/створюється ATA отримувача, щоб транзакція була корисною для claim-флоу
   */
  async createTokenTransferTransaction(params: {
    mintAddress: string;
    fromPublicKey?: string; // Deprecated, use sourceTokenAccount
    sourceTokenAccount?: string; // SPL Token Account PDA з балансом кампанії (treasury)
    authorityPublicKey?: string; // Публічний ключ того, хто має право списати токени з sourceTokenAccount
    toPublicKey: string; // гаманeць отримувача (буде використано ATA)
    amount: string; // в одиницях токену (десяткові через decimals)
    decimals: number;
  }): Promise<UnsignedTransactionResponse> {
    try {
      const mintPublicKey = new PublicKey(params.mintAddress);
      const recipientWallet = new PublicKey(params.toPublicKey);
      const sourceTokenAccount = params.sourceTokenAccount
        ? new PublicKey(params.sourceTokenAccount)
        : undefined;
      const authorityPublicKey = params.authorityPublicKey
        ? new PublicKey(params.authorityPublicKey)
        : undefined;

      // Обчислюємо ATA отримувача
      const recipientAta = await getAssociatedTokenAddress(
        mintPublicKey,
        recipientWallet
      );

      const transaction = new Transaction();

      // 1) Створення ATA отримувача якщо немає
      const recipientAtaInfo = await this.connection.getAccountInfo(recipientAta);
      if (!recipientAtaInfo) {
        transaction.add(
          createAssociatedTokenAccountInstruction(
            recipientWallet, // payer
            recipientAta,
            recipientWallet, // owner
            mintPublicKey
          )
        );
      }

      // 2) Додаємо transferChecked якщо є вихідний акаунт і authority
      if (sourceTokenAccount && authorityPublicKey) {
        const amountInBaseUnits = BigInt(
          Math.floor(parseFloat(params.amount) * Math.pow(10, params.decimals))
        );

        const { createTransferCheckedInstruction } = await import('@solana/spl-token');

        transaction.add(
          createTransferCheckedInstruction(
            sourceTokenAccount, // source
            mintPublicKey,      // mint
            recipientAta,       // destination
            authorityPublicKey, // authority
            amountInBaseUnits,  // amount
            params.decimals
          )
        );
      }

      // Blockhash/fee payer
      const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
      transaction.recentBlockhash = blockhash;
      transaction.feePayer = recipientWallet; // отримувач як платник комісії у claim-флоу

      // Не підписуємо – повертаємо unsigned
      const serialized = transaction.serialize({ requireAllSignatures: false, verifySignatures: false });

      const estimatedFee = await this.connection.getFeeForMessage(
        transaction.compileMessage(),
        'confirmed'
      );

      const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();

      return {
        success: true,
        transaction: serialized.toString('base64'),
        metadata: {
          mintAddress: mintPublicKey.toString(),
          tokenAccountAddress: recipientAta.toString(),
          metadataAddress: PublicKey.default.toString(),
          estimatedFee: estimatedFee?.value || 0,
          instructions: [
            'Ensure recipient associated token account',
            sourceTokenAccount && authorityPublicKey ? 'TransferChecked' : 'No transfer (treasury not configured)'
          ],
          nonce,
          expiresAt
        }
      };
    } catch (error) {
      Logger.error('Failed to create token transfer transaction', { error, params });
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }
  /**
   * Створення unsigned транзакції для токену
   * Клієнт отримає цю транзакцію та підпише локально
   */
  async createTokenTransaction(params: CreateTokenTransactionParams): Promise<UnsignedTransactionResponse> {
    try {
      // Валідація параметрів
      const validatedParams = params; // Використовуємо params безпосередньо, валідація відбувається в REST endpoint
      
      const userPublicKey = new PublicKey(params.userPublicKey);
      
      // Генеруємо новий mint keypair на сервері
      const mintKeypair = Keypair.generate();
      const mintPublicKey = mintKeypair.publicKey;

      // Отримуємо або створюємо associated token account
      const tokenAccountAddress = await getAssociatedTokenAddress(
        mintPublicKey,
        userPublicKey
      );

      // Для спрощення, поки що пропускаємо metadata PDA
      // В production версії потрібно буде додати правильну metadata
      const metadataAddress = PublicKey.default;

      // Створюємо транзакцію
      const transaction = new Transaction();

      // 1. Створення mint account
      const mintLamports = await this.connection.getMinimumBalanceForRentExemption(MINT_SIZE);
      
      transaction.add(
        SystemProgram.createAccount({
          fromPubkey: userPublicKey,
          newAccountPubkey: mintPublicKey,
          lamports: mintLamports,
          space: MINT_SIZE,
          programId: TOKEN_PROGRAM_ID,
        })
      );

      // 2. Ініціалізація mint
      transaction.add(
        createInitializeMintInstruction(
          mintPublicKey,
          validatedParams.decimals,
          userPublicKey, // mint authority
          userPublicKey  // freeze authority
        )
      );

      // 3. Створення associated token account
      transaction.add(
        createAssociatedTokenAccountInstruction(
          userPublicKey, // payer
          tokenAccountAddress,
          userPublicKey, // owner
          mintPublicKey
        )
      );

      // 4. Mint початкової кількості токенів
      if (validatedParams.initialSupply > 0) {
        transaction.add(
          createMintToInstruction(
            mintPublicKey,
            tokenAccountAddress,
            userPublicKey, // mint authority
            BigInt(validatedParams.initialSupply * Math.pow(10, validatedParams.decimals))
          )
        );
      }

      // 4.1. (Опційно) Відкликання mint authority для кращої безпеки (клієнт підпише)
      transaction.add(
        createSetAuthorityInstruction(
          mintPublicKey,
          userPublicKey, // current authority
          AuthorityType.MintTokens,
          null // revoke
        )
      );

      // 5. Створення metadata (спрощена версія для розробки)
      // TODO: Додати повну підтримку Metaplex metadata в production
      const metadataData: TokenMetadata = {
        name: validatedParams.name,
        symbol: validatedParams.symbol,
        description: validatedParams.description,
        image: validatedParams.imageUrl,
        external_url: validatedParams.externalUrl
      };

      // Поки що пропускаємо створення metadata account
      // В production потрібно буде додати createCreateMetadataAccountV3Instruction

      // Отримуємо recent blockhash
      const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
      transaction.recentBlockhash = blockhash;
      transaction.feePayer = userPublicKey;

      // Підписуємо частини транзакції, які потребують серверного підпису (mint keypair)
      transaction.partialSign(mintKeypair);

      // Серіалізуємо unsigned транзакцію
      const serializedTransaction = transaction.serialize({
        requireAllSignatures: false, // Важливо: дозволяємо часткове підписання
        verifySignatures: false
      });

      // Оцінка комісії
      const estimatedFee = await this.connection.getFeeForMessage(
        transaction.compileMessage(),
        'confirmed'
      );

      const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      Logger.info('Unsigned token transaction created', {
        mintAddress: mintPublicKey.toString(),
        tokenAccount: tokenAccountAddress.toString(),
        estimatedFee: estimatedFee?.value || 'unknown',
        userPublicKey: params.userPublicKey
      });

      return {
        success: true,
        transaction: serializedTransaction.toString('base64'),
        metadata: {
          mintAddress: mintPublicKey.toString(),
          tokenAccountAddress: tokenAccountAddress.toString(),
          metadataAddress: metadataAddress.toString(),
          estimatedFee: estimatedFee?.value || 0,
          instructions: [
            'Create Mint Account',
            'Initialize Mint',
            'Create Token Account', 
            'Mint Initial Supply',
            'Revoke Mint Authority'
          ],
          nonce,
          expiresAt
        }
      };

    } catch (error) {
      Logger.error('Failed to create token transaction', { error, params });
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }

  /**
   * Відправка підписаної транзакції в мережу
   */
  async submitSignedTransaction(request: SubmitTransactionRequest): Promise<TransactionResponse> {
    try {
      const transactionBuffer = Buffer.from(request.signedTransaction, 'base64');
      
      // Відправляємо транзакцію
      const signature = await this.connection.sendRawTransaction(transactionBuffer, {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 3
      });

      // Очікуємо підтвердження
      const confirmation = await this.connection.confirmTransaction(signature, 'confirmed');

      if (confirmation.value.err) {
        throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
      }

      const explorerUrl = `https://explorer.solana.com/tx/${signature}?cluster=${
        this.network.includes('devnet') ? 'devnet' : 'mainnet-beta'
      }`;

      Logger.info('Transaction submitted successfully', {
        signature,
        explorerUrl
      });

      return {
        success: true,
        signature,
        explorerUrl
      };

    } catch (error) {
      Logger.error('Failed to submit transaction', { error });
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Transaction submission failed'
      };
    }
  }

  /**
   * Перевірка статусу транзакції
   */
  async getTransactionStatus(signature: string): Promise<{
    status: 'pending' | 'confirmed' | 'failed' | 'not_found';
    confirmations?: number;
    error?: string;
  }> {
    try {
      const status = await this.connection.getSignatureStatus(signature);
      
      if (!status.value) {
        return { status: 'not_found' };
      }

      if (status.value.err) {
        return { 
          status: 'failed', 
          error: JSON.stringify(status.value.err) 
        };
      }

      if (status.value.confirmationStatus === 'confirmed' || 
          status.value.confirmationStatus === 'finalized') {
        return { 
          status: 'confirmed',
          confirmations: status.value.confirmations || 0
        };
      }

      return { status: 'pending' };

    } catch (error) {
      Logger.error('Failed to get transaction status', { error, signature });
      return { 
        status: 'failed', 
        error: error instanceof Error ? error.message : 'Status check failed' 
      };
    }
  }

  /**
   * Отримання поточної мережі та її статусу
   */
  async getNetworkInfo(): Promise<{
    network: string;
    blockHeight: number;
    health: 'ok' | 'degraded' | 'down';
  }> {
    try {
      const blockHeight = await this.connection.getBlockHeight();
      
      return {
        network: this.network,
        blockHeight,
        health: 'ok'
      };

    } catch (error) {
      Logger.error('Failed to get network info', { error });
      return {
        network: this.network,
        blockHeight: 0,
        health: 'down'
      };
    }
  }

  /**
   * Валідація публічного ключа
   */
  validatePublicKey(publicKeyString: string): boolean {
    try {
      new PublicKey(publicKeyString);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Оцінка комісії для транзакції
   */
  async estimateTransactionFee(instructions: TransactionInstruction[]): Promise<number> {
    try {
      const transaction = new Transaction();
      instructions.forEach(ix => transaction.add(ix));
      
      const { blockhash } = await this.connection.getLatestBlockhash();
      transaction.recentBlockhash = blockhash;
      transaction.feePayer = Keypair.generate().publicKey; // Dummy fee payer
      
      const fee = await this.connection.getFeeForMessage(
        transaction.compileMessage(),
        'confirmed'
      );

      return fee?.value || 5000; // Default fallback

    } catch (error) {
      Logger.error('Failed to estimate transaction fee', { error });
      return 5000; // Default fee
    }
  }
}