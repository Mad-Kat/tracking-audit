import type { AuctionConfig, InterestGroup } from "./global";
import { callerFrames, emit } from "./utils";

const wrapAsync = (
  obj: Record<string, unknown>,
  key: string,
  fn: (orig: Function) => Function,
): void => {
  try {
    if (typeof obj[key] !== "function") return;
    obj[key] = fn((obj[key] as Function).bind(obj));
  } catch {}
};

export const tapPrivacySandbox = (): void => {
  wrapAsync(
    document as unknown as Record<string, unknown>,
    "browsingTopics",
    (orig) =>
      async (...args: []) => {
        const result = await orig(...args);
        emit("PRIVACY_SANDBOX_TOPICS", { topics: result, caller: callerFrames() });
        return result;
      },
  );

  wrapAsync(
    navigator as unknown as Record<string, unknown>,
    "joinAdInterestGroup",
    (orig) => async (group: InterestGroup, duration: number) => {
      emit("PRIVACY_SANDBOX_INTEREST_GROUP", {
        action: "join",
        name: group?.name,
        owner: group?.owner,
        biddingLogicUrl: group?.biddingLogicUrl,
        ads_count: group?.ads?.length ?? 0,
        duration,
      });
      return orig(group, duration);
    },
  );

  wrapAsync(
    navigator as unknown as Record<string, unknown>,
    "leaveAdInterestGroup",
    (orig) => async (group: Partial<InterestGroup>) => {
      emit("PRIVACY_SANDBOX_INTEREST_GROUP", {
        action: "leave",
        name: group?.name,
        owner: group?.owner,
      });
      return orig(group);
    },
  );

  wrapAsync(
    navigator as unknown as Record<string, unknown>,
    "runAdAuction",
    (orig) => async (config: AuctionConfig) => {
      emit("PRIVACY_SANDBOX_AD_AUCTION", {
        seller: config?.seller,
        interestGroupBuyers: config?.interestGroupBuyers,
        decisionLogicUrl: config?.decisionLogicUrl,
      });
      return orig(config);
    },
  );
};
