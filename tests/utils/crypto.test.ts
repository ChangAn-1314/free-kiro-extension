import { computeClientIdHash, generateUUID, generateInvocationId, encrypt, decrypt } from '../../src/utils/crypto';

describe('crypto', () => {
    describe('computeClientIdHash', () => {
        it('应返回固定的 SHA1 哈希值 (与 Kiro 客户端一致)', () => {
            const hash = computeClientIdHash();
            expect(hash).toMatch(/^[0-9a-f]{40}$/);
            // 多次调用应返回相同值
            expect(computeClientIdHash()).toBe(hash);
        });

        it('哈希值基于 startUrl 计算', () => {
            // SHA1(JSON.stringify({startUrl:'https://view.awsapps.com/start'}))
            const crypto = require('crypto');
            const expected = crypto.createHash('sha1')
                .update(JSON.stringify({ startUrl: 'https://view.awsapps.com/start' }))
                .digest('hex');
            expect(computeClientIdHash()).toBe(expected);
        });
    });

    describe('generateUUID', () => {
        it('应生成有效的 UUID v4 格式', () => {
            const uuid = generateUUID();
            expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        });

        it('每次生成不同的 UUID', () => {
            const uuids = new Set(Array.from({ length: 100 }, () => generateUUID()));
            expect(uuids.size).toBe(100);
        });
    });

    describe('generateInvocationId', () => {
        it('应生成有效的 UUID 格式', () => {
            const id = generateInvocationId();
            expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        });
    });

    describe('encrypt / decrypt', () => {
        it('加密后应能正确解密', () => {
            const data = '{"accounts":[],"activeAccountId":null}';
            const encrypted = encrypt(data);
            expect(encrypted).not.toBeNull();
            expect(encrypted).not.toBe(data);

            const decrypted = decrypt(encrypted!);
            expect(decrypted).toBe(data);
        });

        it('加密结果格式: iv:ciphertext (hex)', () => {
            const encrypted = encrypt('test')!;
            expect(encrypted).toMatch(/^[0-9a-f]{32}:[0-9a-f]+$/);
        });

        it('不同加密结果不同 (随机 IV)', () => {
            const data = 'same data';
            const e1 = encrypt(data);
            const e2 = encrypt(data);
            expect(e1).not.toBe(e2); // IV 不同
            expect(decrypt(e1!)).toBe(data);
            expect(decrypt(e2!)).toBe(data);
        });

        it('decrypt 无效数据返回 null', () => {
            expect(decrypt('invalid')).toBeNull();
            expect(decrypt('abc:def')).toBeNull();
            expect(decrypt('')).toBeNull();
        });

        it('加密复杂 JSON 数据', () => {
            const data = JSON.stringify({
                accounts: [{ id: '1', accessToken: 'eyJ...' }],
                activeAccountId: '1',
                updatedAt: 1234567890
            });
            const decrypted = decrypt(encrypt(data)!);
            expect(JSON.parse(decrypted!)).toEqual(JSON.parse(data));
        });
    });
});
