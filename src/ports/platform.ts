import type {
  PlatformHeartbeatResponse,
  PlatformInboxFeedResponse,
  PlatformLoginResponse,
  PlatformOutcomesResponse,
  PlatformStoreFeedResponse,
  PlatformSyncResponse,
} from '../shared/platform-contracts.ts';

export interface PlatformDirectoryClient {
  login(input: {
    platformUrl: string;
    email: string;
    password: string;
  }): Promise<PlatformLoginResponse>;
  redeem(input: {
    platformUrl: string;
    code: string;
    email: string;
    password: string;
    name: string;
    tenantName?: string;
  }): Promise<PlatformLoginResponse>;
  fetchSubscriptions(input: { platformUrl: string; token: string }): Promise<PlatformSyncResponse>;
  fetchStore?(input: { platformUrl: string; token: string }): Promise<PlatformStoreFeedResponse>;
  subscribeAssistant?(input: {
    platformUrl: string;
    token: string;
    assistantId: string;
  }): Promise<PlatformSyncResponse>;
  unsubscribeAssistant?(input: {
    platformUrl: string;
    token: string;
    subscriptionId: string;
  }): Promise<PlatformSyncResponse>;
  heartbeat(input: { platformUrl: string; token: string }): Promise<PlatformHeartbeatResponse>;
  fetchInbox?(input: { platformUrl: string; token: string }): Promise<PlatformInboxFeedResponse>;
  ackInbox?(input: { platformUrl: string; token: string; itemIds: string[] }): Promise<void>;
  fetchOutcomes?(input: { platformUrl: string; token: string }): Promise<PlatformOutcomesResponse>;
  logout(input: { platformUrl: string; token: string }): Promise<void>;
}
