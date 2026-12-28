// Vercel entry point: one Node.js function serves every API route.
// `npm run vercel-build` compiles the NestJS app to dist/ first; vercel.json rewrites all paths here.
// The built app.
const { createApp } = require('../dist/main.js');

// Kept between requests.
let handler;
// getHandler: start the app once.
async function getHandler() {
  if (!handler) {
    handler = (async () => {
      // Build it,
      const app = await createApp();
      // start it,
      await app.init();
      // and hand over the request handler.
      return app.getHttpAdapter().getInstance();
    })().catch((e) => {
      handler = undefined; // retry on the next request rather than caching the failure
      throw e;
    });
  }
  return handler;
}

// Each request goes to it.
module.exports = async (req, res) => {
  const express = await getHandler();
  return express(req, res);
};
