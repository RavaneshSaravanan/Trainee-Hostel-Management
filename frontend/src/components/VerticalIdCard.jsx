import { useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import jsPDF from 'jspdf';
import { useStore } from '../store.jsx';
import { Icon, Modal } from './ui.jsx';
import { fmtDate } from '../utils/dates.js';
import { getToken, BASE_URL, resolveMediaUrl, api } from '../utils/api.js';
import { DEFAULT_IDCARD_TEMPLATE, DEFAULT_ORG_BRANDING } from '../data/defaults.js';

function sniffBase64ImageMime(b64 = '') {
  const head = b64.slice(0, 16);
  if (head.startsWith('iVBOR')) return 'image/png';
  if (head.startsWith('UklGR')) return 'image/webp';
  if (head.startsWith('R0lGOD')) return 'image/gif';
  return 'image/jpeg';
}

function normalizeImageDataUrl(src) {
  if (!src || typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('data:')) {
    const b64Idx = trimmed.indexOf(';base64,');
    if (b64Idx !== -1) {
      const header = trimmed.slice(0, b64Idx);
      const payload = trimmed.slice(b64Idx + 8).replace(/\s+/g, '');
      if (header === 'data:application/octet-stream' || !header.startsWith('data:image/')) {
        return `data:${sniffBase64ImageMime(payload)};base64,${payload}`;
      }
      return `${header};base64,${payload}`;
    }
    if (trimmed.startsWith('data:image/')) return trimmed;
    return '';
  }

  // Handle raw base64 image payloads stored without a data: prefix
  if (/^(\/9j\/|iVBORw0KGgo|UklGR|R0lGOD)/.test(trimmed)) {
    const cleanB64 = trimmed.replace(/\s+/g, '');
    return `data:${sniffBase64ImageMime(cleanB64)};base64,${cleanB64}`;
  }

  return '';
}

function imageElementToDataUrl(img) {
  if (!img || !img.complete || !(img.naturalWidth > 0 || img.width > 0)) return '';
  try {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    tmp.getContext('2d').drawImage(img, 0, 0, w, h);
    return tmp.toDataURL('image/png');
  } catch {
    return '';
  }
}

/**
 * Converts any image URL (local relative path, API route, remote URL, or blob)
 * into a safe base64 Data URL so it never taints HTML5 Canvas or triggers CORS errors.
 * Returns '' if conversion fails so callers can try fallback sources cleanly.
 */
async function fetchToDataUrl(targetUrl, attachAuth = false, timeoutMs = 20000) {
  if (!targetUrl) return '';
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const token = getToken();
    const headers = {};
    if (attachAuth && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(targetUrl, {
      headers,
      mode: targetUrl.startsWith('blob:') || targetUrl.startsWith('/') ? 'same-origin' : 'cors',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob || blob.size === 0) throw new Error('Empty image response');
    if (blob.type && !blob.type.startsWith('image/') && blob.type !== 'application/octet-stream') {
      throw new Error(`Unexpected content-type: ${blob.type}`);
    }

    const rawDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const normalized = normalizeImageDataUrl(rawDataUrl);
    if (normalized) return normalized;
    throw new Error('Invalid data URL generated');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function toDataUrlSafe(src) {
  if (!src || typeof src !== 'string') return '';
  const directData = normalizeImageDataUrl(src);
  if (directData) return directData;

  const trimmed = src.trim();
  const resolvedUrl = resolveMediaUrl(trimmed);
  if (!resolvedUrl) return '';

  const isPublicEndpoint = trimmed.includes('/api/public/') || resolvedUrl.includes('/api/public/');
  const isProtectedApi =
    !isPublicEndpoint &&
    (trimmed.startsWith('/api/') ||
      resolvedUrl.includes(window.location.host) ||
      (BASE_URL && resolvedUrl.startsWith(BASE_URL)));

  const urlsToTry = [resolvedUrl];
  // If BASE_URL differs from current origin (e.g. local monolith build), also try same-origin path
  if (trimmed.startsWith('/') && resolvedUrl !== trimmed) {
    urlsToTry.push(trimmed);
  }

  for (const url of urlsToTry) {
    try {
      const dataUrl = await fetchToDataUrl(url, isProtectedApi);
      if (dataUrl) return dataUrl;
    } catch (err) {
      // Fallback: try loading directly as a CORS-enabled Image and reading pixels
      const corsImg = await preloadImage(url);
      const fromImg = imageElementToDataUrl(corsImg);
      if (fromImg) return fromImg;
      console.warn(`[ID Card] Could not convert image (${url.slice(0, 60)}): ${err.message}`);
    }
  }

  return '';
}

/**
 * Preloads an Image element and waits for it to decode into memory.
 */
function preloadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // Ignore decode rejection if image already loaded
      }
      resolve(img.naturalWidth > 0 || img.width > 0 ? img : null);
    };
    img.onerror = () => {
      console.warn(`[ID Card] Image failed to load: ${src.slice(0, 50)}…`);
      resolve(null);
    };
    img.src = src;
  });
}

/**
 * Attempts to resolve a trainee's photo into a guaranteed embedded base64 Data URL,
 * trying trainee.photo first, then loaded DOM preview img, then backend photo endpoints.
 */
async function resolveTraineePhotoDataUrl(trainee, cardEl = null) {
  if (!trainee) return '';

  const candidates = [];
  if (trainee.photo && typeof trainee.photo === 'string') {
    candidates.push(trainee.photo);
  }
  if (trainee.photoDriveUrl && typeof trainee.photoDriveUrl === 'string' && !candidates.includes(trainee.photoDriveUrl)) {
    candidates.push(trainee.photoDriveUrl);
  }

  const idForPhoto = trainee.traineeId || trainee.qrId || trainee.hostelId;
  if (idForPhoto) {
    for (const apiPath of [
      `/api/public/photo/${encodeURIComponent(idForPhoto)}`,
      `/api/trainees/${encodeURIComponent(idForPhoto)}/photo`,
    ]) {
      if (!candidates.includes(apiPath)) {
        candidates.push(apiPath);
      }
    }
  }

  for (const candidate of candidates) {
    const dataUrl = await toDataUrlSafe(candidate);
    if (dataUrl) return dataUrl;
  }

  // Check if the preview <img> already rendered cleanly in the DOM (same-origin / data URL)
  const domImg = cardEl?.querySelector?.('.id-card-photo');
  const fromDom = imageElementToDataUrl(domImg);
  if (fromDom) return fromDom;

  // Last resort: fetch trainee public verification record in case passed trainee object omitted photo
  if (!trainee.photo && idForPhoto) {
    try {
      const res = await api(`/api/public/verify/${encodeURIComponent(idForPhoto)}`, { auth: false });
      const fetchedPhoto = res?.trainee?.photo;
      if (fetchedPhoto) {
        const dataUrl = await toDataUrlSafe(fetchedPhoto);
        if (dataUrl) return dataUrl;
      }
    } catch {
      // Ignore fallback error
    }
  }

  return '';
}

/**
 * Professional Vertical Trainee ID Card (CR80 Standard Aspect Ratio).
 * Features:
 * - Professional Violet & Deep-Purple Theme (Hex: #2E1065, #4C1D95, #7C3AED, #8B5CF6, #EDE9FE)
 * - Safe image loading via Blob -> DataURL (prevents canvas tainting & missing photos)
 * - True isolated single-card print output (body.printing-id-card)
 * - High-resolution CR80 PDF export via jsPDF
 * - Direct high-res PNG export
 */
export default function VerticalIdCard({ trainee, onClose, embedded = false, customTemplate = null }) {
  const { config, notify } = useStore();
  const cardRef = useRef(null);
  const photoPromiseRef = useRef(Promise.resolve(''));
  const logoPromiseRef = useRef(Promise.resolve(''));
  const [downloading, setDownloading] = useState(''); // '' | 'pdf' | 'png'
  const [photoLoading, setPhotoLoading] = useState(false);
  const [logoLoading, setLogoLoading] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [logoDataUrl, setLogoDataUrl] = useState('');
  const [photoError, setPhotoError] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  const tpl = customTemplate || config.idCardTemplate || DEFAULT_IDCARD_TEMPLATE;
  const branding = config.orgBranding || DEFAULT_ORG_BRANDING;
  const companyName = tpl.companyName || branding.orgName || 'APOLLO TYRES LTD';
  const subtitle = tpl.subtitle || 'TRAINEE IDENTITY CARD';
  const headerBgStart = tpl.headerBgStart || '#2E1065';
  const headerBgEnd = tpl.headerBgEnd || '#4C1D95';
  const accentColor = tpl.accentColor || '#8B5CF6';
  const footerText = tpl.footerText || `Authorized Trainee ID Card · ${companyName}`;
  const showLogo = tpl.showLogo !== false;
  const rawLogo = showLogo ? (tpl.customLogo || branding.logo || config.logo || '') : '';
  const effectiveLogo = showLogo ? resolveMediaUrl(rawLogo) : '';
  const photoRadius = tpl.photoShape === 'square' ? '18px' : '50%';

  const traineeKey = trainee?.traineeId || trainee?.qrId || trainee?.hostelId || '';
  const hasExpectedPhoto = Boolean(trainee?.photo || trainee?.photoDriveId || trainee?.photoDriveUrl);

  // Pre-convert trainee photo to safe base64 Data URL so it is ready before download
  useEffect(() => {
    let active = true;
    setPhotoDataUrl('');
    setPhotoError(false);
    setDownloadError('');

    if (!trainee) {
      setPhotoLoading(false);
      photoPromiseRef.current = Promise.resolve('');
      return () => { active = false; };
    }

    const immediate = normalizeImageDataUrl(trainee.photo);
    if (immediate) {
      setPhotoDataUrl(immediate);
      setPhotoLoading(false);
      photoPromiseRef.current = Promise.resolve(immediate);
      return () => { active = false; };
    }

    setPhotoLoading(hasExpectedPhoto);
    const p = resolveTraineePhotoDataUrl(trainee, cardRef.current)
      .then((dataUrl) => {
        if (active) {
          if (dataUrl) setPhotoDataUrl(dataUrl);
          setPhotoLoading(false);
        }
        return dataUrl;
      })
      .catch(() => {
        if (active) setPhotoLoading(false);
        return '';
      });
    photoPromiseRef.current = p;

    return () => {
      active = false;
    };
  }, [traineeKey, trainee?.photo, trainee?.photoDriveId, trainee?.photoDriveUrl, hasExpectedPhoto]);

  // Pre-convert company logo to safe base64 Data URL so it is ready before download
  useEffect(() => {
    let active = true;
    setLogoDataUrl('');
    if (!rawLogo) {
      setLogoLoading(false);
      logoPromiseRef.current = Promise.resolve('');
      return () => { active = false; };
    }

    const immediate = normalizeImageDataUrl(rawLogo);
    if (immediate) {
      setLogoDataUrl(immediate);
      setLogoLoading(false);
      logoPromiseRef.current = Promise.resolve(immediate);
      return () => { active = false; };
    }

    setLogoLoading(true);
    const p = toDataUrlSafe(rawLogo)
      .then((dataUrl) => {
        if (active) {
          if (dataUrl) setLogoDataUrl(dataUrl);
          setLogoLoading(false);
        }
        return dataUrl;
      })
      .catch(() => {
        if (active) setLogoLoading(false);
        return '';
      });
    logoPromiseRef.current = p;

    return () => {
      active = false;
    };
  }, [rawLogo]);

  if (!trainee) return null;

  // Public verification URL encoded in the QR code
  const verifyUrl = `${window.location.origin}${window.location.pathname}#/verify/${encodeURIComponent(trainee.traineeId || trainee.qrId || '')}`;
  const fallbackPreviewPhoto =
    normalizeImageDataUrl(trainee.photo) ||
    resolveMediaUrl(
      trainee.photo || trainee.photoDriveUrl || ((trainee.photoDriveId || trainee.traineeId || trainee.qrId) ? `/api/public/photo/${encodeURIComponent(trainee.traineeId || trainee.qrId)}` : '')
    );

  // Clean, isolated print handler: prints ONLY the ID card
  const handlePrint = () => {
    document.body.classList.add('printing-id-card');
    const cleanup = () => {
      document.body.classList.remove('printing-id-card');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Fallback cleanup in case browser afterprint event is delayed
    setTimeout(cleanup, 2000);
  };

  /**
   * Generates high-resolution 300-DPI canvas (638 x 1012 px, CR80 ratio).
   * Violet theme is strictly applied here to match preview, print, and PDF.
   */
  const generateCanvas = async () => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = 638;
    canvas.height = 1012;

    // 1. Solid White Card Base
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 2. Executive Header Gradient
    const headerGrad = ctx.createLinearGradient(0, 0, canvas.width, 185);
    headerGrad.addColorStop(0, headerBgStart);
    headerGrad.addColorStop(1, headerBgEnd);
    ctx.fillStyle = headerGrad;
    ctx.fillRect(0, 0, canvas.width, 185);

    // 3. Vibrant Accent Stripe
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 185, canvas.width, 8);

    // 4. Wait for preloading assets and resolve embedded Data URLs so Canvas is never tainted
    const [pendingLogo, pendingPhoto] = await Promise.all([
      logoPromiseRef.current.catch(() => ''),
      photoPromiseRef.current.catch(() => ''),
    ]);

    const [safeLogoSrc, safePhotoSrc] = await Promise.all([
      logoDataUrl || pendingLogo || (rawLogo ? toDataUrlSafe(rawLogo) : Promise.resolve('')),
      (photoDataUrl && photoDataUrl.startsWith('data:') ? photoDataUrl : '') ||
        (pendingPhoto && pendingPhoto.startsWith('data:') ? pendingPhoto : '') ||
        resolveTraineePhotoDataUrl(trainee, cardRef.current),
    ]);

    const [logoImg, photoImg] = await Promise.all([
      safeLogoSrc ? preloadImage(safeLogoSrc) : Promise.resolve(null),
      safePhotoSrc ? preloadImage(safePhotoSrc) : Promise.resolve(null),
    ]);

    // Check if preview image is actually visible on screen; if trainee has a photo, fail loudly rather than exporting a blank box
    const domPreviewImg = cardRef.current?.querySelector?.('.id-card-photo');
    const previewHasPhoto = Boolean(hasExpectedPhoto || (domPreviewImg && domPreviewImg.complete && domPreviewImg.naturalWidth > 0));
    if (previewHasPhoto && !photoImg) {
      throw new Error('Unable to embed trainee profile photo into the downloaded ID card. Please wait for the image to load or try again.');
    }

    // Draw Company Logo if available
    if (logoImg && logoImg.width > 0) {
      const logoH = 80;
      const logoW = Math.min(100, logoH * (logoImg.width / logoImg.height));
      ctx.drawImage(logoImg, 35, 52, logoW, logoH);
    }

    // Header Titles
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 27px Inter, Arial, sans-serif';
    ctx.textAlign = logoImg ? 'left' : 'center';
    const titleX = logoImg ? 150 : canvas.width / 2;
    ctx.fillText(companyName.toUpperCase(), titleX, 90);

    ctx.fillStyle = '#DDD6FE';
    ctx.font = '15px Inter, Arial, sans-serif';
    ctx.fillText(subtitle.toUpperCase(), titleX, 126);

    // 5. Trainee Photograph
    const photoBoxX = canvas.width / 2 - 82;
    const photoBoxY = 222;
    const photoSize = 164;

    ctx.save();
    ctx.beginPath();
    if (tpl.photoShape === 'square') {
      if (ctx.roundRect) ctx.roundRect(photoBoxX, photoBoxY, photoSize, photoSize, 18);
      else ctx.rect(photoBoxX, photoBoxY, photoSize, photoSize);
    } else {
      ctx.arc(canvas.width / 2, photoBoxY + photoSize / 2, photoSize / 2, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.clip();

    if (photoImg && (photoImg.naturalWidth > 0 || photoImg.width > 0)) {
      const iw = photoImg.naturalWidth || photoImg.width;
      const ih = photoImg.naturalHeight || photoImg.height;
      const sSize = Math.min(iw, ih);
      const sx = Math.max(0, (iw - sSize) / 2);
      const sy = Math.max(0, (ih - sSize) / 2);
      ctx.drawImage(photoImg, sx, sy, sSize, sSize, photoBoxX, photoBoxY, photoSize, photoSize);
    } else {
      // Clean fallback avatar with violet background
      ctx.fillStyle = '#EDE9FE';
      ctx.fillRect(photoBoxX, photoBoxY, photoSize, photoSize);
      ctx.fillStyle = '#5B21B6';
      ctx.font = 'bold 54px Arial';
      ctx.textAlign = 'center';
      const initials = (trainee.name || 'TR').trim().slice(0, 2).toUpperCase();
      ctx.fillText(initials, canvas.width / 2, photoBoxY + 105);
    }
    ctx.restore();

    // Photo Ring Border
    ctx.beginPath();
    if (tpl.photoShape === 'square') {
      if (ctx.roundRect) ctx.roundRect(photoBoxX, photoBoxY, photoSize, photoSize, 18);
      else ctx.rect(photoBoxX, photoBoxY, photoSize, photoSize);
    } else {
      ctx.arc(canvas.width / 2, photoBoxY + photoSize / 2, photoSize / 2, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.lineWidth = 5;
    ctx.strokeStyle = accentColor;
    ctx.stroke();

    // 6. Trainee Full Name
    ctx.fillStyle = '#1E1B4B';
    ctx.font = 'bold 32px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(trainee.name, canvas.width / 2, 432);

    // 7. Trainee ID Pill (Lavender Background #EDE9FE, Bold Violet Text #5B21B6)
    ctx.fillStyle = '#EDE9FE';
    const pillW = 270;
    const pillH = 42;
    const pillX = canvas.width / 2 - pillW / 2;
    const pillY = 455;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(pillX, pillY, pillW, pillH, 21);
    } else {
      ctx.rect(pillX, pillY, pillW, pillH);
    }
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#5B21B6';
    ctx.font = 'bold 22px monospace';
    ctx.fillText(trainee.traineeId || trainee.qrId || '—', canvas.width / 2, pillY + 29);

    // 8. Trainee Details Rows (Configurable)
    const items = [];
    if (tpl.showQualification !== false) items.push(['Qualification:', trainee.qualification || 'Trainee']);
    if (tpl.showPhone !== false) items.push(['Phone Number:', trainee.mobile || '—']);
    if (tpl.showHostel !== false) items.push(['Hostel Block:', trainee.hostel || 'Hostel Campus']);
    if (tpl.showRoom !== false) items.push(['Room Number:', trainee.roomNo ? `Room ${trainee.roomNo}` : 'Unassigned']);
    if (tpl.showJoiningDate !== false) items.push(['Joining Date:', fmtDate(trainee.joiningDate)]);

    ctx.textAlign = 'left';
    const startY = 548;
    const step = 41;
    const leftCol = 70;
    const valCol = 275;

    items.forEach(([label, val], idx) => {
      ctx.fillStyle = '#6D28D9';
      ctx.font = '18.5px Inter, Arial, sans-serif';
      ctx.fillText(label, leftCol, startY + idx * step);

      ctx.fillStyle = '#1E1B4B';
      ctx.font = 'bold 18.5px Inter, Arial, sans-serif';
      ctx.fillText(val, valCol, startY + idx * step);
    });

    // 9. Horizontal Divider
    ctx.strokeStyle = '#DDD6FE';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(60, 755);
    ctx.lineTo(canvas.width - 60, 755);
    ctx.stroke();
    ctx.setLineDash([]);

    // 10. QR Code with Verification Label
    if (tpl.showQr !== false) {
      const qrCanvas = cardRef.current?.querySelector('.id-card-qr-box canvas');
      if (qrCanvas) {
        ctx.drawImage(qrCanvas, canvas.width / 2 - 75, 780, 150, 150);
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = '#5B21B6';
      ctx.font = 'bold 13px Inter, Arial, sans-serif';
      ctx.fillText('Scan with Camera to Verify Official Status', canvas.width / 2, 955);
    }

    // 11. Footer Strip
    ctx.fillStyle = headerBgStart;
    ctx.fillRect(0, 978, canvas.width, 34);

    ctx.fillStyle = '#DDD6FE';
    ctx.font = '12.5px Inter, Arial, sans-serif';
    ctx.fillText(footerText, canvas.width / 2, 1000);

    return canvas;
  };

  const fileIdTag = trainee.traineeId || trainee.qrId || 'TRAINEE';
  const assetsBusy = Boolean(downloading) || photoLoading || logoLoading;

  // PDF Generation with standard CR80 physical proportions
  const handleDownloadPdf = async () => {
    if (assetsBusy) return;
    try {
      setDownloadError('');
      setDownloading('pdf');
      notify('Generating high-resolution ID card PDF…');
      const canvas = await generateCanvas();
      const imgData = canvas.toDataURL('image/png');

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [54, 85.6], // Standard CR80 badge dimensions
      });

      pdf.addImage(imgData, 'PNG', 0, 0, 54, 85.6);
      pdf.save(`ID-CARD-${fileIdTag}.pdf`);
      notify('✓ ID Card PDF downloaded successfully.');
    } catch (err) {
      console.error('[ID Card PDF Error]', err);
      const msg = err.message || 'Failed to generate ID Card PDF.';
      setDownloadError(msg);
      notify(`PDF generation error: ${msg}`);
    } finally {
      setDownloading('');
    }
  };

  // Direct PNG Download
  const handleDownloadImage = async () => {
    if (assetsBusy) return;
    try {
      setDownloadError('');
      setDownloading('png');
      notify('Generating ID card image…');
      const canvas = await generateCanvas();
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `ID-CARD-${fileIdTag}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      notify('✓ ID Card image downloaded successfully.');
    } catch (err) {
      console.error('[ID Card Image Error]', err);
      const msg = err.message || 'Failed to generate ID Card image.';
      setDownloadError(msg);
      notify(`Image download error: ${msg}`);
    } finally {
      setDownloading('');
    }
  };

  // Action Buttons Bar
  const actionButtons = (
    <div className="id-card-actions-bar no-print">
      <button
        type="button"
        className="btn btn-primary"
        onClick={handleDownloadPdf}
        disabled={assetsBusy}
        title="Download high-resolution printable ID card PDF"
      >
        <Icon name="download" size={15} />{' '}
        {photoLoading || logoLoading
          ? 'Loading Photo…'
          : downloading === 'pdf'
          ? 'Generating PDF…'
          : 'Download ID Card (PDF)'}
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={handleDownloadImage}
        disabled={assetsBusy}
        title="Download ID card as PNG image"
      >
        <Icon name="download" size={15} />{' '}
        {downloading === 'png' ? 'Generating PNG…' : 'Download (PNG)'}
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={handlePrint}
        disabled={Boolean(downloading)}
        title="Print ID card directly on card printer or paper"
      >
        <Icon name="print" size={15} /> Print ID Card
      </button>
    </div>
  );

  const cardContent = (
    <div className="id-card-modal-wrap">
      {actionButtons}

      {downloadError && (
        <div
          className="alert-banner bad no-print"
          style={{ marginBottom: 12, maxWidth: 420, width: '100%' }}
        >
          <Icon name="alert" size={18} />
          <div className="alert-text">{downloadError}</div>
        </div>
      )}

      {/* Printable & Screen-Visible Vertical Card in Violet Theme */}
      <div className="vertical-id-card violet-id-card" ref={cardRef} id="printable-id-card">
        {/* Card Header */}
        <div className="id-card-header" style={{ background: `linear-gradient(135deg, ${headerBgStart} 0%, ${headerBgEnd} 100%)` }}>
          {logoDataUrl || effectiveLogo ? (
            <img src={logoDataUrl || effectiveLogo} alt="Company Logo" className="id-card-logo" />
          ) : (
            <div className="id-card-header-icon">
              <Icon name="home" size={24} />
            </div>
          )}
          <div className="id-card-header-text">
            <div className="id-card-company">{companyName.toUpperCase()}</div>
            <div className="id-card-sub">{subtitle.toUpperCase()}</div>
          </div>
        </div>

        {/* Accent Stripe */}
        <div className="id-card-stripe" style={{ background: accentColor }} />

        {/* Card Body */}
        <div className="id-card-body">
          <div className="id-card-photo-box" style={{ borderRadius: photoRadius, borderColor: accentColor }}>
            {(photoDataUrl || fallbackPreviewPhoto) && !photoError ? (
              <img
                src={photoDataUrl || fallbackPreviewPhoto}
                alt={trainee.name}
                className="id-card-photo"
                style={{ borderRadius: photoRadius }}
                onError={() => setPhotoError(true)}
              />
            ) : (
              <div className="id-card-photo-fallback" style={{ borderRadius: photoRadius }}>
                {(trainee.name || 'TR').trim().slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          <div className="id-card-name">{trainee.name}</div>
          <div className="id-card-id-pill" style={{ color: headerBgEnd }}>{trainee.traineeId}</div>

          {/* Trainee Details */}
          <div className="id-card-details">
            {tpl.showQualification !== false && (
              <div className="id-card-row">
                <span className="id-card-k">Qualification:</span>
                <span className="id-card-v">{trainee.qualification || 'Trainee'}</span>
              </div>
            )}
            {tpl.showPhone !== false && (
              <div className="id-card-row">
                <span className="id-card-k">Phone Number:</span>
                <span className="id-card-v">{trainee.mobile || '—'}</span>
              </div>
            )}
            {tpl.showHostel !== false && (
              <div className="id-card-row">
                <span className="id-card-k">Hostel:</span>
                <span className="id-card-v">{trainee.hostel || 'Hostel Campus'}</span>
              </div>
            )}
            {tpl.showRoom !== false && (
              <div className="id-card-row">
                <span className="id-card-k">Room No:</span>
                <span className="id-card-v">{trainee.roomNo ? `Room ${trainee.roomNo}` : 'Unassigned'}</span>
              </div>
            )}
            {tpl.showJoiningDate !== false && (
              <div className="id-card-row">
                <span className="id-card-k">Joining Date:</span>
                <span className="id-card-v">{fmtDate(trainee.joiningDate)}</span>
              </div>
            )}
          </div>

          {/* QR Code */}
          {tpl.showQr !== false && (
            <div className="id-card-qr-box">
              <QRCodeCanvas
                value={verifyUrl}
                size={110}
                fgColor="#1E1B4B"
                bgColor="#FFFFFF"
                includeMargin={false}
              />
              <div className="id-card-qr-id">Scan to Verify Official Credentials</div>
            </div>
          )}
        </div>

        {/* Card Footer */}
        <div className="id-card-footer" style={{ background: headerBgStart }}>
          <span style={{ color: '#DDD6FE' }}>{footerText}</span>
        </div>
      </div>
    </div>
  );

  if (embedded) {
    return cardContent;
  }

  return (
    <Modal
      title={`Trainee Identity Card · ${trainee.name}`}
      onClose={onClose}
      action={actionButtons}
    >
      {cardContent}
    </Modal>
  );
}
