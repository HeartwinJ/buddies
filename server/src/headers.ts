import type { RequestHandler } from 'express';

/** For every response: no other site may put us in a frame, and links away from here don't say where they came from. */
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({ 'Content-Security-Policy': "frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' });
  next();
};
