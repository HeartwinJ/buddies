import { ROLE_INFO, type Composition, type Role } from '../../../../shared/games/nightfall.ts';
import './comp.css';

const ROLE_ORDER: Role[] = ['shade', 'villager', 'stargazer', 'warden', 'trickster'];

/** The roles in play, e.g. "🌑 2 Shades · 🏮 3 Villagers". Used in the lobby and on the banner. */
export function CompChips({ comp }: { comp: Composition }) {
  return (
    <span className="nf-comp" aria-label="Roles in this game">
      {ROLE_ORDER.filter((r) => comp[r] > 0).map((r) => (
        <span key={r} className={`nf-comp-chip team-${ROLE_INFO[r].team}`} title={ROLE_INFO[r].name}>
          <span aria-hidden>{ROLE_INFO[r].icon}</span> {comp[r]} {ROLE_INFO[r].name}
          {comp[r] > 1 ? 's' : ''}
        </span>
      ))}
    </span>
  );
}
