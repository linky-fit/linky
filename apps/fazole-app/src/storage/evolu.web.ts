import { createEvoluDeps, createRun } from "@evolu/web";
import { linkyScopes } from "@linky-fit/linksync";
import { openLinkyDatabase } from "@linky-fit/linksync/evolu";
import type { AppConfig } from "../config";
import type { Account } from "../model";
import { localStorageKv, reloadApp } from "../platform/browser";

export const openBrowserStore = (a: Account, c: AppConfig) =>
  openLinkyDatabase(createRun(createEvoluDeps()), {
    mnemonic: a.appMnemonic,
    kv: localStorageKv,
    envDefaults: c.evoluRelayDefaults,
    recommended: c.recommendedEvoluRelays,
    scopes: linkyScopes,
    hasStoredAccount: false,
    onDatabaseDeleted: reloadApp,
  });
