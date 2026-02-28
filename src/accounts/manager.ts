import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import { KiroAccount, EncryptedAccountStore, AuthMethod, Provider } from './types';
import { STORAGE_KEY, LOG_PREFIX } from '../config/constants';
import { encrypt, decrypt, generateUUID } from '../utils/crypto';
import { switchToAccount, readCurrentSession, validateCredentials } from './switcher';
import { verifyAccount } from './verifier';
import { refreshTokenByMethod } from './token-refresh';
import { getDeviceId } from '../activation/device';

export class AccountManager {
    private context: vscode.ExtensionContext;
    private account: KiroAccount | null = null;

    constructor(context: vscode.ExtensionContext) {
        this.context = context;
        this.loadAccount();
    }

    // ==================== 加载/保存 ====================

    private loadAccount(): void {
        try {
            const encrypted = this.context.globalState.get<string>(STORAGE_KEY);
            if (!encrypted) return;

            const decrypted = decrypt(encrypted);
            if (!decrypted) {
                console.error(`${LOG_PREFIX} 解密账号数据失败`);
                return;
            }

            const store: EncryptedAccountStore = JSON.parse(decrypted);
            const loaded = store.accounts || [];
            const active = store.activeAccountId
                ? loaded.find(a => a.id === store.activeAccountId)
                : undefined;
            const single = active || loaded[0];
            this.account = single || null;
            console.log(`${LOG_PREFIX} 已加载 ${this.account ? 1 : 0} 个账号（单账号模式）`);
        } catch (e) {
            console.error(`${LOG_PREFIX} 加载账号失败:`, e);
        }
    }

    private saveAccount(): void {
        try {
            const store: EncryptedAccountStore = {
                accounts: this.account ? [this.account] : [],
                activeAccountId: this.account?.id,
                updatedAt: Date.now()
            };
            const encrypted = encrypt(JSON.stringify(store));
            if (encrypted) {
                this.context.globalState.update(STORAGE_KEY, encrypted);
            }
        } catch (e) {
            console.error(`${LOG_PREFIX} 保存账号失败:`, e);
        }
    }

    // ==================== 读取 ====================

    getAccounts(): KiroAccount[] {
        return this.account ? [this.account] : [];
    }

    getActiveAccountId(): string | undefined {
        return this.account?.id;
    }

    getCurrentAccount(): KiroAccount | undefined {
        return this.account || undefined;
    }

    getAccount(id: string): KiroAccount | undefined {
        if (!this.account) return undefined;
        return this.account.id === id ? this.account : undefined;
    }

    // ==================== 设置/删除 ====================

    addAccount(data: {
        label: string;
        accessToken: string;
        refreshToken: string;
        clientId?: string;
        clientSecret?: string;
        region?: string;
        authMethod?: AuthMethod;
        provider?: Provider;
        email?: string;
    }): { success: boolean; account?: KiroAccount; error?: string } {
        const account: KiroAccount = {
            id: generateUUID(),
            label: data.label || '当前账号',
            email: data.email,
            accessToken: data.accessToken,
            refreshToken: data.refreshToken,
            clientId: data.clientId,
            clientSecret: data.clientSecret,
            region: data.region || 'us-east-1',
            authMethod: data.authMethod || 'IdC',
            provider: data.provider || 'BuilderId',
            status: 'unknown',
            addedAt: Date.now()
        };
        this.account = account;
        this.saveAccount();
        console.log(`${LOG_PREFIX} 当前账号已更新: ${account.label}`);
        return { success: true, account };
    }

    removeAccount(id: string): { success: boolean; error?: string } {
        if (!this.account || this.account.id !== id) {
            return { success: false, error: '账号不存在' };
        }
        this.account = null;
        this.saveAccount();
        return { success: true };
    }

    updateAccount(id: string, data: Partial<KiroAccount>): { success: boolean; error?: string } {
        if (!this.account || this.account.id !== id) {
            return { success: false, error: '账号不存在' };
        }
        if (data.label !== undefined) this.account.label = data.label;
        if (data.email !== undefined) this.account.email = data.email;
        if (data.accessToken !== undefined) this.account.accessToken = data.accessToken;
        if (data.refreshToken !== undefined) this.account.refreshToken = data.refreshToken;
        if (data.clientId !== undefined) this.account.clientId = data.clientId;
        if (data.clientSecret !== undefined) this.account.clientSecret = data.clientSecret;
        if (data.region !== undefined) this.account.region = data.region;
        if (data.authMethod !== undefined) this.account.authMethod = data.authMethod;
        if (data.provider !== undefined) this.account.provider = data.provider;
        if (data.status !== undefined) this.account.status = data.status;
        if (data.lastChecked !== undefined) this.account.lastChecked = data.lastChecked;
        if (data.expiresAt !== undefined) this.account.expiresAt = data.expiresAt;
        this.saveAccount();
        return { success: true };
    }

    // ==================== 激活当前账号（写入 SSO） ====================

    async switchAccount(id: string): Promise<{ success: boolean; error?: string }> {
        if (!this.account || this.account.id !== id) {
            return { success: false, error: '账号不存在' };
        }

        const validation = validateCredentials(this.account);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        let freshAccessToken: string | undefined;
        let freshRefreshToken: string | undefined;

        try {
            const refreshResult = await refreshTokenByMethod(
                this.account.refreshToken,
                this.account.clientId || '',
                this.account.clientSecret || '',
                this.account.region,
                this.account.authMethod
            );
            if (refreshResult.success && refreshResult.accessToken) {
                freshAccessToken = refreshResult.accessToken;
                freshRefreshToken = refreshResult.refreshToken;
                this.account.accessToken = freshAccessToken;
                if (freshRefreshToken) this.account.refreshToken = freshRefreshToken;
                this.account.expiresAt = refreshResult.expiresIn
                    ? new Date(Date.now() + refreshResult.expiresIn * 1000).toISOString()
                    : undefined;
                this.saveAccount();
            }
        } catch (e) {
            console.warn(`${LOG_PREFIX} 刷新 token 异常，使用原 token 写入 SSO:`, e);
        }

        const result = switchToAccount(this.account, {
            accessToken: freshAccessToken,
            refreshToken: freshRefreshToken
        });
        return result;
    }

    async switchNext(): Promise<{ success: boolean; accountLabel?: string; error?: string }> {
        return { success: false, error: '单账号模式不支持该操作，请使用“从服务器换号”' };
    }

    // ==================== 检查状态（封禁/信息） ====================

    async verifyAccount(id: string): Promise<{ success: boolean; error?: string }> {
        if (!this.account || this.account.id !== id) {
            return { success: false, error: '账号不存在' };
        }

        const result = await verifyAccount(this.account);
        this.account.status = result.status;
        this.account.lastChecked = Date.now();
        if (result.email) this.account.email = result.email;
        if (result.newAccessToken) this.account.accessToken = result.newAccessToken;
        if (result.newRefreshToken) this.account.refreshToken = result.newRefreshToken;
        this.saveAccount();

        return { success: result.success, error: result.error };
    }

    async verifyCurrent(): Promise<{ success: boolean; status?: 'active' | 'expired' | 'banned' | 'unknown'; error?: string }> {
        if (!this.account) {
            return { success: false, error: '当前无账号' };
        }
        const result = await this.verifyAccount(this.account.id);
        return {
            success: result.success,
            status: this.account.status || 'unknown',
            error: result.error
        };
    }

    async verifyAll(): Promise<{ total: number; active: number; expired: number; banned: number }> {
        if (!this.account) {
            return { total: 0, active: 0, expired: 0, banned: 0 };
        }
        await this.verifyCurrent();
        return {
            total: 1,
            active: this.account.status === 'active' ? 1 : 0,
            expired: this.account.status === 'expired' ? 1 : 0,
            banned: this.account.status === 'banned' ? 1 : 0
        };
    }

    // ==================== Token 刷新 ====================

    async refreshAccountToken(id: string): Promise<{ success: boolean; error?: string }> {
        if (!this.account || this.account.id !== id) {
            return { success: false, error: '账号不存在' };
        }

        const result = await refreshTokenByMethod(
            this.account.refreshToken,
            this.account.clientId || '',
            this.account.clientSecret || '',
            this.account.region,
            this.account.authMethod
        );

        if (result.success && result.accessToken) {
            this.account.accessToken = result.accessToken;
            if (result.refreshToken) this.account.refreshToken = result.refreshToken;
            this.account.expiresAt = result.expiresIn
                ? new Date(Date.now() + result.expiresIn * 1000).toISOString()
                : undefined;
            this.saveAccount();
        }

        return { success: result.success, error: result.error };
    }

    async refreshCurrent(): Promise<{ success: boolean; error?: string }> {
        if (!this.account) return { success: false, error: '当前无账号' };
        return this.refreshAccountToken(this.account.id);
    }

    async refreshAll(): Promise<{ total: number; success: number; failed: number }> {
        if (!this.account) {
            return { total: 0, success: 0, failed: 0 };
        }
        const result = await this.refreshCurrent();
        return {
            total: 1,
            success: result.success ? 1 : 0,
            failed: result.success ? 0 : 1
        };
    }

    // ==================== 服务器换号 ====================

    private parseExtraData(raw: unknown): Record<string, unknown> {
        if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
        if (typeof raw === 'string' && raw.trim() !== '') {
            try {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
            } catch {}
        }
        return {};
    }

    private pickString(...values: unknown[]): string | undefined {
        for (const value of values) {
            if (typeof value === 'string' && value.trim() !== '') return value.trim();
        }
        return undefined;
    }

    private normalizeProvider(value: string | undefined): Provider {
        if (value === 'Github' || value === 'Google' || value === 'BuilderId') return value;
        return 'BuilderId';
    }

    private normalizeAuthMethod(value: string | undefined, hasClientSecrets: boolean): AuthMethod {
        if (value === 'IdC' || value === 'social') return value;
        return hasClientSecrets ? 'IdC' : 'social';
    }

    private normalizeServerAccount(item: any): {
        label: string;
        email?: string;
        accessToken: string;
        refreshToken: string;
        clientId?: string;
        clientSecret?: string;
        region?: string;
        authMethod?: AuthMethod;
        provider?: Provider;
    } | null {
        const extraData = this.parseExtraData(item?.extraData);
        const accessToken = this.pickString(item?.accessToken, item?.token, item?.aws_sso_access_token);
        const refreshToken = this.pickString(item?.refreshToken, item?.aws_sso_refresh_token);
        const clientId = this.pickString(item?.clientId, item?.aws_sso_client_id, extraData.clientId);
        const clientSecret = this.pickString(item?.clientSecret, item?.aws_sso_client_secret, extraData.clientSecret);

        if (!accessToken || !refreshToken) return null;

        const provider = this.normalizeProvider(this.pickString(item?.provider, item?.aws_sso_provider));
        const authMethod = this.normalizeAuthMethod(this.pickString(item?.authMethod, item?.auth_method), !!(clientId && clientSecret));

        return {
            label: this.pickString(item?.label, item?.name, item?.email) || '服务器账号',
            email: this.pickString(item?.email),
            accessToken,
            refreshToken,
            clientId,
            clientSecret,
            region: this.pickString(item?.region, item?.aws_sso_region) || 'us-east-1',
            authMethod,
            provider
        };
    }

    private requestServerAccount(apiBaseUrl: string, authCode: string): Promise<any> {
        return new Promise((resolve) => {
            try {
                const url = new URL('/api/account/get', apiBaseUrl);
                const isHttps = url.protocol === 'https:';
                const client = isHttps ? https : http;
                const payload = JSON.stringify({
                    auth_code: authCode,
                    ide_type: 'kiro',
                    device_info: {
                        machineId: getDeviceId(),
                        platform: process.platform,
                        hostname: process.env.COMPUTERNAME || ''
                    }
                });

                const req = client.request({
                    hostname: url.hostname,
                    port: url.port || (isHttps ? 443 : 80),
                    path: url.pathname,
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload)
                    },
                    timeout: 10000
                }, (res) => {
                    let data = '';
                    res.on('data', (chunk: Buffer | string) => { data += chunk.toString(); });
                    res.on('end', () => {
                        try {
                            const parsed = JSON.parse(data);
                            resolve(parsed);
                        } catch {
                            resolve({ success: false, error: '服务器响应解析失败' });
                        }
                    });
                });

                req.on('error', (e) => resolve({ success: false, error: e.message }));
                req.on('timeout', () => {
                    req.destroy();
                    resolve({ success: false, error: '请求超时' });
                });
                req.write(payload);
                req.end();
            } catch (e) {
                resolve({ success: false, error: e instanceof Error ? e.message : '请求失败' });
            }
        });
    }

    async importFromServer(params: {
        apiBaseUrl: string;
        authCode: string;
    }): Promise<{ success: boolean; account?: KiroAccount; error?: string }> {
        if (!params.authCode) {
            return { success: false, error: '缺少激活码，无法从服务器获取账号' };
        }

        const response = await this.requestServerAccount(params.apiBaseUrl, params.authCode);
        if (!response?.success || !response?.data) {
            return { success: false, error: response?.error || '服务器暂无可分配账号' };
        }

        const normalized = this.normalizeServerAccount(response.data);
        if (!normalized) {
            return { success: false, error: '服务器账号数据不完整（缺少 accessToken/refreshToken）' };
        }

        const added = this.addAccount(normalized);
        if (!added.success || !added.account) {
            return { success: false, error: added.error || '保存账号失败' };
        }

        const switched = await this.switchAccount(added.account.id);
        if (!switched.success) {
            return { success: false, error: switched.error || '账号写入 SSO 失败' };
        }

        await this.verifyCurrent();
        return { success: true, account: this.account || undefined };
    }

    async replaceFromServer(params: {
        apiBaseUrl: string;
        authCode: string;
    }): Promise<{ success: boolean; account?: KiroAccount; error?: string }> {
        return this.importFromServer(params);
    }

    // ==================== 兼容保留 ====================

    importFromCurrentSession(): { success: boolean; account?: KiroAccount; error?: string } {
        const session = readCurrentSession();
        if (!session.success || !session.data) {
            return { success: false, error: session.error || '读取会话失败' };
        }
        return this.addAccount({
            label: '当前账号',
            accessToken: session.data.accessToken,
            refreshToken: session.data.refreshToken,
            clientId: session.data.clientId,
            clientSecret: session.data.clientSecret,
            region: session.data.region,
            authMethod: session.data.authMethod as AuthMethod,
            provider: session.data.provider as Provider
        });
    }

    importFromJson(_jsonString: string): { success: boolean; imported: number; skipped?: number; error?: string } {
        return { success: false, imported: 0, error: '单账号模式已禁用 JSON 导入' };
    }

    exportToJson(): string {
        if (!this.account) return '[]';
        return JSON.stringify([{
            label: this.account.label,
            email: this.account.email,
            accessToken: this.account.accessToken,
            refreshToken: this.account.refreshToken,
            clientId: this.account.clientId,
            clientSecret: this.account.clientSecret,
            region: this.account.region,
            authMethod: this.account.authMethod,
            provider: this.account.provider
        }], null, 2);
    }
}
