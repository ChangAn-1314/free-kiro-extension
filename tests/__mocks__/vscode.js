"use strict";
// Mock vscode module for unit tests
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExtensionContext = exports.Uri = exports.commands = exports.workspace = exports.window = exports.env = void 0;
exports.createMockContext = createMockContext;
const globalStateStore = {};
exports.env = { language: 'zh-CN' };
exports.window = {
    showInformationMessage: jest.fn(),
    showErrorMessage: jest.fn(),
    showOpenDialog: jest.fn(),
    registerWebviewViewProvider: jest.fn()
};
exports.workspace = {
    getConfiguration: jest.fn(() => ({
        get: jest.fn((key, defaultValue) => defaultValue)
    })),
    fs: { readFile: jest.fn() }
};
exports.commands = {
    registerCommand: jest.fn(),
    executeCommand: jest.fn()
};
exports.Uri = {
    joinPath: jest.fn((...args) => ({ fsPath: args.join('/') }))
};
class ExtensionContext {
    constructor() {
        this.globalState = {
            get: jest.fn((key) => globalStateStore[key]),
            update: jest.fn((key, value) => { globalStateStore[key] = value; })
        };
        this.subscriptions = [];
        this.extensionUri = { fsPath: '/mock/extension' };
    }
}
exports.ExtensionContext = ExtensionContext;
function createMockContext() {
    return new ExtensionContext();
}
//# sourceMappingURL=vscode.js.map