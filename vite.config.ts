
  import { defineConfig } from 'vite';
  import react from '@vitejs/plugin-react';
  import tailwindcss from '@tailwindcss/vite';
  import path from 'path';
  import { fileURLToPath } from 'url';

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);

  export default defineConfig({
    plugins: [react(), tailwindcss()],
    publicDir: 'src/public',
    define: {
      '__GOOGLE_MAPS_PLATFORM_KEY__': JSON.stringify(
        process.env.GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        process.env.VITE_GOOGLE_MAPS_API_KEY ||
        process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
        ''
      ),
      'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(
        process.env.GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        process.env.VITE_GOOGLE_MAPS_API_KEY ||
        process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
        ''
      ),
      'process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(
        process.env.GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        process.env.VITE_GOOGLE_MAPS_API_KEY ||
        process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
        ''
      ),
      'process.env.GOOGLE_MAPS_API_KEY': JSON.stringify(
        process.env.GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        process.env.VITE_GOOGLE_MAPS_API_KEY ||
        process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
        ''
      ),
      'process.env.SUPABASE_URL': JSON.stringify(
        process.env.SUPABASE_URL ||
        process.env.VITE_SUPABASE_URL ||
        ''
      ),
      'process.env.VITE_SUPABASE_URL': JSON.stringify(
        process.env.SUPABASE_URL ||
        process.env.VITE_SUPABASE_URL ||
        ''
      ),
      'process.env.SUPABASE_ANON_KEY': JSON.stringify(
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        ''
      ),
      'process.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        ''
      ),
    },
    resolve: {
      extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
      alias: {
        'sonner@2.0.3': 'sonner',
        'figma:asset/f99d25ddb222762681abcb651c10ad4a23a854fb.png': path.resolve(__dirname, './src/assets/logo.png'),
        'figma:asset/09aa6b9a364cd19b8e73e23401db6a6a0b182a0e.png': path.resolve(__dirname, './src/assets/logo.png'),
        '@supabase/supabase-js@2': '@supabase/supabase-js',
        '@jsr/supabase__supabase-js@2.49.8': '@jsr/supabase__supabase-js',
        '@jsr/supabase__supabase-js@2': '@jsr/supabase__supabase-js',
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      target: 'esnext',
      outDir: 'dist',
      chunkSizeWarningLimit: 2500,
      modulePreload: false,
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'index.html'),
          'project-wizards': path.resolve(__dirname, 'project-wizards.html'),
          marketing: path.resolve(__dirname, 'marketing.html'),
          insights: path.resolve(__dirname, 'insights.html'),
          inventory: path.resolve(__dirname, 'inventory.html'),
          it: path.resolve(__dirname, 'it.html'),
          logistics: path.resolve(__dirname, 'logistics.html'),
        },
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/react-router/')) return 'vendor-react';
            if (id.includes('@supabase/')) return 'vendor-supabase';
            if (id.includes('recharts') || id.includes('d3-')) return 'vendor-charts';
            if (id.includes('@vis.gl/react-google-maps')) return 'vendor-maps';
            if (id.includes('jspdf') || id.includes('html2canvas')) return 'vendor-pdf';
            if (id.includes('pdfjs-dist')) return 'vendor-pdfjs';
            if (id.includes('tesseract.js')) return 'vendor-ocr';
            if (id.includes('/xlsx/')) return 'vendor-xlsx';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('/motion/')) return 'vendor-motion';
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: false,
      watch: {
        ignored: [
          '**/pricing-agent-status.json',
          '**/pricing-agent-diagnostic.log',
          '**/api_connections.json',
          '**/ocr_templates*.json',
          '**/dist/**',
          '**/data/**',
          '**/logs/**',
          '**/uploads/**',
          '**/upload/**',
          '**/local_drive/**',
          '**/onedrive/**',
          '**/*.log',
        ],
      },
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          secure: false,
        }
      }
    },
  });