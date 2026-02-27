import {
    KIRO_API_BASE,
    KIRO_AUTH_ENDPOINT,
    SSO_START_URL,
    DEFAULT_REGION,
    KIRO_SCOPES,
    TOKEN_FILE_NAME,
    LOG_PREFIX,
    STORAGE_KEY
} from '../../src/config/constants';

describe('constants', () => {
    it('KIRO_API_BASE 指向正确的 WebPortal API', () => {
        expect(KIRO_API_BASE).toBe('https://app.kiro.dev/service/KiroWebPortalService/operation');
        expect(KIRO_API_BASE).toMatch(/^https:\/\//);
    });

    it('KIRO_AUTH_ENDPOINT 指向 prod auth 端点', () => {
        expect(KIRO_AUTH_ENDPOINT).toBe('https://prod.us-east-1.auth.desktop.kiro.dev');
        expect(KIRO_AUTH_ENDPOINT).toContain('prod');
    });

    it('SSO_START_URL 指向 AWS Apps', () => {
        expect(SSO_START_URL).toBe('https://view.awsapps.com/start');
    });

    it('DEFAULT_REGION 为 us-east-1', () => {
        expect(DEFAULT_REGION).toBe('us-east-1');
    });

    it('KIRO_SCOPES 包含所有必要的 scope', () => {
        expect(KIRO_SCOPES).toContain('codewhisperer:completions');
        expect(KIRO_SCOPES).toContain('codewhisperer:analysis');
        expect(KIRO_SCOPES).toContain('codewhisperer:conversations');
        expect(KIRO_SCOPES).toContain('codewhisperer:transformations');
        expect(KIRO_SCOPES).toContain('codewhisperer:taskassist');
        expect(KIRO_SCOPES).toHaveLength(5);
    });

    it('TOKEN_FILE_NAME 为 kiro-auth-token.json', () => {
        expect(TOKEN_FILE_NAME).toBe('kiro-auth-token.json');
        expect(TOKEN_FILE_NAME).toMatch(/\.json$/);
    });

    it('LOG_PREFIX 格式正确', () => {
        expect(LOG_PREFIX).toBe('[Kiro Switcher]');
    });

    it('STORAGE_KEY 格式正确', () => {
        expect(STORAGE_KEY).toBe('kiro-switcher.accounts');
        expect(STORAGE_KEY).toContain('.');
    });
});
