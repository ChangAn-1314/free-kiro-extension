// @ts-nocheck
// Kiro Switcher - Webview Frontend Logic (Pure JS, no framework)

const vscode = acquireVsCodeApi();

// ==================== i18n ====================
const translations_zhCN = {
    currentAccount: '当前账号',
    noAccount: '未选择账号',
    accountList: '账号列表',
    emptyTip: '暂无账号，点击「从会话导入」或展开下方「添加账号」',
    importSession: '从会话导入',
    verifyAll: '全部验证',
    refreshAll: '刷新Token',
    export: '导出',
    manualAdd: '手动添加',
    labelName: '标签名称',
    labelPlaceholder: '给账号取个名字',
    accessToken: 'Access Token *',
    refreshToken: 'Refresh Token *',
    clientId: 'Client ID',
    clientSecret: 'Client Secret',
    idcHint: 'IdC 登录填写',
    authMethod: '登录方式',
    provider: 'Provider',
    add: '添加',
    importJson: '从 JSON 导入',
    switchBtn: '切换',
    verifyBtn: '验证',
    refreshBtn: '刷新',
    deleteBtn: '删除',
    active: '正常',
    expired: '过期',
    banned: '封禁',
    unknown: '未知',
    current: '当前',
    lastChecked: '上次检查',
    authMethodIdC: 'IdC',
    authMethodSocial: 'Social',
    switchSuccess: '切换成功，请重启 Kiro IDE',
    switchFailed: '切换失败',
    addSuccess: '添加成功',
    addFailed: '添加失败',
    deleteSuccess: '删除成功',
    importSuccess: '导入成功',
    importFailed: '导入失败',
    exportDone: '已复制到剪贴板',
    verifying: '验证中...',
    refreshing: '刷新中...',
    verifyAllDone: '验证完成',
    refreshAllDone: '刷新完成',
    confirmDelete: '确定删除该账号？'
};

const translations_enUS = {
    currentAccount: 'Current Account',
    noAccount: 'No account selected',
    accountList: 'Accounts',
    emptyTip: 'No accounts yet. Click "Import Session" or expand "Manual Add"',
    importSession: 'Import Session',
    verifyAll: 'Verify All',
    refreshAll: 'Refresh All',
    export: 'Export',
    manualAdd: 'Manual Add',
    labelName: 'Label',
    labelPlaceholder: 'Give it a name',
    accessToken: 'Access Token *',
    refreshToken: 'Refresh Token *',
    clientId: 'Client ID',
    clientSecret: 'Client Secret',
    idcHint: 'For IdC login',
    authMethod: 'Auth Method',
    provider: 'Provider',
    add: 'Add',
    importJson: 'Import JSON',
    switchBtn: 'Switch',
    verifyBtn: 'Verify',
    refreshBtn: 'Refresh',
    deleteBtn: 'Delete',
    active: 'Active',
    expired: 'Expired',
    banned: 'Banned',
    unknown: 'Unknown',
    current: 'Current',
    lastChecked: 'Last checked',
    authMethodIdC: 'IdC',
    authMethodSocial: 'Social',
    switchSuccess: 'Switched! Restart Kiro IDE',
    switchFailed: 'Switch failed',
    addSuccess: 'Added',
    addFailed: 'Add failed',
    deleteSuccess: 'Deleted',
    importSuccess: 'Imported',
    importFailed: 'Import failed',
    exportDone: 'Copied to clipboard',
    verifying: 'Verifying...',
    refreshing: 'Refreshing...',
    verifyAllDone: 'Verification complete',
    refreshAllDone: 'Refresh complete',
    confirmDelete: 'Delete this account?'
};

let isZh = true;
let t = translations_zhCN;

function detectLanguage() {
    const lang = document.documentElement.lang || navigator.language || 'zh-CN';
    isZh = lang.startsWith('zh');
    t = isZh ? translations_zhCN : translations_enUS;
}

// ==================== State ====================
let accounts = [];
let activeAccountId = null;

// ==================== VSCode Message Handler ====================
window.addEventListener('message', (event) => {
    const message = event.data;
    switch (message.command) {
        case 'accountsUpdate':
            accounts = message.accounts || [];
            activeAccountId = message.activeId || null;
            renderCurrentAccount();
            renderAccountList();
            break;
        case 'switchResult':
            if (message.success) {
                showToast(t.switchSuccess, 'success');
            } else {
                showToast(message.error || t.switchFailed, 'error');
            }
            break;
        case 'addResult':
            if (message.success) {
                showToast(t.addSuccess, 'success');
                clearAddForm();
            } else {
                showToast(message.error || t.addFailed, 'error');
            }
            break;
        case 'removeResult':
            if (message.success) {
                showToast(t.deleteSuccess, 'success');
            }
            break;
        case 'verifyStart':
            setCardLoading(message.id, true);
            break;
        case 'verifyResult':
            setCardLoading(message.id, false);
            break;
        case 'verifyAllStart':
            showToast(t.verifying, 'warning');
            break;
        case 'verifyAllResult':
            showToast(`${t.verifyAllDone}: ${message.active} ${t.active}, ${message.expired} ${t.expired}, ${message.banned} ${t.banned}`, 'success');
            break;
        case 'refreshResult':
            if (message.success) {
                showToast('Token refreshed', 'success');
            } else {
                showToast(message.error || 'Refresh failed', 'error');
            }
            break;
        case 'refreshAllStart':
            showToast(t.refreshing, 'warning');
            break;
        case 'refreshAllResult':
            showToast(`${t.refreshAllDone}: ${message.success}/${message.total}`, 'success');
            break;
        case 'importResult':
            if (message.success) {
                const count = message.imported !== undefined ? ` (${message.imported})` : '';
                showToast(`${t.importSuccess}${count}`, 'success');
            } else {
                showToast(message.error || t.importFailed, 'error');
            }
            break;
        case 'exportDone':
            showToast(t.exportDone, 'success');
            break;
        case 'ideLanguage':
            isZh = (message.language || '').startsWith('zh');
            t = isZh ? translations_zhCN : translations_enUS;
            break;
    }
});

// ==================== Render Functions ====================

function renderCurrentAccount() {
    const el = document.getElementById('currentAccount');
    if (!el) return;

    const active = accounts.find(a => a.id === activeAccountId);
    if (!active) {
        el.innerHTML = `<div class="current-account-empty">${t.noAccount}</div>`;
        return;
    }

    const statusBadge = getStatusBadgeHtml(active.status);
    el.innerHTML = `
        <div class="current-account">
            <div class="current-account-info">
                <div class="current-account-label">${escapeHtml(active.label)}</div>
                <div class="current-account-email">${escapeHtml(active.email || active.provider || '')}</div>
            </div>
            <span class="badge current">${t.current}</span>
            ${statusBadge}
        </div>
    `;
}

function renderAccountList() {
    const listEl = document.getElementById('accountList');
    const countEl = document.getElementById('accountCount');
    if (!listEl) return;

    if (countEl) countEl.textContent = String(accounts.length);

    if (accounts.length === 0) {
        listEl.innerHTML = `<div class="empty-tip">${t.emptyTip}</div>`;
        return;
    }

    listEl.innerHTML = accounts.map(a => {
        const isActive = a.id === activeAccountId;
        const statusBadge = getStatusBadgeHtml(a.status);
        const lastChecked = a.lastChecked ? formatTime(a.lastChecked) : '';
        const meta = [
            a.authMethod === 'social' ? t.authMethodSocial : t.authMethodIdC,
            a.provider,
            lastChecked ? `${t.lastChecked}: ${lastChecked}` : ''
        ].filter(Boolean).join(' · ');

        return `
            <div class="account-card ${isActive ? 'active-card' : ''}" id="card-${a.id}">
                <div class="account-card-header">
                    <div class="account-card-info">
                        <div class="account-card-label">${escapeHtml(a.label)}</div>
                        <div class="account-card-email">${escapeHtml(a.email || '')}</div>
                    </div>
                    ${isActive ? `<span class="badge current">${t.current}</span>` : ''}
                    ${statusBadge}
                </div>
                <div class="account-card-meta">${escapeHtml(meta)}</div>
                <div class="account-card-actions">
                    ${!isActive ? `<button class="primary" onclick="switchAccount('${a.id}')">${t.switchBtn}</button>` : ''}
                    <button onclick="verifyAccount('${a.id}')">${t.verifyBtn}</button>
                    <button class="amber" onclick="refreshToken('${a.id}')">${t.refreshBtn}</button>
                    <button class="danger" onclick="removeAccount('${a.id}')">${t.deleteBtn}</button>
                </div>
            </div>
        `;
    }).join('');
}

function getStatusBadgeHtml(status) {
    const labels = { active: t.active, expired: t.expired, banned: t.banned, unknown: t.unknown };
    const label = labels[status] || labels.unknown;
    return `<span class="badge ${status || 'unknown'}">${label}</span>`;
}

function setCardLoading(id, loading) {
    const card = document.getElementById(`card-${id}`);
    if (!card) return;
    const actions = card.querySelector('.account-card-actions');
    if (actions) {
        if (loading) {
            actions.dataset.originalHtml = actions.innerHTML;
            actions.innerHTML = '<span class="loading"></span>';
        } else if (actions.dataset.originalHtml) {
            actions.innerHTML = actions.dataset.originalHtml;
            delete actions.dataset.originalHtml;
        }
    }
}

// ==================== Actions ====================

function switchAccount(id) {
    vscode.postMessage({ command: 'switchAccount', id });
}

function verifyAccount(id) {
    vscode.postMessage({ command: 'verifyAccount', id });
}

function refreshToken(id) {
    vscode.postMessage({ command: 'refreshToken', id });
}

function removeAccount(id) {
    if (confirm(t.confirmDelete)) {
        vscode.postMessage({ command: 'removeAccount', id });
    }
}

function addAccount() {
    const accessToken = document.getElementById('addAccessToken')?.value?.trim();
    const refreshToken = document.getElementById('addRefreshToken')?.value?.trim();
    if (!accessToken || !refreshToken) {
        showToast('Access Token 和 Refresh Token 必填', 'error');
        return;
    }

    vscode.postMessage({
        command: 'addAccount',
        data: {
            label: document.getElementById('addLabel')?.value?.trim() || '',
            accessToken,
            refreshToken,
            clientId: document.getElementById('addClientId')?.value?.trim() || undefined,
            clientSecret: document.getElementById('addClientSecret')?.value?.trim() || undefined,
            authMethod: document.getElementById('addAuthMethod')?.value || 'IdC',
            provider: document.getElementById('addProvider')?.value || 'BuilderId'
        }
    });
}

function clearAddForm() {
    ['addLabel', 'addAccessToken', 'addRefreshToken', 'addClientId', 'addClientSecret'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
}

function importFromSession() {
    vscode.postMessage({ command: 'importFromSession' });
}

function importFromJson() {
    vscode.postMessage({ command: 'importFromJson' });
}

function verifyAll() {
    vscode.postMessage({ command: 'verifyAll' });
}

function refreshAll() {
    vscode.postMessage({ command: 'refreshAll' });
}

function exportAccounts() {
    vscode.postMessage({ command: 'exportAccounts' });
}

// ==================== Section Toggle ====================

function toggleSection(name) {
    const body = document.getElementById(`${name}Body`);
    const arrow = document.getElementById(`${name}Arrow`);
    if (!body || !arrow) return;

    const isCollapsed = body.classList.contains('collapsed');
    if (isCollapsed) {
        body.classList.remove('collapsed');
        arrow.classList.remove('collapsed');
    } else {
        body.classList.add('collapsed');
        arrow.classList.add('collapsed');
    }
}

// ==================== Toast ====================

function showToast(message, type) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type || 'success'}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 3200);
}

// ==================== Helpers ====================

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatTime(timestamp) {
    const d = new Date(timestamp);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ==================== Init ====================

(function init() {
    detectLanguage();
    vscode.postMessage({ command: 'getIdeLanguage' });
    vscode.postMessage({ command: 'getAccounts' });
})();
