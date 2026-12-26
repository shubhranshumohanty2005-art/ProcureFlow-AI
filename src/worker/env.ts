import type { Role } from '@shared/constants.ts';

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  AI: Ai;

  // Vars & Secrets
  ENVIRONMENT: string;
  APP_URL: string;
  DEMO_MODE: string;
  STORAGE_BACKEND?: string;

  // Workers AI model names in config
  AI_MODEL_PRIMARY: string;
  AI_MODEL_FAST: string;
  AI_MODEL_VISION: string;

  // Firebase Auth
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;

  // Brevo Email
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL: string;
  BREVO_SENDER_NAME: string;

  // Telegram Bot API
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;

  // App signing secrets
  OTP_PEPPER?: string;
  EMAIL_APPROVAL_SECRET?: string;
}

export interface RequestUser {
  id: string;
  firebaseUid: string | null;
  email: string;
  name: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  telegramChatId: string | null;
}

export interface TenantContext {
  orgId: string;
  orgName: string;
  orgSlug: string;
  role: Role;
  departmentId: string | null;
  vendorId: string | null;
}

export interface AppVariables {
  requestId: string;
  user: RequestUser | null;
  tenant: TenantContext | null;
  isDemoAuth: boolean;
}

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};
