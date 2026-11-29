/**
 * The event-documents read, for the E1 tile measurement. The documents
 * arrive one tick after first paint, as they really do, because that delay
 * is the whole point of the measurement: the stage must not change height
 * when they land.
 *
 * doc.png is a 1240 x 1754 portrait page (aspect 0.707) with a coloured bar
 * on each edge, so cropping is detectable, and a circle at its centre.
 */
const DOCS = {
  shopping_list: {
    type: 'shopping_list', status: 'approved', version: 2, source: 'draft', history: [],
    items: [
      { slot: 'dress', label: 'Find a statement piece' },
      { slot: 'jewelry', label: 'Find earrings' },
      { slot: 'purse', label: 'Find a bag' },
      { slot: 'shoes', label: 'Find heels' },
      { slot: 'coat', label: 'Find a coat' },
    ],
    // Drawn on approval, from the approved version: the artwork the tile uses.
    overlay: { url: 'doc.png', version: 2, look_total: null },
  },
  offer_letter: {
    type: 'offer_letter', status: 'approved', version: 1, source: 'draft', history: [], items: [],
    letter: {
      greeting: 'Dear Lala,',
      opening: 'Following our invitation, Studio by Sable is pleased to offer you a partnership for the rooftop session.',
      opportunity: 'We would love you to front the session and wear the new collection across the evening.',
      next_steps: 'Reply to accept and we will send the schedule.',
      closing: 'Warm regards,',
      sender_name: 'Sable Moreau', sender_title: 'Founder, Studio by Sable',
    },
    overlay: { url: 'doc.png', version: 1, look_total: null },
  },
  offer_eligible: true,
  offer_terms: [
    { key: 'fees', title: 'Compensation', lines: [{ label: 'Appearance fee', detail: '', amount: 500 }] },
    { key: 'deliverables', title: 'Deliverables', lines: [{ label: 'Wearable art reel', detail: '1 Reel · for the brand · required', amount: null }] },
  ],
  offer_terms_changed: false,
};

// NO_ART=1 renders the placeholder path instead (no drawn artwork).
const withoutArt = () => {
  const d = JSON.parse(JSON.stringify(DOCS));
  delete d.shopping_list.overlay;
  delete d.offer_letter.overlay;
  d.shopping_list.status = 'draft';
  return d;
};

const later = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 400));

const api = {
  get: async (url) => {
    if (/\/documents$/.test(url)) {
      const data = window.__E1_NO_ART ? withoutArt() : DOCS;
      return later({ data: { success: true, data } });
    }
    return { data: { success: true, data: {} } };
  },
  post: async () => ({ data: { success: true, data: {} } }),
  put: async () => ({ data: { success: true, data: {} } }),
  delete: async () => ({ data: { success: true, data: {} } }),
};

export default api;
