import { mirroringActiveNsec } from "./pushNsecMirror.web";
import { browserSecretStore } from "./secrets.web";

export const deviceSecretStore = mirroringActiveNsec(browserSecretStore);
