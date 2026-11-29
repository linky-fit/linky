import { useAtomValue } from "@linky-fit/linkstr-react";
import { lnAddressPayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { Redirect } from "expo-router";
import { NotBuilt } from "../../src/navigation/NotBuilt";
import { routePath, upOf } from "../../src/navigation/routes";

export default function LnAddressPayScreen() {
  if (useAtomValue(lnAddressPayTargetAtom) === null)
    return (
      <Redirect
        href={routePath(upOf({ kind: "lnAddressPay" }) ?? { kind: "wallet" })}
      />
    );
  return <NotBuilt kind="lnAddressPay" />;
}
