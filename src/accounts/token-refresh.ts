import * as https from 'https';
import { TokenRefreshResult } from './types';
import { KIRO_AUTH_ENDPOINT, DEFAULT_REGION, LOG_PREFIX } from '../config/constants';
function pickString(...values: unknown[]): string | undefined {
    for (const value of values) {
        if (typeof value === 'string' && value.trim() !== '') {
            return value.trim();
        }
    }
    return undefined;
}

function pickNumber(...values: unknown[]): number | undefined {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return value;
        }
        if (typeof value === 'string' && value.trim() !== '') {
            const parsed = Number(value);
            if (Number.isFinite(parsed)) {
                return parsed;
            }
        }
    }
    return undefined;
}

function normalizeRefreshResponse(raw: any): TokenRefreshResult {
    const data = (raw && typeof raw.data === 'object') ? raw.data : undefined;

    const accessToken = pickString(
        raw?.accessToken,
        raw?.access_token,
        raw?.token,
        data?.accessToken,
        data?.access_token,
        data?.token
    );

    if (!accessToken) {
        return { success: false, error: '刷新响应缺少 accessToken' };
    }

    const refreshToken = pickString(
        raw?.refreshToken,
        raw?.refresh_token,
        data?.refreshToken,
        data?.refresh_token
    );
    const expiresIn = pickNumber(
        raw?.expiresIn,
        raw?.expires_in,
        data?.expiresIn,
        data?.expires_in
    );

    return {
        success: true,
        accessToken,
        refreshToken,
        expiresIn
    };
}

/**
 * IdC/BuilderId Token 刷新 - 通过 AWS OIDC
 */
export async function refreshIdCToken(
    refreshToken: string,
    clientId: string,
    clientSecret: string,
    region: string = DEFAULT_REGION
): Promise<TokenRefreshResult> {
    console.log(`${LOG_PREFIX} Refreshing IdC token...`);

    const payload = JSON.stringify({
        clientId,
        clientSecret,
        refreshToken,
        grantType: 'refresh_token'
    });

    return makeHttpsRequest(
        `oidc.${region}.amazonaws.com`,
        '/token',
        payload
    );
}

/**
 * Social (Github/Google) Token 刷新 - 通过 Kiro Auth Service
 */
export async function refreshSocialToken(
    refreshToken: string
): Promise<TokenRefreshResult> {
    console.log(`${LOG_PREFIX} Refreshing social token...`);

    const url = new URL(`${KIRO_AUTH_ENDPOINT}/refreshToken`);
    const payload = JSON.stringify({ refreshToken });

    return makeHttpsRequest(
        url.hostname,
        url.pathname,
        payload
    );
}

/**
 * 通用 Token 刷新 - 根据 authMethod 选择刷新方式
 */
export async function refreshTokenByMethod(
    refreshToken: string,
    clientId: string,
    clientSecret: string,
    region: string = DEFAULT_REGION,
    authMethod?: string
): Promise<TokenRefreshResult> {
    if (authMethod === 'social') {
        return refreshSocialToken(refreshToken);
    }
    return refreshIdCToken(refreshToken, clientId, clientSecret, region);
}

/**
 * HTTPS POST 请求
 */
function makeHttpsRequest(
    hostname: string,
    path: string,
    payload: string
): Promise<TokenRefreshResult> {
    return new Promise((resolve) => {
        const options = {
            hostname,
            port: 443,
            path,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload)
            },
            timeout: 15000
        };

        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                try {
                    if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                        const result = JSON.parse(data);
                        const normalized = normalizeRefreshResponse(result);
                        if (normalized.success) {
                            const expiresMsg = normalized.expiresIn !== undefined ? `${normalized.expiresIn}s` : 'unknown';
                            console.log(`${LOG_PREFIX} Token refreshed, expires in ${expiresMsg}`);
                        } else {
                            console.error(`${LOG_PREFIX} Refresh failed: ${normalized.error}`);
                        }
                        resolve(normalized);
                    } else {
                        console.error(`${LOG_PREFIX} Refresh failed: HTTP ${res.statusCode}`);
                        resolve({ success: false, error: `HTTP ${res.statusCode}: ${data}` });
                    }
                } catch (e) {
                    resolve({ success: false, error: '解析响应失败' });
                }
            });
        });

        req.on('error', (e) => {
            resolve({ success: false, error: e.message });
        });

        req.on('timeout', () => {
            req.destroy();
            resolve({ success: false, error: '请求超时' });
        });

        req.write(payload);
        req.end();
    });
}
