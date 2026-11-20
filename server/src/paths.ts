import path from 'node:path';

/** Writable data directory (Docker: /app/data volume). */
export const DATA_DIR = process.env.DATA_DIR ?? path.resolve('data');
export const IMAGES_DIR = path.join(DATA_DIR, 'images');
export const ROOMS_DIR = path.join(DATA_DIR, 'rooms');
