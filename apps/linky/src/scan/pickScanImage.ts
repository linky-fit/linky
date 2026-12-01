import { Camera } from "expo-camera";
import { launchImageLibraryAsync } from "expo-image-picker";

/** What a picture picked for the scanner holds. */
export type PickedScanImage =
  | { readonly _tag: "Code"; readonly text: string }
  | { readonly _tag: "Cancelled" }
  | { readonly _tag: "Unreadable" };

/** Lets the user pick a picture and reads the QR code in it with the platform's scanner. */
export const pickScanImage = async (): Promise<PickedScanImage> => {
  const picked = await launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 1,
  });
  const uri = picked.canceled ? undefined : picked.assets[0]?.uri;
  if (uri === undefined) return { _tag: "Cancelled" };
  const [code] = await Camera.scanFromURLAsync(uri, ["qr"]);
  const text = code?.data.trim() ?? "";
  return text ? { _tag: "Code", text } : { _tag: "Unreadable" };
};
