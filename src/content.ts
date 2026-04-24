import { emit } from "./isolated-world/emit";
import { firstPartyHost } from "./isolated-world/firstParty";
import { initBridge } from "./isolated-world/bridge";
import { initObserver } from "./isolated-world/observer";

initBridge();
initObserver();

emit("SETUP", {
  message: "TrackerAudit content bridge initialized",
  first_party_host: firstPartyHost,
});
