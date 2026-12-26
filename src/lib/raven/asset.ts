/// <reference types="vite/client" />
/** A file in public/, wherever the app is served from: "/" locally, "/the-raven/" on GitHub Pages. */
export const asset = (path: string): string => import.meta.env.BASE_URL + path.replace(/^\//, "")
