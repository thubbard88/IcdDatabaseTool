/** In the place of a field that asks for a name: in a governed project the server puts the account there. */
export function RecordedWith({ account }: { account: string }) {
  return <p className="secondary" style={{ fontSize: 13 }}>It is recorded with the account <span className="mono">{account}</span>.</p>;
}
