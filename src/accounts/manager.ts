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
    private accounts: KiroAccount[] = [];
    private activeAccountId: string | undefined;

    constructor(context: vscode.ExtensionContext) {
        this.context = context;
        this.loadAccounts();
    }

    // ==================== 加载/保存 ====================

    private loadAccounts(): void {
        try {
            const encrypted = this.context.globalState.get<string>(STORAGE_KEY);
            if (!encrypted) return;

            const decrypted = decrypt(encrypted);
            if (!decrypted) {
                console.error(`${LOG_PREFIX} 解密账号数据失败`);
                return;
            }

            const store: EncryptedAccountStore = JSON.parse(decrypted);
            this.accounts = store.accounts || [];
            this.activeAccountId = store.activeAccountId;
            console.log(`${LOG_PREFIX} 已加载 ${this.accounts.length} 个账号`);
        } catch (e) {
            console.error(`${LOG_PREFIX} 加载账号失败:`, e);
        }
    }

    private saveAccounts(): void {
        try {
            const store: EncryptedAccountStore = {
                accounts: this.accounts,
                activeAccountId: this.activeAccountId,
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

    // ==================== CRUD ====================

    getAccounts(): KiroAccount[] {
        return [...this.accounts];
    }

    getActiveAccountId(): string | undefined {
        return this.activeAccountId;
    }

    getAccount(id: string): KiroAccount | undefined {
        return this.accounts.find(a => a.id === id);
    }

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
        // 检查是否已存在相同 accessToken 的账号
        const existing = this.accounts.find(a => a.accessToken === data.accessToken);
        if (existing) {
            return { success: false, error: '该账号已存在' };
        }

        const account: KiroAccount = {
            id: generateUUID(),
            label: data.label || `账号 ${this.accounts.length + 1}`,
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

        this.accounts.push(account);
        this.saveAccounts();
        console.log(`${LOG_PREFIX} 添加账号: ${account.label}`);
        return { success: true, account };
    }

    removeAccount(id: string): { success: boolean; error?: string } {
        const index = this.accounts.findIndex(a => a.id === id);
        if (index === -1) {
            return { success: false, error: '账号不存在' };
        }

        this.accounts.splice(index, 1);
        if (this.activeAccountId === id) {
            this.activeAccountId = undefined;
        }
        this.saveAccounts();
        return { success: true };
    }

    updateAccount(id: string, data: Partial<KiroAccount>): { success: boolean; error?: string } {
        const account = this.accounts.find(a => a.id === id);
        if (!account) {
            return { success: false, error: '账号不存在' };
        }

        // 只更新允许修改的字段
        if (data.label !== undefined) account.label = data.label;
        if (data.email !== undefined) account.email = data.email;
        if (data.accessToken !== undefined) account.accessToken = data.accessToken;
        if (data.refreshToken !== undefined) account.refreshToken = data.refreshToken;
        if (data.clientId !== undefined) account.clientId = data.clientId;
        if (data.clientSecret !== undefined) account.clientSecret = data.clientSecret;
        if (data.region !== undefined) account.region = data.region;
        if (data.authMethod !== undefined) account.authMethod = data.authMethod;
        if (data.provider !== undefined) account.provider = data.provider;
        if (data.status !== undefined) account.status = data.status;
        if (data.lastChecked !== undefined) account.lastChecked = data.lastChecked;
        if (data.expiresAt !== undefined) account.expiresAt = data.expiresAt;

        this.saveAccounts();
        return { success: true };
    }

    // ==================== 切换 ====================

    /**
     * 切换账号 - 与 Kiro-auto-register 流程一致:
     * 1. 验证凭证完整性
     * 2. 刷新 Token (确保写入 SSO 缓存的是新鲜的)
     * 3. 写入 SSO 缓存
     * 4. 更新账号状态
     */
    async switchAccount(id: string): Promise<{ success: boolean; error?: string }> {
        const account = this.accounts.find(a => a.id === id);
        if (!account) {
            return { success: false, error: '账号不存在' };
        }

        // 1. 凭证验证 (与 Kiro-auto-register AccountCard.handleSwitch 一致)
        const validation = validateCredentials(account);
        if (!validation.valid) {
            return { success: false, error: validation.error };
        }

        // 2. 刷新 Token (补偿扩展没有后台自动刷新机制)
        let freshAccessToken: string | undefined;
        let freshRefreshToken: string | undefined;
        try {
            console.log(`${LOG_PREFIX} 切换前刷新 Token: ${account.label}`);
            const refreshResult = await refreshTokenByMethod(
                account.refreshToken,
                account.clientId || '',
                account.clientSecret || '',
                account.region,
                account.authMethod
            );
            if (refreshResult.success && refreshResult.accessToken) {
                freshAccessToken = refreshResult.accessToken;
                freshRefreshToken = refreshResult.refreshToken;
                // 更新账号存储中的 Token
                account.accessToken = freshAccessToken;
                if (freshRefreshToken) account.refreshToken = freshRefreshToken;
                account.expiresAt = refreshResult.expiresIn
                    ? new Date(Date.now() + refreshResult.expiresIn * 1000).toISOString()
                    : undefined;
                console.log(`${LOG_PREFIX} Token 刷新成功`);
            } else {
                console.warn(`${LOG_PREFIX} Token 刷新失败: ${refreshResult.error}，使用现有 Token 切换`);
            }
        } catch (e) {
            console.warn(`${LOG_PREFIX} Token 刷新异常，使用现有 Token 切换:`, e);
        }

        // 3. 写入 SSO 缓存 (传入刷新后的 Token)
        const result = switchToAccount(account, {
            accessToken: freshAccessToken,
            refreshToken: freshRefreshToken
        });

        if (result.success) {
            this.activeAccountId = id;
            this.saveAccounts();
            console.log(`${LOG_PREFIX} 已切换到: ${account.label}`);
        }
        return result;
    }

    /**
     * 切换到下一个可用账号 - 与 Kiro-auto-register checkAndAutoSwitch 一致:
     * 跳过封禁/过期/凭证不完整的账号
     */
    async switchNext(): Promise<{ success: boolean; accountLabel?: string; error?: string }> {
        if (this.accounts.length === 0) {
            return { success: false, error: '没有可用账号' };
        }

        const currentIndex = this.activeAccountId
            ? this.accounts.findIndex(a => a.id === this.activeAccountId)
            : -1;

        // 从当前账号之后开始循环查找可用账号
        for (let i = 1; i <= this.accounts.length; i++) {
            const nextIndex = (currentIndex + i) % this.accounts.length;
            const candidate = this.accounts[nextIndex];

            // 跳过封禁账号 (与 Kiro-auto-register checkAndAutoSwitch 一致)
            if (candidate.status === 'banned') {
                console.log(`${LOG_PREFIX} 跳过封禁账号: ${candidate.label}`);
                continue;
            }

            // 跳过凭证不完整的账号
            const validation = validateCredentials(candidate);
            if (!validation.valid) {
                console.log(`${LOG_PREFIX} 跳过凭证不完整账号: ${candidate.label}`);
                continue;
            }

            const result = await this.switchAccount(candidate.id);
            return { ...result, accountLabel: candidate.label };
        }

        return { success: false, error: '没有可用的账号（全部封禁或凭证不完整）' };
    }

    // ==================== 验证 ====================

    async verifyAccount(id: string): Promise<{ success: boolean; error?: string }> {
        const account = this.accounts.find(a => a.id === id);
        if (!account) {
            return { success: false, error: '账号不存在' };
        }

        const result = await verifyAccount(account);
        account.status = result.status;
        account.lastChecked = Date.now();
        if (result.email) account.email = result.email;

        // 如果 token 被刷新了，更新存储
        if (result.newAccessToken) account.accessToken = result.newAccessToken;
        if (result.newRefreshToken) account.refreshToken = result.newRefreshToken;

        this.saveAccounts();
        return { success: result.success, error: result.error };
    }

    async verifyAll(): Promise<{ total: number; active: number; expired: number; banned: number }> {
        const results = { total: this.accounts.length, active: 0, expired: 0, banned: 0 };

        for (const account of this.accounts) {
            const result = await verifyAccount(account);
            account.status = result.status;
            account.lastChecked = Date.now();
            if (result.email) account.email = result.email;
            if (result.newAccessToken) account.accessToken = result.newAccessToken;
            if (result.newRefreshToken) account.refreshToken = result.newRefreshToken;

            switch (result.status) {
                case 'active': results.active++; break;
                case 'expired': results.expired++; break;
                case 'banned': results.banned++; break;
            }
        }

        this.saveAccounts();
        return results;
    }

    // ==================== Token 刷新 ====================

    async refreshAccountToken(id: string): Promise<{ success: boolean; error?: string }> {
        const account = this.accounts.find(a => a.id === id);
        if (!account) {
            return { success: false, error: '账号不存在' };
        }

        const result = await refreshTokenByMethod(
            account.refreshToken,
            account.clientId || '',
            account.clientSecret || '',
            account.region,
            account.authMethod
        );

        if (result.success && result.accessToken) {
            account.accessToken = result.accessToken;
            if (result.refreshToken) account.refreshToken = result.refreshToken;
            account.expiresAt = result.expiresIn
                ? new Date(Date.now() + result.expiresIn * 1000).toISOString()
                : undefined;
            this.saveAccounts();
        }

        return { success: result.success, error: result.error };
    }

    async refreshAll(): Promise<{ total: number; success: number; failed: number }> {
        const results = { total: this.accounts.length, success: 0, failed: 0 };

        for (const account of this.accounts) {
            const result = await refreshTokenByMethod(
                account.refreshToken,
                account.clientId || '',
                account.clientSecret || '',
                account.region,
                account.authMethod
            );

            if (result.success && result.accessToken) {
                account.accessToken = result.accessToken;
                if (result.refreshToken) account.refreshToken = result.refreshToken;
                results.success++;
            } else {
                results.failed++;
            }
        }

        this.saveAccounts();
        return results;
    }

    // ==================== 导入/导出 ====================

    importFromCurrentSession(): { success: boolean; account?: KiroAccount; error?: string } {
        const session = readCurrentSession();
        if (!session.success || !session.data) {
            return { success: false, error: session.error || '读取会话失败' };
        }

        return this.addAccount({
            label: `Kiro 账号 ${this.accounts.length + 1}`,
            accessToken: session.data.accessToken,
            refreshToken: session.data.refreshToken,
            clientId: session.data.clientId,
            clientSecret: session.data.clientSecret,
            region: session.data.region,
            authMethod: session.data.authMethod as AuthMethod,
            provider: session.data.provider as Provider
        });
    }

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
            label: this.pickString(item?.label, item?.name, item?.email) || `服务器账号 ${this.accounts.length + 1}`,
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

        return this.addAccount(normalized);
    }

    /**
     * 标准化账号数据 - 兼容 kiro-auto-register 格式
     * kiro-auto-register 字段: aws_sso_access_token, aws_sso_refresh_token,
     * aws_sso_client_id, aws_sso_client_secret, aws_sso_region, aws_sso_provider
     */
    private normalizeAccountItem(item: any): any {
        // 如果已经是标准格式，直接返回
        if (item.accessToken && item.refreshToken) return item;

        // 检测 kiro-auto-register 格式
        if (item.aws_sso_access_token || item.aws_sso_refresh_token) {
            return {
                accessToken: item.aws_sso_access_token,
                refreshToken: item.aws_sso_refresh_token,
                clientId: item.aws_sso_client_id,
                clientSecret: item.aws_sso_client_secret,
                region: item.aws_sso_region || 'us-east-1',
                provider: item.aws_sso_provider || 'BuilderId',
                authMethod: 'IdC' as AuthMethod,
                email: item.email,
                label: item.name || item.email,
            };
        }

        // 兜底：原样返回，后续校验会跳过无效项
        return item;
    }

    importFromJson(jsonString: string): { success: boolean; imported: number; skipped?: number; error?: string } {
        try {
            const data = JSON.parse(jsonString);
            const accountsToImport = Array.isArray(data) ? data : (data.accounts || [data]);
            let imported = 0;
            let skipped = 0;

            for (const raw of accountsToImport) {
                const item = this.normalizeAccountItem(raw);

                if (!item.accessToken || !item.refreshToken) {
                    skipped++;
                    continue;
                }

                const result = this.addAccount({
                    label: item.label || item.email || `导入账号 ${this.accounts.length + 1}`,
                    accessToken: item.accessToken,
                    refreshToken: item.refreshToken,
                    clientId: item.clientId,
                    clientSecret: item.clientSecret,
                    region: item.region,
                    authMethod: item.authMethod,
                    provider: item.provider,
                    email: item.email
                });

                if (result.success) imported++;
            }

            return { success: true, imported, skipped };
        } catch (e) {
            return { success: false, imported: 0, error: 'JSON 格式无效' };
        }
    }

    exportToJson(): string {
        const exportData = this.accounts.map(a => ({
            label: a.label,
            email: a.email,
            accessToken: a.accessToken,
            refreshToken: a.refreshToken,
            clientId: a.clientId,
            clientSecret: a.clientSecret,
            region: a.region,
            authMethod: a.authMethod,
            provider: a.provider
        }));
        return JSON.stringify(exportData, null, 2);
    }
}
