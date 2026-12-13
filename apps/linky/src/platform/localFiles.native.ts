import { Directory, Paths } from "expo-file-system";

/** Where a file handed to the share sheet waits, in the cache the OS never backs up. */
export const EXPORT_DIRECTORY = "linky-exports";

/** The cache folders the pickers, the camera, the image tools and the share sheet copy files into. */
const COPY_DIRECTORIES = [
  "linky-shares",
  "ImagePicker",
  "DocumentPicker",
  "ImageManipulator",
  "Camera",
  "expo-sharing-tmp",
  EXPORT_DIRECTORY,
];

/**
 * Deletes every local copy of a picked, taken, re-encoded or shared file:
 * picked attachments, photos and decrypted files handed to the share sheet.
 * Runs at each start, at sign-out and at an identity switch.
 */
export const clearLocalFileCopies = async (): Promise<void> => {
  for (const name of COPY_DIRECTORIES) {
    try {
      const directory = new Directory(Paths.cache, name);
      if (directory.exists) directory.delete();
    } catch {
      // A folder the OS is purging itself needs nothing more.
    }
  }
};
