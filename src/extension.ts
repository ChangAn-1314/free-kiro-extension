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

    // 初始化激活管理器
    activationManager = new ActivationManager(context);
    await activationManager.initialize();
    console.log(`${LOG_PREFIX} 激活管理器已初始化`);


    // 检查激活状态
    const isActivated = activationManager.isActivated();
    console.log(`${LOG_PREFIX} 激活状态: ${isActivated ? '已激活' : '未激活'}`);
    const apiBaseUrl = vscode.workspace.getConfiguration('kiro-switcher').get<string>('activationApiUrl', 'https://api.dev.keyss.top');
    console.log(`${LOG_PREFIX} 当前激活/取号服务器: ${apiBaseUrl}`);

    // 初始化账号管理器
    accountManager = new AccountManager(context);
    if (isActivated) {
        await accountManager.verifyCurrent();
    }

    // 注册 Webview 提供者
    const webviewProvider = new KiroSwitcherWebviewProvider(context.extensionUri, context, accountManager);
    webviewProvider.setActivationManager(activationManager);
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

    context.subscriptions.push(
        vscode.commands.registerCommand('kiro-switcher.quickSwitch', async () => {
            if (!activationManager || !activationManager.isActivated()) {
                vscode.window.showWarningMessage(localText('请先激活插件后再换号', 'Please activate the plugin before switching accounts.'));
                await vscode.commands.executeCommand('kiro-switcher.openPanel');
                return;
            }
            const status = activationManager.getStatus();
            const authCode = status?.code?.trim();
            if (!authCode) {
                vscode.window.showErrorMessage(localText('未找到激活码，请重新激活后再试', 'Activation code missing. Please activate again.'));
                return;
            }

            const apiBaseUrl = vscode.workspace.getConfiguration('kiro-switcher').get<string>('activationApiUrl', 'https://api.dev.keyss.top');
            const result = await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: localText('Kiro 正在换号...', 'Kiro is switching account...'),
                cancellable: false
            }, async () => {
                return accountManager!.replaceFromServer({ apiBaseUrl, authCode });
            });

            if (!result.success) {
                vscode.window.showErrorMessage(result.error || localText('换号失败', 'Account switch failed'));
                return;
            }

            await accountManager?.verifyCurrent();
            webviewProvider.refreshAccounts();
            vscode.window.showInformationMessage(localText('换号成功', 'Account switched successfully'));
        })
    );

    const quickSwitchStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    quickSwitchStatusBar.command = 'kiro-switcher.quickSwitch';
    quickSwitchStatusBar.name = 'Kiro Quick Switch';
    quickSwitchStatusBar.text = localText('$(sync) Kiro换号', '$(sync) Kiro Switch');
    quickSwitchStatusBar.tooltip = localText('从服务器快速换号', 'Quick switch account from server');
    quickSwitchStatusBar.show();
    context.subscriptions.push(quickSwitchStatusBar);


    console.log(`${LOG_PREFIX} 初始化完成，已加载 ${accountManager.getAccounts().length} 个账号`);
}

export async function deactivate() {
    console.log(`${LOG_PREFIX} 扩展已停用`);
}
