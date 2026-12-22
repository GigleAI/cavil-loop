// GitHub#205 (maintainer's choice A): pasting an image into one of the app's text boxes.
// GitHub uploads a pasted image through the web page's signed-in session; there is no
// upload API a third-party app's credential can call (GitHub's REST / GraphQL docs list
// none), so the app cannot put the image on GitHub's image host. Instead of silently
// dropping it, the box says so and offers to carry on writing on the web page, where the
// image can be pasted.

import { t } from '../shared/i18n';

/** A paste that carries an image and no text: the box would get nothing (a screenshot). */
export function isImageOnlyPaste(data: Pick<DataTransfer, 'items' | 'types'> | null): boolean {
  if (!data) return false;
  const types = Array.from(data.types ?? []);
  if (types.includes('text/plain')) return false;
  return Array.from(data.items ?? []).some((i) => i.kind === 'file' && i.type.startsWith('image/'));
}

/** GitHub#899: the image of that paste, kept in memory while the notice is there (never written to disk or sent). */
export function pastedImage(data: Pick<DataTransfer, 'items'> | null): Blob | null {
  for (const i of Array.from(data?.items ?? [])) {
    if (i.kind !== 'file' || !i.type.startsWith('image/')) continue;
    const f = i.getAsFile();
    if (f) return f;
  }
  return null;
}

export const pasteImageNote = (): string => t('客户端不能把图片上传到 GitHub（GitHub 没有给第三方程序的上传接口），这张图没有贴进来。');

/** Put the typed text on the clipboard for the web page; false when the system refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The clipboard takes PNG only: anything else is drawn once and kept as PNG. */
async function toPng(image: Blob): Promise<Blob> {
  if (image.type === 'image/png') return image;
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no PNG'))), 'image/png'));
}

/** Put a pasted image back on the clipboard; false when the system (or this web engine) refused. */
export async function copyImage(image: Blob): Promise<boolean> {
  try {
    // the promise goes in unawaited: WebKit takes the write only inside the click itself
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(image) })]);
    return true;
  } catch {
    return false;
  }
}
