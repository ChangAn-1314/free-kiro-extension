/**
 * 持久化设备ID管理模块
 * 存储位置（卸载编辑器不会清除）：
 * - Windows: 注册表 HKCU\Software\Classes\.kiro-switcher + %APPDATA%\.kiro-switcher-config
 * - macOS: ~/Library/Application Support/.kiro-switcher-device + Keychain
 * - Linux: ~/.config/.kiro-switcher-device
 */

import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

const PERSISTENT_ID_PREFIX = 'PID-';
const HIDDEN_FILE_NAME = '.kiro-switcher-device';
const HIDDEN_CONFIG_NAME = '.kiro-switcher-config';

export function isValidPersistentId(id: string | null | undefined): boolean {
    if (!id) return false;
    return id.startsWith(PERSISTENT_ID_PREFIX) && id.length === PERSISTENT_ID_PREFIX.length + 32;
}

function safeExec(command: string, timeout: number = 5000): string {
    try {
        return execSync(command, {
            encoding: 'utf8',
            timeout,
            stdio: ['pipe', 'pipe', 'pipe']
        }).trim();
    } catch (e) {
        return '';
    }
}

// ==================== Windows ====================

function readFromWindowsRegistry(): string | null {
    try {
        const output = safeExec('reg query "HKCU\\Software\\Classes\\.kiro-switcher" /v DeviceId 2>nul');
        const match = output.match(/DeviceId\s+REG_SZ\s+(.+)/);
        if (match && match[1]) {
            const id = match[1].trim();
            if (isValidPersistentId(id)) return id;
        }
    } catch (e) {
        console.error('[PersistentID] 读取Windows注册表失败:', e);
    }
    return null;
}

function writeToWindowsRegistry(id: string): boolean {
    try {
        safeExec(`reg add "HKCU\\Software\\Classes\\.kiro-switcher" /v DeviceId /t REG_SZ /d "${id}" /f`);
        return true;
    } catch (e) {
        return false;
    }
}

function readFromWindowsAppData(): string | null {
    try {
        const appData = process.env.APPDATA;
        if (!appData) return null;
        const filePath = path.join(appData, HIDDEN_CONFIG_NAME);
        if (fs.existsSync(filePath)) {
            const content = fs.readFileSync(filePath, 'utf8').trim();
            const data = JSON.parse(content);
            if (isValidPersistentId(data.deviceId)) return data.deviceId;
        }
    } catch (e) {}
    return null;
}

function writeToWindowsAppData(id: string): boolean {
    try {
        const appData = process.env.APPDATA;
        if (!appData) return false;
        const filePath = path.join(appData, HIDDEN_CONFIG_NAME);
        const data = { deviceId: id, createdAt: new Date().toISOString(), version: 1 };
        fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
        safeExec(`attrib +h "${filePath}"`);
        return true;
    } catch (e) {
        return false;
    }
}

// ==================== macOS ====================

function readFromMacAppSupport(): string | null {
    try {
        const homeDir = os.homedir();
        const filePath = path.join(homeDir, 'Library', 'Application Support', HIDDEN_FILE_NAME);
        if (fs.existsSync(filePath)) {
            const content = fs.readFileSync(filePath, 'utf8').trim();
            const data = JSON.parse(content);
            if (isValidPersistentId(data.deviceId)) return data.deviceId;
        }
    } catch (e) {}
    return null;
}

function writeToMacAppSupport(id: string): boolean {
    try {
        const homeDir = os.homedir();
        const dirPath = path.join(homeDir, 'Library', 'Application Support');
        const filePath = path.join(dirPath, HIDDEN_FILE_NAME);
        if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
        const data = { deviceId: id, createdAt: new Date().toISOString(), version: 1 };
        fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
        safeExec(`chflags hidden "${filePath}"`);
        return true;
    } catch (e) {
        return false;
    }
}

function readFromMacKeychain(): string | null {
    try {
        const output = safeExec('security find-generic-password -s "com.kiro-switcher.device" -w 2>/dev/null');
        if (output && isValidPersistentId(output)) return output;
    } catch (e) {}
    return null;
}

function writeToMacKeychain(id: string): boolean {
    try {
        safeExec('security delete-generic-password -s "com.kiro-switcher.device" 2>/dev/null');
        safeExec(`security add-generic-password -s "com.kiro-switcher.device" -a "device" -w "${id}" -U`);
        return true;
    } catch (e) {
        return false;
    }
}

// ==================== Linux ====================

function readFromLinuxConfig(): string | null {
    try {
        const filePath = path.join(os.homedir(), '.config', HIDDEN_FILE_NAME);
        if (fs.existsSync(filePath)) {
            const content = fs.readFileSync(filePath, 'utf8').trim();
            const data = JSON.parse(content);
            if (isValidPersistentId(data.deviceId)) return data.deviceId;
        }
    } catch (e) {}
    return null;
}

function writeToLinuxConfig(id: string): boolean {
    try {
        const dirPath = path.join(os.homedir(), '.config');
        const filePath = path.join(dirPath, HIDDEN_FILE_NAME);
        if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
        const data = { deviceId: id, createdAt: new Date().toISOString(), version: 1 };
        fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
        fs.chmodSync(filePath, 0o600);
        return true;
    } catch (e) {
        return false;
    }
}

// ==================== Main API ====================

export function readPersistentDeviceId(): string | null {
    const platform = os.platform();
    let id: string | null = null;

    if (platform === 'win32') {
        id = readFromWindowsRegistry();
        if (!id) id = readFromWindowsAppData();
    } else if (platform === 'darwin') {
        id = readFromMacKeychain();
        if (!id) id = readFromMacAppSupport();
    } else if (platform === 'linux') {
        id = readFromLinuxConfig();
    }

    return id;
}

export function writePersistentDeviceId(id: string): boolean {
    if (!isValidPersistentId(id)) return false;

    const platform = os.platform();
    let success = false;

    if (platform === 'win32') {
        if (writeToWindowsRegistry(id)) success = true;
        if (writeToWindowsAppData(id)) success = true;
    } else if (platform === 'darwin') {
        if (writeToMacKeychain(id)) success = true;
        if (writeToMacAppSupport(id)) success = true;
    } else if (platform === 'linux') {
        if (writeToLinuxConfig(id)) success = true;
    }

    return success;
}
