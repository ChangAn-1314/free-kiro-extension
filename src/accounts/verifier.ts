import * as https from 'https';
import { KiroAccount, VerifyResult, AccountStatus } from './types';
import { KIRO_API_BASE, LOG_PREFIX } from '../config/constants';
import { generateInvocationId } from '../utils/crypto';
import { refreshTokenByMethod } from './token-refresh';

// cbor-x 动态引入（避免模块加载失败影响其他功能）
let cborEncode: ((value: any) => Uint8Array) | null = null;
let cborDecode: ((buffer: Uint8Array) => any) | null = null;

function toNumber(value: unknown, fallback: number = 0): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseUsageSummary(payload: any): VerifyResult['usage'] | undefined {
    if (!payload || typeof payload !== 'object') return undefined;
    const list = Array.isArray(payload?.usageBreakdownList) ? payload.usageBreakdownList : [];
    const credit = list.find((item: any) => item?.resourceType === 'CREDIT' || item?.displayName === 'Credits');
    if (!credit) return undefined;

    const baseCurrent = toNumber(credit?.currentUsage);
    const baseLimit = toNumber(credit?.usageLimit);
    const freeTrialCurrent = credit?.freeTrialInfo?.freeTrialStatus === 'ACTIVE'
        ? toNumber(credit?.freeTrialInfo?.currentUsage)
        : 0;
    const freeTrialLimit = credit?.freeTrialInfo?.freeTrialStatus === 'ACTIVE'
        ? toNumber(credit?.freeTrialInfo?.usageLimit)
        : 0;
    const bonuses = Array.isArray(credit?.bonuses) ? credit.bonuses : [];
    const activeBonuses = bonuses.filter((item: any) => item && item.status === 'ACTIVE');
    const bonusCurrent = activeBonuses.reduce((sum: number, item: any) => sum + toNumber(item?.currentUsage), 0);
    const bonusLimit = activeBonuses.reduce((sum: number, item: any) => sum + toNumber(item?.usageLimit), 0);

    const current = baseCurrent + freeTrialCurrent + bonusCurrent;
    const limit = baseLimit + freeTrialLimit + bonusLimit;
    const remaining = Math.max(limit - current, 0);
    const percentUsed = limit > 0 ? Math.min(Math.max(current / limit, 0), 1) : 0;

    return {
        current,
        limit,
        percentUsed,
        remaining,
        nextResetDate: typeof payload?.nextDateReset === 'string' ? payload.nextDateReset : undefined,
        subscriptionTitle: typeof payload?.subscriptionInfo?.subscriptionTitle === 'string'
            ? payload.subscriptionInfo.subscriptionTitle
            : undefined
    };
}

async function fetchUsageSummary(accessToken: string, idp: string): Promise<VerifyResult['usage'] | undefined> {
    try {
        const usagePayload = await callKiroApi(
            'GetUserUsageAndLimits',
            { isEmailRequired: true, origin: 'KIRO_IDE' },
            accessToken,
            idp
        );
        return parseUsageSummary(usagePayload);
    } catch {
        return undefined;
    }
}

async function ensureCbor(): Promise<boolean> {
    if (cborEncode && cborDecode) return true;
    try {
        const cbor = require('cbor-x');
        cborEncode = cbor.encode;
        cborDecode = cbor.decode;
        return true;
    } catch (e) {
        console.error(`${LOG_PREFIX} cbor-x not available:`, e);
        return false;
    }
}

/**
 * 验证单个账号状态
 */
export async function verifyAccount(account: KiroAccount): Promise<VerifyResult> {
    const hasCbor = await ensureCbor();
    if (!hasCbor) {
        return { success: false, status: 'unknown', error: 'cbor-x 模块不可用' };
    }

    // 确定 idp
    let idp = 'BuilderId';
    if (account.authMethod === 'social') {
        idp = account.provider || 'BuilderId';
    } else if (account.provider) {
        idp = account.provider;
    }

    // 第一次尝试：使用当前 accessToken
    try {
        const [result, usage] = await Promise.all([
            callKiroApi('GetUserInfo', { origin: 'KIRO_IDE' }, account.accessToken, idp),
            fetchUsageSummary(account.accessToken, idp)
        ]);
        return {
            success: true,
            status: 'active',
            email: result.email,
            userId: result.userId,
            usage
        };
    } catch (error) {
        const errorMsg = error instanceof Error ? error.message : '';

        // HTTP 423 - 账号被封禁
        if (errorMsg.includes('423') || errorMsg.includes('AccountSuspendedException')) {
            return { success: true, status: 'banned', error: '账号已被封禁' };
        }

        // HTTP 401 - Token 过期，尝试刷新
        if (errorMsg.includes('401')) {
            const canRefresh = account.refreshToken &&
                (account.authMethod === 'social' || (account.clientId && account.clientSecret));

            if (canRefresh) {
                console.log(`${LOG_PREFIX} Token expired, refreshing...`);
                const refreshResult = await refreshTokenByMethod(
                    account.refreshToken,
                    account.clientId || '',
                    account.clientSecret || '',
                    account.region,
                    account.authMethod
                );

                if (refreshResult.success && refreshResult.accessToken) {
                    // 用新 token 重试
                    try {
                        const [result, usage] = await Promise.all([
                            callKiroApi('GetUserInfo', { origin: 'KIRO_IDE' }, refreshResult.accessToken, idp),
                            fetchUsageSummary(refreshResult.accessToken, idp)
                        ]);
                        return {
                            success: true,
                            status: 'active',
                            email: result.email,
                            userId: result.userId,
                            newAccessToken: refreshResult.accessToken,
                            newRefreshToken: refreshResult.refreshToken,
                            usage
                        };
                    } catch (retryError) {
                        const retryMsg = retryError instanceof Error ? retryError.message : '';
                        if (retryMsg.includes('423') || retryMsg.includes('AccountSuspendedException')) {
                            return { success: true, status: 'banned', error: '账号已被封禁' };
                        }
                        return { success: false, status: 'expired', error: `刷新后仍然失败: ${retryMsg}` };
                    }
                }
                return { success: false, status: 'expired', error: `Token 刷新失败: ${refreshResult.error}` };
            }
            return { success: false, status: 'expired', error: 'Token 过期且无法刷新' };
        }

        return { success: false, status: 'unknown', error: errorMsg || '验证失败' };
    }
}

/**
 * 调用 Kiro API (CBOR 协议)
 */
async function callKiroApi(
    operation: string,
    body: Record<string, unknown>,
    accessToken: string,
    idp: string = 'BuilderId'
): Promise<any> {
    if (!cborEncode || !cborDecode) {
        throw new Error('cbor-x not initialized');
    }

    const url = new URL(`${KIRO_API_BASE}/${operation}`);
    const encodedBody = Buffer.from(cborEncode(body));

    return new Promise((resolve, reject) => {
        const req = https.request({
            hostname: url.hostname,
            port: 443,
            path: url.pathname,
            method: 'POST',
            headers: {
                'accept': 'application/cbor',
                'content-type': 'application/cbor',
                'smithy-protocol': 'rpc-v2-cbor',
                'amz-sdk-invocation-id': generateInvocationId(),
                'amz-sdk-request': 'attempt=1; max=1',
                'x-amz-user-agent': 'aws-sdk-js/1.0.0 kiro-switcher/1.0.0',
                'authorization': `Bearer ${accessToken}`,
                'cookie': `Idp=${idp}; AccessToken=${accessToken}`,
                'Content-Length': encodedBody.length
            },
            timeout: 15000
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
                const responseBuffer = Buffer.concat(chunks);

                if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                    try {
                        const result = cborDecode!(responseBuffer);
                        resolve(result);
                    } catch {
                        resolve({});
                    }
                } else {
                    let errorMessage = `HTTP ${res.statusCode}`;
                    try {
                        const errorData = cborDecode!(responseBuffer) as { __type?: string; message?: string };
                        if (errorData.__type) {
                            const errorType = errorData.__type.split('#').pop() || errorData.__type;
                            errorMessage = `${errorType}: ${errorData.message || ''}`;
                        }
                    } catch {
                        // CBOR 解析失败
                    }
                    reject(new Error(errorMessage));
                }
            });
        });

        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('请求超时'));
        });

        req.write(encodedBody);
        req.end();
    });
}
