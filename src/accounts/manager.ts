import * as vscode from 'vscode';
import { KiroAccount, EncryptedAccountStore, AuthMethod, Provider } from './types';
import { STORAGE_KEY, LOG_PREFIX } from '../config/constants';
import { encrypt, decrypt, generateUUID } from '../utils/crypto';
import { switchToAccount, readCurrentSession } from './switcher';
import { verifyAccount } from './verifier';
import { refreshTokenByMethod } from './token-refresh';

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

    async switchAccount(id: string): Promise<{ success: boolean; error?: string }> {
        const account = this.accounts.find(a => a.id === id);
        if (!account) {
            return { success: false, error: '账号不存在' };
        }

        const result = switchToAccount(account);
        if (result.success) {
            this.activeAccountId = id;
            this.saveAccounts();
            console.log(`${LOG_PREFIX} 已切换到: ${account.label}`);
        }
        return result;
    }

    /** 切换到下一个账号（循环） */
    async switchNext(): Promise<{ success: boolean; accountLabel?: string; error?: string }> {
        if (this.accounts.length === 0) {
            return { success: false, error: '没有可用账号' };
        }

        let nextIndex = 0;
        if (this.activeAccountId) {
            const currentIndex = this.accounts.findIndex(a => a.id === this.activeAccountId);
            nextIndex = (currentIndex + 1) % this.accounts.length;
        }

        const nextAccount = this.accounts[nextIndex];
        const result = await this.switchAccount(nextAccount.id);
        return { ...result, accountLabel: nextAccount.label };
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

    importFromJson(jsonString: string): { success: boolean; imported: number; error?: string } {
        try {
            const data = JSON.parse(jsonString);
            const accountsToImport = Array.isArray(data) ? data : (data.accounts || [data]);
            let imported = 0;

            for (const item of accountsToImport) {
                if (!item.accessToken || !item.refreshToken) continue;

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

            return { success: true, imported };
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
