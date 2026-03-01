import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { KiroAccount, KiroTokenFile, KiroClientFile } from './types';
import { KIRO_SCOPES, TOKEN_FILE_NAME, LOG_PREFIX } from '../config/constants';
import { computeClientIdHash } from '../utils/crypto';

/**
 * 获取 AWS SSO cache 目录路径
 */
export function getSSOCacheDir(): string {
    return path.join(os.homedir(), '.aws', 'sso', 'cache');
}

/**
 * 确保 SSO cache 目录存在
 */
function ensureCacheDir(): void {
    const cacheDir = getSSOCacheDir();
    if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
    }
}

/**
 * 验证账号凭证完整性 (与 Kiro-auto-register 一致)
 */
export function validateCredentials(account: KiroAccount): { valid: boolean; error?: string } {
    if (!account.refreshToken) {
        return { valid: false, error: '账号凭证不完整（缺少 refreshToken），无法切换' };
    }
    if (account.authMethod !== 'social' && (!account.clientId || !account.clientSecret)) {
        return { valid: false, error: '账号凭证不完整（缺少 clientId 或 clientSecret），无法切换' };
    }
    return { valid: true };
}

/**
 * 切换到指定账号 - 写入凭证到 AWS SSO cache
 * 支持传入刷新后的 accessToken/refreshToken 覆盖账号中的值
 */
export function switchToAccount(
    account: KiroAccount,
    overrides?: { accessToken?: string; refreshToken?: string; expiresAt?: string }
): { success: boolean; error?: string } {
    // 1. 凭证验证 (与 Kiro-auto-register AccountCard.handleSwitch 一致)
    const validation = validateCredentials(account);
    if (!validation.valid) {
        return { success: false, error: validation.error };
    }

    const accessToken = overrides?.accessToken || account.accessToken;
    const refreshToken = overrides?.refreshToken || account.refreshToken;
    const expiresAt = overrides?.expiresAt || account.expiresAt || new Date(Date.now() + 3600 * 1000).toISOString();

    try {
        ensureCacheDir();
        const cacheDir = getSSOCacheDir();
        const clientIdHash = computeClientIdHash();

        // 2. 写入 kiro-auth-token.json
        const tokenPath = path.join(cacheDir, TOKEN_FILE_NAME);
        const tokenData: KiroTokenFile = {
            accessToken,
            refreshToken,
            expiresAt,
            clientIdHash,
            authMethod: account.authMethod,
            provider: account.provider,
            region: account.region
        };
        fs.writeFileSync(tokenPath, JSON.stringify(tokenData, null, 2));
        console.log(`${LOG_PREFIX} Token saved to: ${tokenPath}`);

        // 3. 仅 IdC 登录需要写入客户端注册文件
        if (account.authMethod !== 'social' && account.clientId && account.clientSecret) {
            const clientRegPath = path.join(cacheDir, `${clientIdHash}.json`);
            // expiresAt 格式不带 Z 后缀 (与 Kiro 客户端一致)
            const expiresAt = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().replace('Z', '');
            const clientData: KiroClientFile = {
                clientId: account.clientId,
                clientSecret: account.clientSecret,
                expiresAt,
                scopes: [...KIRO_SCOPES]
            };
            fs.writeFileSync(clientRegPath, JSON.stringify(clientData, null, 2));
            console.log(`${LOG_PREFIX} Client registration saved to: ${clientRegPath}`);
        }

        return { success: true };
    } catch (error) {
        const msg = error instanceof Error ? error.message : '切换失败';
        console.error(`${LOG_PREFIX} Switch error:`, error);
        return { success: false, error: msg };
    }
}

/**
 * 从当前 Kiro 会话读取凭证
 */
export function readCurrentSession(): {
    success: boolean;
    data?: {
        accessToken: string;
        refreshToken: string;
        clientId?: string;
        clientSecret?: string;
        region: string;
        authMethod: string;
        provider: string;
    };
    error?: string;
} {
    try {
        const cacheDir = getSSOCacheDir();
        const tokenPath = path.join(cacheDir, TOKEN_FILE_NAME);

        if (!fs.existsSync(tokenPath)) {
            return { success: false, error: '找不到 kiro-auth-token.json，请先在 Kiro IDE 中登录' };
        }

        const tokenContent = fs.readFileSync(tokenPath, 'utf-8');
        const tokenData: KiroTokenFile = JSON.parse(tokenContent);

        if (!tokenData.accessToken || !tokenData.refreshToken) {
            return { success: false, error: 'Token 文件内容不完整' };
        }

        // 尝试读取客户端注册文件
        let clientId: string | undefined;
        let clientSecret: string | undefined;
        const clientIdHash = computeClientIdHash();
        const clientRegPath = path.join(cacheDir, `${clientIdHash}.json`);

        try {
            if (fs.existsSync(clientRegPath)) {
                const clientContent = fs.readFileSync(clientRegPath, 'utf-8');
                const clientData: KiroClientFile = JSON.parse(clientContent);
                clientId = clientData.clientId;
                clientSecret = clientData.clientSecret;
            } else {
                // 搜索目录中其他 .json 文件
                const files = fs.readdirSync(cacheDir);
                for (const file of files) {
                    if (file.endsWith('.json') && file !== TOKEN_FILE_NAME) {
                        try {
                            const content = fs.readFileSync(path.join(cacheDir, file), 'utf-8');
                            const data = JSON.parse(content);
                            if (data.clientId && data.clientSecret) {
                                clientId = data.clientId;
                                clientSecret = data.clientSecret;
                                break;
                            }
                        } catch {
                            // 忽略无法解析的文件
                        }
                    }
                }
            }
        } catch {
            // 社交登录不需要 clientId/clientSecret
        }

        return {
            success: true,
            data: {
                accessToken: tokenData.accessToken,
                refreshToken: tokenData.refreshToken,
                clientId,
                clientSecret,
                region: tokenData.region || 'us-east-1',
                authMethod: tokenData.authMethod || 'IdC',
                provider: tokenData.provider || 'BuilderId'
            }
        };
    } catch (error) {
        const msg = error instanceof Error ? error.message : '读取会话失败';
        return { success: false, error: msg };
    }
}
