/** Version reported by the health endpoint. Set APP_VERSION at deploy time (e.g. the git SHA). */
export const SERVICE_VERSION = process.env.APP_VERSION ?? '0.0.0-dev';
