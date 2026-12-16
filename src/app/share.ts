/** Phones get their own share sheet. On a computer, copying the link is what people expect. */
export const canShare = (): boolean =>
  typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches === true;

/**
 * Opens the share sheet. Call it straight from a click. Resolves to false if it could not open, and
 * to true also when the person closed it, because that was their choice.
 */
export async function shareLink(url: string): Promise<boolean> {
  try {
    await navigator.share({ title: 'Room', url });
    return true;
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError';
  }
}
