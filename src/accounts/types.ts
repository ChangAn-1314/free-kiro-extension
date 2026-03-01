export type AuthMethod = 'IdC' | 'social';
export type Provider = 'BuilderId' | 'Github' | 'Google';
export type AccountStatus = 'active' | 'expired' | 'banned' | 'unknown';

export interface KiroAccount {
    id: string;
    serverAccountId?: string;
    label: string;
    email?: string;
    accessToken: string;
    refreshToken: string;
    clientId?: string;
    clientSecret?: string;
    region: string;
    authMethod: AuthMethod;
    provider: Provider;
    status?: AccountStatus;
    lastChecked?: number;
    expiresAt?: string;
    usageCurrent?: number;
    usageLimit?: number;
    usagePercent?: number;
    usageRemaining?: number;
    usageNextResetDate?: string;
    subscriptionTitle?: string;
    usageCheckedAt?: number;
    addedAt: number;
}

/** Data stored in ~/.aws/sso/cache/kiro-auth-token.json */
export interface KiroTokenFile {
    accessToken: string;
    refreshToken: string;
    expiresAt: string;
    clientIdHash: string;
    authMethod: string;
    provider: string;
    region: string;
}

/** Data stored in ~/.aws/sso/cache/{clientIdHash}.json (IdC only) */
export interface KiroClientFile {
    clientId: string;
    clientSecret: string;
    expiresAt: string;
    scopes: string[];
}

/** Result from Kiro GetUserInfo API */
export interface UserInfoResult {
    email?: string;
    userId?: string;
    idp?: string;
    status?: string;
}

/** Result from token refresh */
export interface TokenRefreshResult {
    success: boolean;
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
    error?: string;
}

/** Account verification result */
export interface VerifyResult {
    success: boolean;
    status: AccountStatus;
    email?: string;
    userId?: string;
    error?: string;
    newAccessToken?: string;
    newRefreshToken?: string;
    usage?: {
        current: number;
        limit: number;
        percentUsed: number;
        remaining: number;
        nextResetDate?: string;
        subscriptionTitle?: string;
    };
}

/** Encrypted storage wrapper */
export interface EncryptedAccountStore {
    accounts: KiroAccount[];
    activeAccountId?: string;
    updatedAt: number;
}
