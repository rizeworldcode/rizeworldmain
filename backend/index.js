const cookieParser = require('cookie-parser');
const express = require('express');
const dotenv = require('dotenv');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const cors = require('cors');
const { connectDB } = require('./db/dbconnection.js');

// Load environment variables from .env file
dotenv.config();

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
  allowedHeaders: ['Content-Type', 'Authorization', 'Origin', 'Accept', 'X-Requested-With', 'x-staff-id', 'X-Staff-Id']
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
app.use(express.static(path.join(__dirname, '/public')));
app.use('/uploads', express.static(path.join(__dirname, '/uploads')));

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


// Secure proxy endpoint to stream files from backend/public
// Usage: /public-file?path=uploads/filename.pdf
const { protect } = require('./src/middleware/authMiddleware');
app.get('/public-file', async (req, res) => {
  try {
    const requested = String(req.query.path || '');
    if (!requested) return res.status(400).json({ success: false, message: 'Missing path' });

    // Only allow files inside the uploads folder to prevent traversal
    const normalizedRequested = requested.replace(/^\//, ''); // remove leading slash
    if (!normalizedRequested.startsWith('uploads/')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const fullPath = path.join(__dirname, normalizedRequested);
    const normalizedFull = path.normalize(fullPath);
    const uploadsRoot = path.normalize(path.join(__dirname, 'uploads'));

    // Ensure resolved path is inside the uploads directory
    if (!normalizedFull.startsWith(uploadsRoot)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const fs = require('fs');
    if (!fs.existsSync(normalizedFull)) {
      const host = req.headers.host || '';
      if (host.includes('localhost') || host.includes('127.0.0.1')) {
        const axios = require('axios');
        const prodUrl = `https://backend.rizeworld.in/${normalizedRequested}`;
        try {
          // Fetch the file from production backend
          const response = await axios({
            method: 'get',
            url: prodUrl,
            responseType: 'stream'
          });

          // Create write stream to save the file locally
          const writer = fs.createWriteStream(normalizedFull);
          response.data.pipe(writer);

          await new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
          });
        } catch (downloadErr) {
          console.error(`Failed to download missing file from production fallback: ${prodUrl}`, downloadErr.message);
          return res.status(404).json({ success: false, message: 'File not found' });
        }
      } else {
        return res.status(404).json({ success: false, message: 'File not found' });
      }
    }

    // Set permissive embedding headers for the proxied response
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self' http://localhost:5173 http://localhost:5174 http://localhost:5175");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Stream file
    return res.sendFile(normalizedFull, (err) => {
      if (err) {
        console.error('Error sending file:', err);
        if (!res.headersSent) res.status(404).end();
      }
    });
  } catch (err) {
    console.error('public-file error', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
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
    : (err.message || 'Internal server error');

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
