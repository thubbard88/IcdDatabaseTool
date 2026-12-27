import { alsoWired, nameOf, sendOf, isSent, readersFor, sourcesFor, stagedEdits, type InstallDraft, type InstallReview, type Setup, type StepId } from '../../lib/installLru';
import { editText } from '../../../core/hardware';
import { definitionRevision, deviceName } from '../../../core/instances/values';
import { list, plural } from '../../../core/routing';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { Panel } from '../ui';

export function ReviewStep({ at, draft, review: r, accepted, onAccept, onStep }: { at: Setup; draft: InstallDraft; review: InstallReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { own, type } = at;
  const also = alsoWired(at, draft, r.sent);
  const made = stagedEdits(draft);
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title={list(draft.lrus.map(nameOf))} note={own && `${type?.name}, ${own.name} ${own.label}`}>
          <h3>Sends</h3>
          <div className="scroll-x">
            <table className="t" aria-label="What each sends" style={{ minWidth: 640 }}>
              <thead><tr><th scope="col">LRU</th><th scope="col">Message</th><th scope="col">Port</th><th scope="col">Bus</th><th scope="col">ID</th><th scope="col">Rate</th><th scope="col">Received by</th></tr></thead>
              <tbody>
                {draft.lrus.flatMap((l, i) => (own?.outputs ?? []).filter((o) => isSent(l, o)).flatMap((o) => {
                  const revision = definitionRevision(at.d, o.definition);
                  const { readers } = sendOf(l, o.id);
                  const chosen = readersFor(at, draft, r.sent, l, o).filter((c) => readers.includes(c.key));
                  /** Those that it arrives at by one bus. One that it arrives at by none is not made a receiver. */
                  const who = (bus?: string) => {
                    const names = [...chosen.filter((c) => bus && c.by.includes(bus)).map((c) => c.label), ...chosen.filter((c) => !c.by.length).map((c) => `${c.label} (left out)`)];
                    return names.length ? list(names) : <span className="muted">Nobody yet</span>;
                  };
                  const mine = r.sent.filter((s) => s.lru === l && s.output === o);
                  if (!mine.length) return [<tr key={`${l.id} ${o.id}`}><th scope="row">{nameOf(l, i)}</th><td>{revision?.name}</td><td colSpan={4} className="warn">Not sent on any bus</td><td>{who()}</td></tr>];
                  return mine.map((s) => (
                    <tr key={`${l.id} ${o.id} ${s.port}`}>
                      <th scope="row">{nameOf(l, i)}</th><td>{revision?.name}</td><td>{s.port}</td><td>{s.bus.name}</td>
                      <td>{s.frames.map((f) => <div key={f.key}><span className="mono">{f.frame.address ?? f.shared ?? 'Not set'}</span> {f.frame.address === s.encoding.frames.find((x) => x.id === f.frame.id)?.address ? `from ${s.revision.label}` : 'set here'}{f.clash && <div className="warn">Also {f.clash}</div>}</div>)}</td>
                      <td>{s.frames.map((f) => <div key={f.key}>{f.frame.rateHz} Hz</div>)}</td><td>{who(s.bus.name)}</td>
                    </tr>
                  ));
                }))}
              </tbody>
            </table>
          </div>
          {!!own?.inputs.length && <>
            <h3 className="as-gap">Reads</h3>
            <div className="scroll-x">
              <table className="t" aria-label="What each reads" style={{ minWidth: 480 }}>
                <thead><tr><th scope="col">LRU</th><th scope="col">Need</th><th scope="col">Source</th></tr></thead>
                <tbody>
                  {draft.lrus.flatMap((l, i) => own.inputs.map((input) => {
                    const source = sourcesFor(at, draft, r.sent, l, input).find((c) => c.key === l.sources[input.id]);
                    return <tr key={`${l.id} ${input.id}`}><th scope="row">{nameOf(l, i)}</th><td>{input.name}{input.required ? '' : ', optional'}</td><td>{source ? <>{source.label}{!source.reached && <span className="warn"> ({source.why})</span>}</> : input.required ? <span className="error">No source is assigned</span> : <span className="muted">Not used</span>}</td></tr>;
                  }))}
                </tbody>
              </table>
            </div>
          </>}
          {also.length > 0 && <>
            <h3 className="as-gap">Wired as well</h3>
            <ul className="as-list">{also.map((w) => { const d = at.d.devices.find((x) => x.id === w.device)!; return <li key={`${w.device} ${w.port}`}>{d.ports.find((q) => q.id === w.port)?.name} of {deviceName(at.d, w.device)}, to {at.bus(w.bus)?.name}</li>; })}</ul>
          </>}
        </Panel>
        {made.length > 0 && <Panel title="Made for it"><ul className="as-list">{made.map((e, i) => <li key={i}>{editText(r.candidate, e)}</li>)}</ul></Panel>}
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <Panel title="What stays as it is"><p style={{ fontSize: 13 }}>{draft.permit?.length ? <>{own?.name} {own?.label} is {own?.basedOn === draft.revision ? 'a new draft revision' : 'changed'}: each LRU may set its own address for {list(own!.outputs.filter((o) => draft.permit!.includes(o.id)).map((o) => definitionRevision(at.d, o.definition)?.name ?? o.id))}. Its messages are used as they are.</> : <>{own?.name} {own?.label} and its messages are used as they are.</>} {(() => { const n = at.p.devices.filter((d) => d.interfaceRevision === own?.id).length; return n ? `${plural(n, 'LRU')} installed from it before ${n === 1 ? 'does' : 'do'} not change.` : ''; })()}</p></Panel>
        <EditsPanel of={r} />
        <OneEdit />
      </aside>
    </div>
  );
}
