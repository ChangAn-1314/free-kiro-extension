/** Kiro WebPortal API base URL */
export const KIRO_API_BASE = 'https://app.kiro.dev/service/KiroWebPortalService/operation';

/** Social login (Github/Google) token refresh endpoint */
export const KIRO_AUTH_ENDPOINT = 'https://prod.us-east-1.auth.desktop.kiro.dev';

/** AWS SSO start URL used by Kiro */
export const SSO_START_URL = 'https://view.awsapps.com/start';

/** Default AWS region */
export const DEFAULT_REGION = 'us-east-1';

/** OIDC scopes required by Kiro */
export const KIRO_SCOPES = [
    'codewhisperer:completions',
    'codewhisperer:analysis',
    'codewhisperer:conversations',
    'codewhisperer:transformations',
    'codewhisperer:taskassist'
];

/** Token file name in SSO cache */
export const TOKEN_FILE_NAME = 'kiro-auth-token.json';

/** Extension log prefix */
export const LOG_PREFIX = '[Kiro Switcher]';

/** globalState storage key */
export const STORAGE_KEY = 'kiro-switcher.accounts';
