import { mirroringActiveNsec } from "./pushNsecMirror.web";
import { strictBrowserSecretStore } from "./secrets.web";

export const deviceSecretStore = mirroringActiveNsec(strictBrowserSecretStore);
