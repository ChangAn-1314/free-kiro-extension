import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { validateCredentials, switchToAccount, getSSOCacheDir, readCurrentSession } from '../../src/accounts/switcher';
import { TOKEN_FILE_NAME, KIRO_SCOPES } from '../../src/config/constants';
import { computeClientIdHash } from '../../src/utils/crypto';
import { makeIdCAccount, makeSocialAccount, makeIncompleteAccount } from '../helpers';

// Mock fs 模块
jest.mock('fs');
const mockFs = fs as jest.Mocked<typeof fs>;

// Mock os.homedir
jest.mock('os', () => ({
    ...jest.requireActual('os'),
    homedir: jest.fn(() => '/mock/home')
}));

describe('switcher', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    // ==================== validateCredentials ====================

    describe('validateCredentials', () => {
        it('IdC 账号: 凭证完整时返回 valid', () => {
            const account = makeIdCAccount();
            expect(validateCredentials(account)).toEqual({ valid: true });
        });

        it('Social 账号: 只需 refreshToken 即可', () => {
            const account = makeSocialAccount(); // 没有 clientId/clientSecret
            expect(validateCredentials(account)).toEqual({ valid: true });
        });

        it('缺少 refreshToken 返回错误', () => {
            const account = makeIdCAccount({ refreshToken: '' });
            const result = validateCredentials(account);
            expect(result.valid).toBe(false);
            expect(result.error).toContain('refreshToken');
        });

        it('IdC 缺少 clientId 返回错误', () => {
            const account = makeIdCAccount({ clientId: undefined });
            const result = validateCredentials(account);
            expect(result.valid).toBe(false);
            expect(result.error).toContain('clientId');
        });

        it('IdC 缺少 clientSecret 返回错误', () => {
            const account = makeIdCAccount({ clientSecret: '' });
            const result = validateCredentials(account);
            expect(result.valid).toBe(false);
            expect(result.error).toContain('clientSecret');
        });

        it('Social 缺少 clientId/clientSecret 仍然有效', () => {
            const account = makeSocialAccount({ clientId: undefined, clientSecret: undefined });
            expect(validateCredentials(account)).toEqual({ valid: true });
        });
    });

    // ==================== getSSOCacheDir ====================

    describe('getSSOCacheDir', () => {
        it('应返回 ~/.aws/sso/cache 路径', () => {
            const dir = getSSOCacheDir();
            expect(dir).toBe(path.join('/mock/home', '.aws', 'sso', 'cache'));
        });
    });

    // ==================== switchToAccount ====================

    describe('switchToAccount', () => {
        beforeEach(() => {
            mockFs.existsSync.mockReturnValue(true);
            mockFs.writeFileSync.mockImplementation(() => {});
            mockFs.mkdirSync.mockImplementation(() => undefined as any);
        });

        it('IdC 账号切换: 写入 token 文件和 client 注册文件', () => {
            const account = makeIdCAccount();
            const result = switchToAccount(account);

            expect(result.success).toBe(true);
            // 应写入 2 个文件
            expect(mockFs.writeFileSync).toHaveBeenCalledTimes(2);

            // 验证 token 文件内容
            const tokenCall = mockFs.writeFileSync.mock.calls[0];
            expect(tokenCall[0]).toContain(TOKEN_FILE_NAME);
            const tokenData = JSON.parse(tokenCall[1] as string);
            expect(tokenData.accessToken).toBe(account.accessToken);
            expect(tokenData.refreshToken).toBe(account.refreshToken);
            expect(tokenData.authMethod).toBe('IdC');
            expect(tokenData.provider).toBe('BuilderId');
            expect(tokenData.region).toBe('us-east-1');
            expect(tokenData.clientIdHash).toBe(computeClientIdHash());

            // 验证 client 注册文件内容
            const clientCall = mockFs.writeFileSync.mock.calls[1];
            const clientData = JSON.parse(clientCall[1] as string);
            expect(clientData.clientId).toBe(account.clientId);
            expect(clientData.clientSecret).toBe(account.clientSecret);
            expect(clientData.scopes).toEqual(KIRO_SCOPES);
            // expiresAt 不带 Z 后缀
            expect(clientData.expiresAt).not.toContain('Z');
        });

        it('Social 账号切换: 只写入 token 文件, 不写 client 注册文件', () => {
            const account = makeSocialAccount();
            const result = switchToAccount(account);

            expect(result.success).toBe(true);
            expect(mockFs.writeFileSync).toHaveBeenCalledTimes(1);

            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1] as string);
            expect(tokenData.authMethod).toBe('social');
            expect(tokenData.provider).toBe('Google');
        });

        it('使用 overrides 覆盖 token', () => {
            const account = makeIdCAccount();
            const result = switchToAccount(account, {
                accessToken: 'fresh-access-token',
                refreshToken: 'fresh-refresh-token'
            });

            expect(result.success).toBe(true);
            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1] as string);
            expect(tokenData.accessToken).toBe('fresh-access-token');
            expect(tokenData.refreshToken).toBe('fresh-refresh-token');
        });

        it('overrides 为 undefined 时使用账号原始 token', () => {
            const account = makeIdCAccount();
            switchToAccount(account, { accessToken: undefined });

            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1] as string);
            expect(tokenData.accessToken).toBe(account.accessToken);
        });

        it('支持通过 overrides 覆盖 expiresAt', () => {
            const account = makeIdCAccount();
            const forcedExpiresAt = new Date(Date.now() - 60 * 1000).toISOString();

            switchToAccount(account, { expiresAt: forcedExpiresAt });

            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1] as string);
            expect(tokenData.expiresAt).toBe(forcedExpiresAt);
        });

        it('凭证不完整时拒绝切换', () => {
            const account = makeIncompleteAccount();
            const result = switchToAccount(account);
            expect(result.success).toBe(false);
            expect(result.error).toBeDefined();
            expect(mockFs.writeFileSync).not.toHaveBeenCalled();
        });

        it('文件写入异常时返回错误', () => {
            mockFs.writeFileSync.mockImplementation(() => { throw new Error('disk full'); });
            const account = makeIdCAccount();
            const result = switchToAccount(account);
            expect(result.success).toBe(false);
            expect(result.error).toContain('disk full');
        });

        it('缓存目录不存在时自动创建', () => {
            mockFs.existsSync.mockReturnValue(false);
            const account = makeIdCAccount();
            switchToAccount(account);
            expect(mockFs.mkdirSync).toHaveBeenCalledWith(
                expect.stringContaining('.aws'),
                { recursive: true }
            );
        });

        it('expiresAt 设置为 1 小时后', () => {
            const now = Date.now();
            jest.spyOn(Date, 'now').mockReturnValue(now);

            const account = makeIdCAccount();
            switchToAccount(account);

            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1] as string);
            const expiresAt = new Date(tokenData.expiresAt).getTime();
            expect(expiresAt).toBe(now + 3600 * 1000);

            jest.restoreAllMocks();
        });
    });

    // ==================== readCurrentSession ====================

    describe('readCurrentSession', () => {
        const clientIdHash = computeClientIdHash();
        const cacheDir = path.join('/mock/home', '.aws', 'sso', 'cache');

        it('token 文件不存在时返回错误', () => {
            mockFs.existsSync.mockReturnValue(false);
            const result = readCurrentSession();
            expect(result.success).toBe(false);
            expect(result.error).toContain('kiro-auth-token.json');
        });

        it('成功读取 IdC 会话', () => {
            const tokenContent = JSON.stringify({
                accessToken: 'test-access',
                refreshToken: 'test-refresh',
                region: 'us-west-2',
                authMethod: 'IdC',
                provider: 'BuilderId'
            });
            const clientContent = JSON.stringify({
                clientId: 'cid-001',
                clientSecret: 'cs-001'
            });

            mockFs.existsSync.mockImplementation((p: any) => {
                const s = String(p);
                return s.includes(TOKEN_FILE_NAME) || s.includes(clientIdHash);
            });
            mockFs.readFileSync.mockImplementation((p: any) => {
                const s = String(p);
                if (s.includes(TOKEN_FILE_NAME)) return tokenContent;
                if (s.includes(clientIdHash)) return clientContent;
                return '';
            });

            const result = readCurrentSession();
            expect(result.success).toBe(true);
            expect(result.data?.accessToken).toBe('test-access');
            expect(result.data?.refreshToken).toBe('test-refresh');
            expect(result.data?.clientId).toBe('cid-001');
            expect(result.data?.clientSecret).toBe('cs-001');
            expect(result.data?.region).toBe('us-west-2');
        });

        it('token 文件内容不完整时返回错误', () => {
            mockFs.existsSync.mockReturnValue(true);
            mockFs.readFileSync.mockReturnValue(JSON.stringify({ accessToken: '' }));

            const result = readCurrentSession();
            expect(result.success).toBe(false);
            expect(result.error).toContain('不完整');
        });

        it('region 默认值 us-east-1', () => {
            mockFs.existsSync.mockReturnValue(true);
            mockFs.readFileSync.mockReturnValue(JSON.stringify({
                accessToken: 'a', refreshToken: 'r'
            }));

            const result = readCurrentSession();
            expect(result.data?.region).toBe('us-east-1');
            expect(result.data?.authMethod).toBe('IdC');
            expect(result.data?.provider).toBe('BuilderId');
        });
    });
});
