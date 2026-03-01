import { EventEmitter } from 'events';

// Mock https 模块
const mockRequest = jest.fn();
jest.mock('https', () => ({
    request: mockRequest
}));

import { refreshIdCToken, refreshSocialToken, refreshTokenByMethod } from '../../src/accounts/token-refresh';

/** 创建模拟的 http.IncomingMessage */
function createMockResponse(statusCode: number, body: string) {
    const res = new EventEmitter() as any;
    res.statusCode = statusCode;
    // 延迟 emit 以模拟异步
    process.nextTick(() => {
        res.emit('data', body);
        res.emit('end');
    });
    return res;
}

/** 创建模拟的 http.ClientRequest */
function createMockReq() {
    const req = new EventEmitter() as any;
    req.write = jest.fn();
    req.end = jest.fn();
    req.destroy = jest.fn();
    return req;
}

/** 设置 https.request mock 返回成功响应 */
function mockSuccessResponse(body: object) {
    const req = createMockReq();
    mockRequest.mockImplementationOnce((_opts: any, callback: Function) => {
        const res = createMockResponse(200, JSON.stringify(body));
        callback(res);
        return req;
    });
    return req;
}

/** 设置 https.request mock 返回 HTTP 错误 */
function mockErrorResponse(statusCode: number, body: string = '') {
    const req = createMockReq();
    mockRequest.mockImplementationOnce((_opts: any, callback: Function) => {
        const res = createMockResponse(statusCode, body);
        callback(res);
        return req;
    });
    return req;
}

/** 设置 https.request mock 触发网络错误 */
function mockNetworkError(message: string) {
    const req = createMockReq();
    mockRequest.mockImplementationOnce((_opts: any, _callback: Function) => {
        process.nextTick(() => req.emit('error', new Error(message)));
        return req;
    });
    return req;
}

/** 设置 https.request mock 触发超时 */
function mockTimeout() {
    const req = createMockReq();
    mockRequest.mockImplementationOnce((_opts: any, _callback: Function) => {
        process.nextTick(() => req.emit('timeout'));
        return req;
    });
    return req;
}

describe('token-refresh', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    // ==================== refreshIdCToken ====================

    describe('refreshIdCToken', () => {
        it('成功刷新返回新 Token', async () => {
            mockSuccessResponse({
                accessToken: 'new-at',
                refreshToken: 'new-rt',
                expiresIn: 28800
            });

            const result = await refreshIdCToken('old-rt', 'cid', 'cs', 'us-east-1');

            expect(result.success).toBe(true);
            expect(result.accessToken).toBe('new-at');
            expect(result.refreshToken).toBe('new-rt');
            expect(result.expiresIn).toBe(28800);
        });

        it('发送正确的请求参数', async () => {
            mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshIdCToken('my-rt', 'my-cid', 'my-cs', 'ap-northeast-1');

            const [options] = mockRequest.mock.calls[0];
            expect(options.hostname).toBe('oidc.ap-northeast-1.amazonaws.com');
            expect(options.path).toBe('/token');
            expect(options.method).toBe('POST');
        });

        it('发送正确的 payload', async () => {
            const req = mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshIdCToken('my-rt', 'my-cid', 'my-cs');

            const payload = JSON.parse(req.write.mock.calls[0][0]);
            expect(payload).toEqual({
                clientId: 'my-cid',
                clientSecret: 'my-cs',
                refreshToken: 'my-rt',
                grantType: 'refresh_token'
            });
        });

        it('默认 region 为 us-east-1', async () => {
            mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshIdCToken('rt', 'cid', 'cs');

            const [options] = mockRequest.mock.calls[0];
            expect(options.hostname).toBe('oidc.us-east-1.amazonaws.com');
        });

        it('HTTP 错误返回失败', async () => {
            mockErrorResponse(401, 'Unauthorized');

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(false);
            expect(result.error).toContain('401');
        });

        it('网络错误返回失败', async () => {
            mockNetworkError('ECONNREFUSED');

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(false);
            expect(result.error).toBe('ECONNREFUSED');
        });

        it('超时返回失败', async () => {
            mockTimeout();

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(false);
            expect(result.error).toBe('请求超时');
        });

        it('非法 JSON 响应返回失败', async () => {
            const req = createMockReq();
            mockRequest.mockImplementationOnce((_opts: any, callback: Function) => {
                const res = createMockResponse(200, 'not json');
                callback(res);
                return req;
            });

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(false);
            expect(result.error).toContain('解析响应失败');
        });

        it('兼容 snake_case 响应字段', async () => {
            mockSuccessResponse({
                access_token: 'snake-at',
                refresh_token: 'snake-rt',
                expires_in: 1800
            });

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(true);
            expect(result.accessToken).toBe('snake-at');
            expect(result.refreshToken).toBe('snake-rt');
            expect(result.expiresIn).toBe(1800);
        });

        it('兼容 data 包裹的响应字段', async () => {
            mockSuccessResponse({
                data: {
                    accessToken: 'nested-at',
                    refreshToken: 'nested-rt',
                    expiresIn: 900
                }
            });

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(true);
            expect(result.accessToken).toBe('nested-at');
            expect(result.refreshToken).toBe('nested-rt');
            expect(result.expiresIn).toBe(900);
        });

        it('HTTP 200 但缺少 access token 时返回失败', async () => {
            mockSuccessResponse({ refreshToken: 'rt-only' });

            const result = await refreshIdCToken('rt', 'cid', 'cs');

            expect(result.success).toBe(false);
            expect(result.error).toContain('accessToken');
        });
    });

    // ==================== refreshSocialToken ====================

    describe('refreshSocialToken', () => {
        it('成功刷新返回新 Token', async () => {
            mockSuccessResponse({
                accessToken: 'social-at',
                refreshToken: 'social-rt',
                expiresIn: 7200
            });

            const result = await refreshSocialToken('old-social-rt');

            expect(result.success).toBe(true);
            expect(result.accessToken).toBe('social-at');
        });

        it('使用 Kiro Auth 端点', async () => {
            mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshSocialToken('rt');

            const [options] = mockRequest.mock.calls[0];
            expect(options.hostname).toBe('prod.us-east-1.auth.desktop.kiro.dev');
            expect(options.path).toBe('/refreshToken');
        });

        it('payload 只包含 refreshToken', async () => {
            const req = mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshSocialToken('my-social-rt');

            const payload = JSON.parse(req.write.mock.calls[0][0]);
            expect(payload).toEqual({ refreshToken: 'my-social-rt' });
        });
    });

    // ==================== refreshTokenByMethod ====================

    describe('refreshTokenByMethod', () => {
        it('social 方式调用 refreshSocialToken', async () => {
            mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshTokenByMethod('rt', '', '', 'us-east-1', 'social');

            const [options] = mockRequest.mock.calls[0];
            expect(options.hostname).toBe('prod.us-east-1.auth.desktop.kiro.dev');
        });

        it('IdC 方式调用 refreshIdCToken', async () => {
            mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshTokenByMethod('rt', 'cid', 'cs', 'us-east-1', 'IdC');

            const [options] = mockRequest.mock.calls[0];
            expect(options.hostname).toBe('oidc.us-east-1.amazonaws.com');
        });

        it('未指定 authMethod 默认走 IdC', async () => {
            mockSuccessResponse({ accessToken: 'at', refreshToken: 'rt', expiresIn: 3600 });

            await refreshTokenByMethod('rt', 'cid', 'cs');

            const [options] = mockRequest.mock.calls[0];
            expect(options.hostname).toBe('oidc.us-east-1.amazonaws.com');
        });
    });
});
