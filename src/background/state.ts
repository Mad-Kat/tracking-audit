export interface Diag {
  networkCaptures: number;
  cookieEvents: number;
  contentEvents: number;
}

export interface CaptureRecord {
  [key: string]: unknown;
}

export const state = {
  captures: [] as CaptureRecord[],
  isRecording: false,
  startTime: null as string | null,
  diag: {
    networkCaptures: 0,
    cookieEvents: 0,
    contentEvents: 0,
  } as Diag,

  // True once any webRequest event has fired in this SW lifetime.
  // Distinguishes "listeners not wired" from "no matching traffic yet".
  webRequestHasFired: false,
  hasAllUrlsPermission: null as boolean | null,

  // Pending request data keyed by requestId — merges body, headers, status.
  pendingRequests: new Map<string, CaptureRecord>(),
};

export const resetDiag = (): void => {
  state.diag = { networkCaptures: 0, cookieEvents: 0, contentEvents: 0 };
};
