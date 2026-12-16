/**
 * Reloads the page if the site can be reached. Without that check an offline browser would lose the
 * whole page. Resolves to false if it cannot.
 */
export async function reloadIfReachable(): Promise<boolean> {
  try {
    const { ok } = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
    if (ok) location.reload();
    return ok;
  } catch {
    return false;
  }
}
