const loading = new Map<string, Promise<void>>();

/** Adds a third-party script once per page (Google Identity Services, Sign in with Apple). */
export function loadScript(src: string): Promise<void> {
  const existing = loading.get(src);
  if (existing !== undefined) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => {
      resolve();
    });
    script.addEventListener('error', () => {
      loading.delete(src);
      script.remove();
      reject(new Error(`Could not load ${src}`));
    });
    document.head.appendChild(script);
  });
  loading.set(src, promise);
  return promise;
}
