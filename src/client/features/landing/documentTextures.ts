import * as THREE from 'three';

function createCanvas(w = 768, h = 1024): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D canvas context');
  return [canvas, ctx];
}

function finalizeTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function drawPaperBase(ctx: CanvasRenderingContext2D, w: number, h: number, tint = '#f3ece1') {
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, w, h);

  // Subtle cotton paper grain
  for (let i = 0; i < 2200; i++) {
    const x = (i * 73) % w;
    const y = (i * 197) % h;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(90, 74, 58, 0.025)' : 'rgba(255, 252, 245, 0.035)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Fine inner editorial border
  ctx.strokeStyle = 'rgba(42, 34, 28, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(38, 38, w - 76, h - 76);
}

function drawHeaderBar(
  ctx: CanvasRenderingContext2D,
  w: number,
  kicker: string,
  title: string,
  accent = '#9c6633',
) {
  ctx.fillStyle = accent;
  ctx.fillRect(68, 78, 56, 4);

  ctx.fillStyle = '#6f6255';
  ctx.font = '600 18px Inter, sans-serif';
  ctx.fillText(kicker.toUpperCase(), 68, 118);

  ctx.fillStyle = '#1b1714';
  ctx.font = '600 46px "Instrument Serif", Georgia, serif';
  ctx.fillText(title, 68, 174);

  ctx.strokeStyle = 'rgba(27, 23, 20, 0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(68, 202);
  ctx.lineTo(w - 68, 202);
  ctx.stroke();
}

function drawRuleLines(
  ctx: CanvasRenderingContext2D,
  w: number,
  startY: number,
  count: number,
  gap: number,
) {
  for (let i = 0; i < count; i++) {
    const y = startY + i * gap;
    ctx.fillStyle = 'rgba(27, 23, 20, 0.06)';
    ctx.fillRect(68, y - 22, w - 136, 40);
    ctx.fillStyle = 'rgba(27, 23, 20, 0.24)';
    ctx.fillRect(88, y - 4, 220 + (i % 3) * 70, 8);
    ctx.fillStyle = 'rgba(156, 102, 51, 0.42)';
    ctx.fillRect(w - 196, y - 4, 104, 8);
  }
}

export interface DocumentTextureSet {
  request: THREE.CanvasTexture;
  approve: THREE.CanvasTexture;
  stampSeal: THREE.CanvasTexture;
  quoteMain: THREE.CanvasTexture;
  quoteLeft: THREE.CanvasTexture;
  quoteRight: THREE.CanvasTexture;
  order: THREE.CanvasTexture;
  parcelLabel: THREE.CanvasTexture;
  matchPO: THREE.CanvasTexture;
  matchGRN: THREE.CanvasTexture;
  matchINV: THREE.CanvasTexture;
  shieldCrest: THREE.CanvasTexture;
  payment: THREE.CanvasTexture;
  dispose: () => void;
}

export function createDocumentTextures(): DocumentTextureSet {
  // 01. Purchase Request Form
  const request = (() => {
    const [c, ctx] = createCanvas();
    drawPaperBase(ctx, c.width, c.height, '#f4ede2');
    drawHeaderBar(ctx, c.width, 'Stage 01 · Intake', 'Purchase Request');

    ctx.fillStyle = '#5c5247';
    ctx.font = '500 20px Inter, sans-serif';
    ctx.fillText('DEPARTMENT', 68, 258);
    ctx.fillText('INTAKE SOURCE', 404, 258);
    ctx.fillStyle = '#1b1714';
    ctx.fillRect(68, 274, 260, 12);
    ctx.fillStyle = '#9c6633';
    ctx.fillRect(404, 274, 210, 12);

    ctx.fillStyle = '#5c5247';
    ctx.font = '500 18px Inter, sans-serif';
    ctx.fillText('REQUESTED LINE ITEMS', 68, 358);
    drawRuleLines(ctx, c.width, 412, 5, 76);

    // Subtle checkbox ticks
    ctx.strokeStyle = '#9c6633';
    ctx.lineWidth = 3;
    ctx.strokeRect(68, 826, 26, 26);
    ctx.beginPath();
    ctx.moveTo(74, 839);
    ctx.lineTo(80, 845);
    ctx.lineTo(90, 832);
    ctx.stroke();
    ctx.fillStyle = '#473e36';
    ctx.font = '500 20px Inter, sans-serif';
    ctx.fillText('Duplicate check clear', 110, 846);

    ctx.fillStyle = 'rgba(27, 23, 20, 0.14)';
    ctx.fillRect(68, 900, c.width - 136, 2);
    ctx.fillStyle = '#6f6255';
    ctx.font = '500 18px Inter, sans-serif';
    ctx.fillText('SUBMITTED FOR REVIEW', 68, 944);
    return finalizeTexture(c);
  })();

  // 02. Approved Document Face
  const approve = (() => {
    const [c, ctx] = createCanvas();
    drawPaperBase(ctx, c.width, c.height, '#f4ede2');
    drawHeaderBar(ctx, c.width, 'Stage 02 · Sign-Off', 'Approved Request', '#9e5d2c');
    drawRuleLines(ctx, c.width, 286, 4, 72);

    ctx.fillStyle = '#5c5247';
    ctx.font = '500 18px Inter, sans-serif';
    ctx.fillText('ROUTED BY POLICY RULE', 68, 600);
    ctx.fillStyle = 'rgba(27, 23, 20, 0.14)';
    ctx.fillRect(68, 622, 320, 10);
    ctx.fillRect(68, 648, 250, 10);

    ctx.fillStyle = '#265c42';
    ctx.font = '600 19px Inter, sans-serif';
    ctx.fillText('ANTI-SELF-APPROVAL VERIFIED', 68, 720);
    ctx.fillStyle = '#5c5247';
    ctx.font = '500 17px Inter, sans-serif';
    ctx.fillText('AUDIT ENTRY RECORDED', 68, 756);

    ctx.fillStyle = 'rgba(27, 23, 20, 0.14)';
    ctx.fillRect(68, 900, c.width - 136, 2);
    ctx.fillStyle = '#6f6255';
    ctx.font = '500 18px Inter, sans-serif';
    ctx.fillText('MANAGER SIGN-OFF COMPLETE', 68, 944);
    return finalizeTexture(c);
  })();

  // Stamp seal overlay (transparent background)
  const stampSeal = (() => {
    const [c, ctx] = createCanvas(512, 512);
    ctx.clearRect(0, 0, 512, 512);
    ctx.translate(256, 256);
    ctx.rotate(-0.18);

    ctx.strokeStyle = '#9d3e28';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 184, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 160, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(157, 62, 40, 0.12)';
    ctx.beginPath();
    ctx.arc(0, 0, 158, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#8b321e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 44px Inter, sans-serif';
    ctx.fillText('APPROVED', 0, -6);
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('POLICY VERIFIED', 0, 44);
    return finalizeTexture(c);
  })();

  // 03. Quotes Triad
  const makeQuoteTex = (
    label: string,
    title: string,
    tint: string,
    recommended: boolean,
  ) => {
    const [c, ctx] = createCanvas();
    drawPaperBase(ctx, c.width, c.height, tint);
    drawHeaderBar(
      ctx,
      c.width,
      label,
      title,
      recommended ? '#b87634' : '#736c64',
    );
    drawRuleLines(ctx, c.width, 300, 4, 80);

    // Weighted criteria bars
    const labels = ['PRICE WEIGHT', 'QUALITY SCORE', 'DELIVERY TIME'];
    const widths = recommended ? [0.92, 0.86, 0.88] : label.includes('A') ? [0.68, 0.72, 0.6] : [0.78, 0.64, 0.75];
    labels.forEach((lbl, idx) => {
      const y = 668 + idx * 72;
      ctx.fillStyle = '#5c5247';
      ctx.font = '600 16px Inter, sans-serif';
      ctx.fillText(lbl, 68, y);
      ctx.fillStyle = 'rgba(27, 23, 20, 0.09)';
      ctx.fillRect(68, y + 16, c.width - 136, 16);
      ctx.fillStyle = recommended ? '#b87634' : '#7f7870';
      ctx.fillRect(68, y + 16, (c.width - 136) * (widths[idx] ?? 0.6), 16);
    });

    if (recommended) {
      ctx.fillStyle = '#1b1714';
      ctx.fillRect(68, 892, 260, 44);
      ctx.fillStyle = '#f4ede2';
      ctx.font = '600 18px Inter, sans-serif';
      ctx.fillText('RECOMMENDED QUOTE', 90, 920);
    }
    return finalizeTexture(c);
  };

  const quoteMain = makeQuoteTex('Stage 03 · Option B', 'Selected Quote', '#f6efe4', true);
  const quoteLeft = makeQuoteTex('Supplier Proposal A', 'Quote Option A', '#e6dfd4', false);
  const quoteRight = makeQuoteTex('Supplier Proposal C', 'Quote Option C', '#e6dfd4', false);

  // 04. Purchase Order
  const order = (() => {
    const [c, ctx] = createCanvas();
    drawPaperBase(ctx, c.width, c.height, '#f1e9db');
    // Dark obsidian header band
    ctx.fillStyle = '#171412';
    ctx.fillRect(38, 38, c.width - 76, 164);
    ctx.fillStyle = '#d99e5f';
    ctx.fillRect(68, 72, 54, 4);
    ctx.fillStyle = '#d4c8b8';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('STAGE 04 · ISSUED ORDER', 68, 110);
    ctx.fillStyle = '#f7f1e8';
    ctx.font = '600 50px "Instrument Serif", Georgia, serif';
    ctx.fillText('Purchase Order', 68, 168);

    // Table header
    ctx.fillStyle = '#6f6255';
    ctx.font = '600 16px Inter, sans-serif';
    ctx.fillText('LINE ITEM', 68, 268);
    ctx.fillText('QTY · GST', c.width - 208, 268);
    ctx.fillStyle = '#1b1714';
    ctx.fillRect(68, 286, c.width - 136, 3);
    drawRuleLines(ctx, c.width, 344, 5, 76);

    // Brass totals box
    ctx.fillStyle = '#171412';
    ctx.fillRect(68, 770, c.width - 136, 112);
    ctx.fillStyle = '#d99e5f';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('INTEGER-PAISE LEDGER TOTAL', 96, 816);
    ctx.fillStyle = '#f4ede2';
    ctx.font = '500 22px Inter, sans-serif';
    ctx.fillText('TAX & TERMS LOCKED ON ISSUE', 96, 852);

    ctx.fillStyle = '#265c42';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('VENDOR PORTAL ACKNOWLEDGEMENT READY', 68, 940);
    return finalizeTexture(c);
  })();

  // 05. Parcel Shipping Label
  const parcelLabel = (() => {
    const [c, ctx] = createCanvas(768, 512);
    ctx.fillStyle = '#f4efe6';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#1b1714';
    ctx.lineWidth = 10;
    ctx.strokeRect(20, 20, c.width - 40, c.height - 40);

    ctx.fillStyle = '#1b1714';
    ctx.fillRect(46, 46, c.width - 92, 86);
    ctx.fillStyle = '#e8ad6d';
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('PROCUREFLOW · GOODS RECEIPT', 72, 98);

    ctx.fillStyle = '#5c5247';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('WAREHOUSE INTAKE VERIFICATION', 56, 184);

    // Crisp barcode motif (original procedural bars)
    ctx.fillStyle = '#1b1714';
    let x = 56;
    for (let i = 0; i < 42; i++) {
      const barW = i % 5 === 0 ? 10 : i % 3 === 0 ? 6 : 3;
      ctx.fillRect(x, 224, barW, 130);
      x += barW + (i % 4 === 0 ? 8 : 5);
      if (x > c.width - 66) break;
    }

    ctx.fillStyle = '#265c42';
    ctx.font = '600 26px Inter, sans-serif';
    ctx.fillText('ACCEPTED · PARTIAL · DAMAGED LOGGED', 56, 424);
    return finalizeTexture(c);
  })();

  // 06. 3-Way Match Glass/Ledger Plates
  const makeMatchTex = (kicker: string, title: string, accent: string, rows: string[]) => {
    const [c, ctx] = createCanvas(768, 960);
    ctx.fillStyle = '#141317';
    ctx.fillRect(0, 0, c.width, c.height);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(24, 24, c.width - 48, c.height - 48);

    ctx.fillStyle = accent;
    ctx.fillRect(62, 68, 56, 5);
    ctx.font = '600 20px Inter, sans-serif';
    ctx.fillText(kicker.toUpperCase(), 62, 114);

    ctx.fillStyle = '#f4efe8';
    ctx.font = '600 62px "Instrument Serif", Georgia, serif';
    ctx.fillText(title, 62, 188);

    ctx.strokeStyle = 'rgba(244, 239, 232, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(62, 228);
    ctx.lineTo(c.width - 62, 228);
    ctx.stroke();

    rows.forEach((row, idx) => {
      const y = 320 + idx * 116;
      ctx.fillStyle = 'rgba(244, 239, 232, 0.05)';
      ctx.fillRect(62, y - 48, c.width - 124, 82);
      ctx.fillStyle = '#c8bfb3';
      ctx.font = '500 24px Inter, sans-serif';
      ctx.fillText(row, 90, y + 2);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(c.width - 102, y - 8, 10, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = accent;
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('ALIGNED · DETERMINISTIC CHECK', 62, 868);
    return finalizeTexture(c);
  };

  const matchPO = makeMatchTex('Layer 1 of 3', 'Purchase Order', '#d4a36e', [
    'Authorized items',
    'Agreed unit prices',
    'GST in integer paise',
    'Approved total',
  ]);
  const matchGRN = makeMatchTex('Layer 2 of 3', 'Goods Receipt', '#74b596', [
    'Delivered count',
    'Accepted quantity',
    'Damaged noted',
    'Warehouse confirmed',
  ]);
  const matchINV = makeMatchTex('Layer 3 of 3', 'Supplier Invoice', '#e8aa63', [
    'Extracted PDF / text',
    'Zod schema validated',
    'Bank record checked',
    '3-way variance run',
  ]);

  // 07. Shield Crest Face
  const shieldCrest = (() => {
    const [c, ctx] = createCanvas(512, 640);
    ctx.clearRect(0, 0, 512, 640);
    ctx.translate(256, 300);

    // Subtle concentric brass engraving rings
    ctx.strokeStyle = 'rgba(232, 173, 109, 0.72)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 128, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(232, 173, 109, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 152, 0, Math.PI * 2);
    ctx.stroke();

    // Minimalist check emblem
    ctx.strokeStyle = '#f5d2a4';
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-54, 4);
    ctx.lineTo(-14, 46);
    ctx.lineTo(64, -44);
    ctx.stroke();

    ctx.fillStyle = '#e8ad6d';
    ctx.textAlign = 'center';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('ANOMALY GUARD', 0, 210);
    return finalizeTexture(c);
  })();

  // 08. Payment Settlement Plaque
  const payment = (() => {
    const [c, ctx] = createCanvas(1024, 640);
    const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
    grad.addColorStop(0, '#141317');
    grad.addColorStop(0.55, '#1b1714');
    grad.addColorStop(1, '#100f12');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, c.width, c.height);

    // Fine warm brass frame
    ctx.strokeStyle = '#d9a466';
    ctx.lineWidth = 6;
    ctx.strokeRect(30, 30, c.width - 60, c.height - 60);

    ctx.strokeStyle = 'rgba(217, 164, 102, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(50, 50, c.width - 100, c.height - 100);

    // Brushed accent bar
    ctx.fillStyle = '#d9a466';
    ctx.fillRect(88, 96, 86, 6);

    ctx.fillStyle = '#cfc3b4';
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('STAGE 08 · SETTLEMENT LEDGER', 88, 152);

    ctx.fillStyle = '#f8f2ea';
    ctx.font = '600 76px "Instrument Serif", Georgia, serif';
    ctx.fillText('Ready to Pay', 88, 250);

    ctx.fillStyle = '#a89d90';
    ctx.font = '500 22px Inter, sans-serif';
    ctx.fillText('3-WAY MATCHED · AUDIT RECORDED · EARLY-PAY RANKED', 88, 308);

    // Minimalist ledger bars
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i === 0 ? 'rgba(217, 164, 102, 0.55)' : 'rgba(244, 239, 232, 0.16)';
      ctx.fillRect(88, 386 + i * 38, 380 - i * 85, 10);
    }

    // Gold circular seal
    ctx.strokeStyle = '#e5b275';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(820, 420, 86, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(229, 178, 117, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(820, 420, 68, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#f3d0a0';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(784, 422);
    ctx.lineTo(810, 450);
    ctx.lineTo(860, 392);
    ctx.stroke();

    ctx.fillStyle = '#e5b275';
    ctx.font = '600 20px Inter, sans-serif';
    ctx.fillText('CASH FLOW CALENDAR', 88, 540);
    return finalizeTexture(c);
  })();

  const all = [
    request,
    approve,
    stampSeal,
    quoteMain,
    quoteLeft,
    quoteRight,
    order,
    parcelLabel,
    matchPO,
    matchGRN,
    matchINV,
    shieldCrest,
    payment,
  ];

  return {
    request,
    approve,
    stampSeal,
    quoteMain,
    quoteLeft,
    quoteRight,
    order,
    parcelLabel,
    matchPO,
    matchGRN,
    matchINV,
    shieldCrest,
    payment,
    dispose: () => {
      all.forEach((tex) => tex.dispose());
    },
  };
}
