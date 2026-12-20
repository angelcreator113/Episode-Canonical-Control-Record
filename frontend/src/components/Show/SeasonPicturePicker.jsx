/**
 * Choose from Files, for a season's pictures (the Season page, 2026-10-25):
 * the cover and each part's picture. A season belongs to the show, not to an
 * episode, so the pictures come from the show's files in Assets (the asset
 * library at /assets: this show's and the shared ones), images only. The
 * Style page's "Choose from Files" reads an episode's Files instead; this is
 * the same button and grid for the show. Uploading happens in Assets.
 *
 * Props: showId, label ("Cover", "Phase 1 picture"; the test ids are built from it), value (the URL or null),
 * onChange(url | null), disabled.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { assetService } from '../../services/assetService';
import { readFailure } from '../../utils/authGroups';
import AssetAccessNotice from '../Assets/AssetAccessNotice';
import { useCatalogReset } from '../../hooks/useCatalogIdentity';

/** An asset's picture address and thumbnail, or null for one that is not an image. */
export function assetPicture(asset) {
  const type = String(asset?.media_type || asset?.content_type || '').toLowerCase();
  const url = asset?.s3_url_processed || asset?.s3_url_raw || asset?.url || null;
  if (!url || (type && !type.startsWith('image'))) return null;
  return { id: asset.id, url, thumb: asset.metadata?.thumbnail_url || url, name: asset.name || asset.file_name || 'Picture' };
}

export default function SeasonPicturePicker({ showId, label, value, onChange, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [pictures, setPictures] = useState(null);
  // Why Files could not be read, or null when the read answered. The picture
  // already chosen (`value`) is this season's own saved selection and is never
  // touched by a failed read: it keeps showing, and Remove keeps working
  // (Evoni, 2026-12-19). The server's own words are never shown.
  const [failure, setFailure] = useState(null);

  // The signed-in account. On a change the pictures read from Files go, so
  // the previous account's images are no longer there to choose from; the
  // season's own saved picture (`value`) is this show's work and stays
  // (Phase 3, Evoni 2026-12-19).
  const catalogIdentity = useCatalogReset(() => {
    setPictures(null);
    setFailure(null);
  });

  useEffect(() => {
    if (!open || pictures) return undefined;
    let cancelled = false;
    setFailure(null);
    assetService.getAssets(showId ? { show_id: showId } : {})
      .then((res) => {
        const rows = res?.data?.data || res?.data || [];
        if (!cancelled) {
          setPictures((Array.isArray(rows) ? rows : []).map(assetPicture).filter(Boolean));
          setFailure(null);
        }
      })
      .catch((err) => {
        console.error('[SeasonPicturePicker] Files could not be read:', err);
        // `pictures` stays null, so opening the picker again tries the read
        // again once access is sorted out.
        if (!cancelled) setFailure(readFailure(err, { sentence: 'Your files are for admins at the moment, so there is nothing to choose from here.' }));
      });
    return () => { cancelled = true; };
  }, [open, pictures, showId, catalogIdentity]);

  return (
    <div className="sst-picture" data-testid={`sst-picture-${label}`}>
      <div className="sst-picture-row">
        {value ? <img className="sst-picture-now" src={value} alt={`${label}: chosen`} /> : <span className="sst-picture-none" aria-hidden="true" />}
        <button type="button" className="sst-btn is-quiet" aria-expanded={open} disabled={disabled}
          onClick={() => setOpen((o) => !o)} data-testid={`sst-picture-open-${label}`}>
          <ImagePlus size={16} aria-hidden="true" /> {value ? 'Change' : 'Choose from Files'}
        </button>
        {value && (
          <button type="button" className="sst-btn is-quiet" disabled={disabled} onClick={() => onChange(null)} aria-label={`Remove the ${label.toLowerCase()}`}>
            <X size={16} aria-hidden="true" /> Remove
          </button>
        )}
      </div>
      {open && (
        <div className="sst-picture-body" data-testid={`sst-picture-list-${label}`}>
          {failure && <AssetAccessNotice failure={failure} testId={`sst-picture-access-${label}`} compact />}
          {!pictures && !failure && <p className="sst-note" role="status"><Loader2 size={14} aria-hidden="true" /> Loading your files…</p>}
          {pictures && pictures.length === 0 && (
            <p className="sst-note">No pictures in Files yet. Upload them in <Link to="/assets">Assets</Link>.</p>
          )}
          {pictures && pictures.length > 0 && (
            <ul className="sst-thumbs">
              {pictures.map((p) => (
                <li key={p.id}>
                  <button type="button" className={`sst-thumb${p.url === value ? ' is-in' : ''}`} disabled={disabled}
                    aria-label={`Use ${p.name} for the ${label.toLowerCase()}`}
                    onClick={() => { onChange(p.url); setOpen(false); }}>
                    <img src={p.thumb} alt="" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
