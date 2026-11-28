/**
 * ConnectScreenList — Connect's left column (Evoni's mockup, 2026-10-08):
 * the phone's screens in two groups, the ones that need something first.
 *
 *   Needs you   a zone goes nowhere, or nothing leads here (home aside)
 *   Ready       the rest
 *
 * There is no "Dead ends" group: every screen but the home has the phone's
 * own Back (Task #3162). A row picks the screen to wire; "+ Add" adds a
 * screen. Pure display: the page passes the screens and its screenDiagnostics.
 */
import { incomingById } from '../../lib/phoneHubSummary';
import './ConnectScreenList.css';

const NO_SCREENS = [];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function groupConnectScreens({ screens = NO_SCREENS, diagnostics, homeId, reach: reachIn = null }) {
  // `reach` is passed in when the caller knows about screens this list does
  // not show (A1): a zone on a screen with no picture still links here, so
  // counting only the listed screens would call this one an orphan.
  const reach = reachIn || incomingById(screens);
  const groups = { needs: [], ready: [] };
  screens.forEach((s) => {
    const d = diagnostics?.get?.(s.id);
    const nowhere = (d?.missingTarget || 0) + (d?.brokenTarget || 0);
    const zones = (d?.counts?.tap || 0) + (d?.counts?.icon || 0);
    if (nowhere > 0) groups.needs.push({ screen: s, line: `${plural(nowhere, 'zone goes', 'zones go')} nowhere` });
    else if (s.id !== homeId && !(reach.get(s.id) > 0)) groups.needs.push({ screen: s, line: 'Nothing links here' });
    else groups.ready.push({ screen: s, line: s.id === homeId ? `Home · ${plural(zones, 'zone')}` : plural(zones, 'zone') });
  });
  return groups;
}

const SECTIONS = [
  { key: 'needs', title: 'Needs you', tone: 'danger' },
  { key: 'ready', title: 'Ready', tone: 'plain' },
];

export default function ConnectScreenList({ screens = NO_SCREENS, activeId, diagnostics, homeId, onSelect, onAdd, reach = null }) {
  const groups = groupConnectScreens({ screens, diagnostics, homeId, reach });
  return (
    <nav className="connect-screens" aria-label="Screens">
      <div className="connect-screens__head">
        <span className="connect-screens__title">Screens <span className="connect-screens__count">{screens.length}</span></span>
        {onAdd && <button type="button" className="connect-screens__add" onClick={onAdd}>+ Add</button>}
      </div>
      {SECTIONS.map(({ key, title, tone }) => groups[key].length > 0 && (
        <section key={key} className={`connect-screens__group is-${tone}`} data-testid={`connect-group-${key}`}>
          <div className="connect-screens__group-title">{title} · {groups[key].length}</div>
          <ul className="connect-screens__list">
            {groups[key].map(({ screen, line }) => (
              <li key={screen.id}>
                <button
                  type="button"
                  className={`connect-screens__item${screen.id === activeId ? ' is-active' : ''}`}
                  aria-current={screen.id === activeId ? 'true' : undefined}
                  onClick={() => onSelect?.(screen)}
                >
                  {screen.url ? <img src={screen.url} alt="" className="connect-screens__thumb" /> : <span className="connect-screens__thumb" aria-hidden="true" />}
                  <span className="connect-screens__text">
                    <span className="connect-screens__name">{screen.name}</span>
                    <span className="connect-screens__line">{line}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
