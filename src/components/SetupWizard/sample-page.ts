/**
 * The built-in sample page the setup wizard translates.
 *
 * It lives in `public/sample/sample-page.jpg` (512×768, ~180 KB) — a page of
 * manga with Japanese dialogue burned into the pixels, because the model
 * only ever sees the image, never any HTML text drawn beside it. The same
 * page is shown to the user on the wizard's key screen, so what they see is
 * exactly what the service receives.
 */

export const SAMPLE_PAGE_ASSET = 'sample/sample-page.jpg';

/**
 * The URL the Options page can fetch the sample from.
 *
 * In the extension this resolves to `chrome-extension://<id>/sample/...`;
 * under Vitest there is no `getURL` mock, so the plain path is used instead.
 */
export function getSamplePageUrl(): string {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      return chrome.runtime.getURL(SAMPLE_PAGE_ASSET);
    }
  } catch {
    // Fall through to the plain path — tests and non-extension previews.
  }
  return `/${SAMPLE_PAGE_ASSET}`;
}

/** Read the sample page and return it as a data URL for the provider. */
export async function loadSamplePageDataUrl(): Promise<string> {
  const response = await fetch(getSamplePageUrl());
  if (!response.ok) {
    throw new Error(`示例页加载失败（HTTP ${response.status}）`);
  }
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new Error('示例页读取失败'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('示例页读取失败'));
    reader.readAsDataURL(blob);
  });
}
