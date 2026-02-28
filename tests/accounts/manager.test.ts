import { AccountManager } from '../../src/accounts/manager';
import { createMockContext } from '../__mocks__/vscode';

jest.mock('../../src/accounts/switcher', () => ({
    switchToAccount: jest.fn(() => ({ success: true })),
    readCurrentSession: jest.fn(() => ({
        success: true,
        data: {
            accessToken: 'session-at',
            refreshToken: 'session-rt',
            clientId: 'session-cid',
            clientSecret: 'session-cs',
            region: 'us-east-1',
            authMethod: 'IdC',
            provider: 'BuilderId'
        }
    })),
    validateCredentials: jest.fn(() => ({ valid: true }))
}));

jest.mock('../../src/accounts/token-refresh', () => ({
    refreshTokenByMethod: jest.fn(() => Promise.resolve({
        success: true,
        accessToken: 'refreshed-at',
        refreshToken: 'refreshed-rt',
        expiresIn: 3600
    }))
}));

jest.mock('../../src/accounts/verifier', () => ({
    verifyAccount: jest.fn(() => Promise.resolve({
        success: true,
        status: 'active',
        email: 'verified@test.com'
    }))
}));

jest.mock('../../src/utils/crypto', () => ({
    encrypt: jest.fn((data: string) => `encrypted:${data}`),
    decrypt: jest.fn((data: string) => data.startsWith('encrypted:') ? data.slice(10) : null),
    generateUUID: jest.fn(() => `uuid-${Math.random().toString(36).slice(2, 10)}`),
    computeClientIdHash: jest.fn(() => 'mock-hash')
}));

const { switchToAccount, validateCredentials } = require('../../src/accounts/switcher');
const { refreshTokenByMethod } = require('../../src/accounts/token-refresh');
const { verifyAccount } = require('../../src/accounts/verifier');

describe('AccountManager (single-account mode)', () => {
    let manager: AccountManager;
    let ctx: any;

    beforeEach(() => {
        jest.clearAllMocks();
        ctx = createMockContext();
        ctx.globalState.get.mockReturnValue(undefined);
        manager = new AccountManager(ctx);
    });

    describe('addAccount / getAccounts', () => {
        it('keeps only one account when adding multiple', () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1' });
            manager.addAccount({ label: 'A2', accessToken: 'at2', refreshToken: 'rt2' });

            const accounts = manager.getAccounts();
            expect(accounts).toHaveLength(1);
            expect(accounts[0].label).toBe('A2');
        });

        it('uses single-account default label', () => {
            const result = manager.addAccount({ label: '', accessToken: 'at1', refreshToken: 'rt1' });
            expect(result.success).toBe(true);
            expect(result.account?.label).toBe('当前账号');
        });
    });

    describe('switchAccount', () => {
        it('refreshes token and writes SSO cache', async () => {
            const { account } = manager.addAccount({
                label: 'A',
                accessToken: 'old-at',
                refreshToken: 'rt1',
                clientId: 'cid',
                clientSecret: 'cs'
            });

            const result = await manager.switchAccount(account!.id);
            expect(result.success).toBe(true);
            expect(refreshTokenByMethod).toHaveBeenCalledWith('rt1', 'cid', 'cs', 'us-east-1', 'IdC');
            expect(switchToAccount).toHaveBeenCalled();
            expect(manager.getCurrentAccount()?.accessToken).toBe('refreshed-at');
        });

        it('rejects invalid credentials', async () => {
            validateCredentials.mockReturnValueOnce({ valid: false, error: 'missing token' });
            const { account } = manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: '' });
            const result = await manager.switchAccount(account!.id);
            expect(result.success).toBe(false);
            expect(switchToAccount).not.toHaveBeenCalled();
        });
    });

    describe('single-account specific behavior', () => {
        it('switchNext returns unsupported in single-account mode', async () => {
            const result = await manager.switchNext();
            expect(result.success).toBe(false);
            expect(result.error).toContain('单账号模式');
        });

        it('verifyAll returns totals for one account', async () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1' });
            const result = await manager.verifyAll();
            expect(result.total).toBe(1);
            expect(result.active).toBe(1);
        });

        it('refreshAll returns totals for one account', async () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1' });
            const result = await manager.refreshAll();
            expect(result.total).toBe(1);
            expect(result.success).toBe(1);
            expect(result.failed).toBe(0);
        });
    });

    describe('verifyCurrent / refreshCurrent', () => {
        it('verifyCurrent returns error if no account', async () => {
            const result = await manager.verifyCurrent();
            expect(result.success).toBe(false);
            expect(result.error).toContain('当前无账号');
        });

        it('verifyCurrent updates current status/email', async () => {
            manager.addAccount({ label: 'A', accessToken: 'at1', refreshToken: 'rt1' });
            const result = await manager.verifyCurrent();
            expect(result.success).toBe(true);
            expect(result.status).toBe('active');
            expect(manager.getCurrentAccount()?.email).toBe('verified@test.com');
        });

        it('refreshCurrent refreshes current token', async () => {
            manager.addAccount({ label: 'A', accessToken: 'old-at', refreshToken: 'rt1' });
            const result = await manager.refreshCurrent();
            expect(result.success).toBe(true);
            expect(manager.getCurrentAccount()?.accessToken).toBe('refreshed-at');
        });
    });

    describe('replaceFromServer', () => {
        it('replaces current account using server payload and verifies it', async () => {
            (manager as any).requestServerAccount = jest.fn().mockResolvedValue({
                success: true,
                data: {
                    email: 'server@test.com',
                    accessToken: 'server-at',
                    refreshToken: 'server-rt',
                    clientId: 'server-cid',
                    clientSecret: 'server-cs',
                    region: 'us-east-1',
                    authMethod: 'IdC',
                    provider: 'BuilderId'
                }
            });

            const result = await manager.replaceFromServer({
                apiBaseUrl: 'https://api.dev.keyss.top',
                authCode: 'ABC-123'
            });

            expect(result.success).toBe(true);
            expect(manager.getAccounts()).toHaveLength(1);
            expect(manager.getCurrentAccount()?.email).toBe('verified@test.com');
            expect(switchToAccount).toHaveBeenCalled();
            expect(verifyAccount).toHaveBeenCalled();
        });

        it('returns error when auth code is missing', async () => {
            const result = await manager.replaceFromServer({
                apiBaseUrl: 'https://api.dev.keyss.top',
                authCode: ''
            });
            expect(result.success).toBe(false);
            expect(result.error).toContain('缺少激活码');
        });
    });

    describe('import/export compatibility', () => {
        it('importFromCurrentSession still works and sets current account', () => {
            const result = manager.importFromCurrentSession();
            expect(result.success).toBe(true);
            expect(manager.getAccounts()).toHaveLength(1);
            expect(manager.getCurrentAccount()?.accessToken).toBe('session-at');
        });

        it('importFromJson is disabled in single-account mode', () => {
            const result = manager.importFromJson('[]');
            expect(result.success).toBe(false);
            expect(result.error).toContain('单账号模式');
        });

        it('exportToJson exports only current account', () => {
            manager.addAccount({ label: 'A1', accessToken: 'at1', refreshToken: 'rt1' });
            manager.addAccount({ label: 'A2', accessToken: 'at2', refreshToken: 'rt2' });
            const data = JSON.parse(manager.exportToJson());
            expect(data).toHaveLength(1);
            expect(data[0].label).toBe('A2');
        });
    });
});
