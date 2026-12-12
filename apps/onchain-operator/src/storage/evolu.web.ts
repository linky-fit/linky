import { createEvoluDeps, createRun } from "@evolu/web";
import { linkyScopes, type LinkyStore } from "@linky-fit/linksync";
import { openLinkyDatabase } from "@linky-fit/linksync/evolu";
import type { AppConfig } from "../config";
import { localStorageKv, reloadApp } from "../platform/browser";
import type { Account } from "../services";

export const openBrowserStore = (
  account: Account,
  config: AppConfig,
): Promise<LinkyStore> =>
  openLinkyDatabase(createRun(createEvoluDeps()), {
    mnemonic: account.appMnemonic,
    kv: localStorageKv,
    envDefaults: config.evoluRelayDefaults,
    recommended: config.recommendedEvoluRelays,
    scopes: linkyScopes,
    hasStoredAccount: false,
    onDatabaseDeleted: reloadApp,
  });
