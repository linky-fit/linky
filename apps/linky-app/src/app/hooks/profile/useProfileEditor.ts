import { useProfileEditor as useProfileEditorWith } from "@linky-fit/linky-core/react/profile/useProfileEditor";
import React from "react";
import { browserAvatarCache } from "../../../profileCache";
import type { FilePickerHandle } from "../../../utils/pickFile";
import { prepareProfilePicture } from "../../lib/profilePictureUpload";
import { navigateToContactsDestination } from "../contacts/contactsNavigation";

const browserProfileEditor = {
  avatarCache: browserAvatarCache,
  navigate: navigateToContactsDestination,
  preparePicture: prepareProfilePicture,
};

/** The profile edit form with the browser's photo picker. */
export const useProfileEditor = () => {
  const editor = useProfileEditorWith(browserProfileEditor);
  const profilePhotoInputRef = React.useRef<FilePickerHandle | null>(null);
  const onPickProfilePhoto = React.useCallback(async () => {
    profilePhotoInputRef.current?.pick();
  }, []);
  return { ...editor, onPickProfilePhoto, profilePhotoInputRef };
};
