export interface InterestGroup {
  name: string;
  owner: string;
  biddingLogicUrl?: string;
  ads?: unknown[];
}
export interface AuctionConfig {
  seller: string;
  interestGroupBuyers?: string[];
  decisionLogicUrl?: string;
}

declare global {
  interface AttributionReportingInit {
    eventSourceEligible: boolean;
    triggerEligible: boolean;
  }

  interface RequestInit {
    attributionReporting?: AttributionReportingInit;
  }

  interface Window {
    dataLayer: Record<string, unknown>[];
    gtag?: (...args: unknown[]) => void;
  }
  interface Document {
    browsingTopics?: () => Promise<unknown[]>;
  }
  interface Navigator {
    joinAdInterestGroup?: (group: InterestGroup, duration: number) => Promise<void>;
    leaveAdInterestGroup?: (group: Partial<InterestGroup>) => Promise<void>;
    runAdAuction?: (config: AuctionConfig) => Promise<string | null>;
  }
}
