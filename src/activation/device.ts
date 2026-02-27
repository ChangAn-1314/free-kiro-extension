import * as os from 'os';
import * as crypto from 'crypto';
import { execSync } from 'child_process';
import { readPersistentDeviceId, isValidPersistentId } from './persistent-device-id';

export function getDeviceId(): string {
    // 1. 优先读取持久化ID
    const persistentId = readPersistentDeviceId();
    if (persistentId && isValidPersistentId(persistentId)) {
        return persistentId;
    }

    // 2. 降级使用硬件UUID
    const hardwareUUID = getHardwareUUID();
    const macAddress = getMACAddress();
    const cpuInfo = getCPUInfo();

    const rawId = hardwareUUID || `${macAddress}-${cpuInfo}`;
    return generateHash(rawId);
}

function getHardwareUUID(): string | null {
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
        console.error('[KiroSwitcher] 获取硬件UUID失败:', e);
    }
    return null;
}

function getMACAddress(): string {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        const iface = interfaces[name];
        if (iface) {
            for (const info of iface) {
                if (!info.internal && info.mac && info.mac !== '00:00:00:00:00:00') {
                    return info.mac;
                }
            }
        }
    }
    return 'unknown-mac';
}

function getCPUInfo(): string {
    const cpus = os.cpus();
    if (cpus.length > 0) {
        return cpus[0].model.replace(/\s+/g, '-');
    }
    return 'unknown-cpu';
}

function generateHash(input: string): string {
    return crypto.createHash('sha256').update(input).digest('hex').substring(0, 32);
}
