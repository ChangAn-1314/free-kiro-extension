// Mock vscode module for unit tests

const globalStateStore: Record<string, any> = {};

export const env = { language: 'zh-CN' };

export const window = {
    showInformationMessage: jest.fn(),
    showErrorMessage: jest.fn(),
    showOpenDialog: jest.fn(),
    registerWebviewViewProvider: jest.fn()
};

export const workspace = {
    getConfiguration: jest.fn(() => ({
        get: jest.fn((key: string, defaultValue?: any) => defaultValue)
    })),
    fs: { readFile: jest.fn() }
};

export const commands = {
    registerCommand: jest.fn(),
    executeCommand: jest.fn()
};

export const Uri = {
    joinPath: jest.fn((...args: any[]) => ({ fsPath: args.join('/') }))
};

export class ExtensionContext {
    globalState = {
        get: jest.fn((key: string) => globalStateStore[key]),
        update: jest.fn((key: string, value: any) => { globalStateStore[key] = value; })
    };
    subscriptions: any[] = [];
    extensionUri = { fsPath: '/mock/extension' };
}

export function createMockContext(): ExtensionContext {
    return new ExtensionContext();
}
