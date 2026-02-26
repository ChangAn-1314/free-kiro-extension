import * as crypto from 'crypto';
import * as os from 'os';
import { execSync } from 'child_process';
import { SSO_START_URL } from '../config/constants';

/**
 * 计算 clientIdHash (与 Kiro 客户端一致)
 * SHA1(JSON.stringify({startUrl: 'https://view.awsapps.com/start'}))
 */
export function computeClientIdHash(): string {
    return crypto.createHash('sha1')
        .update(JSON.stringify({ startUrl: SSO_START_URL }))
        .digest('hex');
}

/** 生成 UUID v4 */
export function generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

/** 生成 amz-sdk-invocation-id */
export function generateInvocationId(): string {
    return generateUUID();
}

// ==================== AES 加密/解密 ====================

let encryptionKey: string | null = null;

function getEncryptionKey(): string {
    if (encryptionKey) return encryptionKey;

    // 基于设备硬件信息派生加密密钥
    const rawId = getHardwareId();
    encryptionKey = crypto.createHash('sha256')
        .update(`kiro-switcher-${rawId}`)
        .digest('hex');
    return encryptionKey;
}

function getHardwareId(): string {
    const platform = os.platform();
    try {
        if (platform === 'win32') {
            const result = execSync('wmic csproduct get uuid', { encoding: 'utf-8' });
            const lines = result.trim().split('\n');
            if (lines.length > 1) return lines[1].trim();
        } else if (platform === 'darwin') {
            const result = execSync('ioreg -rd1 -c IOPlatformExpertDevice | grep IOPlatformUUID', { encoding: 'utf-8' });
            const match = result.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
            if (match) return match[1];
        } else if (platform === 'linux') {
            const result = execSync('cat /etc/machine-id', { encoding: 'utf-8' });
            return result.trim();
        }
    } catch (e) {
        // fallback
    }
    return `${os.hostname()}-${os.platform()}-${os.arch()}`;
}

export function encrypt(data: string): string | null {
    try {
        const key = Buffer.from(getEncryptionKey(), 'hex');
        const iv = crypto.randomBytes(16);
        const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
        let encrypted = cipher.update(data, 'utf8', 'hex');
        encrypted += cipher.final('hex');
        return iv.toString('hex') + ':' + encrypted;
    } catch (e) {
        return null;
    }
}

export function decrypt(data: string): string | null {
    try {
        const key = Buffer.from(getEncryptionKey(), 'hex');
        const parts = data.split(':');
        if (parts.length !== 2) return null;
        const iv = Buffer.from(parts[0], 'hex');
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        let decrypted = decipher.update(parts[1], 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    } catch (e) {
        return null;
    }
}
