export interface AgentConfig {
    agentId: string;
    agentName: string;
    buyUrl: string;
    qqGroup: string;
}

export const AGENT_CONFIG: AgentConfig = {
    agentId: 'default',
    agentName: 'kiro-switcher',
    buyUrl: 'https://admin.keyss.top',
    qqGroup: ''
};
