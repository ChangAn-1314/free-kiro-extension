import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import { KiroAccount, EncryptedAccountStore, AuthMethod, Provider, TokenRefreshResult } from './types';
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
        serverAccountId?: string;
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
            serverAccountId: data.serverAccountId,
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
        if (data.serverAccountId !== undefined) this.account.serverAccountId = data.serverAccountId;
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
        // 先补齐本地会话凭证，再做校验，避免历史脏数据导致误判
        this.hydrateCredentialsFromLocalSession(this.account);

        const validation = validateCredentials(this.account);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }
        let freshAccessToken: string | undefined;
        let freshRefreshToken: string | undefined;
        let expiresAtOverride: string | undefined;

        try {
            const refreshResult = await this.refreshTokenWithFallback(this.account);
            if (refreshResult.success && refreshResult.accessToken) {
                freshAccessToken = refreshResult.accessToken;
                freshRefreshToken = refreshResult.refreshToken;
                this.account.accessToken = freshAccessToken;
                if (freshRefreshToken) this.account.refreshToken = freshRefreshToken;
                this.account.expiresAt = refreshResult.expiresIn
                    ? new Date(Date.now() + refreshResult.expiresIn * 1000).toISOString()
                    : undefined;
                if (refreshResult.usedMethod) {
                    this.account.authMethod = refreshResult.usedMethod;
                }
                expiresAtOverride = this.account.expiresAt;
                this.saveAccount();
            } else {
                // 刷新失败时不要强制过期，保留可用 accessToken 会话，避免 IDE 立即触发无效 refreshToken 刷新
                expiresAtOverride = new Date(Date.now() + 3600 * 1000).toISOString();
                this.account.expiresAt = expiresAtOverride;
                this.saveAccount();
                console.warn(`${LOG_PREFIX} 刷新 token 失败，将保留当前 accessToken 会话继续切换: ${refreshResult.error || 'unknown error'}`);
            }
        } catch (e) {
            console.warn(`${LOG_PREFIX} 刷新 token 异常，使用原 token 写入 SSO:`, e);
            expiresAtOverride = new Date(Date.now() + 3600 * 1000).toISOString();
            this.account.expiresAt = expiresAtOverride;
            this.saveAccount();
        }

        return switchToAccount(this.account, {
            accessToken: freshAccessToken,
            refreshToken: freshRefreshToken,
            expiresAt: expiresAtOverride
        });
    }

    async switchNext(): Promise<{ success: boolean; accountLabel?: string; error?: string }> {
        return { success: false, error: '单账号模式不支持该操作，请使用“从服务器换号”' };
    }

    // ==================== 检查状态（封禁/信息） ====================

    async verifyAccount(id: string): Promise<{ success: boolean; error?: string }> {
        if (!this.account || this.account.id !== id) {
            return { success: false, error: '账号不存在' };
        }
        // 校验前先做一次本地凭证水合，降低 authMethod/provider 错误标注影响
        this.hydrateCredentialsFromLocalSession(this.account);

        const result = await verifyAccount(this.account);
        this.account.status = result.status;
        this.account.lastChecked = Date.now();
        if (result.email) this.account.email = result.email;
        if (result.newAccessToken) this.account.accessToken = result.newAccessToken;
        if (result.newRefreshToken) this.account.refreshToken = result.newRefreshToken;
        if (result.usage) {
            this.account.usageCurrent = result.usage.current;
            this.account.usageLimit = result.usage.limit;
            this.account.usagePercent = result.usage.percentUsed;
            this.account.usageRemaining = result.usage.remaining;
            this.account.usageNextResetDate = result.usage.nextResetDate;
            this.account.subscriptionTitle = result.usage.subscriptionTitle;
            this.account.usageCheckedAt = Date.now();
        }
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

        const result = await this.refreshTokenWithFallback(this.account);

        if (result.success && result.accessToken) {
            this.account.accessToken = result.accessToken;
            if (result.refreshToken) this.account.refreshToken = result.refreshToken;
            this.account.expiresAt = result.expiresIn
                ? new Date(Date.now() + result.expiresIn * 1000).toISOString()
                : undefined;
            if (result.usedMethod) {
                this.account.authMethod = result.usedMethod;
            }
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
        const normalized = (value || '').trim().toLowerCase();
        if (normalized === 'github') return 'Github';
        if (normalized === 'google') return 'Google';
        if (normalized === 'builderid' || normalized === 'builder_id' || normalized === 'idc' || normalized === 'oidc') {
            return 'BuilderId';
        }
        return 'BuilderId';
    }
    private normalizeAuthMethod(value: string | undefined, hasClientSecrets: boolean, provider: Provider): AuthMethod {
        const normalized = (value || '').trim().toLowerCase();
        // 关键纠偏：只要存在 clientId/clientSecret，统一优先按 IdC 处理
        if (hasClientSecrets) return 'IdC';
        if (normalized === 'idc' || normalized === 'oidc' || normalized === 'builderid' || normalized === 'builder_id') return 'IdC';
        if (normalized === 'social' || normalized === 'oauth' || normalized === 'google' || normalized === 'github') return 'social';
        if (provider !== 'BuilderId') return 'social';
        if (value === 'IdC' || value === 'social') return value;
        return hasClientSecrets ? 'IdC' : 'social';
    }

    private getRefreshMethodOrder(account: KiroAccount): AuthMethod[] {
        const hasClientSecrets = !!(account.clientId && account.clientSecret);
        // 关键纠偏：只要具备 IdC 刷新凭证，不依赖 authMethod/provider 标注，先走 IdC
        if (hasClientSecrets) {
            return ['IdC', 'social'];
        }
        // BuilderId 且缺少 client 凭证时，不盲目先走 social，优先给出“缺凭证”错误
        if (account.provider === 'BuilderId') {
            return ['IdC'];
        }
        const primary: AuthMethod = account.authMethod === 'social' ? 'social' : 'IdC';
        const methods: AuthMethod[] = [primary];
        if (primary === 'IdC') {
            methods.push('social');
        } else {
            methods.push('IdC');
        }
        return methods;
    }

    private canRefreshWithMethod(account: KiroAccount, method: AuthMethod): boolean {
        if (!account.refreshToken) return false;
        if (method === 'social') return true;
        return !!(account.clientId && account.clientSecret);
    }

    private hydrateCredentialsFromLocalSession(account: KiroAccount): void {
        const session = readCurrentSession();
        if (!session.success || !session.data) return;

        if (!account.clientId && session.data.clientId) {
            account.clientId = session.data.clientId;
        }
        if (!account.clientSecret && session.data.clientSecret) {
            account.clientSecret = session.data.clientSecret;
        }
        if (!account.region && session.data.region) {
            account.region = session.data.region;
        }
        // 历史数据可能把账号误标为 social / provider 异常；有 IdC 凭证时统一纠偏
        if (account.clientId && account.clientSecret) {
            account.provider = 'BuilderId';
            account.authMethod = 'IdC';
        }
    }

    private async refreshTokenWithFallback(account: KiroAccount): Promise<(TokenRefreshResult & { usedMethod?: AuthMethod })> {
        this.hydrateCredentialsFromLocalSession(account);
        const attempted = new Set<AuthMethod>();
        const errors: string[] = [];

        for (const method of this.getRefreshMethodOrder(account)) {
            if (attempted.has(method)) continue;
            attempted.add(method);
            if (!this.canRefreshWithMethod(account, method)) continue;

            const result = await refreshTokenByMethod(
                account.refreshToken,
                account.clientId || '',
                account.clientSecret || '',
                account.region,
                method
            );

            if (result.success && result.accessToken) {
                return { ...result, usedMethod: method };
            }
            errors.push(`${method}: ${result.error || 'missing accessToken'}`);
        }

        return {
            success: false,
            error: errors.length > 0
                ? errors.join(' | ')
                : (account.provider === 'BuilderId'
                    ? 'BuilderId 账号缺少 clientId/clientSecret，无法刷新'
                    : '无可用刷新策略')
        };
    }

    private normalizeServerAccount(item: any): {
        serverAccountId?: string;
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
        const accessToken = this.pickString(
            item?.accessToken,
            item?.token,
            item?.aws_sso_access_token,
            extraData.accessToken,
            extraData.access_token,
            extraData.token,
            extraData.aws_sso_access_token
        );
        const refreshToken = this.pickString(
            item?.refreshToken,
            item?.aws_sso_refresh_token,
            extraData.refreshToken,
            extraData.refresh_token,
            extraData.aws_sso_refresh_token
        );
        const clientId = this.pickString(
            item?.clientId,
            item?.aws_sso_client_id,
            extraData.clientId,
            extraData.client_id,
            extraData.aws_sso_client_id
        );
        const clientSecret = this.pickString(
            item?.clientSecret,
            item?.aws_sso_client_secret,
            extraData.clientSecret,
            extraData.client_secret,
            extraData.aws_sso_client_secret
        );

        if (!accessToken || !refreshToken) return null;

        const provider = this.normalizeProvider(this.pickString(
            item?.provider,
            item?.aws_sso_provider,
            extraData.provider,
            extraData.aws_sso_provider
        ));
        const authMethod = this.normalizeAuthMethod(
            this.pickString(item?.authMethod, item?.auth_method, extraData.authMethod, extraData.auth_method),
            !!(clientId && clientSecret),
            provider
        );

        return {
            serverAccountId: this.pickString(item?.id, item?.accountId, item?.account_id),
            label: this.pickString(item?.label, item?.name, item?.email) || '服务器账号',
            email: this.pickString(item?.email),
            accessToken,
            refreshToken,
            clientId,
            clientSecret,
            region: this.pickString(item?.region, item?.aws_sso_region, extraData.region, extraData.aws_sso_region) || 'us-east-1',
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

    private requestReleaseAccount(apiBaseUrl: string, accountId: string): Promise<any> {
        return new Promise((resolve) => {
            try {
                const url = new URL('/api/account/release', apiBaseUrl);
                const isHttps = url.protocol === 'https:';
                const client = isHttps ? https : http;
                const payload = JSON.stringify({
                    account_id: accountId,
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
        if (this.account?.serverAccountId) {
            const released = await this.requestReleaseAccount(params.apiBaseUrl, this.account.serverAccountId);
            if (!released?.success) {
                return { success: false, error: released?.error || '释放当前账号失败，无法继续换号' };
            }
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
        this.verifyCurrent().catch((e) => {
            console.warn(`${LOG_PREFIX} 换号后自动校验失败（不影响换号结果）:`, e);
        });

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
            serverAccountId: this.account.serverAccountId,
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
