export const AVATAR_SIZE_PX = 512;

/** Where the user moved and zoomed the square crop of a photo, in the photo's pixels. */
export interface AvatarCrop {
  readonly centerX: number;
  readonly centerY: number;
  readonly zoom: number;
}

/** The square of a `sw` × `sh` photo the avatar shows: centered unless cropped, never past the photo's edges. */
export const squareAvatarCrop = (
  sw: number,
  sh: number,
  crop?: AvatarCrop,
): { readonly sx: number; readonly sy: number; readonly side: number } => {
  const zoom = Math.max(1, crop?.zoom ?? 1);
  const side = Math.min(sw, sh) / zoom;
  const halfSide = side / 2;
  const centerX = Math.min(
    sw - halfSide,
    Math.max(halfSide, crop?.centerX ?? sw / 2),
  );
  const centerY = Math.min(
    sh - halfSide,
    Math.max(halfSide, crop?.centerY ?? sh / 2),
  );
  return { sx: centerX - halfSide, sy: centerY - halfSide, side };
};
