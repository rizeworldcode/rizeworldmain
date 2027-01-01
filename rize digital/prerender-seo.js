import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { spawn } from 'child_process';
import xml2js from 'xml2js';
import jsBeautify from 'js-beautify';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');
const templatePath = path.join(distDir, 'index.html');
const publicDir = path.join(__dirname, 'public');

if (!fs.existsSync(templatePath)) {
  console.error('Error: dist/index.html not found. Run vite build first.');
  process.exit(1);
}

const templateHtml = fs.readFileSync(templatePath, 'utf-8');

// Function to find all sitemap files in the public directory and extract URLs
async function discoverRoutes() {
  // 1. Synchronize latest blog sitemap from backend into public and dist
  try {
    let res = await fetch('http://localhost:45000/sitemap-blogs.xml').catch(() => null);
    if (!res || !res.ok) {
      res = await fetch('https://backend.rizeworld.in/sitemap-blogs.xml').catch(() => null);
    }
    if (res && res.ok) {
      const liveBlogXml = await res.text();
      fs.writeFileSync(path.join(publicDir, 'sitemap-blogs.xml'), liveBlogXml, 'utf-8');
      if (fs.existsSync(distDir)) {
        fs.writeFileSync(path.join(distDir, 'sitemap-blogs.xml'), liveBlogXml, 'utf-8');
      }
      console.log('✓ Successfully synchronized latest blog sitemap from backend');
    }
  } catch (err) {
    console.warn('Note: Using existing local sitemap-blogs.xml:', err.message);
  }

  const routes = new Set();
  const files = fs.readdirSync(publicDir);
  const sitemapFiles = files.filter(f => f.startsWith('sitemap') && f.endsWith('.xml'));

  const parser = new xml2js.Parser();

  for (const file of sitemapFiles) {
    const filePath = path.join(publicDir, file);
    const content = fs.readFileSync(filePath, 'utf-8');
    try {
      const result = await parser.parseStringPromise(content);
      // For sitemap index or urlset
      if (result.urlset && result.urlset.url) {
        for (const urlObj of result.urlset.url) {
          if (urlObj.loc && urlObj.loc[0]) {
            let loc = urlObj.loc[0];
            // Normalize path
            if (loc.startsWith('http')) {
              try {
                const url = new URL(loc);
                routes.add(url.pathname);
              } catch (e) {
                console.error(`Invalid URL in ${file}: ${loc}`);
              }
            } else {
              routes.add(loc);
            }
          }
        }
      }
    } catch (err) {
      console.error(`Error parsing ${file}:`, err);
    }
  }

  // Ensure root is included
  routes.add('/');
  
  // Return sorted array
  return Array.from(routes).sort();
}

async function startPreviewServer() {
  return new Promise((resolve, reject) => {
    console.log('Starting Vite preview server...');
    const server = spawn('npm', ['run', 'preview', '--', '--port', '4173', '--strictPort'], {
      cwd: __dirname,
      shell: true,
      stdio: 'pipe'
    });

    let stdoutData = '';
    server.stdout.on('data', (data) => {
      stdoutData += data.toString();
      if (stdoutData.includes('http://localhost:4173') || stdoutData.includes('4173')) {
        resolve(server);
      }
    });

    server.stderr.on('data', (data) => {
      console.error(`Preview Server Error: ${data}`);
    });

    server.on('error', (err) => {
      reject(err);
    });
    
    // Timeout in case server fails to start properly
    setTimeout(() => {
      reject(new Error(`Preview server start timeout. Output so far: ${stdoutData}`));
    }, 20000);
  });
}

async function runPrerender() {
  const routes = await discoverRoutes();
  console.log(`Discovered ${routes.length} routes from sitemaps.`);

  const server = await startPreviewServer();
  console.log('Preview server started on http://localhost:4173');

  let successCount = 0;
  const failedRoutes = [];

  try {
    const systemChromeWin = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    const launchOptions = {
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    };
    if (fs.existsSync(systemChromeWin)) {
      launchOptions.executablePath = systemChromeWin;
    } else {
      launchOptions.channel = 'chrome';
    }

    const browser = await puppeteer.launch(launchOptions);

    console.log(`Generating SEO prerendered HTML files across ${routes.length} routes...`);

    const CONCURRENCY = 2;
    let cursor = 0;
    const apiCache = new Map();

    async function processRoute(route, index) {
      const url = `http://localhost:4173${route}`;
      console.log(`[${index + 1}/${routes.length}] Prerendering ${route}...`);
      
      let attempt = 0;
      const MAX_ATTEMPTS = 3;
      while (attempt < MAX_ATTEMPTS) {
        attempt++;
        const page = await browser.newPage();
        
        await page.setRequestInterception(true);
        page.on('request', async (req) => {
          try {
            const reqUrl = req.url();
            const rType = req.resourceType();
            if (['image', 'font', 'media'].includes(rType)) {
              return req.abort();
            }
            if (rType === 'stylesheet') {
              return req.abort();
            }
            if (reqUrl.includes(':45000') || reqUrl.includes('localhost:45000')) {
              const remoteUrl = reqUrl.replace(/https?:\/\/localhost:45000/, 'https://backend.rizeworld.in');
              if (apiCache.has(remoteUrl)) {
                const cached = apiCache.get(remoteUrl);
                return req.respond(cached);
              }
              try {
                const resp = await fetch(remoteUrl);
                const body = await resp.text();
                const cached = {
                  status: resp.status,
                  headers: {
                    'content-type': resp.headers.get('content-type') || 'application/json',
                    'access-control-allow-origin': '*'
                  },
                  body
                };
                apiCache.set(remoteUrl, cached);
                return req.respond(cached);
              } catch (err) {
                return req.abort();
              }
            }
            req.continue();
          } catch (e) {
            // Ignored if request was already responded to or aborted
          }
        });

        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
          
          const isHomepage = route === '/';
          const expectedCanonical = isHomepage 
            ? 'https://rizeworld.in/' 
            : `https://rizeworld.in${route.endsWith('/') && route.length > 1 ? route.slice(0, -1) : route}`;

          // Wait for deterministic readiness condition
          await page.waitForFunction(
            (canonical, isHome) => {
              const title = document.title;
              const canLink = document.querySelector('link[rel="canonical"]');
              const ogTag = document.querySelector('meta[property="og:url"]');
              const descTag = document.querySelector('meta[name="description"]');
              const root = document.getElementById('root');
              if (!title || !canLink || !ogTag || !descTag) return false;
              if (!root || !root.firstElementChild || root.innerHTML.trim().length === 0) return false;
              
              const actualCanonical = canLink.href.replace(/https?:\/\/localhost:\d+/, 'https://rizeworld.in');
              const actualOg = ogTag.content.replace(/https?:\/\/localhost:\d+/, 'https://rizeworld.in');
              
              if (isHome) {
                const h1 = document.querySelector('h1');
                const purpleSpan = h1 ? h1.querySelector('.text-\\[\\#A068FF\\]') : null;
                return actualCanonical === canonical && 
                       actualOg === canonical && 
                       purpleSpan && 
                       purpleSpan.textContent.includes('boost visibility and leads');
              } else {
                const isGenericTitle = title === 'RizeWorld Digital' || 
                                       title === 'Digital Marketing for Business Growth in India | RizeWorld' ||
                                       title === 'Digital Marketing Agency for Indian Startups' ||
                                       title === 'Full-Service Digital Marketing Agency & SEO Company | RizeWorld';
                const isGenericDesc = descTag.content === 'RizeWorld Digital Solutions' || 
                                      descTag.content.includes('RizeWorld helps Indian businesses grow') ||
                                      descTag.content.includes('RizeWorld provides SEO, social media marketing') ||
                                      descTag.content.includes('Looking for the best digital marketing services');
                const is404 = title.includes('404');
                
                return actualCanonical === canonical && 
                       actualOg === canonical && 
                       !isGenericTitle && 
                       !isGenericDesc &&
                       !is404;
              }
            },
            { timeout: 30000 },
            expectedCanonical,
            isHomepage
          );

        // Extract metadata
        const metadata = await page.evaluate(() => {
          // Remove popup modal and floating action buttons from static HTML snapshot
          document.querySelectorAll('[class*="z-9999"], [class*="z-[9999]"], [class*="z-[999]"]').forEach(el => el.remove());

          const getMeta = (selector) => {
            const el = document.querySelector(selector);
            return el ? el.getAttribute('content') : null;
          };
          
          const getLink = (selector) => {
            const el = document.querySelector(selector);
            return el ? el.getAttribute('href') : null;
          };

          return {
            title: document.title,
            description: getMeta('meta[name="description"]'),
            canonical: getLink('link[rel="canonical"]'),
            canonicalCount: document.querySelectorAll('link[rel="canonical"]').length,
            ogTitle: getMeta('meta[property="og:title"]'),
            ogDesc: getMeta('meta[property="og:description"]'),
            ogUrl: getMeta('meta[property="og:url"]'),
            ogImage: getMeta('meta[property="og:image"]'),
            twTitle: getMeta('meta[name="twitter:title"]'),
            twDesc: getMeta('meta[name="twitter:description"]'),
            twImage: getMeta('meta[name="twitter:image"]'),
            rootHtml: document.getElementById('root')?.innerHTML || ''
          };
        });

        await page.close();

        if (metadata.canonical) {
          metadata.canonical = metadata.canonical.replace(/https?:\/\/localhost:\d+/, 'https://rizeworld.in');
        }
        if (metadata.ogUrl) {
          metadata.ogUrl = metadata.ogUrl.replace(/https?:\/\/localhost:\d+/, 'https://rizeworld.in');
        }

        // Validate metadata BEFORE writing HTML
        if (!metadata.title) throw new Error("Missing title");
        if (!metadata.description) throw new Error("Missing description");
        if (!metadata.canonical) throw new Error("Missing canonical URL");
        if (!metadata.ogUrl) throw new Error("Missing og:url");
        if (metadata.canonicalCount !== 1) throw new Error(`Expected exactly 1 canonical tag, found ${metadata.canonicalCount}`);
        
        if (metadata.canonical !== expectedCanonical) throw new Error(`Canonical mismatch. Expected ${expectedCanonical}, got ${metadata.canonical}`);
        if (metadata.ogUrl !== metadata.canonical) throw new Error(`og:url mismatch. Expected ${metadata.canonical}, got ${metadata.ogUrl}`);
        
        if (!isHomepage) {
          if (metadata.title === 'RizeWorld Digital' || metadata.title === 'Digital Marketing for Business Growth in India | RizeWorld' || metadata.title === 'Digital Marketing Agency for Indian Startups' || metadata.title === 'Full-Service Digital Marketing Agency & SEO Company | RizeWorld') {
            throw new Error("Inner page has generic homepage title");
          }
          if (metadata.title.includes('404')) {
            throw new Error("Page rendered as 404 Not Found (e.g. data missing)");
          }
          if (metadata.description === 'RizeWorld Digital Solutions' || metadata.description.includes('RizeWorld helps Indian businesses grow') || metadata.description.includes('RizeWorld provides SEO, social media marketing') || metadata.description.includes('Looking for the best digital marketing services')) {
            throw new Error("Inner page has generic homepage description");
          }
        }

        let html = templateHtml;
        
        if (metadata.title) {
          html = html.replace(/<title>.*?<\/title>/, `<title>${metadata.title}</title>`);
        }
        
        if (metadata.description) {
          html = html.replace(/<meta name="description".*?>/, `<meta name="description" content="${metadata.description}" />`);
        }

        const ogTagsMap = {
          'og:title': metadata.ogTitle,
          'og:description': metadata.ogDesc,
          'og:url': metadata.ogUrl,
          'og:image': metadata.ogImage,
        };
        for (const [prop, val] of Object.entries(ogTagsMap)) {
          if (val) {
            const regex = new RegExp(`<meta property="${prop}".*?>`);
            if (regex.test(html)) {
              html = html.replace(regex, `<meta property="${prop}" content="${val}" />`);
            } else {
              html = html.replace('</head>', `  <meta property="${prop}" content="${val}" />\n</head>`);
            }
          }
        }

        const twTagsMap = {
          'twitter:title': metadata.twTitle,
          'twitter:description': metadata.twDesc,
          'twitter:image': metadata.twImage,
        };
        for (const [prop, val] of Object.entries(twTagsMap)) {
          if (val) {
            const regex = new RegExp(`<meta name="${prop}".*?>`);
            if (regex.test(html)) {
              html = html.replace(regex, `<meta name="${prop}" content="${val}" />`);
            } else {
              html = html.replace('</head>', `  <meta name="${prop}" content="${val}" />\n</head>`);
            }
          }
        }

        if (metadata.canonical) {
          const canonicalRegex = /<link\s+rel=["']canonical["'].*?>/i;
          if (canonicalRegex.test(html)) {
            html = html.replace(canonicalRegex, `<link rel="canonical" href="${metadata.canonical}" />`);
          } else if (html.includes('</head>')) {
            html = html.replace('</head>', `  <link rel="canonical" href="${metadata.canonical}" />\n</head>`);
          } else if (html.includes('<body')) {
            html = html.replace('<body', `  <link rel="canonical" href="${metadata.canonical}" />\n</head>\n<body`);
          }
        }

        if (metadata.rootHtml) {
          html = html.replace(/<div id="root">[\s\S]*?<\/div>/, () => `<div id="root">\n${metadata.rootHtml}\n</div>`);
        }

        // Format HTML with proper indentation, tag wrapping, and line breaks so all tags are neatly aligned
        const formattedHtml = jsBeautify.html(html, {
          indent_size: 2,
          indent_char: ' ',
          max_preserve_newlines: 1,
          preserve_newlines: true,
          indent_inner_html: true,
          extra_liners: [],
          inline: [], // Don't collapse inline elements (like <a>, <span>, <img>) onto one long line
          unformatted: ['code', 'pre'], // Only code and pre keep raw whitespace
          wrap_line_length: 120, // Break lines exceeding 120 characters
          wrap_attributes: 'auto', // Break long attribute lists across lines cleanly
          end_with_newline: true
        });

        let outputPath = templatePath;
        if (route !== '/') {
          const dir = path.join(distDir, route);
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          outputPath = path.join(dir, 'index.html');
        }

        fs.writeFileSync(outputPath, formattedHtml, 'utf-8');
        successCount++;
        break; // Successfully prerendered this route
      } catch (e) {
        try { await page.close(); } catch (_) {}
        if (attempt < MAX_ATTEMPTS) {
          console.warn(`Retry attempt ${attempt + 1} for ${route} after error: ${e.message}`);
          await new Promise(r => setTimeout(r, 1000));
        } else {
          console.error(`Error prerendering ${route}:`, e.message);
          failedRoutes.push({ route, error: e.message });
        }
      }
    }
  }

    async function worker() {
      while (cursor < routes.length) {
        const idx = cursor++;
        await processRoute(routes[idx], idx);
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    await browser.close();
  } catch (err) {
    console.error('Fatal error during prerendering:', err);
    process.exitCode = 1;
  } finally {
    server.kill();
    
    console.log('\n==================================================');
    console.log('PRERENDER REPORT');
    console.log('==================================================');
    console.log(`TOTAL ROUTES: ${routes.length}`);
    console.log(`SUCCESSFUL: ${successCount}`);
    console.log(`FAILED: ${failedRoutes.length}`);

    if (failedRoutes.length > 0) {
      console.error('\nFAILED ROUTES:');
      failedRoutes.forEach(f => {
        console.error(`- ${f.route}`);
        console.error(`  Reason: ${f.error}`);
      });
      console.error('\nSEO prerendering failed. Build will be aborted.');
      process.exit(1);
    } else {
      console.log('\nSEO prerendering completed successfully.');
      process.exit(0);
    }
  }
}

runPrerender();
