import { Fragment, useEffect, useRef, useState } from 'react';
import type { Step } from '../../../core/instances/roles';
import type { InterfaceInput } from '../../../core/instances/types';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';
import { Bar } from './EditBar';
import { Editing } from '../readOnly/Editing';

/** What has to be answered before a role can be set, or why it cannot: an input takes one source, and a message has one publisher. */
export function SourceBar({ step, device, messageId, message, label, whyNot, onInput, onOwn, onCancel }: {
  step: Exclude<Step, { kind: 'set' }>;
  device: string;
  messageId: string;
  /** "AirData_Status" */
  message: string;
  /** "ADC-L.AirData_Status" */
  label: string;
  /** Why it would not arrive at an input, as the lists of sources say it. */
  whyNot: (input: InterfaceInput) => string | undefined;
  onInput: (input: string) => void;
  onOwn: () => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [input, setInput] = useState('');
  useEffect(() => heading.current!.focus({ preventScroll: true }), []);
  const head = (text: string) => <h3 ref={heading} tabIndex={-1} aria-describedby="source-why">{text}</h3>;
  const cancel = (text = 'Cancel') => <button type="button" className="btn" onClick={onCancel}>{text}</button>;
  if (step.kind === 'choose') {
    return (
      <Bar label="Choose the need" onEscape={onCancel}>
        {head(`Which need of ${device} reads ${label}?`)}
        <Editing><div id="source-why" role="radiogroup" aria-label={`Needs of ${device}`} className="row">
          {step.inputs.map((i) => (
            <label key={i.id} className="row" style={{ minHeight: 32 }}>
              <input type="radio" name="source-input" value={i.id} checked={input === i.id} onChange={() => setInput(i.id)} /> {i.name}{i.required ? '' : ' (optional)'}{whyNot(i) && <span className="warn"> {whyNot(i)}</span>}
            </label>
          ))}
        </div></Editing>
        <div className="row">
          <Editing><button type="button" className="btn primary" disabled={!input} title={input ? undefined : 'Choose a need first'} onClick={() => onInput(input)}>Assign</button></Editing>
          {cancel()}
        </div>
      </Bar>
    );
  }
  if (step.kind === 'own') {
    return (
      <Bar label="Publish a message of its own" onEscape={onCancel}>
        {head(`${step.publisher} already publishes this ${message}`)}
        <ul id="source-why">
          <li>A published message has one publisher, so {device} is not added to it.</li>
          <li>{device} can publish {message} as a message of its own, with the same content. It gets its own row here.</li>
          <li>Nobody receives it, and it is on no bus, until you set that.</li>
        </ul>
        <div className="row">
          <Editing><button type="button" className="btn primary" onClick={onOwn}>Add {message} from {device}</button></Editing>
          {cancel()}
        </div>
      </Bar>
    );
  }
  if (step.kind === 'several') {
    return (
      <Bar label="Several publishers" onEscape={onCancel}>
        {head(`${label} has several publishers already`)}
        <ul id="source-why">
          <li>{list(step.publishers)} publish it, and a message has one publisher. So {device} is not added.</li>
          <li>Keep one, and set each other one to None: {step.publishers.map((d, i) => <Fragment key={d}>{i > 0 && ', '}<Go to="routing" target={{ message: messageId, device: d }}>go to {d}</Go></Fragment>)}.</li>
        </ul>
        <div className="row">{cancel('Close')}</div>
      </Bar>
    );
  }
  return (
    <Bar label="The role was not set" onEscape={onCancel}>
      {head(`The role of ${device} in ${label} was not changed`)}
      <p id="source-why">{step.why}</p>
      <div className="row">{cancel('Close')}</div>
    </Bar>
  );
}
