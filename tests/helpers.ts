import { KiroAccount, AuthMethod, Provider } from '../src/accounts/types';

/** 创建标准 IdC 测试账号 */
export function makeIdCAccount(overrides: Partial<KiroAccount> = {}): KiroAccount {
    return {
        id: 'test-idc-001',
        label: 'Test IdC Account',
        email: 'test@example.com',
        accessToken: 'eyJ-access-token-idc',
        refreshToken: 'refresh-token-idc-001',
        clientId: 'client-id-001',
        clientSecret: 'client-secret-001',
        region: 'us-east-1',
        authMethod: 'IdC' as AuthMethod,
        provider: 'BuilderId' as Provider,
        status: 'unknown',
        addedAt: Date.now(),
        ...overrides
    };
}

/** 创建 Social 登录测试账号 (不需要 clientId/clientSecret) */
export function makeSocialAccount(overrides: Partial<KiroAccount> = {}): KiroAccount {
    return {
        id: 'test-social-001',
        label: 'Test Social Account',
        email: 'social@example.com',
        accessToken: 'eyJ-access-token-social',
        refreshToken: 'refresh-token-social-001',
        region: 'us-east-1',
        authMethod: 'social' as AuthMethod,
        provider: 'Google' as Provider,
        status: 'unknown',
        addedAt: Date.now(),
        ...overrides
    };
}

/** 创建凭证不完整的账号 */
export function makeIncompleteAccount(overrides: Partial<KiroAccount> = {}): KiroAccount {
    return {
        id: 'test-incomplete-001',
        label: 'Incomplete Account',
        accessToken: 'eyJ-access-token',
        refreshToken: '',
        region: 'us-east-1',
        authMethod: 'IdC' as AuthMethod,
        provider: 'BuilderId' as Provider,
        addedAt: Date.now(),
        ...overrides
    };
}
