const fs = require('fs');
const path = require('path');
const Blog = require('../models/Blog');

let cachedXml = null;
let lastCacheTime = 0;
const CACHE_DURATION_MS = 60 * 60 * 1000; // 1 hour memory cache

const updateBlogSitemap = async (force = false) => {
  const now = Date.now();
  if (!force && cachedXml && (now - lastCacheTime < CACHE_DURATION_MS)) {
    return cachedXml;
  }

  try {
    // Only query slug and updatedAt with lean() to be super fast and lightweight
    const blogs = await Blog.find({ status: 'Published' })
      .select('slug updatedAt')
      .sort({ createdAt: -1 })
      .lean();

    const staticBlogs = [
      'is-ai-changing-seo-forever-in-2026-rizeworld',
      'top-5-digital-marketing-companies-in-alwar-in-2026',
      'how-much-does-seo-cost-for-a-small-business-in-2026',
      'how-long-does-it-take-to-see-results-from-digital-marketing',
      'why-your-business-needs-a-professional-digital-marketing-company',
      'how-to-choose-the-best-web-design-company',
      'unlocking-organic-growth-local-seo-services',
      'guide-to-ppc-management-services',
      'social-media-marketing-services-brand-building'
    ];

    const categories = [
      'digital-marketing',
      'seo',
      'social-media-marketing',
      'paid-ads',
      'web-development',
      'content-marketing',
      'ecommerce',
      'ui-ux'
    ];

    const today = new Date().toISOString().split('T')[0];
    let urls = `  <url>\n    <loc>https://rizeworld.in/blogs</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`;

    const addedSlugs = new Set();

    // 1. Add all published backend blogs
    for (const b of blogs) {
      if (!b.slug || addedSlugs.has(b.slug)) continue;
      addedSlugs.add(b.slug);
      const modDate = b.updatedAt ? new Date(b.updatedAt).toISOString().split('T')[0] : today;
      urls += `  <url>\n    <loc>https://rizeworld.in/blogs/${b.slug}</loc>\n    <lastmod>${modDate}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>\n`;
    }

    // 2. Add fallback static blogs
    for (const slug of staticBlogs) {
      if (addedSlugs.has(slug)) continue;
      addedSlugs.add(slug);
      urls += `  <url>\n    <loc>https://rizeworld.in/blogs/${slug}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>\n`;
    }

    // 3. Add blog categories
    for (const cat of categories) {
      urls += `  <url>\n    <loc>https://rizeworld.in/blogs/category/${cat}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>\n`;
    }

    const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`;

    // Update in-memory cache
    cachedXml = xmlContent;
    lastCacheTime = now;

    // Optional: write to local files if writable, without blocking or crashing
    const targetPaths = [
      path.resolve(__dirname, '../../../rize digital/public/sitemap-blogs.xml'),
      path.resolve(__dirname, '../../../rize digital/dist/sitemap-blogs.xml'),
      path.resolve(__dirname, '../../public/sitemap-blogs.xml'),
      path.resolve(__dirname, '../public/sitemap-blogs.xml'),
      path.resolve(process.cwd(), 'public/sitemap-blogs.xml')
    ];

    for (const targetPath of targetPaths) {
      try {
        const dir = path.dirname(targetPath);
        if (fs.existsSync(dir)) {
          fs.writeFileSync(targetPath, xmlContent, 'utf8');
        }
      } catch (e) {
        // Silently skip paths that do not exist or are read-only
      }
    }

    return xmlContent;
  } catch (error) {
    console.error('Error updating blog sitemap:', error);
    return cachedXml || null;
  }
};

module.exports = { updateBlogSitemap };
