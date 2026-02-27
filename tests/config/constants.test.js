"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const constants_1 = require("../../src/config/constants");
describe('constants', () => {
    it('KIRO_API_BASE 指向正确的 WebPortal API', () => {
        expect(constants_1.KIRO_API_BASE).toBe('https://app.kiro.dev/service/KiroWebPortalService/operation');
        expect(constants_1.KIRO_API_BASE).toMatch(/^https:\/\//);
    });
    it('KIRO_AUTH_ENDPOINT 指向 prod auth 端点', () => {
        expect(constants_1.KIRO_AUTH_ENDPOINT).toBe('https://prod.us-east-1.auth.desktop.kiro.dev');
        expect(constants_1.KIRO_AUTH_ENDPOINT).toContain('prod');
    });
    it('SSO_START_URL 指向 AWS Apps', () => {
        expect(constants_1.SSO_START_URL).toBe('https://view.awsapps.com/start');
    });
    it('DEFAULT_REGION 为 us-east-1', () => {
        expect(constants_1.DEFAULT_REGION).toBe('us-east-1');
    });
    it('KIRO_SCOPES 包含所有必要的 scope', () => {
        expect(constants_1.KIRO_SCOPES).toContain('codewhisperer:completions');
        expect(constants_1.KIRO_SCOPES).toContain('codewhisperer:analysis');
        expect(constants_1.KIRO_SCOPES).toContain('codewhisperer:conversations');
        expect(constants_1.KIRO_SCOPES).toContain('codewhisperer:transformations');
        expect(constants_1.KIRO_SCOPES).toContain('codewhisperer:taskassist');
        expect(constants_1.KIRO_SCOPES).toHaveLength(5);
    });
    it('TOKEN_FILE_NAME 为 kiro-auth-token.json', () => {
        expect(constants_1.TOKEN_FILE_NAME).toBe('kiro-auth-token.json');
        expect(constants_1.TOKEN_FILE_NAME).toMatch(/\.json$/);
    });
    it('LOG_PREFIX 格式正确', () => {
        expect(constants_1.LOG_PREFIX).toBe('[Kiro Switcher]');
    });
    it('STORAGE_KEY 格式正确', () => {
        expect(constants_1.STORAGE_KEY).toBe('kiro-switcher.accounts');
        expect(constants_1.STORAGE_KEY).toContain('.');
    });
});
//# sourceMappingURL=constants.test.js.map