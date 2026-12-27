/** What an edit of many leaves out because a filter hides it, and the choice to take it in. */
export function Scope({ hidden, included, onInclude }: { hidden: number; included: boolean; onInclude: (on: boolean) => void }) {
  return hidden > 0 && (
    <label className="row warn" style={{ fontSize: 13 }}>
      <input type="checkbox" checked={included} onChange={(e) => onInclude(e.target.checked)} />
      The filters hide {hidden} of them. {included ? 'They are included and marked below.' : 'They are left out. Include them.'}
    </label>
  );
}
