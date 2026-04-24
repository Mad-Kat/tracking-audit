import { tapDocumentCookie } from "./main-world/cookies";
import { tapDataLayer } from "./main-world/dataLayer";
import { tapFetch } from "./main-world/fetch";
import { tapGtagConsent } from "./main-world/gtagConsent";
import { tapStorage } from "./main-world/localStorage";
import { tapPrivacySandbox } from "./main-world/privacySandbox";
import { emit } from "./main-world/utils";

tapDocumentCookie();
tapStorage();
tapFetch();
tapDataLayer();
tapPrivacySandbox();
tapGtagConsent();

emit("PAGE_HOOKS_READY", { page: location.href });
