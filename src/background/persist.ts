import { state } from "./state";

export const persistState = (): void => {
  chrome.storage.session.set({
    isRecording: state.isRecording,
    captures: state.captures,
    startTime: state.startTime,
  });
};

let lastPersistCount = 0;

export const maybePersist = (): void => {
  if (state.captures.length - lastPersistCount >= 20) {
    lastPersistCount = state.captures.length;
    persistState();
  }
};
