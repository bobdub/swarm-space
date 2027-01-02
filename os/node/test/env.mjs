/** `import.meta.env` of the build for the tests. */
export const SWARM_TEST_ENV = { MODE: 'production', PROD: true, DEV: false, SSR: false, BASE_URL: '/', VITE_PEERJS_ENDPOINTS: process.env.SWARM_TEST_SIGNALING }
