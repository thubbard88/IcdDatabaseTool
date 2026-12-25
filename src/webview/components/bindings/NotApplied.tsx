import type { Draft } from './DraftInput';

/** What was typed and not taken, where its box is not on the page now. */
export function NotApplied({ held, onGo, onDiscard }: { held: [string, Draft][]; onGo: (place: string) => void; onDiscard: (place: string) => void }) {
  if (!held.length) return null;
  return (
    <section className="callout warn stack" aria-label="Not applied">
      <p><strong>Typed and not applied.</strong> These entries were refused or left before Enter. They stay here until you apply or discard them, and Save does not take them.</p>
      {held.map(([place, d]) => (
        <div key={place} className="row">
          <span><span className="mono">{d.text}</span> in {d.label}</span>
          <button type="button" className="btn" aria-label={`Go to ${d.label}`} onClick={() => onGo(place)}>Go to it</button>
          <button type="button" className="btn" aria-label={`Discard ${d.text}`} onClick={() => onDiscard(place)}>Discard</button>
        </div>
      ))}
    </section>
  );
}
