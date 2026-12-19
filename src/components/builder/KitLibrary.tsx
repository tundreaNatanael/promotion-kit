// The kit's rendered images (stat cards and stories), offered as post images.
// It sits beside the post previews in the builder's side panel.

import type { KitImage } from '../../api';

interface Props {
  images: KitImage[];
  /** Where a picked image goes, such as "Post 2" or "Post 2 on X". Null when no post is selected. */
  target: string | null;
  locked: boolean;
  /** The image being added, if any. */
  busy: number | null;
  onUse: (itemId: number) => void;
}

export function KitLibrary({ images, target, locked, busy, onUse }: Props) {
  if (!images.length) {
    return (
      <p className="pv-empty">
        No kit images yet. Generate the kit on the campaign page, and its story images show here to reuse in posts.
      </p>
    );
  }
  return (
    <div className="lib">
      <p className="small muted" role="status">
        {locked ? 'The kit is live, so posts cannot be changed.' : target ? `Pick an image to use it in ${target}.` : 'Select a post, then pick an image for it.'}
      </p>
      <ul className="lib-grid">
        {images.map((image) => (
          <li key={image.item_id} className="lib-item">
            <img src={image.image_url} alt="" />
            <p className="lib-label" title={image.label}>
              {image.label || 'Kit image'}
            </p>
            <button type="button" className="btn btn-small" disabled={locked || !target || busy !== null} onClick={() => onUse(image.item_id)}>
              {busy === image.item_id ? 'Adding…' : 'Use image'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
