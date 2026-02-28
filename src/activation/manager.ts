import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as https from 'https';
import * as http from 'http';
import * as os from 'os';

import { ActivationStatus, CachedActivation } from './types';
import { getDeviceId } from './device';
import { writePersistentDeviceId, isValidPersistentId } from './persistent-device-id';
import { VERSION } from '../config/version';

const CACHE_KEY_PREFIX = 'kiro-switcher.activation';

const API_ENDPOINTS = {
    VERSION_CHECK: '/api/version/check',
    AUTH_VERIFY: '/api/auth/verify',
    AUTH_UNBIND: '/api/auth/unbind'
};

function determinePlanType(remainingHours: number, isForever: boolean): '5h' | '1d' | '7d' | '30d' | 'forever' {
    if (isForever || remainingHours < 0) return 'forever';
    if (remainingHours <= 5) return '5h';
    if (remainingHours <= 24) return '1d';
    if (remainingHours <= 168) return '7d';
    return '30d';
}

const ERROR_CODES: Record<string, string> = {
    VALIDATION_ERROR: 'VALIDATION_ERROR',
    NOT_FOUND: 'NOT_FOUND',
    ALREADY_USED: 'ALREADY_USED',
    EXPIRED: 'EXPIRED',
    IDE_TYPE_NOT_ALLOWED: 'IDE_TYPE_NOT_ALLOWED',
    PRODUCT_TYPE_NOT_ALLOWED: 'PRODUCT_TYPE_NOT_ALLOWED',
    INTERNAL_ERROR: 'INTERNAL_ERROR',
    NETWORK_ERROR: 'NETWORK_ERROR',
    TIMEOUT: 'TIMEOUT'
};

let encryptionKey: string | null = null;

export class ActivationManager {
    private context: vscode.ExtensionContext;
    private cachedStatus: ActivationStatus | null = null;
    private serverTimeDiff: number = 0;
    private lastSyncTime: number = 0;
    private timeRollbackDetected: boolean = false;
    private versionCheckResponse: any = null;

    constructor(context: vscode.ExtensionContext) {
        this.context = context;
    }

    async initialize(): Promise<void> {
        await this.initEncryptionKey();
        this.loadCachedStatus();

        if (this.versionCheckResponse?.data?.activationStatus) {
            await this.syncActivationFromServer(this.versionCheckResponse);
        } else if (this.versionCheckResponse?.success && !this.versionCheckResponse?.data?.activationStatus) {
            if (this.cachedStatus) {
                console.log('[Activation] 服务端无激活状态，清除本地缓存');
                this.clearCache();
            }
        } else {
            if (this.cachedStatus) {
                console.log('[Activation] 网络不可用，保留本地激活缓存');
            }
        }
    }

    private async initEncryptionKey(): Promise<void> {
        try {
            const response = await this.callVersionCheckAPI({
                version: VERSION,
                platform: process.platform,
                device_id: getDeviceId()
            });

            this.versionCheckResponse = response;

            if (response.data?.encryptionKey) {
                encryptionKey = response.data.encryptionKey;
            }
            if (response.data?.serverTime) {
                this.serverTimeDiff = Date.now() - response.data.serverTime;
            }
        } catch (e) {
            console.error('[Activation] 初始化加密密钥失败:', e);
        }

        if (!encryptionKey) {
            encryptionKey = crypto.createHash('sha256').update('kiro-switcher-local-key-v1').digest('hex').slice(0, 64);
        }
    }

    private getStorageKey(): string {
        return CACHE_KEY_PREFIX;
    }

    private loadCachedStatus(): void {
        try {
            const encrypted = this.context.globalState.get<string>(this.getStorageKey());
            if (!encrypted) return;

            const decrypted = this.decrypt(encrypted);
            if (!decrypted) {
                console.log('[Activation] 解密缓存失败，等待服务端同步');
                return;
            }

            const cached: CachedActivation = JSON.parse(decrypted);
            this.cachedStatus = cached.status;
            this.lastSyncTime = cached.lastSyncTime || cached.cachedAt;

            const calculatedServerTime = this.calculateServerTime(cached);
            this.serverTimeDiff = Date.now() - calculatedServerTime;

            if (cached.status.expiresAt > 0 && calculatedServerTime > cached.status.expiresAt) {
                console.log('[Activation] 激活已过期');
                this.cachedStatus.activated = false;
            }
        } catch (e) {
            console.error('[Activation] 加载缓存失败:', e);
        }
    }

    private saveCache(status: ActivationStatus, serverTime: number): void {
        try {
            const now = Date.now();
            const cached: CachedActivation = { status, cachedAt: now, serverTime, lastSyncTime: now };
            this.lastSyncTime = now;
            const encrypted = this.encrypt(JSON.stringify(cached));
            if (encrypted) {
                this.context.globalState.update(this.getStorageKey(), encrypted);
            }
        } catch (e) {
            console.error('[Activation] 保存缓存失败:', e);
        }
    }

    private clearCache(): void {
        this.cachedStatus = null;
        this.context.globalState.update(this.getStorageKey(), undefined);
    }

    private encrypt(data: string): string | null {
        if (!encryptionKey) return null;
        try {
            const iv = crypto.randomBytes(16);
            const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(encryptionKey, 'hex'), iv);
            let encrypted = cipher.update(data, 'utf8', 'hex');
            encrypted += cipher.final('hex');
            return iv.toString('hex') + ':' + encrypted;
        } catch (e) {
            return null;
        }
    }

    private decrypt(data: string): string | null {
        if (!encryptionKey) return null;
        try {
            const parts = data.split(':');
            if (parts.length !== 2) return null;
            const iv = Buffer.from(parts[0], 'hex');
            const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(encryptionKey, 'hex'), iv);
            let decrypted = decipher.update(parts[1], 'hex', 'utf8');
            decrypted += decipher.final('utf8');
            return decrypted;
        } catch (e) {
            return null;
        }
    }

    private calculateServerTime(cached: CachedActivation): number {
        if (cached.serverTime && cached.lastSyncTime) {
            const localTimeElapsed = Date.now() - cached.lastSyncTime;
            if (localTimeElapsed < 0) {
                this.timeRollbackDetected = true;
                return cached.serverTime;
            }
            this.timeRollbackDetected = false;
            return cached.serverTime + localTimeElapsed;
        }
        return Date.now();
    }

    private getServerTime(): number {
        return Date.now() - this.serverTimeDiff;
    }

    async syncActivationFromServer(versionCheckResult?: any): Promise<ActivationStatus | null> {
        try {
            let result = versionCheckResult;
            if (!result) {
                result = await this.callVersionCheckAPI({
                    version: VERSION,
                    platform: process.platform,
                    device_id: getDeviceId()
                });
            }

            if (result?.data?.activationStatus) {
                const serverStatus = result.data.activationStatus;
                const remainingHours = serverStatus.remainingHours ?? -1;
                const expiresAt = this.normalizeExpiresAt(serverStatus.expireTime);
                const isActive = serverStatus.isActive === true;
                const status: ActivationStatus = {
                    deviceId: getDeviceId(),
                    code: this.cachedStatus?.code || '',
                    activated: isActive,
                    expiresAt,
                    activatedAt: Date.now(),
                    type: 'paid',
                    plan: determinePlanType(remainingHours, serverStatus.isForever)
                };
                this.cachedStatus = status;
                this.saveCache(status, result.data.serverTime || Date.now());
                return status;
            } else {
                this.clearCache();
                return null;
            }
        } catch (e) {
            return null;
        }
    }

    async checkActivation(forceRefresh: boolean = false): Promise<ActivationStatus | null> {
        if (this.timeRollbackDetected && !forceRefresh) {
            forceRefresh = true;
        }

        if (!forceRefresh && this.cachedStatus) {
            const serverTime = this.getServerTime();
            if (this.cachedStatus.activated &&
                (this.cachedStatus.plan === 'forever' || this.cachedStatus.expiresAt > serverTime)) {
                return this.cachedStatus;
            }
        }

        try {
            const response = await this.callVersionCheckAPI({
                version: VERSION,
                platform: process.platform,
                device_id: getDeviceId()
            });

            if (response.success && response.data?.activationStatus) {
                const activationData = response.data.activationStatus;
                const remainingHours = activationData.remainingHours ?? -1;
                const expiresAt = this.normalizeExpiresAt(activationData.expireTime);
                const isActive = activationData.isActive === true;
                const status: ActivationStatus = {
                    deviceId: getDeviceId(),
                    code: this.cachedStatus?.code || '',
                    activated: isActive,
                    expiresAt,
                    activatedAt: Date.now(),
                    type: 'paid',
                    plan: determinePlanType(remainingHours, activationData.isForever)
                };
                this.cachedStatus = status;
                this.saveCache(status, response.data.serverTime);
                return status;
            } else if (response.success) {
                this.clearCache();
            }
        } catch (e) {
            console.error('[Activation] 检查激活状态失败:', e);
        }

        return null;
    }

    async activate(code: string): Promise<{ success: boolean; message: string }> {
        try {
            const deviceId = getDeviceId();
            const response = await this.callAuthVerifyAPI({
                auth_code: code,
                device_info: {
                    machineId: deviceId,
                    platform: process.platform,
                    hostname: os.hostname()
                },
                ide_type: 'kiro',
                productType: 'free'
            });

            if (response.success && response.data) {
                if (response.data.persistentId && isValidPersistentId(response.data.persistentId)) {
                    writePersistentDeviceId(response.data.persistentId);
                }

                const expiresAt = this.normalizeExpiresAt(response.data.expiresAt);
                const now = Date.now();
                const remainingHours = expiresAt > 0 ? Math.floor((expiresAt - now) / (1000 * 60 * 60)) : -1;
                const isForever = expiresAt === 0 || remainingHours > 365.25 * 24 * 50;
                const status: ActivationStatus = {
                    deviceId: response.data.persistentId || deviceId,
                    code,
                    activated: true,
                    expiresAt,
                    activatedAt: now,
                    type: 'paid',
                    plan: determinePlanType(remainingHours, isForever)
                };

                this.cachedStatus = status;
                this.saveCache(status, response.data.serverTime || Date.now());

                return { success: true, message: this.localText('激活成功', 'Activation successful') };
            }

            const errorCode = (response as any).code || '';
            const localizedMsg = errorCode ? this.getErrorMessage(errorCode) : null;
            return { success: false, message: localizedMsg || (response as any).error || this.localText('激活失败', 'Activation failed') };
        } catch (e: any) {
            return { success: false, message: e.message || this.localText('激活失败，请稍后重试', 'Activation failed, please try again later') };
        }
    }

    async deactivate(): Promise<{ success: boolean; message: string }> {
        try {
            const code = this.cachedStatus?.code;
            const deviceId = getDeviceId();

            if (code) {
                const response = await this.callAuthUnbindAPI({ auth_code: code, deviceId });
                if (!response.success) {
                    return { success: false, message: response.error || this.localText('解绑失败', 'Unbind failed') };
                }
            }

            this.clearCache();
            return { success: true, message: this.localText('解绑成功', 'Unbound successfully') };
        } catch (e: any) {
            return { success: false, message: e.message || this.localText('解绑失败，请稍后重试', 'Unbind failed, please try again later') };
        }
    }

    isActivated(): boolean {
        if (!this.cachedStatus || !this.cachedStatus.activated) return false;
        if (this.cachedStatus.plan === 'forever') return true;
        const serverTime = this.getServerTime();
        return this.cachedStatus.expiresAt > serverTime;
    }

    getStatus(): ActivationStatus | null {
        return this.cachedStatus;
    }

    getRemainingTime(): string {
        if (!this.cachedStatus || !this.cachedStatus.activated) {
            return this.localText('未激活', 'Not Activated');
        }

        const FIFTY_YEARS_MS = 365.25 * 24 * 60 * 60 * 1000 * 50;
        if (this.cachedStatus.plan === 'forever' ||
            this.cachedStatus.expiresAt === 0 ||
            this.cachedStatus.expiresAt > Date.now() + FIFTY_YEARS_MS) {
            return this.localText('永久', 'Forever');
        }

        const serverTime = this.getServerTime();
        const remaining = this.cachedStatus.expiresAt - serverTime;

        if (remaining <= 0) return this.localText('已过期', 'Expired');

        const expDate = new Date(this.cachedStatus.expiresAt);
        const pad = (n: number) => n.toString().padStart(2, '0');
        return `${expDate.getFullYear()}-${pad(expDate.getMonth() + 1)}-${pad(expDate.getDate())} ${pad(expDate.getHours())}:${pad(expDate.getMinutes())}:${pad(expDate.getSeconds())}`;
    }

    private getBaseUrl(): URL {
        const config = vscode.workspace.getConfiguration('kiro-switcher');
        const apiUrl = config.get<string>('activationApiUrl', 'https://api.dev.keyss.top');
        return new URL(apiUrl);
    }

    private normalizeExpiresAt(value: unknown): number {
        if (typeof value === 'number') return value;
        if (typeof value === 'string') {
            const parsed = Date.parse(value);
            return Number.isNaN(parsed) ? 0 : parsed;
        }
        return 0;
    }

    private callVersionCheckAPI(request: { version: string; platform: string; device_id: string }): Promise<any> {
        return this.makeRequest(API_ENDPOINTS.VERSION_CHECK, 'POST', request);
    }

    private callAuthVerifyAPI(request: { auth_code: string; device_info: any; ide_type?: string; productType?: string }): Promise<any> {
        return this.makeRequest(API_ENDPOINTS.AUTH_VERIFY, 'POST', request);
    }

    private callAuthUnbindAPI(request: { auth_code: string; deviceId: string }): Promise<any> {
        return this.makeRequest(API_ENDPOINTS.AUTH_UNBIND, 'POST', request);
    }

    private localText(zh: string, en: string): string {
        return vscode.env.language.startsWith('zh') ? zh : en;
    }

    getErrorMessage(code: string): string {
        const isZh = vscode.env.language.startsWith('zh');
        const messages: Record<string, { zh: string; en: string }> = {
            [ERROR_CODES.VALIDATION_ERROR]: { zh: '请求参数错误', en: 'Invalid request parameters' },
            [ERROR_CODES.NOT_FOUND]: { zh: '授权码不存在', en: 'Activation code not found' },
            [ERROR_CODES.ALREADY_USED]: { zh: '授权码已被其他设备使用', en: 'Code already used by another device' },
            [ERROR_CODES.EXPIRED]: { zh: '授权码已过期', en: 'Activation code expired' },
            [ERROR_CODES.IDE_TYPE_NOT_ALLOWED]: { zh: '此授权码不支持当前 IDE', en: 'Code does not support this IDE' },
            [ERROR_CODES.PRODUCT_TYPE_NOT_ALLOWED]: { zh: '此授权码不支持当前产品', en: 'Code does not support this product' },
            [ERROR_CODES.INTERNAL_ERROR]: { zh: '服务器内部错误', en: 'Internal server error' },
            [ERROR_CODES.NETWORK_ERROR]: { zh: '网络连接错误', en: 'Network connection error' },
            [ERROR_CODES.TIMEOUT]: { zh: '请求超时', en: 'Request timed out' },
        };
        const msg = messages[code];
        if (msg) return isZh ? msg.zh : msg.en;
        return isZh ? '未知错误' : 'Unknown error';
    }

    private makeRequest(endpoint: string, method: string, body?: any): Promise<any> {
        return new Promise((resolve, reject) => {
            const baseUrl = this.getBaseUrl();
            const isHttps = baseUrl.protocol === 'https:';
            const client = isHttps ? https : http;

            const postData = body ? JSON.stringify(body) : '';
            const options: any = {
                hostname: baseUrl.hostname,
                port: baseUrl.port || (isHttps ? 443 : 80),
                path: endpoint,
                method,
                headers: {
                    'Content-Type': 'application/json',
                    ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {})
                },
                timeout: 10000
            };

            const req = client.request(options, (res) => {
                let data = '';
                res.on('data', (chunk: any) => data += chunk);
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(data));
                    } catch (e) {
                        reject(new Error(this.localText('解析响应失败', 'Failed to parse response')));
                    }
                });
            });

            req.on('error', reject);
            req.on('timeout', () => {
                req.destroy();
                reject(new Error(this.localText('请求超时', 'Request timed out')));
            });

            if (postData) req.write(postData);
            req.end();
        });
    }

    /** 检查后端服务器是否可达 */
    async checkBackendConnection(): Promise<boolean> {
        try {
            const baseUrl = this.getBaseUrl();
            const isHttps = baseUrl.protocol === 'https:';
            const client = isHttps ? https : http;

            return new Promise((resolve) => {
                const req = client.request({
                    hostname: baseUrl.hostname,
                    port: baseUrl.port || (isHttps ? 443 : 80),
                    path: '/api/version/check',
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Content-Length': 2 },
                    timeout: 5000
                }, (res) => {
                    res.on('data', () => {});
                    res.on('end', () => resolve(true));
                });
                req.on('error', () => resolve(false));
                req.on('timeout', () => { req.destroy(); resolve(false); });
                req.write('{}');
                req.end();
            });
        } catch (e) {
            return false;
        }
    }
}
