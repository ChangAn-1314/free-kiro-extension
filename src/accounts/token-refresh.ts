import * as https from 'https';
import { TokenRefreshResult } from './types';
import { KIRO_AUTH_ENDPOINT, DEFAULT_REGION, LOG_PREFIX } from '../config/constants';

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
                        console.log(`${LOG_PREFIX} Token refreshed, expires in ${result.expiresIn}s`);
                        resolve({
                            success: true,
                            accessToken: result.accessToken,
                            refreshToken: result.refreshToken,
                            expiresIn: result.expiresIn
                        });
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
