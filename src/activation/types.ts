export interface ActivationStatus {
    deviceId: string;
    code: string;
    activated: boolean;
    expiresAt: number;
    activatedAt: number;
    type: 'trial' | 'paid';
    plan: '5h' | '1d' | '7d' | '30d' | 'forever';
}

export interface ActivationResponse {
    success: boolean;
    message: string;
    data?: {
        expiresAt: number;
        activatedAt: number;
        plan: string;
        serverTime: number;
        persistentId?: string;
    };
    encryptionKey?: string;
}

export interface ActivationRequest {
    action: 'checkVersion' | 'activate' | 'checkStatus';
    deviceId: string;
    code?: string;
    version: string;
    editorType: string;
    agentId?: string;
}

export interface CachedActivation {
    status: ActivationStatus;
    cachedAt: number;
    serverTime: number;
    lastSyncTime: number;
}
