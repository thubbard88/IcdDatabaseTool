import { Component, type ReactNode } from 'react';

interface Props {
  /** What stands in it, as words for the message: "This screen". */
  what: string;
  /** When one of these is another one, such as after opening another record or Undo, it is tried again. */
  of: readonly unknown[];
  /** What to show in its place, where the message has no room. */
  instead?: ReactNode;
  children: ReactNode;
}

/** Without it, one error in a screen takes the whole page away, and the save bar with it. */
export class Stopped extends Component<Props, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e : new Error(String(e)) }; }
  componentDidUpdate(was: Props) {
    if (this.state.error && this.props.of.some((x, i) => x !== was.of[i])) this.setState({ error: undefined });
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.instead !== undefined) return this.props.instead;
    return (
      <div className="callout stack" role="alert" style={{ borderColor: 'var(--error)' }}>
        <p className="error">{this.props.what} stopped because of an error in the workbench.</p>
        <p>The project as you last changed it is still here. You can save it above, or open another screen. What was typed in an open form is gone.</p>
        <div className="row"><button type="button" className="btn" onClick={() => this.setState({ error: undefined })}>Show it again</button></div>
        <p className="muted">When it happens again, report it with this text: <span className="mono">{error.message}</span></p>
      </div>
    );
  }
}
