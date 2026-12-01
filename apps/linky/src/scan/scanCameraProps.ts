/** A web camera the scanner can switch to, by its device id. */
export interface ScanCameras {
  readonly ids: readonly string[];
  readonly current: string | null;
}

export interface ScanCameraProps {
  /** Takes each decoded QR value; resolves true once the scan has its result, which ends decoding. */
  readonly onCode: (value: string) => Promise<boolean>;
  /** The web camera "switch camera" picked; phones scan with the back camera. */
  readonly deviceId: string | null;
  /** The cameras the web can switch between, once the camera is open. */
  readonly onCameras: (cameras: ScanCameras) => void;
}
