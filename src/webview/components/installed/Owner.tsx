import './installed.css';

const OWNER = { inherited: 'Inherited', configurable: 'Configurable here', installation: 'Installation only' } as const;
export type OwnedBy = keyof typeof OWNER;

/** Who owns a field of an installed LRU: its description, the LRU where the description permits it, or the LRU alone. */
export const Owner = ({ by }: { by: OwnedBy }) => <span className={`owner ${by}`}>{OWNER[by]}</span>;
