"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const switcher_1 = require("../../src/accounts/switcher");
const constants_1 = require("../../src/config/constants");
const crypto_1 = require("../../src/utils/crypto");
const helpers_1 = require("../helpers");
// Mock fs 模块
jest.mock('fs');
const mockFs = fs;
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
            const account = (0, helpers_1.makeIdCAccount)();
            expect((0, switcher_1.validateCredentials)(account)).toEqual({ valid: true });
        });
        it('Social 账号: 只需 refreshToken 即可', () => {
            const account = (0, helpers_1.makeSocialAccount)(); // 没有 clientId/clientSecret
            expect((0, switcher_1.validateCredentials)(account)).toEqual({ valid: true });
        });
        it('缺少 refreshToken 返回错误', () => {
            const account = (0, helpers_1.makeIdCAccount)({ refreshToken: '' });
            const result = (0, switcher_1.validateCredentials)(account);
            expect(result.valid).toBe(false);
            expect(result.error).toContain('refreshToken');
        });
        it('IdC 缺少 clientId 返回错误', () => {
            const account = (0, helpers_1.makeIdCAccount)({ clientId: undefined });
            const result = (0, switcher_1.validateCredentials)(account);
            expect(result.valid).toBe(false);
            expect(result.error).toContain('clientId');
        });
        it('IdC 缺少 clientSecret 返回错误', () => {
            const account = (0, helpers_1.makeIdCAccount)({ clientSecret: '' });
            const result = (0, switcher_1.validateCredentials)(account);
            expect(result.valid).toBe(false);
            expect(result.error).toContain('clientSecret');
        });
        it('Social 缺少 clientId/clientSecret 仍然有效', () => {
            const account = (0, helpers_1.makeSocialAccount)({ clientId: undefined, clientSecret: undefined });
            expect((0, switcher_1.validateCredentials)(account)).toEqual({ valid: true });
        });
    });
    // ==================== getSSOCacheDir ====================
    describe('getSSOCacheDir', () => {
        it('应返回 ~/.aws/sso/cache 路径', () => {
            const dir = (0, switcher_1.getSSOCacheDir)();
            expect(dir).toBe(path.join('/mock/home', '.aws', 'sso', 'cache'));
        });
    });
    // ==================== switchToAccount ====================
    describe('switchToAccount', () => {
        beforeEach(() => {
            mockFs.existsSync.mockReturnValue(true);
            mockFs.writeFileSync.mockImplementation(() => { });
            mockFs.mkdirSync.mockImplementation(() => undefined);
        });
        it('IdC 账号切换: 写入 token 文件和 client 注册文件', () => {
            const account = (0, helpers_1.makeIdCAccount)();
            const result = (0, switcher_1.switchToAccount)(account);
            expect(result.success).toBe(true);
            // 应写入 2 个文件
            expect(mockFs.writeFileSync).toHaveBeenCalledTimes(2);
            // 验证 token 文件内容
            const tokenCall = mockFs.writeFileSync.mock.calls[0];
            expect(tokenCall[0]).toContain(constants_1.TOKEN_FILE_NAME);
            const tokenData = JSON.parse(tokenCall[1]);
            expect(tokenData.accessToken).toBe(account.accessToken);
            expect(tokenData.refreshToken).toBe(account.refreshToken);
            expect(tokenData.authMethod).toBe('IdC');
            expect(tokenData.provider).toBe('BuilderId');
            expect(tokenData.region).toBe('us-east-1');
            expect(tokenData.clientIdHash).toBe((0, crypto_1.computeClientIdHash)());
            // 验证 client 注册文件内容
            const clientCall = mockFs.writeFileSync.mock.calls[1];
            const clientData = JSON.parse(clientCall[1]);
            expect(clientData.clientId).toBe(account.clientId);
            expect(clientData.clientSecret).toBe(account.clientSecret);
            expect(clientData.scopes).toEqual(constants_1.KIRO_SCOPES);
            // expiresAt 不带 Z 后缀
            expect(clientData.expiresAt).not.toContain('Z');
        });
        it('Social 账号切换: 只写入 token 文件, 不写 client 注册文件', () => {
            const account = (0, helpers_1.makeSocialAccount)();
            const result = (0, switcher_1.switchToAccount)(account);
            expect(result.success).toBe(true);
            expect(mockFs.writeFileSync).toHaveBeenCalledTimes(1);
            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1]);
            expect(tokenData.authMethod).toBe('social');
            expect(tokenData.provider).toBe('Google');
        });
        it('使用 overrides 覆盖 token', () => {
            const account = (0, helpers_1.makeIdCAccount)();
            const result = (0, switcher_1.switchToAccount)(account, {
                accessToken: 'fresh-access-token',
                refreshToken: 'fresh-refresh-token'
            });
            expect(result.success).toBe(true);
            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1]);
            expect(tokenData.accessToken).toBe('fresh-access-token');
            expect(tokenData.refreshToken).toBe('fresh-refresh-token');
        });
        it('overrides 为 undefined 时使用账号原始 token', () => {
            const account = (0, helpers_1.makeIdCAccount)();
            (0, switcher_1.switchToAccount)(account, { accessToken: undefined });
            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1]);
            expect(tokenData.accessToken).toBe(account.accessToken);
        });
        it('凭证不完整时拒绝切换', () => {
            const account = (0, helpers_1.makeIncompleteAccount)();
            const result = (0, switcher_1.switchToAccount)(account);
            expect(result.success).toBe(false);
            expect(result.error).toBeDefined();
            expect(mockFs.writeFileSync).not.toHaveBeenCalled();
        });
        it('文件写入异常时返回错误', () => {
            mockFs.writeFileSync.mockImplementation(() => { throw new Error('disk full'); });
            const account = (0, helpers_1.makeIdCAccount)();
            const result = (0, switcher_1.switchToAccount)(account);
            expect(result.success).toBe(false);
            expect(result.error).toContain('disk full');
        });
        it('缓存目录不存在时自动创建', () => {
            mockFs.existsSync.mockReturnValue(false);
            const account = (0, helpers_1.makeIdCAccount)();
            (0, switcher_1.switchToAccount)(account);
            expect(mockFs.mkdirSync).toHaveBeenCalledWith(expect.stringContaining('.aws'), { recursive: true });
        });
        it('expiresAt 设置为 1 小时后', () => {
            const now = Date.now();
            jest.spyOn(Date, 'now').mockReturnValue(now);
            const account = (0, helpers_1.makeIdCAccount)();
            (0, switcher_1.switchToAccount)(account);
            const tokenData = JSON.parse(mockFs.writeFileSync.mock.calls[0][1]);
            const expiresAt = new Date(tokenData.expiresAt).getTime();
            expect(expiresAt).toBe(now + 3600 * 1000);
            jest.restoreAllMocks();
        });
    });
    // ==================== readCurrentSession ====================
    describe('readCurrentSession', () => {
        const clientIdHash = (0, crypto_1.computeClientIdHash)();
        const cacheDir = path.join('/mock/home', '.aws', 'sso', 'cache');
        it('token 文件不存在时返回错误', () => {
            mockFs.existsSync.mockReturnValue(false);
            const result = (0, switcher_1.readCurrentSession)();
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
            mockFs.existsSync.mockImplementation((p) => {
                const s = String(p);
                return s.includes(constants_1.TOKEN_FILE_NAME) || s.includes(clientIdHash);
            });
            mockFs.readFileSync.mockImplementation((p) => {
                const s = String(p);
                if (s.includes(constants_1.TOKEN_FILE_NAME))
                    return tokenContent;
                if (s.includes(clientIdHash))
                    return clientContent;
                return '';
            });
            const result = (0, switcher_1.readCurrentSession)();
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
            const result = (0, switcher_1.readCurrentSession)();
            expect(result.success).toBe(false);
            expect(result.error).toContain('不完整');
        });
        it('region 默认值 us-east-1', () => {
            mockFs.existsSync.mockReturnValue(true);
            mockFs.readFileSync.mockReturnValue(JSON.stringify({
                accessToken: 'a', refreshToken: 'r'
            }));
            const result = (0, switcher_1.readCurrentSession)();
            expect(result.data?.region).toBe('us-east-1');
            expect(result.data?.authMethod).toBe('IdC');
            expect(result.data?.provider).toBe('BuilderId');
        });
    });
});
//# sourceMappingURL=switcher.test.js.map