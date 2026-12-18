import type { DbExecutor, ModulUsulanServer } from '../helpers.ts';
import type { StaffProfileRow } from '../../middleware/auth.ts';

/**
 * ISP + DIP contracts for backend domain services.
 * High-level route handlers depend on these abstractions rather than concrete
 * transport/crypto/storage details.
 */

export interface Clock {
  now(): Date;
  nowMs(): number;
}

export const systemClock: Clock = {
  now: () => new Date(),
  nowMs: () => Date.now(),
};

export interface AppsScriptDriveConfig {
  driveEnabled: boolean;
  webhookUrl: string;
  webhookToken: string;
}

export interface DriveWebhookGateway {
  getConfig(): Promise<AppsScriptDriveConfig>;
  callEndpoint(
    targetUrl: string,
    targetToken: string,
    payload: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<Record<string, unknown>>;
}

export interface DeveloperReportEmailPayload {
  id: string;
  kategori: string;
  subjek: string;
  pesan: string;
  halaman_terkait: string | null;
  lampiran_url: string | null;
  pengirim_nama: string;
  pengirim_email: string;
  pengirim_role: string;
  waktuWita: string;
}

export interface DeveloperMailer {
  getTargetEmail(): string;
  sendReport(report: DeveloperReportEmailPayload): Promise<boolean>;
}

export interface ActiveQrTokenStatus {
  active: boolean;
  used: boolean;
  expired: boolean;
}

export interface IssuedQrToken {
  token: string;
  jti: string;
  intervalSec: number;
  expiresAtMs: number;
  secretMode: 'admin' | 'env' | 'ephemeral';
}

export interface VerifiedQrTicket {
  jti: string;
  releaseLock(): void;
  markUsed(): void;
}

export interface QrTokenService {
  ensureSecretLoaded(): Promise<void>;
  applyConfiguredSecret(secret: string, persistInMemoryOnly?: boolean): 'admin' | 'env' | 'ephemeral';
  getSecretMode(): 'admin' | 'env' | 'ephemeral';
  issueToken(issuerId: string, intervalSeconds: number): IssuedQrToken;
  getStatus(jti: string): ActiveQrTokenStatus;
  verifyAndAcquireTicket(rawToken: string): VerifiedQrTicket;
}

export interface UsulanApprovalContext {
  tx: DbExecutor;
  recordId: string;
  finalValues: Record<string, unknown>;
  actor: StaffProfileRow;
  now: Date;
}

export interface UsulanModuleStrategy {
  readonly modul: ModulUsulanServer;
  applyApproval(ctx: UsulanApprovalContext): Promise<void>;
}
