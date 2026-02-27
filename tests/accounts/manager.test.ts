import { AccountManager } from '../../src/accounts/manager';
import { createMockContext } from '../__mocks__/vscode';
import { makeIdCAccount, makeSocialAccount } from '../helpers';

// Mock switcher 模块
jest.mock('../../src/accounts/switcher', () => ({
    switchToAccount: jest.fn(() => ({ success: true })),
    readCurrentSession: jest.fn(() => ({
        success: true,
        data: {
            accessToken: 'session-at', refreshToken: 'session-rt',
            clientId: 'session-cid', clientSecret: 'session-cs',
            region: 'us-east-1', authMethod: 'IdC', provider: 'BuilderId'
        }
    })),
    validateCredentials: jest.fn(() => ({ valid: true }))
}));

// Mock token-refresh 模块
jest.mock('../../src/accounts/token-refresh', () => ({
    refreshTokenByMethod: jest.fn(() => Promise.resolve({
        success: true,
        accessToken: 'refreshed-at',
        refreshToken: 'refreshed-rt',
        expiresIn: 3600
    }))
}));

// Mock verifier 模块
jest.mock('../../src/accounts/verifier', () => ({
    verifyAccount: jest.fn(() => Promise.resolve({
        success: true, status: 'active', email: 'verified@test.com'
    }))
}));

// Mock crypto 模块
jest.mock('../../src/utils/crypto', () => ({
    encrypt: jest.fn((data: string) => `encrypted:${data}`),
    decrypt: jest.fn((data: string) => data.startsWith('encrypted:') ? data.slice(10) : null),
    generateUUID: jest.fn(() => `uuid-${Math.random().toString(36).slice(2, 10)}`),
    computeClientIdHash: jest.fn(() => 'mock-hash')
}));

const { switchToAccount } = require('../../src/accounts/switcher');
const { refreshTokenByMethod } = require('../../src/accounts/token-refresh');
const { validateCredentials } = require('../../src/accounts/switcher');
const { verifyAccount } = require('../../src/accounts/verifier');

describe('AccountManager', () => {
    let manager: AccountManager;
    let ctx: any;

    beforeEach(() => {
        jest.clearAllMocks();
        ctx = createMockContext();
        ctx.globalState.get.mockReturnValue(undefined);
        manager = new AccountManager(ctx);
    });

    // ==================== CRUD ====================

    describe('addAccount', () => {
        it('添加 IdC 账号成功', () => {
            const result = manager.addAccount({
                label: 'Test', accessToken: 'at1', refreshToken: 'rt1',
                clientId: 'cid', clientSecret: 'cs'
            });
            expect(result.success).toBe(true);
            expect(result.account?.label).toBe('Test');
            expect(result.account?.authMethod).toBe('IdC');
            expect(result.account?.provider).toBe('BuilderId');
            expect(manager.getAccounts()).toHaveLength(1);
        });

        it('添加 Social 账号成功', () => {
            const result = manager.addAccount({
                label: 'Social', accessToken: 'at2', refreshToken: 'rt2',
                authMethod: 'social', provider: 'Google'
            });
            expect(result.success).toBe(true);
            expect(result.account?.authMethod).toBe('social');
        });

        it('拒绝重复的 accessToken', () => {
            manager.addAccount({ label: 'A1', accessToken: 'same-at', refreshToken: 'rt1' });
            const result = manager.addAccount({ label: 'A2', accessToken: 'same-at', refreshToken: 'rt2' });
            expect(result.success).toBe(false);
            expect(result.error).toContain('已存在');
        });

        it('默认 label', () => {
            const result = manager.addAccount({ label: '', accessToken: 'at1', refreshToken: 'rt1' });
            expect(result.account?.label).toBe('账号 1');
        });

        it('添加后自动保存', () => {
            manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1' });
            expect(ctx.globalState.update).toHaveBeenCalled();
        });
    });

    describe('removeAccount', () => {
        it('删除账号成功', () => {
            const { account } = manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1' });
            const result = manager.removeAccount(account!.id);
            expect(result.success).toBe(true);
            expect(manager.getAccounts()).toHaveLength(0);
        });

        it('删除不存在的账号返回错误', () => {
            const result = manager.removeAccount('non-existent');
            expect(result.success).toBe(false);
        });

        it('删除当前激活账号时清除 activeAccountId', async () => {
            const { account } = manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1', clientId: 'c', clientSecret: 's' });
            await manager.switchAccount(account!.id);
            expect(manager.getActiveAccountId()).toBe(account!.id);

            manager.removeAccount(account!.id);
            expect(manager.getActiveAccountId()).toBeUndefined();
        });
    });

    describe('updateAccount', () => {
        it('更新账号字段', () => {
            const { account } = manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1' });
            manager.updateAccount(account!.id, { label: 'Updated', email: 'new@test.com' });
            expect(manager.getAccount(account!.id)?.label).toBe('Updated');
            expect(manager.getAccount(account!.id)?.email).toBe('new@test.com');
        });

        it('更新不存在的账号返回错误', () => {
            const result = manager.updateAccount('non-existent', { label: 'X' });
            expect(result.success).toBe(false);
        });
    });

    describe('getAccount', () => {
        it('获取存在的账号', () => {
            const { account } = manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1' });
            expect(manager.getAccount(account!.id)).toBeDefined();
        });

        it('获取不存在的账号返回 undefined', () => {
            expect(manager.getAccount('non-existent')).toBeUndefined();
        });
    });

    // ==================== 切换 ====================

    describe('switchAccount', () => {
        it('成功切换: 刷新 Token → 写入 SSO 缓存', async () => {
            const { account } = manager.addAccount({
                label: 'A', accessToken: 'at1', refreshToken: 'rt1',
                clientId: 'cid', clientSecret: 'cs'
            });

            const result = await manager.switchAccount(account!.id);

            expect(result.success).toBe(true);
            expect(manager.getActiveAccountId()).toBe(account!.id);
            // 验证调用了 token 刷新
            expect(refreshTokenByMethod).toHaveBeenCalledWith('rt1', 'cid', 'cs', 'us-east-1', 'IdC');
            // 验证传入了刷新后的 token
            expect(switchToAccount).toHaveBeenCalledWith(
                expect.objectContaining({ accessToken: 'refreshed-at' }),
                { accessToken: 'refreshed-at', refreshToken: 'refreshed-rt' }
            );
        });

        it('Token 刷新失败时使用旧 Token 继续切换', async () => {
            refreshTokenByMethod.mockResolvedValueOnce({ success: false, error: 'network error' });

            const { account } = manager.addAccount({
                label: 'A', accessToken: 'old-at', refreshToken: 'rt1',
                clientId: 'cid', clientSecret: 'cs'
            });

            const result = await manager.switchAccount(account!.id);
            expect(result.success).toBe(true);
            expect(switchToAccount).toHaveBeenCalledWith(
                expect.anything(),
                { accessToken: undefined, refreshToken: undefined }
            );
        });

        it('凭证不完整时拒绝切换', async () => {
            validateCredentials.mockReturnValueOnce({ valid: false, error: '缺少 refreshToken' });
            const { account } = manager.addAccount({
                label: 'A', accessToken: 'at1', refreshToken: ''
            });

            const result = await manager.switchAccount(account!.id);
            expect(result.success).toBe(false);
            expect(switchToAccount).not.toHaveBeenCalled();
        });

        it('切换不存在的账号返回错误', async () => {
            const result = await manager.switchAccount('non-existent');
            expect(result.success).toBe(false);
            expect(result.error).toContain('不存在');
        });

        it('切换成功后更新 Token 存储', async () => {
            const { account } = manager.addAccount({
                label: 'A', accessToken: 'old-at', refreshToken: 'old-rt',
                clientId: 'cid', clientSecret: 'cs'
            });

            await manager.switchAccount(account!.id);

            // 存储中的 token 应被更新为刷新后的值
            const updated = manager.getAccount(account!.id);
            expect(updated?.accessToken).toBe('refreshed-at');
            expect(updated?.refreshToken).toBe('refreshed-rt');
        });
    });

    describe('switchNext', () => {
        it('无账号时返回错误', async () => {
            const result = await manager.switchNext();
            expect(result.success).toBe(false);
            expect(result.error).toContain('没有可用账号');
        });

        it('循环切换到下一个账号', async () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1', clientId: 'c', clientSecret: 's' });
            const { account: a2 } = manager.addAccount({ label: 'A2', accessToken: 'at2', refreshToken: 'rt2', clientId: 'c', clientSecret: 's' });

            const result = await manager.switchNext();
            expect(result.success).toBe(true);
            expect(result.accountLabel).toBe('A1');
        });

        it('跳过封禁账号', async () => {
            const { account: a1 } = manager.addAccount({ label: 'Banned', accessToken: 'at1', refreshToken: 'rt1', clientId: 'c', clientSecret: 's' });
            manager.updateAccount(a1!.id, { status: 'banned' });
            manager.addAccount({ label: 'Active', accessToken: 'at2', refreshToken: 'rt2', clientId: 'c', clientSecret: 's' });

            const result = await manager.switchNext();
            expect(result.success).toBe(true);
            expect(result.accountLabel).toBe('Active');
        });

        it('跳过凭证不完整的账号', async () => {
            // switchNext 检查第一个 → 无效, 第二个及后续 → 默认 valid: true
            validateCredentials.mockReturnValueOnce({ valid: false, error: 'missing' });

            manager.addAccount({ label: 'Bad', accessToken: 'at1', refreshToken: '' });
            manager.addAccount({ label: 'Good', accessToken: 'at2', refreshToken: 'rt2', clientId: 'c', clientSecret: 's' });

            const result = await manager.switchNext();
            expect(result.success).toBe(true);
            expect(result.accountLabel).toBe('Good');
        });

        it('全部不可用时返回错误', async () => {
            const { account: a1 } = manager.addAccount({ label: 'B1', accessToken: 'at1', refreshToken: 'rt1', clientId: 'c', clientSecret: 's' });
            manager.updateAccount(a1!.id, { status: 'banned' });
            const { account: a2 } = manager.addAccount({ label: 'B2', accessToken: 'at2', refreshToken: 'rt2', clientId: 'c', clientSecret: 's' });
            manager.updateAccount(a2!.id, { status: 'banned' });

            const result = await manager.switchNext();
            expect(result.success).toBe(false);
            expect(result.error).toContain('全部封禁');
        });
    });

    // ==================== 验证 ====================

    describe('verifyAccount', () => {
        it('验证成功更新状态和邮箱', async () => {
            const { account } = manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1' });
            const result = await manager.verifyAccount(account!.id);
            expect(result.success).toBe(true);
            expect(manager.getAccount(account!.id)?.status).toBe('active');
            expect(manager.getAccount(account!.id)?.email).toBe('verified@test.com');
        });

        it('验证不存在的账号返回错误', async () => {
            const result = await manager.verifyAccount('non-existent');
            expect(result.success).toBe(false);
        });
    });

    describe('verifyAll', () => {
        it('返回统计结果', async () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1' });
            manager.addAccount({ label: 'A2', accessToken: 'at2', refreshToken: 'rt2' });

            const result = await manager.verifyAll();
            expect(result.total).toBe(2);
            expect(result.active).toBe(2);
        });
    });

    // ==================== Token 刷新 ====================

    describe('refreshAccountToken', () => {
        it('刷新成功更新 Token', async () => {
            const { account } = manager.addAccount({ label: 'A', accessToken: 'old-at', refreshToken: 'rt1' });
            const result = await manager.refreshAccountToken(account!.id);
            expect(result.success).toBe(true);
            expect(manager.getAccount(account!.id)?.accessToken).toBe('refreshed-at');
        });

        it('刷新不存在的账号返回错误', async () => {
            const result = await manager.refreshAccountToken('non-existent');
            expect(result.success).toBe(false);
        });
    });

    describe('refreshAll', () => {
        it('返回刷新统计', async () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1' });
            manager.addAccount({ label: 'A2', accessToken: 'at2', refreshToken: 'rt2' });

            const result = await manager.refreshAll();
            expect(result.total).toBe(2);
            expect(result.success).toBe(2);
            expect(result.failed).toBe(0);
        });
    });

    // ==================== 导入/导出 ====================

    describe('importFromCurrentSession', () => {
        it('从当前会话导入账号', () => {
            const result = manager.importFromCurrentSession();
            expect(result.success).toBe(true);
            expect(result.account?.accessToken).toBe('session-at');
            expect(manager.getAccounts()).toHaveLength(1);
        });
    });

    describe('importFromJson', () => {
        it('导入标准格式 JSON 数组', () => {
            const json = JSON.stringify([
                { accessToken: 'at1', refreshToken: 'rt1', email: 'a@test.com' },
                { accessToken: 'at2', refreshToken: 'rt2' }
            ]);
            const result = manager.importFromJson(json);
            expect(result.success).toBe(true);
            expect(result.imported).toBe(2);
        });

        it('导入 kiro-auto-register 格式', () => {
            const json = JSON.stringify([{
                aws_sso_access_token: 'at1',
                aws_sso_refresh_token: 'rt1',
                aws_sso_client_id: 'cid',
                aws_sso_client_secret: 'cs',
                email: 'kiro@test.com'
            }]);
            const result = manager.importFromJson(json);
            expect(result.success).toBe(true);
            expect(result.imported).toBe(1);
        });

        it('跳过缺少必须字段的项', () => {
            const json = JSON.stringify([
                { accessToken: 'at1' }, // 缺少 refreshToken
                { accessToken: 'at2', refreshToken: 'rt2' }
            ]);
            const result = manager.importFromJson(json);
            expect(result.imported).toBe(1);
            expect(result.skipped).toBe(1);
        });

        it('无效 JSON 返回错误', () => {
            const result = manager.importFromJson('not json');
            expect(result.success).toBe(false);
            expect(result.error).toContain('JSON');
        });

        it('导入 {accounts: [...]} 格式', () => {
            const json = JSON.stringify({
                accounts: [{ accessToken: 'at1', refreshToken: 'rt1' }]
            });
            const result = manager.importFromJson(json);
            expect(result.imported).toBe(1);
        });
    });

    describe('exportToJson', () => {
        it('导出所有账号', () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1', email: 'a@test.com' });
            manager.addAccount({ label: 'A2', accessToken: 'at2', refreshToken: 'rt2' });

            const json = manager.exportToJson();
            const data = JSON.parse(json);
            expect(data).toHaveLength(2);
            expect(data[0].label).toBe('A1');
            expect(data[0].accessToken).toBe('at1');
            expect(data[0].email).toBe('a@test.com');
        });

        it('空账号导出空数组', () => {
            const json = manager.exportToJson();
            expect(JSON.parse(json)).toEqual([]);
        });
    });
});
