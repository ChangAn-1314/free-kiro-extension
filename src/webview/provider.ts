import * as vscode from 'vscode';
import { AccountManager } from '../accounts/manager';
import { ActivationManager } from '../activation/manager';
import { AGENT_CONFIG } from '../config/agent';
import { LOG_PREFIX } from '../config/constants';

function localText(zh: string, en: string): string {
    return vscode.env.language.startsWith('zh') ? zh : en;
}

export class KiroSwitcherWebviewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'kiro-switcher.panel';

    private _view?: vscode.WebviewView;
    private _extensionUri: vscode.Uri;
    private _context: vscode.ExtensionContext;
    private _accountManager: AccountManager;
    private _activationManager?: ActivationManager;

    constructor(extensionUri: vscode.Uri, context: vscode.ExtensionContext, accountManager: AccountManager) {
        this._extensionUri = extensionUri;
        this._context = context;
        this._accountManager = accountManager;
    }

    setActivationManager(manager: ActivationManager): void {
        this._activationManager = manager;
    }

    refreshAccounts(): void {
        this.sendAccounts();
    }

    private checkIsActivated(): boolean {
        return this._activationManager ? this._activationManager.isActivated() : false;
    }

    resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken
    ): void {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                this._extensionUri,
                vscode.Uri.joinPath(this._extensionUri, 'media')
            ]
        };

        webviewView.webview.html = this._getHtmlContent(webviewView.webview);

        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                // Activation commands
                case 'getActivationStatus':
                    this.updateActivationStatus();
                    break;
                case 'activate':
                    await this.handleActivate(message.code);
                    break;
                case 'deactivate':
                    await this.handleDeactivate();
                    break;
                case 'checkBackend':
                    await this.handleCheckBackend();
                    break;
                case 'refreshActivation':
                    await this.handleRefreshActivation();
                    break;

                // Account commands (gated)
                case 'getAccounts':
                    this.sendAccounts();
                    break;
                case 'replaceAccount':
                case 'importFromServer':
                    if (!this.checkIsActivated()) { this.sendNotActivatedError(); return; }
                    await this.handleReplaceAccount();
                    break;
                case 'checkCurrent':
                    if (!this.checkIsActivated()) { this.sendNotActivatedError(); return; }
                    await this.handleCheckCurrent();
                    break;
                case 'refreshCurrent':
                    if (!this.checkIsActivated()) { this.sendNotActivatedError(); return; }
                    await this.handleRefreshCurrent();
                    break;
                case 'getIdeLanguage':
                    this._view?.webview.postMessage({ command: 'ideLanguage', language: vscode.env.language });
                    break;
            }
        });
        this.updateActivationStatus();
        this.sendAccounts();
        if (this.checkIsActivated()) {
            setTimeout(() => {
                this.handleCheckCurrent().catch((e) => console.error(`${LOG_PREFIX} 自动检查失败:`, e));
            }, 300);
        }

        webviewView.onDidDispose(() => {});
    }

    private sendNotActivatedError(): void {
        this._view?.webview.postMessage({
            command: 'notActivated',
            message: localText('请先激活插件', 'Please activate the plugin first')
        });
    }

    // ==================== Activation Handlers ====================

    private async handleActivate(code: string): Promise<void> {
        if (!this._activationManager) {
            this._view?.webview.postMessage({
                command: 'activationResult',
                success: false,
                message: localText('激活管理器未初始化', 'Activation manager not initialized')
            });
            return;
        }

        const result = await this._activationManager.activate(code);
        this._view?.webview.postMessage({
            command: 'activationResult',
            success: result.success,
            message: result.message
        });

        if (result.success) {
            this.updateActivationStatus();
        }
    }

    private async handleDeactivate(): Promise<void> {
        if (!this._activationManager) {
            this._view?.webview.postMessage({
                command: 'deactivateResult',
                success: false,
                message: localText('激活管理器未初始化', 'Activation manager not initialized')
            });
            return;
        }

        const result = await this._activationManager.deactivate();
        this._view?.webview.postMessage({
            command: 'deactivateResult',
            success: result.success,
            message: result.message
        });

        if (result.success) {
            this.updateActivationStatus();
        }
    }

    private async handleCheckBackend(): Promise<void> {
        if (!this._activationManager) {
            this._view?.webview.postMessage({ command: 'backendStatus', connected: false });
            return;
        }
        const connected = await this._activationManager.checkBackendConnection();
        this._view?.webview.postMessage({ command: 'backendStatus', connected });
    }

    private async handleRefreshActivation(): Promise<void> {
        if (this._activationManager) {
            await this._activationManager.checkActivation(true);
        }
        this.updateActivationStatus();
    }

    updateActivationStatus(): void {
        if (!this._view) return;

        let activated = this.checkIsActivated();
        const isZh = vscode.env.language.startsWith('zh');
        let remaining = activated ? (isZh ? '已激活' : 'Activated') : (isZh ? '未激活' : 'Not Activated');
        let expireTime: number | null = null;
        let isForever = false;

        if (this._activationManager) {
            const managerActivated = this._activationManager.isActivated();
            if (managerActivated) {
                activated = true;
                remaining = this._activationManager.getRemainingTime();
                const status = this._activationManager.getStatus();
                if (status) {
                    expireTime = status.expiresAt ?? null;
                    isForever = status.plan === 'forever';
                }
            }
        }

        this._view.webview.postMessage({
            command: 'updateActivation',
            activated,
            remaining,
            expireTime,
            isForever
        });
    }

    // ==================== Account Handlers ====================

    private sendAccounts(): void {
        if (!this._view) return;
        const accounts = this._accountManager.getAccounts();
        const activeId = this._accountManager.getActiveAccountId();
        this._view.webview.postMessage({ command: 'accountsUpdate', accounts, activeId });
    }

    private async handleReplaceAccount(): Promise<void> {
        const status = this._activationManager?.getStatus();
        const authCode = status?.code?.trim();
        if (!authCode) {
            this._view?.webview.postMessage({
                command: 'importResult',
                success: false,
                error: localText('未找到激活码，请先重新激活', 'Activation code not found, please activate again')
            });
            return;
        }

        const config = vscode.workspace.getConfiguration('kiro-switcher');
        const apiBaseUrl = config.get<string>('activationApiUrl', 'https://api.dev.keyss.top');
        const result = await this._accountManager.replaceFromServer({
            apiBaseUrl,
            authCode
        });
        this._view?.webview.postMessage({ command: 'importResult', ...result });
        if (result.success) {
            await this.handleCheckCurrent();
            this.sendAccounts();
            vscode.window.showInformationMessage(localText('换号成功，请重启 Kiro IDE 生效', 'Account replaced. Restart Kiro IDE to take effect.'));
        }
    }

    private async handleCheckCurrent(): Promise<void> {
        this._view?.webview.postMessage({ command: 'verifyCurrentStart' });
        const result = await this._accountManager.verifyCurrent();
        this._view?.webview.postMessage({ command: 'verifyCurrentResult', ...result });
        this.sendAccounts();
    }

    private async handleRefreshCurrent(): Promise<void> {
        const result = await this._accountManager.refreshCurrent();
        this._view?.webview.postMessage({ command: 'refreshCurrentResult', ...result });
        this.sendAccounts();
    }

    // ==================== HTML ====================

    private _getHtmlContent(webview: vscode.Webview): string {
        const codiconsCssUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, 'media', 'codicon.css')
        );
        const scriptUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this._extensionUri, 'media', 'webview.js')
        );
        const buyUrl = AGENT_CONFIG.buyUrl;
        return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link href="${codiconsCssUri}" rel="stylesheet" />
    <title>Kiro Switcher</title>
    <style>
        :root {
            --fey-mint: #1de9b6;
            --fey-mint-end: #a7ffeb;
            --fey-amber: #f59e0b;
            --fey-amber-end: #fbbf24;
            --fey-red: #ef4444;
            --fey-glass-bg: linear-gradient(182.51deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.02) 50%, rgba(90,90,90,0.04) 100%);
            --fey-glass-border-top: rgba(255,255,255,0.15);
            --fey-glass-border-side: rgba(255,255,255,0.08);
            --fey-glass-border-bottom: rgba(0,0,0,0.2);
            --fey-glass-shadow: 0 0 0 1px rgba(255,255,255,0.03) inset, 0 1px 0 0 rgba(255,255,255,0.08) inset, 0 -1px 0 0 rgba(0,0,0,0.15) inset, 0 4px 12px rgba(0,0,0,0.25), 0 12px 40px rgba(0,0,0,0.35);
            --fey-radius: 12px;
            --fey-radius-lg: 16px;
            --fey-radius-sm: 8px;
            --fey-radius-full: 9999px;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: var(--vscode-font-family), -apple-system, "Segoe UI", sans-serif;
            color: var(--vscode-foreground);
            background: var(--vscode-sideBar-background);
            padding: 12px;
            -webkit-font-smoothing: antialiased;
        }
        .section {
            margin-bottom: 12px; padding: 14px;
            background: var(--fey-glass-bg); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
            border-radius: var(--fey-radius); border: 1px solid transparent;
            border-top-color: var(--fey-glass-border-top); border-left-color: var(--fey-glass-border-side);
            border-right-color: rgba(255,255,255,0.05); border-bottom-color: var(--fey-glass-border-bottom);
            box-shadow: var(--fey-glass-shadow); transition: box-shadow 0.2s ease, background 0.2s ease, border-color 0.2s ease;
        }
        .section:hover { background: rgba(255,255,255,0.06); border-color: rgba(255,255,255,0.12); }
        .section-title { font-size: 13px; font-weight: 600; margin-bottom: 8px; color: var(--vscode-descriptionForeground); text-transform: uppercase; letter-spacing: 0.5px; }
        .section-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
        .section-header .section-title { margin-bottom: 0; }
        .section-header-left { display: flex; align-items: center; gap: 8px; }
        .section-header-right { display: flex; align-items: center; gap: 8px; }
        button { padding: 6px 14px; border: 1px solid rgba(255,255,255,0.1); border-radius: var(--fey-radius-sm); background: rgba(255,255,255,0.06); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); color: var(--vscode-foreground); cursor: pointer; font-family: inherit; font-size: 11px; font-weight: 500; transition: all 0.2s ease; }
        button:hover { background: rgba(255,255,255,0.12); border-color: rgba(255,255,255,0.2); box-shadow: 0 4px 16px rgba(0,0,0,0.3); }
        button:active { transform: translateY(0); opacity: 0.85; }
        button.primary { background: rgba(29,233,182,0.12); color: var(--fey-mint); border-color: rgba(29,233,182,0.3); }
        button.primary:hover { background: rgba(29,233,182,0.2); border-color: rgba(29,233,182,0.4); }
        button.danger { background: rgba(239,68,68,0.12); color: var(--fey-red); border-color: rgba(239,68,68,0.3); }
        button.danger:hover { background: rgba(239,68,68,0.2); border-color: rgba(239,68,68,0.4); }
        button.amber { background: rgba(245,158,11,0.12); color: var(--fey-amber); border-color: rgba(245,158,11,0.3); }
        button.amber:hover { background: rgba(245,158,11,0.2); border-color: rgba(245,158,11,0.4); }
        .badge { padding: 2px 10px; border-radius: var(--fey-radius-full); font-size: 10px; font-weight: 600; }
        .badge.active { background: linear-gradient(135deg, rgba(29,233,182,0.2), rgba(167,255,235,0.1)); color: var(--fey-mint); border: 1px solid rgba(29,233,182,0.3); }
        .badge.expired { background: rgba(245,158,11,0.15); color: var(--fey-amber); border: 1px solid rgba(245,158,11,0.3); }
        .badge.banned { background: rgba(239,68,68,0.15); color: var(--fey-red); border: 1px solid rgba(239,68,68,0.3); }
        .badge.unknown { background: rgba(255,255,255,0.08); color: var(--vscode-descriptionForeground); border: 1px solid rgba(255,255,255,0.1); }
        .badge.current { background: linear-gradient(135deg, rgba(29,233,182,0.25), rgba(167,255,235,0.15)); color: var(--fey-mint); border: 1px solid rgba(29,233,182,0.4); font-weight: 700; }
        .current-account { display: flex; align-items: center; justify-content: space-between; padding: 10px 0; }
        .current-account-info { flex: 1; min-width: 0; }
        .current-account-label { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .current-account-email { font-size: 11px; color: var(--vscode-descriptionForeground); margin-top: 2px; }
        .current-account-empty { text-align: center; color: var(--vscode-descriptionForeground); font-size: 12px; padding: 8px; }
        .quota-block { margin-top: 8px; }
        .quota-label { font-size: 11px; color: var(--vscode-descriptionForeground); margin-bottom: 4px; }
        .quota-bar { width: 100%; height: 8px; border-radius: 9999px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12); overflow: hidden; }
        .quota-fill { height: 100%; background: linear-gradient(90deg, rgba(29,233,182,0.85), rgba(167,255,235,0.85)); transition: width 0.25s ease; }
        .quota-meta { margin-top: 4px; font-size: 10px; color: var(--vscode-descriptionForeground); display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
        .account-list { display: flex; flex-direction: column; gap: 8px; max-height: 400px; overflow-y: auto; }
        .account-card { padding: 10px 12px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: var(--fey-radius-sm); transition: background 0.15s, border-color 0.15s; }
        .account-card:hover { background: rgba(255,255,255,0.06); border-color: rgba(255,255,255,0.1); }
        .account-card.active-card { border-color: rgba(29,233,182,0.3); background: rgba(29,233,182,0.04); }
        .account-card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
        .account-card-info { flex: 1; min-width: 0; }
        .account-card-label { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .account-card-email { font-size: 10px; color: var(--vscode-descriptionForeground); margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .account-card-meta { font-size: 9px; color: var(--vscode-descriptionForeground); margin-top: 2px; opacity: 0.7; }
        .account-card-actions { display: flex; gap: 4px; margin-top: 6px; flex-wrap: wrap; }
        .account-card-actions button { padding: 3px 10px; font-size: 10px; }
        .empty-tip { text-align: center; color: var(--vscode-descriptionForeground); font-size: 11px; padding: 16px 8px; opacity: 0.6; }
        .toolbar { display: flex; gap: 6px; flex-wrap: wrap; }
        .toolbar button { flex: 1; min-width: 0; text-align: center; }
        .form-group { margin-bottom: 8px; }
        .form-label { font-size: 11px; color: var(--vscode-descriptionForeground); margin-bottom: 3px; display: block; }
        .form-input { width: 100%; padding: 6px 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); color: var(--vscode-input-foreground); border-radius: var(--fey-radius-sm); font-size: 11px; font-family: monospace; transition: border-color 0.2s, box-shadow 0.2s; }
        .form-input:focus { outline: none; border-color: rgba(29,233,182,0.5); box-shadow: 0 0 0 2px rgba(29,233,182,0.15); }
        .form-row { display: flex; gap: 8px; }
        .form-row .form-group { flex: 1; }
        .form-select { width: 100%; padding: 6px 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: var(--vscode-input-foreground); border-radius: var(--fey-radius-sm); font-size: 11px; font-family: inherit; }
        .form-select:focus { outline: none; border-color: rgba(29,233,182,0.5); }
        .form-actions { display: flex; gap: 8px; margin-top: 10px; }
        .form-actions button { flex: 1; }
        .section-toggle { cursor: pointer; user-select: none; }
        .section-toggle:hover .section-title { color: var(--vscode-foreground); }
        .section-arrow { font-size: 10px; color: var(--vscode-descriptionForeground); transition: transform 0.2s; margin-right: 6px; }
        .section-arrow.codicon { font-size: 12px; }
        .section-arrow.collapsed { transform: rotate(-90deg); }
        .section-body { max-height: 2000px; overflow: hidden; transition: max-height 0.3s ease-out, opacity 0.3s ease-out; opacity: 1; }
        .section-body.collapsed { max-height: 0; opacity: 0; }
        .toast-container { position: fixed; top: 12px; right: 12px; z-index: 9999; display: flex; flex-direction: column; gap: 8px; }
        .toast { padding: 10px 16px; border-radius: var(--fey-radius-full); font-size: 12px; animation: toastIn 0.3s ease, toastOut 0.3s ease 2.7s forwards; backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); border: 1px solid transparent; }
        .toast.success { background: linear-gradient(180deg, rgba(29,233,182,0.2), rgba(29,233,182,0.15)); color: var(--fey-mint); border-top-color: rgba(29,233,182,0.3); }
        .toast.error { background: linear-gradient(180deg, rgba(239,68,68,0.2), rgba(239,68,68,0.15)); color: var(--fey-red); border-top-color: rgba(239,68,68,0.3); }
        .toast.warning { background: linear-gradient(180deg, rgba(245,158,11,0.2), rgba(245,158,11,0.15)); color: var(--fey-amber); border-top-color: rgba(245,158,11,0.3); }
        @keyframes toastIn { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes toastOut { from { opacity: 1; } to { opacity: 0; } }
        .loading { display: inline-block; width: 12px; height: 12px; border: 2px solid var(--fey-mint); border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .hidden { display: none !important; }
        .count-badge { background: linear-gradient(135deg, rgba(29,233,182,0.2), rgba(167,255,235,0.1)); color: var(--fey-mint); padding: 2px 8px; border-radius: var(--fey-radius-full); font-size: 11px; border: 1px solid rgba(29,233,182,0.3); }
        /* Activation */
        .activation-section { border-color: rgba(255,255,255,0.1); }
        .activation-badge { padding: 3px 12px; border-radius: var(--fey-radius-full); font-size: 11px; font-weight: 600; }
        .activation-badge.active { background: linear-gradient(135deg, rgba(29,233,182,0.2), rgba(167,255,235,0.1)); color: var(--fey-mint); border: 1px solid rgba(29,233,182,0.3); }
        .activation-badge.inactive { background: rgba(239,68,68,0.15); color: #ef4444; border: 1px solid rgba(239,68,68,0.3); }
        .activation-badge.test { background: rgba(245,158,11,0.15); color: var(--fey-amber); border: 1px solid rgba(245,158,11,0.3); }
        .refresh-btn.small { padding: 4px 10px; font-size: 11px; }
        .activation-info { font-size: 13px; margin-bottom: 10px; color: var(--vscode-foreground); }
        .activation-btn-row { display: flex; gap: 8px; margin-bottom: 10px; }
        .activation-btn { flex: 1; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.1); border-radius: var(--fey-radius-full); font-size: 11px; font-weight: 600; cursor: pointer; transition: all 0.25s; background: rgba(255,255,255,0.06); color: var(--vscode-foreground); }
        .activation-btn:hover { background: rgba(255,255,255,0.12); border-color: rgba(255,255,255,0.2); }
        .activation-btn.buy { background: rgba(245,158,11,0.12); color: var(--fey-amber); border-color: rgba(245,158,11,0.3); }
        .activation-btn.buy:hover { background: rgba(245,158,11,0.2); border-color: rgba(245,158,11,0.4); }
        .activation-btn.use { background: rgba(29,233,182,0.12); color: var(--fey-mint); border-color: rgba(29,233,182,0.3); }
        .activation-btn.use:hover { background: rgba(29,233,182,0.2); border-color: rgba(29,233,182,0.4); }
        .activation-btn.unbind { background: rgba(239,68,68,0.12); color: #f87171; border-color: rgba(239,68,68,0.3); }
        .activation-btn.unbind:hover { background: rgba(239,68,68,0.2); border-color: rgba(239,68,68,0.4); }
        .activation-input-area { display: flex; gap: 8px; margin-bottom: 10px; }
        .activation-input-area.hidden { display: none; }
        .activation-input { flex: 1; padding: 8px 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: var(--vscode-input-foreground); border-radius: var(--fey-radius-sm); font-size: 12px; font-family: monospace; text-transform: uppercase; transition: border-color 0.2s, box-shadow 0.2s; }
        .activation-input:focus { outline: none; border-color: rgba(29,233,182,0.5); box-shadow: 0 0 0 2px rgba(29,233,182,0.15); }
        .activation-submit { padding: 6px 14px; background: rgba(29,233,182,0.12); color: var(--fey-mint); border: 1px solid rgba(29,233,182,0.3); border-radius: var(--fey-radius-full); font-size: 11px; font-weight: 600; cursor: pointer; transition: all 0.25s; }
        .activation-submit:hover { background: rgba(29,233,182,0.2); border-color: rgba(29,233,182,0.4); }
        .activation-server-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding: 8px 10px; background: rgba(255,255,255,0.03); border-radius: var(--fey-radius-sm); border: 1px solid rgba(255,255,255,0.06); }
        .activation-msg { font-size: 11px; padding: 6px; border-radius: 4px; display: none; margin-top: 8px; }
        .activation-msg.success { display: block; background: rgba(29,233,182,0.1); color: var(--fey-mint); border: 1px solid rgba(29,233,182,0.2); border-radius: var(--fey-radius-sm); }
        .activation-msg.error { display: block; background: rgba(239,68,68,0.1); color: #ef4444; border: 1px solid rgba(239,68,68,0.2); border-radius: var(--fey-radius-sm); }
        .backend-status { font-size: 11px; padding: 2px 8px; border-radius: var(--fey-radius-full); }
        .backend-status.connected { background: rgba(29,233,182,0.15); color: var(--fey-mint); border: 1px solid rgba(29,233,182,0.3); }
        .backend-status.disconnected { background: rgba(239,68,68,0.15); color: #ef4444; border: 1px solid rgba(239,68,68,0.3); }
        .backend-status.checking { background: rgba(255,255,255,0.08); color: var(--vscode-descriptionForeground); border: 1px solid rgba(255,255,255,0.1); }
        .setting-label { font-size: 12px; color: var(--vscode-descriptionForeground); }
        #lockedContent { padding: 20px 0; }
        #lockedContent .section { background: var(--fey-glass-bg); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid rgba(255,255,255,0.08); border-top-color: var(--fey-glass-border-top); }
        .locked-icon { width: 52px; height: 52px; margin: 0 auto 10px; border-radius: 9999px; display: flex; align-items: center; justify-content: center; color: var(--vscode-descriptionForeground); border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.05); }
        .locked-icon .codicon { font-size: 24px; }
        .section-header.clickable { cursor: pointer; user-select: none; }
        .section-content { padding-top: 8px; max-height: 2000px; overflow: hidden; transition: max-height 0.3s ease-out, opacity 0.3s ease-out, padding-top 0.3s ease-out; opacity: 1; }
        .section-content.collapsed { max-height: 0; opacity: 0; padding-top: 0; }
    </style>
</head>
<body>
    <div id="app">
        <!-- 激活状态 -->
        <div class="section activation-section">
            <div class="section-header clickable" onclick="toggleActivationSection()">
                <div class="section-header-left">
                    <span class="section-title">激活状态</span>
                    <span id="activationBadge" class="activation-badge inactive">未激活</span>
                </div>
                <div class="section-header-right">
                    <button class="refresh-btn small" onclick="event.stopPropagation();refreshActivation()">刷新</button>
                    <span id="activationArrow" class="section-arrow collapsed codicon codicon-chevron-down"></span>
                </div>
            </div>
            <div id="activationSection" class="section-content collapsed">
                <div class="activation-info" id="activationInfo">未激活</div>
                <div class="activation-server-row">
                    <span class="setting-label">激活服务器</span>
                    <div style="display:flex;align-items:center;gap:8px;">
                        <span id="backendStatus" class="backend-status checking">检测中...</span>
                        <button class="refresh-btn small" onclick="checkBackend()">刷新</button>
                    </div>
                </div>
                <div class="activation-btn-row">
                    <button class="activation-btn buy" onclick="openBuyLink()">购买激活码</button>
                    <button class="activation-btn use" onclick="toggleActivationInput()">使用激活码</button>
                    <button class="activation-btn unbind" id="deactivateBtn" onclick="deactivateCode()" style="display:none">解绑</button>
                </div>
                <div id="activationInputArea" class="activation-input-area hidden">
                    <input type="text" id="activationCode" placeholder="输入激活码" class="activation-input">
                    <button class="activation-submit" onclick="activateCode()">激活</button>
                </div>
                <div id="activationMsg" class="activation-msg"></div>
            </div>
        </div>

        <!-- 主要内容 -->
        <div id="mainContent">
            <div class="section">
                <div class="section-title">当前账号</div>
                <div id="currentAccount"><div class="current-account-empty">未获取账号，点击下方换号</div></div>
            </div>
            <div class="section">
                <div class="toolbar">
                    <button class="primary" onclick="replaceAccount()">换号（从服务器获取）</button>
                    <button onclick="checkCurrent()">检查封禁/信息</button>
                    <button class="amber" onclick="refreshCurrent()">刷新当前Token</button>
                </div>
            </div>
        </div>

        <!-- 锁定内容 -->
        <div id="lockedContent" class="hidden">
            <div class="section" style="text-align:center;padding:24px;">
                <div class="locked-icon" aria-hidden="true"><span class="codicon codicon-lock"></span></div>
                <div style="font-size:16px;font-weight:600;color:var(--vscode-errorForeground);margin-bottom:6px;">功能已锁定</div>
                <div style="font-size:12px;color:var(--vscode-descriptionForeground);">请先输入激活码解锁</div>
            </div>
        </div>
    </div>

    <div id="toastContainer" class="toast-container"></div>
    <script>window.__buyUrl = "${buyUrl}";</script>
    <script src="${scriptUri}"></script>
</body>
</html>`;
    }
}
