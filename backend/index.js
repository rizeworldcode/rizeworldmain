const cookieParser = require('cookie-parser');
const express = require('express');
const dotenv = require('dotenv');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const cors = require('cors');
const { connectDB } = require('./db/dbconnection.js');

// Load environment variables from backend/.env explicitly regardless of cwd
const dotenvResult = dotenv.config({ path: path.join(__dirname, '.env') });
// Backfill only if a Gemini env var is missing or whitespace-empty without overriding non-empty process env
if (dotenvResult.parsed) {
  for (const key of ['GEMINI_API_KEY', 'GEMINI_MODEL']) {
    if (String(process.env[key] || '').trim() === '' && String(dotenvResult.parsed[key] || '').trim() !== '') {
      process.env[key] = dotenvResult.parsed[key];
    }
  }
}
const { validateSecurityConfig } = require('./src/utils/jwtConfig');
validateSecurityConfig();

  const app = express();  
// CORS configuration
const allowedOrigins = [
  'https://admin.rizeworld.in',
  'http://admin.rizeworld.in',
  'https://employee.rizeworld.in',
  'http://employee.rizeworld.in',
  'https://staff.rizeworld.in',
  'http://staff.rizeworld.in',
  'https://rizeworld.in',
  'http://rizeworld.in',
  'https://www.rizeworld.in',
  'http://www.rizeworld.in',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5176',
  'http://localhost:5177',
  'http://localhost:5178',
  'http://localhost:5179',
  'http://localhost:5180',
];

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps, curl, or server-to-server)
    if (!origin) return callback(null, true);
    if (
      allowedOrigins.includes(origin) ||
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:') ||
      origin.startsWith('http://192.168.') ||
      origin.startsWith('http://10.') ||
      origin.endsWith('.local') ||
      origin.endsWith('.rizeworld.in') ||
      origin.includes('rizeworld') ||
      origin.includes('onrender.com') ||
      origin.includes('vercel.app')
    ) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'Origin', 'Accept', 'X-Requested-With', 'x-staff-id', 'X-Staff-Id', 'x-salary-token', 'X-Salary-Token']
};

// Apply CORS middleware
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Allow embedding public files (TC PDFs) in iframes from the dev frontend origins
app.use((req, res, next) => {
  // Use Content-Security-Policy frame-ancestors for modern browsers
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors 'self' http://localhost:5173 http://localhost:5174 http://localhost:5175 https://admin.rizeworld.in https://employee.rizeworld.in"
  );
  // Also clear any existing X-Frame-Options header that might block embedding
  res.removeHeader && res.removeHeader('X-Frame-Options');
  next();
});

const compression = require('compression');
const requestProfiler = require('./src/middleware/profiler');
const mongoose = require('mongoose');

// Middleware setup
// Stripe webhook needs raw body for signature verification
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));

app.use(requestProfiler);
app.use(compression());
app.use(express.json({ limit: '50mb' }));
app.use(cookieParser());
app.use(express.urlencoded({ limit: '50mb', extended: true }));
const { protect } = require('./src/middleware/authMiddleware');
const SENSITIVE_UPLOAD_EXT_RE = /\.(pdf|doc|docx|xls|xlsx|csv|txt|json)$/i;
const PUBLIC_MEDIA_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|svg)$/i;

function isSensitiveUploadPath(relativePath) {
  const clean = String(relativePath || '').replace(/^\/+/, '');
  const baseName = path.basename(clean).toLowerCase();
  if (baseName.startsWith('document-')) return true;
  if (SENSITIVE_UPLOAD_EXT_RE.test(baseName)) return true;
  if (!PUBLIC_MEDIA_IMAGE_EXT_RE.test(baseName)) return true;
  return false;
}

app.use(express.static(path.join(__dirname, '/public')));
app.use('/uploads', (req, res, next) => {
  const cleanPath = String(req.path || '').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\\') || cleanPath.includes('\0')) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  if (isSensitiveUploadPath(`uploads/${cleanPath}`)) {
    return protect(req, res, next);
  }
  return next();
}, express.static(path.join(__dirname, '/uploads')));

// Fast Health check endpoints
app.get('/health', (req, res) => {
  res.status(200).json({ success: true, status: 'ok', uptime: process.uptime() });
});

app.get('/health/db', (req, res) => {
  const isConnected = mongoose.connection.readyState === 1;
  res.status(isConnected ? 200 : 503).json({
    success: isConnected,
    dbState: mongoose.connection.readyState,
    status: isConnected ? 'healthy' : 'unhealthy'
  });
});

// Staff routes
const staffRoutes = require('./src/routes/staffRoutes');
app.use('/api/staff', staffRoutes);

// Client routes
const clientRoutes = require('./src/routes/clientRoutes');
app.use('/api/clients', clientRoutes);

// Dashboard routes
const dashboardRoutes = require('./src/routes/dashboardRoutes');
app.use('/api/dashboard', dashboardRoutes);

// Transaction routes
const transactionRoutes = require('./src/routes/transactionRoutes');
app.use('/api/transactions', transactionRoutes);

// Old Client routes
const oldClientRoutes = require('./src/routes/oldClientRoutes');
app.use('/api/old-clients', oldClientRoutes);

// Notification routes
const notificationRoutes = require('./src/routes/notificationRoutes');
app.use('/api/notifications', notificationRoutes);

// Delay Work routes
const delayWorkRoutes = require('./src/routes/delayWorkRoutes');
app.use('/api/delay-work', delayWorkRoutes);
const clientAmountPaidRoutes = require('./src/routes/ClientAmountPaid');
app.use('/api', clientAmountPaidRoutes);
// admin validation routes
const adminValidationRoutes = require('./src/routes/adminValidation');
app.use('/api', adminValidationRoutes);

// hearing routs
const hearingRoutes = require('./src/routes/HR_hearing');
app.use('/api', hearingRoutes);

// Location routes
const locationRoutes = require('./src/routes/locationRoutes');
app.use('/api/location', locationRoutes);

// Visiting Card routes
const visitingCardRoutes = require('./src/routes/visitingCardRoutes');
app.use('/api/visiting-card', visitingCardRoutes);

// Master Pool routes
const masterPoolRoutes = require('./src/routes/masterPoolRoutes');
app.use('/api/masterpool', masterPoolRoutes);

// Blog routes
const blogRoutes = require('./src/routes/blogRoutes');
app.use('/api/blogs', blogRoutes);

// Company Leads CRM routes
const companyLeadRoutes = require('./src/routes/companyLeadRoutes');
app.use('/api/company-leads', companyLeadRoutes);

// Service Costs & Pricing routes
const serviceCostRoutes = require('./src/routes/serviceCostRoutes');
app.use('/api/service-costs', serviceCostRoutes);

// Read-only Business Intelligence AI routes (Phase 1.3)
const aiRoutes = require('./src/routes/aiRoutes');
app.use('/api/ai', aiRoutes);

// Voice Assistant Gateway routes (Phase 2)
const voiceRoutes = require('./src/routes/voiceRoutes');
app.use('/api/voice', voiceRoutes);

// Dynamic Sitemap route for blogs
const { updateBlogSitemap } = require('./src/utils/sitemapGenerator');
app.get('/sitemap-blogs.xml', async (req, res) => {
  try {
    const xml = await updateBlogSitemap(false);
    res.header('Content-Type', 'application/xml');
    res.header('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(xml);
  } catch (err) {
    return res.status(500).send('Error generating sitemap');
  }
});

app.get('/sitemap.xml', (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://rizeworld.in/sitemap-pages.xml</loc>
    <lastmod>2026-10-13</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://rizeworld.in/sitemap-services.xml</loc>
    <lastmod>2026-10-13</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://rizeworld.in/sitemap-locations.xml</loc>
    <lastmod>2026-10-13</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://rizeworld.in/sitemap-blogs.xml</loc>
    <lastmod>${today}</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://rizeworld.in/sitemap-case-studies.xml</loc>
    <lastmod>2026-10-13</lastmod>
  </sitemap>
</sitemapindex>`;
  res.header('Content-Type', 'application/xml');
  res.status(200).send(xml);
});


// Hardened file proxy endpoint for uploads: prevents traversal/symlink escape and protects sensitive documents
app.get('/public-file', async (req, res, next) => {
  try {
    const requested = String(req.query.path || '');
    if (!requested || requested.includes('\0') || requested.includes('\\')) {
      return res.status(400).json({ success: false, message: 'Invalid path' });
    }

    const normalizedRequested = requested.replace(/^\/+/, '');
    if (!normalizedRequested.startsWith('uploads/')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const fs = require('fs');
    const uploadsRoot = path.resolve(path.join(__dirname, 'uploads'));
    const uploadsPrefix = uploadsRoot.endsWith(path.sep) ? uploadsRoot : uploadsRoot + path.sep;
    const resolvedFull = path.resolve(path.join(__dirname, normalizedRequested));

    // Strict directory containment check (fixes prefix-sibling bypass like uploads-secret/)
    if (!resolvedFull.startsWith(uploadsPrefix)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    // Sensitive documents/non-image files require authentication
    if (isSensitiveUploadPath(normalizedRequested)) {
      await new Promise((resolve, reject) => {
        protect(req, res, (err) => (err ? reject(err) : resolve()));
      }).catch((authErr) => {
        throw authErr;
      });
    }

    if (!fs.existsSync(resolvedFull)) {
      const host = req.headers.host || '';
      if (host.includes('localhost') || host.includes('127.0.0.1')) {
        const axios = require('axios');
        const prodUrl = `https://backend.rizeworld.in/${normalizedRequested}`;
        try {
          const response = await axios({
            method: 'get',
            url: prodUrl,
            responseType: 'stream'
          });

          const writer = fs.createWriteStream(resolvedFull);
          response.data.pipe(writer);

          await new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
          });
        } catch (downloadErr) {
          console.error(`Failed to download missing file from production fallback`, downloadErr.message);
          return res.status(404).json({ success: false, message: 'File not found' });
        }
      } else {
        return res.status(404).json({ success: false, message: 'File not found' });
      }
    }

    // Verify resolved realpath to prevent symlink escapes outside uploadsRoot
    const realUploadsRoot = fs.existsSync(uploadsRoot) ? fs.realpathSync(uploadsRoot) : uploadsRoot;
    const realTarget = fs.realpathSync(resolvedFull);
    const realUploadsPrefix = realUploadsRoot.endsWith(path.sep) ? realUploadsRoot : realUploadsRoot + path.sep;
    if (!realTarget.startsWith(realUploadsPrefix)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    res.setHeader('Content-Security-Policy', "frame-ancestors 'self' http://localhost:5173 http://localhost:5174 http://localhost:5175");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(realTarget, (err) => {
      if (err) {
        console.error('Error sending file:', err.message);
        if (!res.headersSent) res.status(404).end();
      }
    });
  } catch (err) {
    if (err && err.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    console.error('public-file error:', err.message);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
});



// Return structured JSON 404 for unmatched /api routes instead of Express default HTML
app.use('/api', (req, res) => {
  return res.status(404).json({
    success: false,
    message: 'API endpoint not found.',
  });
});

// Global error handling middleware - ensure all API errors return JSON instead of raw HTML
app.use((err, req, res, next) => {
  const statusCode = err.statusCode || err.status || (err.type === 'entity.too.large' ? 413 : 500);

  // Only log unexpected 500+ errors as server errors.
  // 400, 401, 403, 404 are normal operational/client errors.
  if (statusCode >= 500) {
    console.error('Unhandled server error:', err);
  } else if (process.env.NODE_ENV !== 'production') {
    console.warn(`[Client Error ${statusCode}] ${req.method} ${req.originalUrl}: ${err.message}`);
  }

  const message = err.type === 'entity.too.large'
    ? 'Payload too large. Please reduce the size of the images or content.'
    : (statusCode >= 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : (err.message || 'Internal server error'));

  if (res.headersSent) {
    return next(err);
  }

  res.status(statusCode).json({
    success: false,
    message: message
  });
});

// Setup Socket.IO using the utility
const server = http.createServer(app);
const socketUtil = require('./socket');
const io = socketUtil.init(server);

io.on('connection', (socket) => {
  console.log(`Client connected: ${socket.id}`);

  // Handle staff registration to join personal and role-specific rooms
  socket.on('register-staff', (data) => {
    if (!data) return;
    const staffId = data.staffId || data.id || data._id;
    const role = data.role;
    if (staffId) {
      socket.join(`staff-${staffId}`);
      console.log(`Socket ${socket.id} joined room: staff-${staffId}`);
    }
    if (role && typeof role === 'string') {
      const normalizedRole = role.trim().toLowerCase().replace(/\s+/g, '-');
      socket.join(`role-${normalizedRole}`);
      console.log(`Socket ${socket.id} joined room: role-${normalizedRole}`);
    }
  });

  // Handle admin registration
  socket.on('register-admin', () => {
    socket.join('admin');
    console.log(`Socket ${socket.id} joined room: admin`);
  });
});

// Setup view engine
app.set('views', path.join(__dirname, 'src/views'));
app.set('view engine', 'ejs');

// Start server immediately to satisfy LiteSpeed / Hostinger 3s listen requirement
const PORT = process.env.PORT || 45000;
server.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

// Connect to database and then initialize cron jobs
connectDB()
  .then(() => {
    const { initCronJobs } = require('./src/utils/cronJobs');
    initCronJobs();
  })
  .catch((err) => {
    console.error('Failed to connect to database:', err);
  });

module.exports = { app, server };
