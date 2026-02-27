export declare const env: {
    language: string;
};
export declare const window: {
    showInformationMessage: jest.Mock<any, any, any>;
    showErrorMessage: jest.Mock<any, any, any>;
    showOpenDialog: jest.Mock<any, any, any>;
    registerWebviewViewProvider: jest.Mock<any, any, any>;
};
export declare const workspace: {
    getConfiguration: jest.Mock<{
        get: jest.Mock<any, [key: string, defaultValue?: any], any>;
    }, [], any>;
    fs: {
        readFile: jest.Mock<any, any, any>;
    };
};
export declare const commands: {
    registerCommand: jest.Mock<any, any, any>;
    executeCommand: jest.Mock<any, any, any>;
};
export declare const Uri: {
    joinPath: jest.Mock<{
        fsPath: string;
    }, any[], any>;
};
export declare class ExtensionContext {
    globalState: {
        get: jest.Mock<any, [key: string], any>;
        update: jest.Mock<void, [key: string, value: any], any>;
    };
    subscriptions: any[];
    extensionUri: {
        fsPath: string;
    };
}
export declare function createMockContext(): ExtensionContext;
//# sourceMappingURL=vscode.d.ts.map