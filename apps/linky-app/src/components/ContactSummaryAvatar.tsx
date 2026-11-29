import { Avatar } from "@linky-fit/ui";
import type { AvatarSize } from "@linky-fit/ui";
import type { FC } from "react";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import type { ContactSummary } from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";

interface ContactSummaryAvatarProps {
  contact: ContactSummary | undefined;
  size?: AvatarSize | undefined;
}

/** Contact picture, generated avatar, or a lightning icon for LN-only contacts. */
export const ContactSummaryAvatar: FC<ContactSummaryAvatarProps> = ({
  contact,
  size,
}) => {
  const nostrPictureByNpub = useNostrPictureByNpub();
  const npub = contact?.npub ?? null;
  const pictureUrl = contactPictureUrl(npub, nostrPictureByNpub);
  return (
    <Avatar
      name={contact?.name ?? ""}
      uri={pictureUrl ?? undefined}
      icon={npub ? undefined : "Zap"}
      size={size}
    />
  );
};
