import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createApiApp } from './app.ts';

const PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
const app = createApiApp();

// Serve built React/Vite frontend in production (Azure Web App / Node hosting)
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`My GeoCenter server running on port ${PORT}`);
});
