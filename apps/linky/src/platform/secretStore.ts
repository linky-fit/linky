import { mirroringActiveNsec } from "./pushNsecMirror";
import { strictBrowserSecretStore } from "./secrets.web";

export const deviceSecretStore = mirroringActiveNsec(strictBrowserSecretStore);
