/**
 * Keeps a copy of the app's files for bad connections (worker/sw.ts). A new version is used the next
 * time the app is opened or refreshed. It never reloads the page.
 */
export function keepAppFiles(): void {
  // Without a build there is no worker, and a copy would only hide changes during development.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = () => {
    // Refused in some private modes. The app then simply needs the network.
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
  };
  // After the page itself, so that it does not compete with it.
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
