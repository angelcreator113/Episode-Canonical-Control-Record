/**
 * The real EventDocuments, in the real ancestor chain of the Episode
 * Overlays board (EpisodeDetail.jsx:957-1247): the sticky header, the
 * spacer, .ed-wrap, .ed-content, .eot-tab, .eot-cards, #eot-docs. Those
 * ancestors carry the rules that matter — .ed-page's overflow-anchor and
 * .evd.is-wide's grid — so the measurement runs against the real cascade,
 * not a copy of it.
 */
import { createRoot } from 'react-dom/client';
import EventDocuments from '../../src/components/EventPackage/EventDocuments';
import '../../src/pages/EpisodeDetail.css';
import '../../src/components/Episodes/EpisodeOverlaysTab.css';

const EVENT = { id: 'ev-1', name: 'Rooftop Session', host_brand: 'Studio by Sable', event_date: '2026-12-04', dress_code: 'Smart-casual' };

createRoot(document.getElementById('root')).render(
  <div className="ed-page ed-studio">
    <div className="ed-header-sentinel" aria-hidden="true" />
    <div className="ed-header-new">
      <h1 className="ed-header-title eds-title">Episode 4 — The Rooftop Dinner</h1>
    </div>
    <div className="ed-header-spacer" aria-hidden="true" />
    <div className="ed-wrap">
      <div className="ed-content">
        <div className="eot-tab" data-testid="episode-overlays-tab">
          <section className="eot-cards">
            <div id="eot-docs" className="eot-docs" data-testid="eot-docs">
              <EventDocuments
                showId="show-1"
                eventId="ev-1"
                event={EVENT}
                intro={false}
                layout="wide"
                readOnly={['shopping_list']}
                manageHref="#documents"
              />
            </div>
            {/* The row a producer is reading while the documents load. */}
            <div id="marker" data-testid="e1-marker">Lala&rsquo;s look</div>
            <div style={{ height: 900 }} />
          </section>
        </div>
      </div>
    </div>
  </div>,
);
