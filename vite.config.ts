import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Dev-only middleware allowing local curator uploads & manifest saves straight to public/
 * (completely stripped out of production builds).
 */
function localCuratorPlugin(): Plugin {
  return {
    name: 'sloth-local-curator',
    configureServer(server) {
      server.middlewares.use('/__local_curator/save', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          try {
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              manifest: unknown;
              files?: { relativePath: string; base64: string }[];
            };
            const publicRoot = path.resolve(process.cwd(), 'public');
            if (Array.isArray(payload.files)) {
              for (const f of payload.files) {
                const cleanRel = f.relativePath.replace(/^\/+/, '').replace(/\.\./g, '');
                const abs = path.resolve(publicRoot, cleanRel);
                if (!abs.startsWith(publicRoot)) continue;
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                fs.writeFileSync(abs, Buffer.from(f.base64, 'base64'));
              }
            }
            if (payload.manifest) {
              const manifestPath = path.resolve(publicRoot, 'data/scores-manifest.json');
              fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
              fs.writeFileSync(manifestPath, JSON.stringify(payload.manifest, null, 2), 'utf8');
            }
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [localCuratorPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2400,
  },
  optimizeDeps: {
    include: ['three', 'leafthrough', 'n8ao', 'postprocessing', 'three-mesh-bvh'],
  },
});
