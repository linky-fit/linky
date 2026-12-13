import { saveFile } from "../platform/fileExport";

export const saveLogFile = ({
  name,
  extension,
  type,
  text,
  title,
}: {
  readonly name: string;
  readonly extension: string;
  readonly type: string;
  readonly text: string;
  readonly title: string;
}): Promise<void> =>
  saveFile({
    bytes: text,
    fileName: `linky-${name}-${new Date().toISOString().slice(0, 10)}.${extension}`,
    type,
    title,
  });
