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


    console.log(`${LOG_PREFIX} 初始化完成，已加载 ${accountManager.getAccounts().length} 个账号`);
}

export async function deactivate() {
    console.log(`${LOG_PREFIX} 扩展已停用`);
}
