import { useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { useStore } from '../store.jsx';
import { getFrontendBaseUrl } from '../utils/api.js';
import { Icon, Modal } from './ui.jsx';

export default function QrSelfServiceCard({
  title,
  description = 'Scan this QR code to submit your application.',
  appRoute = '',
  hashRoute = '',
  filename = 'qr-code.png',
  allowRegenerate = false,
}) {
  const { notify, config } = useStore();
  const qrBoxRef = useRef(null);
  const modalQrRef = useRef(null);
  const [viewing, setViewing] = useState(false);
  const [regenVersion, setRegenVersion] = useState(0);

  const base = getFrontendBaseUrl(config?.frontendUrl);
  const url = appRoute
    ? `${base}${appRoute.startsWith('/') ? appRoute : `/${appRoute}`}`
    : `${base}${typeof window !== 'undefined' ? window.location.pathname : '/'}${hashRoute}`;

  const getQrDataUrl = () => {
    const canvas = modalQrRef.current?.querySelector('canvas') || qrBoxRef.current?.querySelector('canvas');
    return canvas ? canvas.toDataURL('image/png') : '';
  };

  const handleDownload = () => {
    const dataUrl = getQrDataUrl();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    notify('QR Code downloaded as PNG.');
  };

  const handlePrint = () => {
    const dataUrl = getQrDataUrl();
    if (!dataUrl) {
      window.print();
      return;
    }
    const win = window.open('', '_blank', 'width=520,height=640');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>${title}</title>
          <style>
            body { font-family: Arial, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 92vh; margin: 0; color: #1e1b4b; text-align: center; padding: 24px; }
            .poster { border: 2px solid #7c3aed; border-radius: 16px; padding: 28px 32px; max-width: 380px; }
            h2 { margin: 0 0 8px; font-size: 22px; color: #2e1065; }
            p { margin: 0 0 18px; font-size: 13px; color: #475569; line-height: 1.45; }
            img { width: 240px; height: 240px; display: block; margin: 0 auto 14px; }
            .url { font-size: 11px; color: #64748b; word-break: break-all; }
          </style>
        </head>
        <body>
          <div class="poster">
            <h2>${title}</h2>
            <p>${description}</p>
            <img src="${dataUrl}" alt="${title}" />
            <div class="url">${url}</div>
          </div>
          <script>window.onload = () => { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify('Application URL copied.');
    } catch {
      notify(url);
    }
  };

  const handleRegenerate = () => {
    setRegenVersion((v) => v + 1);
    notify('QR code regenerated (application URL remains unchanged).');
  };

  return (
    <>
      <div className="card reg-qr-card no-print" style={{ marginBottom: 16 }}>
        <div className="reg-qr-inner">
          <div
            className="qr-canvas"
            ref={qrBoxRef}
            style={{ cursor: 'pointer' }}
            onClick={() => setViewing(true)}
            title="Click to enlarge QR Code"
          >
            <QRCodeCanvas
              key={`inline-${regenVersion}-${url}`}
              value={url}
              size={132}
              fgColor="#1F2430"
              bgColor="#ffffff"
              includeMargin
            />
          </div>
          <div className="reg-qr-text">
            <div className="card-title">
              <Icon name="qr" size={17} /> {title}
            </div>
            <p className="muted" style={{ margin: '6px 0 8px', fontSize: 13 }}>
              {description}
            </p>
            <div className="qr-link">{url}</div>
            <div className="qr-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setViewing(true)}>
                <Icon name="eye" size={14} /> View QR
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownload}>
                <Icon name="download" size={14} /> Download PNG
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handlePrint}>
                <Icon name="print" size={14} /> Print QR
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopy}>
                <Icon name="copy" size={14} /> Copy URL
              </button>
              {allowRegenerate && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleRegenerate}>
                  <Icon name="qr" size={14} /> Regenerate QR
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {viewing && (
        <Modal
          title={title}
          onClose={() => setViewing(false)}
          extraAction={
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownload}>
                <Icon name="download" size={14} /> Download PNG
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handlePrint}>
                <Icon name="print" size={14} /> Print
              </button>
            </div>
          }
        >
          <div style={{ textAlign: 'center', padding: '8px 0' }} ref={modalQrRef}>
            <QRCodeCanvas
              key={`modal-${regenVersion}-${url}`}
              value={url}
              size={240}
              fgColor="#1F2430"
              bgColor="#ffffff"
              includeMargin
            />
            <p className="muted" style={{ fontSize: 13, margin: '12px 0 6px' }}>{description}</p>
            <div className="qr-link" style={{ fontSize: 12 }}>{url}</div>
          </div>
        </Modal>
      )}
    </>
  );
}
