// Vercel entry point: one Node.js function serves every API route.
// `npm run vercel-build` compiles the NestJS app to dist/ first; vercel.json rewrites all paths here.
const { createApp } = require('../dist/main.js');

let handler;
async function getHandler() {
  if (!handler) {
    handler = (async () => {
      const app = await createApp();
      await app.init();
      return app.getHttpAdapter().getInstance();
    })().catch((e) => {
      handler = undefined; // retry on the next request rather than caching the failure
      throw e;
    });
  }
  return handler;
}

module.exports = async (req, res) => {
  const express = await getHandler();
  return express(req, res);
};
