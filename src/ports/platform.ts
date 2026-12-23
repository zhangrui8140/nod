import type { PlatformLoginResponse, PlatformSyncResponse } from '../shared/platform-contracts.ts';

export interface PlatformDirectoryClient {
  login(input: {
    platformUrl: string;
    email: string;
    password: string;
  }): Promise<PlatformLoginResponse>;
  fetchSubscriptions(input: { platformUrl: string; token: string }): Promise<PlatformSyncResponse>;
  logout(input: { platformUrl: string; token: string }): Promise<void>;
}
