import type { ProfileMetadata } from "@linky-fit/linkstr";
import type { ContactRowLike } from "../types/appTypes";
import { getContactName } from "../utils/contactName";
import { getBestNostrName } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { trimString } from "../utils/validation";
export const getContactPublicProfile = (
  npub: string | null | undefined,
  metadata: ProfileMetadata | null | undefined,
) =>
  !normalizeNpubIdentifier(npub ?? "") || !metadata
    ? { lnAddress: "", name: "" }
    : {
        lnAddress:
          (metadata.lud16 ?? "").trim() || (metadata.lud06 ?? "").trim(),
        name: getBestNostrName(metadata) ?? "",
      };
export const resolveContactProfile = (
  contact: ContactRowLike,
  metadata: ProfileMetadata | null | undefined,
) => {
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const storedName = getContactName(contact);
  const storedLn = trimString(contact.lnAddress);
  if (!npub)
    return {
      hasLocalLnAddress: Boolean(storedLn),
      hasLocalName: Boolean(storedName),
      localLnAddress: storedLn,
      localName: storedName,
      lnAddress: "",
      name: "",
    };
  const hasLocalName = contact.nameSetByUser === true;
  const hasLocalLnAddress = contact.lnAddressSetByUser === true;
  const pub = getContactPublicProfile(npub, metadata);
  return {
    hasLocalLnAddress,
    hasLocalName,
    localLnAddress: hasLocalLnAddress ? storedLn : "",
    localName: hasLocalName ? storedName : "",
    lnAddress: hasLocalLnAddress ? pub.lnAddress : pub.lnAddress || storedLn,
    name: hasLocalName ? pub.name : pub.name || storedName,
  };
};
