import * as vscode from 'vscode';
import { AccountManager } from './accounts/manager';
import { ActivationManager } from './activation/manager';
import { KiroSwitcherWebviewProvider } from './webview/provider';
import { LOG_PREFIX } from './config/constants';

function localText(zh: string, en: string): string {
    return vscode.env.language.startsWith('zh') ? zh : en;
}

let accountManager: AccountManager | null = null;
let activationManager: ActivationManager | null = null;

export async function activate(context: vscode.ExtensionContext) {
    console.log(`${LOG_PREFIX} 扩展已激活`);

    const config = vscode.workspace.getConfiguration('kiro-switcher');

    // 初始化激活管理器
    activationManager = new ActivationManager(context);
    await activationManager.initialize();
    console.log(`${LOG_PREFIX} 激活管理器已初始化`);

    // 读取测试模式
    const testMode = config.get<boolean>('testMode', false);
    console.log(`${LOG_PREFIX} 测试模式: ${testMode ? '已开启' : '已关闭'}`);

    // 检查激活状态
    const isActivated = activationManager.isActivated();
    console.log(`${LOG_PREFIX} 激活状态: ${isActivated ? '已激活' : '未激活'}`);

    // 初始化账号管理器
    accountManager = new AccountManager(context);

    // 注册 Webview 提供者
    const webviewProvider = new KiroSwitcherWebviewProvider(context.extensionUri, context, accountManager);
    webviewProvider.setActivationManager(activationManager);
    webviewProvider.setTestMode(testMode);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('kiro-switcher.panel', webviewProvider, {
            webviewOptions: { retainContextWhenHidden: true }
        })
    );

    // 注册命令：打开面板
    context.subscriptions.push(
        vscode.commands.registerCommand('kiro-switcher.openPanel', () => {
            vscode.commands.executeCommand('workbench.view.extension.kiro-switcher-container');
        })
    );

    // 注册命令：切换下一个账号
    context.subscriptions.push(
        vscode.commands.registerCommand('kiro-switcher.switchNext', async () => {
            if (!accountManager) return;
            const result = await accountManager.switchNext();
            if (result.success) {
                vscode.window.showInformationMessage(
                    localText(`已切换到: ${result.accountLabel}`, `Switched to: ${result.accountLabel}`)
                );
                webviewProvider.refreshAccounts();
            } else {
                vscode.window.showErrorMessage(
                    localText(result.error || '切换失败', result.error || 'Switch failed')
                );
            }
        })
    );

    // 注册命令：从当前会话导入
    context.subscriptions.push(
        vscode.commands.registerCommand('kiro-switcher.importFromSession', async () => {
            if (!accountManager) return;
            const result = accountManager.importFromCurrentSession();
            if (result.success) {
                vscode.window.showInformationMessage(
                    localText('已从当前会话导入账号', 'Account imported from current session')
                );
                webviewProvider.refreshAccounts();
            } else {
                vscode.window.showErrorMessage(
                    localText(result.error || '导入失败', result.error || 'Import failed')
                );
            }
        })
    );

    console.log(`${LOG_PREFIX} 初始化完成，已加载 ${accountManager.getAccounts().length} 个账号`);
}

export async function deactivate() {
    console.log(`${LOG_PREFIX} 扩展已停用`);
}
