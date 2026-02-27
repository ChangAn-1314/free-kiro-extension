import { KiroAccount } from '../src/accounts/types';
/** 创建标准 IdC 测试账号 */
export declare function makeIdCAccount(overrides?: Partial<KiroAccount>): KiroAccount;
/** 创建 Social 登录测试账号 (不需要 clientId/clientSecret) */
export declare function makeSocialAccount(overrides?: Partial<KiroAccount>): KiroAccount;
/** 创建凭证不完整的账号 */
export declare function makeIncompleteAccount(overrides?: Partial<KiroAccount>): KiroAccount;
//# sourceMappingURL=helpers.d.ts.map