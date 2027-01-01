import * as THREE from 'three';

export type TopicIconKey =
  | 'seo'
  | 'smm'
  | 'performance'
  | 'graphic'
  | 'web'
  | 'content'
  | 'email'
  | 'whatsapp'
  | 'linkedin'
  | 'local-seo'
  | 'video'
  | 'uiux'
  | 'aio'
  | 'ai-video';

export interface HeroTopicCard {
  num: string;
  id: TopicIconKey;
  title: string;
  tag: string;
  description: string;
  path: string;
  cardBg: string;
  blobColor: string;
  accentColor: string;
  blobPhase: number;
}

// 14 Topic Cards in vibrant pastel pop colors — each with its own unique topic-specific pop-art illustration
export const LEFT_TOPIC_CARDS: HeroTopicCard[] = [
  {
    num: '01',
    id: 'seo',
    title: 'SEO Optimization.',
    tag: 'ORGANIC SEARCH',
    description: 'Rank higher on Google and drive consistent organic search traffic.',
    path: '/services/seo',
    cardBg: '#749AF7',
    blobColor: '#FCF07A',
    accentColor: '#FB7D5B',
    blobPhase: 0.2,
  },
  {
    num: '02',
    id: 'smm',
    title: 'SMM Social Media.',
    tag: 'BRAND SOCIAL',
    description: 'Build brand presence and engage audiences across Instagram & Facebook.',
    path: '/services/social-media-marketing',
    cardBg: '#F7A6D1',
    blobColor: '#BAE6FD',
    accentColor: '#FB7185',
    blobPhase: 1.1,
  },
  {
    num: '03',
    id: 'performance',
    title: 'Performance Ads.',
    tag: 'ROI & PAID ADS',
    description: 'Data-driven paid campaigns focused on measurable ROI and quality leads.',
    path: '/services/paid-ads',
    cardBg: '#74E3AD',
    blobColor: '#FEF08A',
    accentColor: '#FB7185',
    blobPhase: 2.0,
  },
  {
    num: '04',
    id: 'graphic',
    title: 'Graphic Design.',
    tag: 'VISUAL IDENTITY',
    description: 'Eye-catching brand creatives, social posts, and visual identity designs.',
    path: '/services/graphic-design',
    cardBg: '#FCE26B',
    blobColor: '#FBCFE8',
    accentColor: '#818CF8',
    blobPhase: 2.9,
  },
  {
    num: '05',
    id: 'web',
    title: 'Web Development.',
    tag: 'CUSTOM WEBSITES',
    description: 'Fast, responsive, conversion-ready websites built for modern businesses.',
    path: '/services/web-development',
    cardBg: '#75D5F7',
    blobColor: '#FCF07A',
    accentColor: '#FB7D5B',
    blobPhase: 0.6,
  },
  {
    num: '06',
    id: 'content',
    title: 'Content Marketing.',
    tag: 'COPY & BLOGS',
    description: 'Strategic blogs, copy, and storytelling that educate and convert buyers.',
    path: '/services/content-marketing',
    cardBg: '#C4B5FD',
    blobColor: '#A7F3D0',
    accentColor: '#FBBF24',
    blobPhase: 1.5,
  },
  {
    num: '07',
    id: 'email',
    title: 'Email Marketing.',
    tag: 'AUTOMATION',
    description: 'Automated newsletters and drip campaigns that nurture leads into sales.',
    path: '/services/digital-marketing',
    cardBg: '#FDBA74',
    blobColor: '#FEF08A',
    accentColor: '#F43F5E',
    blobPhase: 2.4,
  },
];

export const RIGHT_TOPIC_CARDS: HeroTopicCard[] = [
  {
    num: '08',
    id: 'whatsapp',
    title: 'WhatsApp Growth.',
    tag: 'DIRECT OUTREACH',
    description: 'Direct customer outreach, broadcasts, and instant lead automation.',
    path: '/services/digital-marketing',
    cardBg: '#6EE7B7',
    blobColor: '#ECFCCB',
    accentColor: '#25D366',
    blobPhase: 0.9,
  },
  {
    num: '09',
    id: 'linkedin',
    title: 'LinkedIn Marketing.',
    tag: 'B2B AUTHORITY',
    description: 'B2B authority building, executive branding, and high-ticket lead generation.',
    path: '/services/social-media-marketing',
    cardBg: '#749AF7',
    blobColor: '#FBCFE8',
    accentColor: '#0A66C2',
    blobPhase: 1.8,
  },
  {
    num: '10',
    id: 'local-seo',
    title: 'Local SEO.',
    tag: 'GOOGLE MAPS',
    description: 'Dominate Google Maps & near-me searches to bring local customers.',
    path: '/services/seo',
    cardBg: '#D8B4FE',
    blobColor: '#BBF7D0',
    accentColor: '#FB7D5B',
    blobPhase: 2.7,
  },
  {
    num: '11',
    id: 'video',
    title: 'Video Editing.',
    tag: 'REELS & ADS',
    description: 'Crisp, engaging reels, ads, and brand videos tailored for retention.',
    path: '/services/digital-marketing',
    cardBg: '#FDE047',
    blobColor: '#DDD6FE',
    accentColor: '#8B5CF6',
    blobPhase: 0.4,
  },
  {
    num: '12',
    id: 'uiux',
    title: 'UI/UX Design.',
    tag: 'PRODUCT UX',
    description: 'Clean user interfaces and seamless journeys designed for higher conversions.',
    path: '/services/ui-ux-design',
    cardBg: '#F9A8D4',
    blobColor: '#BAE6FD',
    accentColor: '#60A5FA',
    blobPhase: 1.3,
  },
  {
    num: '13',
    id: 'aio',
    title: 'AIO / AEO / GEO.',
    tag: 'AI SEARCH',
    description: 'Rank your brand inside AI search answers like ChatGPT, Gemini & Perplexity.',
    path: '/services/seo',
    cardBg: '#A5B4FC',
    blobColor: '#FEF08A',
    accentColor: '#A855F7',
    blobPhase: 2.2,
  },
  {
    num: '14',
    id: 'ai-video',
    title: 'AI Video Editing.',
    tag: 'AI PRODUCTION',
    description: 'Next-gen AI-powered video production, smart cuts, and fast creative scale.',
    path: '/services/digital-marketing',
    cardBg: '#FDA4AF',
    blobColor: '#BAE6FD',
    accentColor: '#FDE047',
    blobPhase: 3.1,
  },
];

const INK = '#111218';

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawOrganicSplashBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseR: number,
  phase: number,
  fill: string
) {
  const points: Array<{ x: number; y: number }> = [];
  const steps = 48;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wobble =
      1 +
      0.16 * Math.sin(5 * a + phase) +
      0.09 * Math.cos(3 * a - phase * 0.7) +
      0.04 * Math.sin(7 * a + phase * 1.4);
    const rx = baseR * 1.12 * wobble;
    const ry = baseR * 0.96 * wobble;
    points.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }

  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  const firstMidX = (points[steps - 1].x + points[0].x) / 2;
  const firstMidY = (points[steps - 1].y + points[0].y) / 2;
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < steps; i++) {
    const curr = points[i];
    const next = points[(i + 1) % steps];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBurstTicks(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const ticks = [
    { angle: -2.45, dist: 1.02, len: 24 },
    { angle: -0.78, dist: 1.06, len: 26 },
    { angle: 0.42, dist: 1.04, len: 24 },
    { angle: 2.38, dist: 1.04, len: 22 },
  ];
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ticks.forEach((t) => {
    const x1 = cx + Math.cos(t.angle) * (r * t.dist);
    const y1 = cy + Math.sin(t.angle) * (r * t.dist);
    const x2 = cx + Math.cos(t.angle) * (r * t.dist + t.len);
    const y2 = cy + Math.sin(t.angle) * (r * t.dist + t.len);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  });
  ctx.restore();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number
) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerR);
  ctx.quadraticCurveTo(cx + innerR, cy - innerR, cx + outerR, cy);
  ctx.quadraticCurveTo(cx + innerR, cy + innerR, cx, cy + outerR);
  ctx.quadraticCurveTo(cx - innerR, cy + innerR, cx - outerR, cy);
  ctx.quadraticCurveTo(cx - innerR, cy - innerR, cx, cy - outerR);
  ctx.closePath();
}

// 14 distinct thick-black-outlined pop-art illustrations matching the editorial sticker aesthetic
function drawTopicPopIllustration(
  ctx: CanvasRenderingContext2D,
  topic: HeroTopicCard,
  cx: number,
  cy: number
) {
  drawOrganicSplashBlob(ctx, cx, cy, 154, topic.blobPhase, topic.blobColor);
  drawBurstTicks(ctx, cx, cy, 152);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = INK;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5.5;

  switch (topic.id) {
    case 'seo': {
      // Big Tilted Magnifying Glass + Growth Bars inside lens
      ctx.rotate(-0.18);
      // Chunky coral handle
      ctx.save();
      ctx.translate(48, 48);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -14, -4, 28, 86, 14);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // White outer lens rim
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(-18, -18, 78, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner pale glass circle
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(-18, -18, 56, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 3 crisp SEO rank bars inside lens
      ctx.fillStyle = INK;
      drawRoundedRectPath(ctx, -44, -6, 12, 22, 4);
      ctx.fill();
      drawRoundedRectPath(ctx, -24, -22, 12, 38, 4);
      ctx.fill();
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -4, -38, 12, 54, 4);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'smm': {
      // Bold Loudhailer Megaphone + Floating Heart Speech Bubble
      ctx.rotate(-0.12);

      // Handle
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-42, 20);
      ctx.lineTo(-18, 20);
      ctx.lineTo(-4, 72);
      ctx.lineTo(-30, 72);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Speaker horn cone
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-80, -24);
      ctx.lineTo(36, -68);
      ctx.lineTo(36, 48);
      ctx.lineTo(-80, 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // End cap pill on back of horn
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -98, -28, 24, 44, 12);
      ctx.fill();
      ctx.stroke();

      // Front oval mouth of megaphone
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.ellipse(38, -10, 18, 58, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Pop white Heart badge floating to top-right
      ctx.save();
      ctx.translate(84, -46);
      ctx.rotate(0.18);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = topic.accentColor;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(0, 15);
      ctx.bezierCurveTo(-18, 3, -18, -13, -6, -13);
      ctx.bezierCurveTo(-1, -13, 0, -8, 0, -8);
      ctx.bezierCurveTo(0, -8, 1, -13, 6, -13);
      ctx.bezierCurveTo(18, -13, 18, 3, 0, 15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'performance': {
      // Concentric Target Bullseye + Dart Arrow in center
      ctx.rotate(-0.08);
      // Outer white ring
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(-8, 8, 86, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Coral ring
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.arc(-8, 8, 58, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner white ring
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(-8, 8, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Bullseye dot
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(-8, 8, 10, 0, Math.PI * 2);
      ctx.fill();

      // Dart Arrow piercing center from top-right
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-4, 4);
      ctx.lineTo(74, -68);
      ctx.stroke();

      // Feather fins on dart
      ctx.fillStyle = '#FDE047';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(54, -48);
      ctx.lineTo(54, -84);
      ctx.lineTo(78, -68);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(54, -48);
      ctx.lineTo(90, -48);
      ctx.lineTo(74, -70);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'graphic': {
      // Tilted Giant Fountain Pen Nib + Bezier Anchor Points
      ctx.rotate(0.28);
      // Outer nib shield
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(0, -86);
      ctx.lineTo(56, -2);
      ctx.lineTo(32, 52);
      ctx.lineTo(-32, 52);
      ctx.lineTo(-56, -2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Slit + breather hole
      ctx.beginPath();
      ctx.moveTo(0, -86);
      ctx.lineTo(0, -14);
      ctx.stroke();
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.arc(0, -4, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Collar cuff
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -40, 48, 80, 32, 10);
      ctx.fill();
      ctx.stroke();

      // Cute vector anchor dot top-left
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-78, -68, 18, 18);
      ctx.strokeRect(-78, -68, 18, 18);
      break;
    }

    case 'web': {
      // Open Tilted Laptop with Bold </> Code Brackets
      ctx.rotate(-0.12);
      // Laptop screen lid
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, -96, -78, 192, 128, 18);
      ctx.fill();
      ctx.stroke();

      // Screen inner tint
      ctx.fillStyle = '#EFF6FF';
      drawRoundedRectPath(ctx, -80, -62, 160, 96, 10);
      ctx.fill();
      ctx.stroke();

      // Laptop base deck
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.moveTo(-114, 52);
      ctx.lineTo(114, 52);
      ctx.lineTo(96, 80);
      ctx.lineTo(-96, 80);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Bold </> inside screen
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.moveTo(-36, -34);
      ctx.lineTo(-56, -14);
      ctx.lineTo(-36, 6);
      ctx.moveTo(36, -34);
      ctx.lineTo(56, -14);
      ctx.lineTo(36, 6);
      ctx.moveTo(10, -40);
      ctx.lineTo(-10, 12);
      ctx.stroke();
      break;
    }

    case 'content': {
      // Curled Editorial Document Sheet + Overlapping Diagonal Pencil
      ctx.rotate(-0.1);
      // Page with dog-ear fold
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-76, -86);
      ctx.lineTo(36, -86);
      ctx.lineTo(72, -50);
      ctx.lineTo(72, 82);
      ctx.lineTo(-76, 82);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Dog-ear fold flap
      ctx.fillStyle = '#E5E7EB';
      ctx.beginPath();
      ctx.moveTo(36, -86);
      ctx.lineTo(36, -50);
      ctx.lineTo(72, -50);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Headline + paragraph bars
      ctx.fillStyle = INK;
      drawRoundedRectPath(ctx, -50, -52, 68, 18, 8);
      ctx.fill();
      ctx.fillStyle = '#CBD5E1';
      drawRoundedRectPath(ctx, -50, -18, 96, 12, 6);
      ctx.fill();
      drawRoundedRectPath(ctx, -50, 8, 96, 12, 6);
      ctx.fill();
      drawRoundedRectPath(ctx, -50, 34, 62, 12, 6);
      ctx.fill();

      // Overlapping Chunky Diagonal Pencil
      ctx.save();
      ctx.translate(48, 30);
      ctx.rotate(-0.72);
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -58, -14, 96, 28, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(38, -14);
      ctx.lineTo(64, 0);
      ctx.lineTo(38, 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.moveTo(52, -6);
      ctx.lineTo(64, 0);
      ctx.lineTo(52, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'email': {
      // Open White Envelope with Letter Popping Out + Coral Seal
      ctx.rotate(-0.14);
      // Back flap triangle open upward
      ctx.fillStyle = '#F3F4F6';
      ctx.beginPath();
      ctx.moveTo(-96, -24);
      ctx.lineTo(0, -88);
      ctx.lineTo(96, -24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner crisp letter peeking out
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, -74, -66, 148, 72, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      drawRoundedRectPath(ctx, -48, -46, 96, 12, 6);
      ctx.fill();

      // Envelope front body
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, -96, -24, 192, 110, 18);
      ctx.fill();
      ctx.stroke();

      // Front V-fold lines
      ctx.beginPath();
      ctx.moveTo(-92, -20);
      ctx.lineTo(0, 38);
      ctx.lineTo(92, -20);
      ctx.stroke();

      // Coral notification seal badge
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.arc(82, -48, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 28px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('@', 82, -48);
      break;
    }

    case 'whatsapp': {
      // Official Outlined WhatsApp Bubble (#25D366) + Crisp White Handset
      ctx.rotate(-0.1);
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.arc(2, -6, 82, Math.PI * 0.78, Math.PI * 2.52, false);
      ctx.lineTo(-86, 82);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner white ring frame
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(2, -6, 62, Math.PI * 0.78, Math.PI * 2.52, false);
      ctx.lineTo(-64, 62);
      ctx.closePath();
      ctx.stroke();

      // Bold white handset silhouette inside
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-24, -36);
      ctx.bezierCurveTo(-31, -36, -38, -24, -33, -10);
      ctx.bezierCurveTo(-24, 12, -2, 31, 18, 34);
      ctx.bezierCurveTo(30, 36, 38, 28, 38, 20);
      ctx.lineTo(24, 10);
      ctx.lineTo(14, 18);
      ctx.bezierCurveTo(4, 14, -8, 4, -14, -6);
      ctx.lineTo(-6, -15);
      ctx.lineTo(-14, -34);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'linkedin': {
      // Big Tilted Official LinkedIn Squircle Tile (#0A66C2) with crisp white "in"
      ctx.rotate(-0.12);
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -82, -82, 164, 164, 34);
      ctx.fill();
      ctx.stroke();

      // Subtle inner white shine line
      ctx.fillStyle = '#FFFFFF';
      // Dot of "i"
      ctx.beginPath();
      ctx.arc(-40, -38, 14, 0, Math.PI * 2);
      ctx.fill();
      // Stem of "i"
      ctx.fillRect(-52, -14, 24, 66);
      // "n" glyph
      ctx.beginPath();
      ctx.moveTo(-12, -14);
      ctx.lineTo(12, -14);
      ctx.lineTo(12, -3);
      ctx.bezierCurveTo(18, -13, 28, -17, 39, -17);
      ctx.bezierCurveTo(58, -17, 65, -4, 65, 18);
      ctx.lineTo(65, 52);
      ctx.lineTo(41, 52);
      ctx.lineTo(41, 20);
      ctx.bezierCurveTo(41, 9, 37, 3, 27, 3);
      ctx.bezierCurveTo(17, 3, 12, 10, 12, 21);
      ctx.lineTo(12, 52);
      ctx.lineTo(-12, 52);
      ctx.closePath();
      ctx.fill();

      // Tiny yellow sparkle circle on top corner
      ctx.fillStyle = '#FDE047';
      ctx.beginPath();
      ctx.arc(74, -68, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'local-seo': {
      // Folded 3-Panel Paper Map + Giant Coral Location Pin
      // Map accordion panels
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(-102, 4);
      ctx.lineTo(-34, -14);
      ctx.lineTo(-34, 82);
      ctx.lineTo(-102, 96);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ECFDF5';
      ctx.beginPath();
      ctx.moveTo(-34, -14);
      ctx.lineTo(34, 4);
      ctx.lineTo(34, 96);
      ctx.lineTo(-34, 82);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(34, 4);
      ctx.lineTo(102, -14);
      ctx.lineTo(102, 82);
      ctx.lineTo(34, 96);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Giant Floating Location Pin
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.moveTo(0, -96);
      ctx.bezierCurveTo(-36, -96, -54, -70, -54, -40);
      ctx.bezierCurveTo(-54, -2, 0, 44, 0, 44);
      ctx.bezierCurveTo(0, 44, 54, -2, 54, -40);
      ctx.bezierCurveTo(54, -70, 36, -96, 0, -96);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, -44, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'video': {
      // Film Clapperboard (angled striped top arm + white slate body + Play button)
      ctx.rotate(-0.08);
      // Slate body
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, -84, -26, 168, 114, 18);
      ctx.fill();
      ctx.stroke();

      // Violet Play triangle inside slate
      ctx.fillStyle = topic.accentColor;
      ctx.beginPath();
      ctx.moveTo(-18, 2);
      ctx.lineTo(28, 30);
      ctx.lineTo(-18, 58);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Open angled Clapper Top Arm
      ctx.save();
      ctx.translate(-84, -26);
      ctx.rotate(-0.28);
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, 0, -34, 168, 34, 10);
      ctx.fill();
      ctx.stroke();

      // Bold black diagonal stripes on clapper arm
      ctx.fillStyle = INK;
      [26, 74, 122].forEach((sx) => {
        ctx.beginPath();
        ctx.moveTo(sx, -32);
        ctx.lineTo(sx + 20, -32);
        ctx.lineTo(sx + 4, -2);
        ctx.lineTo(sx - 16, -2);
        ctx.closePath();
        ctx.fill();
      });
      ctx.restore();
      break;
    }

    case 'uiux': {
      // Tilted Mobile Wireframe Phone + Giant Arrow Cursor
      ctx.rotate(-0.14);
      // Phone shell
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, -56, -88, 112, 178, 22);
      ctx.fill();
      ctx.stroke();

      // Speaker notch
      ctx.fillStyle = INK;
      drawRoundedRectPath(ctx, -18, -74, 36, 8, 4);
      ctx.fill();

      // UI blocks inside phone
      ctx.fillStyle = topic.accentColor;
      drawRoundedRectPath(ctx, -38, -52, 76, 42, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#E5E7EB';
      drawRoundedRectPath(ctx, -38, 2, 34, 34, 8);
      ctx.fill();
      drawRoundedRectPath(ctx, 4, 2, 34, 34, 8);
      ctx.fill();
      drawRoundedRectPath(ctx, -38, 46, 76, 18, 8);
      ctx.fill();

      // Giant Clicking Pointer Arrow overlapping bottom-right
      ctx.fillStyle = '#FDE047';
      ctx.beginPath();
      ctx.moveTo(26, 6);
      ctx.lineTo(88, 34);
      ctx.lineTo(62, 46);
      ctx.lineTo(50, 74);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'aio': {
      // Glowing AI 4-Point Sparkle Core + AI Search Pill
      ctx.fillStyle = '#FFFFFF';
      drawFourPointStar(ctx, -8, -8, 82, 22);
      ctx.fill();
      ctx.stroke();

      // Inner colored sparkle jewel
      ctx.fillStyle = topic.accentColor;
      drawFourPointStar(ctx, -8, -8, 38, 10);
      ctx.fill();
      ctx.stroke();

      // Orbiting mini sparkle top-right
      ctx.fillStyle = '#FFFFFF';
      drawFourPointStar(ctx, 70, -64, 26, 7);
      ctx.fill();
      ctx.stroke();

      // Bottom-left mini sparkle
      ctx.fillStyle = '#FDE047';
      drawFourPointStar(ctx, -74, 62, 22, 6);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'ai-video': {
      // Crisp Film Strip Frame + Diagonal Magic Wand
      ctx.rotate(-0.12);
      // Film reel rectangle
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRectPath(ctx, -88, -62, 152, 128, 18);
      ctx.fill();
      ctx.stroke();

      // Film sprocket holes top & bottom
      ctx.fillStyle = INK;
      [-64, -24, 16].forEach((hx) => {
        drawRoundedRectPath(ctx, hx, -48, 22, 14, 4);
        ctx.fill();
        drawRoundedRectPath(ctx, hx, 38, 22, 14, 4);
        ctx.fill();
      });

      // Play button inside film strip
      ctx.fillStyle = '#A855F7';
      ctx.beginPath();
      ctx.moveTo(-28, -20);
      ctx.lineTo(14, 2);
      ctx.lineTo(-28, 24);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Diagonal Magic Wand + Star Tip overlapping right
      ctx.save();
      ctx.translate(64, 16);
      ctx.rotate(-0.68);
      ctx.fillStyle = INK;
      drawRoundedRectPath(ctx, -8, -10, 16, 86, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = topic.accentColor;
      drawFourPointStar(ctx, 0, -24, 30, 9);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      break;
    }
  }

  ctx.restore();
}

function wrapLeftLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export function createTopicCardTexture(
  topic: HeroTopicCard,
  maxAnisotropy: number
) {
  const width = 840;
  const height = 1020;
  const pad = 26;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  const cardRadius = 46;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, width, height);

    // 1. Vibrant pastel-pop solid card container
    ctx.save();
    ctx.shadowColor = 'rgba(17, 18, 24, 0.14)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = topic.cardBg;
    drawRoundedRectPath(ctx, pad, pad, cardW, cardH, cardRadius);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(17, 18, 24, 0.08)';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, pad, pad, cardW, cardH, cardRadius);
    ctx.stroke();
    ctx.restore();

    const fontStack =
      '"Plus Jakarta Sans", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

    // 2. Top Unique Topic-Specific Pop-Art Blob Illustration
    drawTopicPopIllustration(ctx, topic, width / 2, pad + 215);

    const leftX = pad + 56;
    const contentW = cardW - 112;

    // 3. Number Oval Pill + Bold Uppercase Tag
    const metaY = pad + 448;
    const pillW = 78;
    const pillH = 44;
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.8;
    drawRoundedRectPath(ctx, leftX, metaY, pillW, pillH, 22);
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = `800 22px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(topic.num, leftX + pillW / 2, metaY + pillH / 2 + 1);

    ctx.textAlign = 'left';
    ctx.font = `800 23px ${fontStack}`;
    ctx.fillText(topic.tag, leftX + pillW + 20, metaY + pillH / 2 + 1);
    ctx.restore();

    // 4. Chunky Heavy Black Title
    ctx.save();
    ctx.fillStyle = INK;
    ctx.font = `900 58px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const titleLines = wrapLeftLines(ctx, topic.title, contentW, 2);
    const titleStartY = pad + 522;
    const titleLineH = 66;
    titleLines.forEach((line, i) => {
      ctx.fillText(line, leftX, titleStartY + i * titleLineH);
    });
    ctx.restore();

    // 5. Crisp Dark Body Description
    ctx.save();
    ctx.fillStyle = 'rgba(17, 18, 24, 0.85)';
    ctx.font = `500 30px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const descLines = wrapLeftLines(ctx, topic.description, contentW, 3);
    const descStartY = titleStartY + titleLines.length * titleLineH + 22;
    const descLineH = 42;
    descLines.forEach((line, i) => {
      ctx.fillText(line, leftX, descStartY + i * descLineH);
    });
    ctx.restore();

    // 6. Left-Aligned Underlined Bottom Link
    const ctaY = pad + cardH - 96;
    const ctaText = 'Explore service';
    ctx.save();
    ctx.fillStyle = INK;
    ctx.strokeStyle = INK;
    ctx.font = `800 28px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(ctaText, leftX, ctaY);

    const textW = ctx.measureText(ctaText).width;
    const arrowStartX = leftX + textW + 20;
    const arrowEndX = arrowStartX + 34;

    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(arrowStartX, ctaY);
    ctx.lineTo(arrowEndX, ctaY);
    ctx.moveTo(arrowEndX - 11, ctaY - 10);
    ctx.lineTo(arrowEndX, ctaY);
    ctx.lineTo(arrowEndX - 11, ctaY + 10);
    ctx.stroke();

    const underlineY = ctaY + 26;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(leftX, underlineY);
    ctx.lineTo(arrowEndX + 4, underlineY);
    ctx.stroke();
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}
